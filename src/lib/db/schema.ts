export const UNITS = [
  "kilo",
  "gram",
  "litre",
  "ml",
  "packet",
  "piece",
  "dozen",
] as const;

export type Unit = (typeof UNITS)[number];

export interface Product {
  id: string;
  name: string;
  /** Aliases in both Devanagari and Latin scripts */
  aliases: string[];
  unit: Unit;
  /** Price in INR per 1 `unit` */
  price: number;
  updatedAt: number;
}

export interface BillItem {
  productId: string;
  name: string;
  quantity: number;
  unit: Unit;
  unitPrice: number;
  lineTotal: number;
}

export interface Bill {
  id: string;
  createdAt: number;
  transcript?: string;
  items: BillItem[];
  total: number;
}
