import type { Unit } from "@/lib/db/schema";

const UNIT_ALIASES: Record<string, Unit> = {
  // kilo
  kilo: "kilo",
  kg: "kilo",
  kgs: "kilo",
  kilogram: "kilo",
  kilograms: "kilo",
  किलो: "kilo",
  किलोग्राम: "kilo",
  केजी: "kilo",

  // gram
  gram: "gram",
  grams: "gram",
  gm: "gram",
  gms: "gram",
  g: "gram",
  ग्राम: "gram",
  गराम: "gram",

  // litre
  litre: "litre",
  litres: "litre",
  liter: "litre",
  liters: "litre",
  ltr: "litre",
  l: "litre",
  लीटर: "litre",
  लिटर: "litre",

  // ml
  ml: "ml",
  millilitre: "ml",
  milliliter: "ml",
  एमएल: "ml",
  मिली: "ml",
  मिलीलीटर: "ml",

  // packet
  packet: "packet",
  packets: "packet",
  pkt: "packet",
  pack: "packet",
  pouch: "packet",
  पैकेट: "packet",
  पैक: "packet",
  पाउच: "packet",

  // piece
  piece: "piece",
  pieces: "piece",
  pc: "piece",
  pcs: "piece",
  पीस: "piece",
  नग: "piece",

  // dozen
  dozen: "dozen",
  doz: "dozen",
  दर्जन: "dozen",
  डज़न: "dozen",
  डजन: "dozen",
  डसन: "dozen",
  दर्शन: "dozen",
};

const JOINED_PREFIXES = [
  "किलोग्राम",
  "किलो",
  "ग्राम",
  "लीटर",
  "पैकेट",
  "दर्जन",
  "kilo",
  "gram",
  "litre",
  "packet",
];

export function parseUnit(token: string): Unit | null {
  const norm = token.trim().toLowerCase();
  return UNIT_ALIASES[norm] ?? null;
}

/**
 * Splits joined unit+product tokens observed in real ASR output,
 * e.g. "किलोचीनी" -> ["किलो", "चीनी"].
 */
export function splitJoinedUnitToken(token: string): string[] {
  const lower = token.toLowerCase();
  if (lower in UNIT_ALIASES) return [token];
  for (const prefix of JOINED_PREFIXES) {
    if (lower.startsWith(prefix) && lower.length > prefix.length + 1) {
      return [token.slice(0, prefix.length), token.slice(prefix.length)];
    }
  }
  return [token];
}

/**
 * Converts quantity from `spokenUnit` to `productUnit` when compatible.
 * Returns null if units are incompatible (e.g. kilo vs packet).
 */
export function convertQuantityToProductUnit(
  quantity: number,
  spokenUnit: Unit | null,
  productUnit: Unit,
): number | null {
  if (!spokenUnit || spokenUnit === productUnit) return quantity;

  if (spokenUnit === "gram" && productUnit === "kilo") {
    return Math.round((quantity / 1000) * 10000) / 10000;
  }
  if (spokenUnit === "kilo" && productUnit === "gram") {
    return Math.round(quantity * 1000 * 10000) / 10000;
  }
  if (spokenUnit === "ml" && productUnit === "litre") {
    return Math.round((quantity / 1000) * 10000) / 10000;
  }
  if (spokenUnit === "litre" && productUnit === "ml") {
    return Math.round(quantity * 1000 * 10000) / 10000;
  }
  if (spokenUnit === "dozen" && productUnit === "piece") {
    return quantity * 12;
  }
  if (spokenUnit === "piece" && productUnit === "dozen") {
    return Math.round((quantity / 12) * 10000) / 10000;
  }

  return null;
}
