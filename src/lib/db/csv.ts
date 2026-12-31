import { UNITS, type Bill, type Product, type Unit } from "./schema";

function escapeCsvCell(value: string | number): string {
  const s = String(value ?? "");
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && csvText[i + 1] === "\n") i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export interface CsvImportResult {
  products: Omit<Product, "id" | "updatedAt">[];
  errors: string[];
}

export function parseProductsCsv(csvText: string): CsvImportResult {
  const rows = parseCsvRows(csvText);
  const products: Omit<Product, "id" | "updatedAt">[] = [];
  const errors: string[] = [];

  if (rows.length === 0) {
    return { products, errors: ["CSV is empty"] };
  }

  const first = rows[0].map((c) => c.toLowerCase());
  const hasHeader =
    first.includes("name") && (first.includes("price") || first.includes("unit"));
  const startIdx = hasHeader ? 1 : 0;

  const colIdx = {
    name: hasHeader ? first.indexOf("name") : 0,
    aliases: hasHeader ? first.indexOf("aliases") : 1,
    unit: hasHeader ? first.indexOf("unit") : 2,
    price: hasHeader ? first.indexOf("price") : 3,
  };

  for (let i = startIdx; i < rows.length; i++) {
    const r = rows[i];
    const rowNum = i + 1;
    const name = (r[colIdx.name] ?? "").trim();
    const rawAliases = colIdx.aliases >= 0 ? (r[colIdx.aliases] ?? "") : "";
    const rawUnit = (r[colIdx.unit] ?? "piece").trim().toLowerCase();
    const rawPrice = (r[colIdx.price] ?? "").trim();

    if (!name) {
      errors.push(`Row ${rowNum}: missing product name`);
      continue;
    }
    if (!UNITS.includes(rawUnit as Unit)) {
      errors.push(`Row ${rowNum} (${name}): invalid unit "${rawUnit}"`);
      continue;
    }
    const price = Number(rawPrice);
    if (!Number.isFinite(price) || price < 0) {
      errors.push(`Row ${rowNum} (${name}): invalid price "${rawPrice}"`);
      continue;
    }

    const aliases = rawAliases
      .split(/[;|]/)
      .map((a) => a.trim())
      .filter(Boolean);

    products.push({
      name,
      aliases,
      unit: rawUnit as Unit,
      price,
    });
  }

  return { products, errors };
}

export function exportProductsCsv(products: Product[]): string {
  const header = "name,aliases,unit,price";
  const lines = products.map((p) =>
    [
      escapeCsvCell(p.name),
      escapeCsvCell(p.aliases.join("; ")),
      escapeCsvCell(p.unit),
      escapeCsvCell(p.price),
    ].join(","),
  );
  return [header, ...lines].join("\n");
}

export function exportBillsCsv(bills: Bill[]): string {
  const header = "bill_id,date_time,item_name,quantity,unit,unit_price,line_total,bill_total,transcript";
  const lines: string[] = [];
  for (const bill of bills) {
    const dt = new Date(bill.createdAt).toISOString();
    for (const item of bill.items) {
      lines.push(
        [
          escapeCsvCell(bill.id),
          escapeCsvCell(dt),
          escapeCsvCell(item.name),
          escapeCsvCell(item.quantity),
          escapeCsvCell(item.unit),
          escapeCsvCell(item.unitPrice),
          escapeCsvCell(item.lineTotal),
          escapeCsvCell(bill.total),
          escapeCsvCell(bill.transcript ?? ""),
        ].join(","),
      );
    }
  }
  return [header, ...lines].join("\n");
}
