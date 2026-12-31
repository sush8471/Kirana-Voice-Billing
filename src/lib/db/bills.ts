import { STORE_BILLS, txPromise } from "./indexedDb";
import type { Bill, BillItem } from "./schema";

export function createBillId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `bill_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function getAllBills(): Promise<Bill[]> {
  const list = await txPromise<Bill[]>(STORE_BILLS, "readonly", (s) => s.getAll());
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveBill(
  items: BillItem[],
  transcript?: string,
): Promise<Bill> {
  const total = Math.round(items.reduce((sum, i) => sum + i.lineTotal, 0) * 100) / 100;
  const bill: Bill = {
    id: createBillId(),
    createdAt: Date.now(),
    transcript: transcript?.trim() || undefined,
    items,
    total,
  };
  await txPromise(STORE_BILLS, "readwrite", (s) => s.put(bill));
  return bill;
}

export async function deleteBill(id: string): Promise<void> {
  await txPromise(STORE_BILLS, "readwrite", (s) => s.delete(id));
}

export async function restoreBill(bill: Bill): Promise<void> {
  await txPromise(STORE_BILLS, "readwrite", (s) => s.put(bill));
}
