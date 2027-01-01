import { openDatabase, STORE_PRODUCTS, txPromise } from "./indexedDb";
import type { Product, Unit } from "./schema";

export const SAMPLE_PRODUCTS: Omit<Product, "id" | "updatedAt">[] = [
  { name: "Cheeni", aliases: ["चीनी", "cheeni", "sugar", "chini", "शक्कर"], unit: "kilo", price: 46 },
  { name: "Aata", aliases: ["आटा", "aata", "atta", "gehu aata"], unit: "kilo", price: 42 },
  { name: "Chawal", aliases: ["चावल", "chawal", "rice"], unit: "kilo", price: 65 },
  { name: "Basmati Chawal", aliases: ["बासमती चावल", "basmati", "basmati rice"], unit: "kilo", price: 110 },
  { name: "Toor Dal", aliases: ["तूर दाल", "toor dal", "arhar dal", "दाल", "daal"], unit: "kilo", price: 150 },
  { name: "Moong Dal", aliases: ["मूंग दाल", "moong dal", "mung dal"], unit: "kilo", price: 130 },
  { name: "Sarso Tel", aliases: ["सरसों का तेल", "सरसों तेल", "sarso tel", "mustard oil", "तेल", "tel"], unit: "litre", price: 160 },
  { name: "Refined Oil", aliases: ["रिफाइंड ऑयल", "रिफाइंड", "refined oil", "fortune oil"], unit: "litre", price: 145 },
  { name: "Doodh", aliases: ["दूध", "doodh", "milk"], unit: "litre", price: 64 },
  { name: "Parle-G", aliases: ["पार्ले जी", "पार्ले-जी", "पाटली जी", "बार लीजी", "बादली जी", "पार लेजी", "parle g", "parle-g", "parligy", "parliamy"], unit: "packet", price: 10 },
  { name: "Maggi", aliases: ["मैगी", "maggi", "maggie", "महंगी"], unit: "packet", price: 14 },
  { name: "Namak", aliases: ["नमक", "नामक", "namak", "tata namak", "टाटा नमक"], unit: "packet", price: 28 },
  { name: "Chai Patti", aliases: ["चाय पत्ती", "चायपत्ती", "चायवती", "chai patti", "tea", "brooke bond"], unit: "gram", price: 0.45 },
  { name: "Saboon", aliases: ["साबुन", "saboon", "soap", "dettol", "डटॉल साबुन"], unit: "piece", price: 35 },
  { name: "Colgate", aliases: ["कोलगेट", "कोल गेट", "colgate", "toothpaste"], unit: "piece", price: 65 },
  { name: "Bread", aliases: ["ब्रेड", "bread"], unit: "packet", price: 45 },
  { name: "Amul Butter", aliases: ["अमूल बटर", "अमूल butter", "butter", "मक्खन"], unit: "packet", price: 58 },
  { name: "Paneer", aliases: ["पनीर", "paneer"], unit: "kilo", price: 380 },
  { name: "Aalu", aliases: ["आलू", "aalu", "aloo", "potato"], unit: "kilo", price: 30 },
  { name: "Pyaaz", aliases: ["प्याज", "प्याज़", "प्यास", "pyaaz", "pyaz", "onion"], unit: "kilo", price: 40 },
  { name: "Anda", aliases: ["अंडा", "अंडे", "anda", "ande", "egg"], unit: "piece", price: 7 },
  { name: "Kela", aliases: ["केला", "केले", "किला", "kela", "banana"], unit: "dozen", price: 60 },
];

export function createProductId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `prod_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function getAllProducts(): Promise<Product[]> {
  const list = await txPromise<Product[]>(STORE_PRODUCTS, "readonly", (s) => s.getAll());
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export async function upsertProduct(
  input: Omit<Product, "id" | "updatedAt"> & { id?: string },
): Promise<Product> {
  const product: Product = {
    id: input.id ?? createProductId(),
    name: input.name.trim(),
    aliases: Array.from(
      new Set(input.aliases.map((a) => a.trim()).filter(Boolean)),
    ),
    unit: input.unit as Unit,
    price: Number(input.price),
    updatedAt: Date.now(),
  };
  await txPromise(STORE_PRODUCTS, "readwrite", (s) => s.put(product));
  return product;
}

export async function deleteProduct(id: string): Promise<void> {
  await txPromise(STORE_PRODUCTS, "readwrite", (s) => s.delete(id));
}

export async function bulkImportProducts(
  items: Omit<Product, "id" | "updatedAt">[],
): Promise<number> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PRODUCTS, "readwrite");
    const store = tx.objectStore(STORE_PRODUCTS);
    let count = 0;
    for (const item of items) {
      const product: Product = {
        id: createProductId(),
        name: item.name.trim(),
        aliases: Array.from(
          new Set(item.aliases.map((a) => a.trim()).filter(Boolean)),
        ),
        unit: item.unit,
        price: Number(item.price),
        updatedAt: Date.now(),
      };
      store.put(product);
      count++;
    }
    tx.oncomplete = () => resolve(count);
    tx.onerror = () => reject(tx.error ?? new Error("Bulk import failed"));
  });
}

let seedPromise: Promise<boolean> | null = null;

export function seedSampleProductsIfEmpty(): Promise<boolean> {
  if (!seedPromise) {
    seedPromise = (async () => {
      const existing = await getAllProducts();
      if (existing.length > 0) return false;
      await bulkImportProducts(SAMPLE_PRODUCTS);
      return true;
    })().catch((err: unknown) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

export async function clearProducts(): Promise<void> {
  await txPromise(STORE_PRODUCTS, "readwrite", (s) => s.clear());
}

export async function restoreProducts(products: Product[]): Promise<void> {
  if (products.length === 0) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PRODUCTS, "readwrite");
    const store = tx.objectStore(STORE_PRODUCTS);
    for (const p of products) store.put(p);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Restore failed"));
    tx.onabort = () => reject(tx.error ?? new Error("Restore aborted"));
  });
}
