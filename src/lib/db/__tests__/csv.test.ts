import { describe, expect, it } from "vitest";
import { exportBillsCsv, exportProductsCsv, parseProductsCsv } from "@/lib/db/csv";
import type { Bill, Product } from "@/lib/db/schema";

describe("CSV import/export", () => {
  it("parses valid product CSV and reports invalid rows", () => {
    const csv = [
      "name,aliases,unit,price",
      "Cheeni,चीनी; cheeni; sugar,kilo,46",
      "Parle-G,पार्ले जी; parle g,packet,10",
      "BadUnit,test,bucket,20",
      ",missing name,piece,5",
    ].join("\n");

    const res = parseProductsCsv(csv);
    expect(res.products).toHaveLength(2);
    expect(res.products[0]).toEqual({
      name: "Cheeni",
      aliases: ["चीनी", "cheeni", "sugar"],
      unit: "kilo",
      price: 46,
    });
    expect(res.errors).toHaveLength(2);
  });

  it("exports products and bills to valid CSV", () => {
    const products: Product[] = [
      { id: "1", name: "Cheeni", aliases: ["चीनी", "cheeni"], unit: "kilo", price: 46, updatedAt: 0 },
    ];
    const pCsv = exportProductsCsv(products);
    expect(pCsv).toContain("name,aliases,unit,price");
    expect(pCsv).toContain("Cheeni");

    const bills: Bill[] = [
      {
        id: "b1",
        createdAt: 1700000000000,
        transcript: "do kilo cheeni",
        items: [
          { productId: "1", name: "Cheeni", quantity: 2, unit: "kilo", unitPrice: 46, lineTotal: 92 },
        ],
        total: 92,
      },
    ];
    const bCsv = exportBillsCsv(bills);
    expect(bCsv).toContain("bill_id,date_time,item_name");
    expect(bCsv).toContain("do kilo cheeni");
  });
});
