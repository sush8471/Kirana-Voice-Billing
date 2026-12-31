import type { Product } from "@/lib/db/schema";
import { toPhoneticKey } from "./phonetic";

export interface ProductCandidate {
  product: Product;
  score: number;
  matchedAlias: string;
}

export interface MatchResult {
  status: "matched" | "ambiguous" | "unmatched";
  best?: ProductCandidate;
  candidates: ProductCandidate[];
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return 1 - levenshtein(a, b) / maxLen;
}

function normalizeRaw(s: string): string {
  return s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function scoreProductMatch(
  query: string,
  product: Product,
): ProductCandidate {
  const rawQuery = normalizeRaw(query);
  const phonQuery = toPhoneticKey(rawQuery);
  const phonQueryCompact = phonQuery.replace(/\s+/g, "");

  const terms = [product.name, ...product.aliases];
  let bestScore = 0;
  let bestAlias = product.name;

  for (const term of terms) {
    const rawTerm = normalizeRaw(term);
    if (!rawTerm) continue;

    if (rawQuery === rawTerm) {
      return { product, score: 1, matchedAlias: term };
    }

    const phonTerm = toPhoneticKey(rawTerm);
    const phonTermCompact = phonTerm.replace(/\s+/g, "");

    let s = 0;
    if (phonQuery && phonQuery === phonTerm) {
      s = 0.96;
    } else if (phonQueryCompact && phonQueryCompact === phonTermCompact) {
      s = 0.94;
    } else {
      const rawSim = similarity(rawQuery, rawTerm);
      const phonSim = Math.max(
        similarity(phonQuery, phonTerm),
        similarity(phonQueryCompact, phonTermCompact),
      );
      s = Math.max(rawSim, phonSim * 0.95);
    }

    if (s > bestScore) {
      bestScore = s;
      bestAlias = term;
    }
  }

  return { product, score: bestScore, matchedAlias: bestAlias };
}

/**
 * Matches a spoken product phrase against the catalog.
 * Never guesses when uncertain or when multiple variants/sizes score closely.
 */
export function matchProduct(query: string, products: Product[]): MatchResult {
  const cleaned = normalizeRaw(query);
  if (!cleaned || products.length === 0) {
    return { status: "unmatched", candidates: [] };
  }

  const scored = products
    .map((p) => scoreProductMatch(cleaned, p))
    .sort((a, b) => b.score - a.score);

  const top = scored[0];
  if (!top || top.score < 0.52) {
    return { status: "unmatched", candidates: [] };
  }

  // Gather close contenders for disambiguation
  const close = scored.filter(
    (c) => c.score >= 0.52 && top.score - c.score <= 0.12,
  );

  // If top score is high (>= 0.80) AND clearly ahead of 2nd place, accept directly
  if (top.score >= 0.8 && close.length === 1) {
    return { status: "matched", best: top, candidates: [top] };
  }

  // Otherwise ask the user (disambiguation)
  return {
    status: "ambiguous",
    best: top,
    candidates: close.slice(0, 4),
  };
}
