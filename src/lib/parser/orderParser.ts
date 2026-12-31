import type { Product, Unit } from "@/lib/db/schema";
import { matchProduct, type ProductCandidate } from "./fuzzy";
import { normalizeDigits, parseQuantityAt } from "./numbers";
import {
  convertQuantityToProductUnit,
  parseUnit,
  splitJoinedUnitToken,
} from "./units";

export type ParsedAction =
  | {
      type: "add";
      rawClause: string;
      quantity: number;
      spokenUnit: Unit | null;
      productQuery: string;
      product: Product;
      effectiveQuantity: number;
    }
  | {
      type: "ambiguous";
      rawClause: string;
      quantity: number;
      spokenUnit: Unit | null;
      productQuery: string;
      candidates: ProductCandidate[];
    }
  | {
      type: "remove";
      rawClause: string;
      productQuery: string;
      product?: Product;
      candidates: ProductCandidate[];
      removeQuantity?: number;
    }
  | {
      type: "update_qty";
      rawClause: string;
      productQuery: string;
      quantity: number;
      spokenUnit: Unit | null;
      product?: Product;
      candidates: ProductCandidate[];
    }
  | {
      type: "increment_last";
      rawClause: string;
      amount: number;
    }
  | {
      type: "unmatched";
      rawClause: string;
      quantity: number;
      spokenUnit: Unit | null;
      productQuery: string;
    };

const FILLER_WORDS = new Set([
  "देना",
  "dena",
  "दीजिए",
  "dijiye",
  "का",
  "की",
  "के",
  "ka",
  "ki",
  "ke",
  "और",
  "aur",
  "भी",
  "bhi",
  "कर",
  "kar",
  "मिलेंगी",
  "मिलेगी",
  "मिल",
  "गई",
  "बोला",
  "टाइप",
  "करें",
  "type",
]);

const REMOVE_TRIGGERS = [
  "हटा दो",
  "हटा लो",
  "हटाओ",
  "hata do",
  "hata lo",
  "hatao",
  "कैंसिल करो",
  "कैंसिल",
  "cancel karo",
  "cancel",
  "नहीं चाहिए",
  "nahi chahiye",
];

const UPDATE_QTY_TRIGGERS = ["कर दो", "kar do", "kardo"];

function tokenizeClause(clause: string): string[] {
  const cleaned = normalizeDigits(clause)
    .replace(/[।,.!?;:()\[\]{}"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return [];
  const rawTokens = cleaned.split(" ");
  const out: string[] = [];
  for (const tok of rawTokens) {
    out.push(...splitJoinedUnitToken(tok));
  }
  return out;
}

/**
 * Splits a full transcript into item/command clauses while preserving "ek aur"
 * and splitting on punctuation or conjunctions ("aur", "और").
 */
export function splitTranscriptClauses(transcript: string): string[] {
  // Protect "ek aur" / "एक और" from being split on "aur"/"और"
  const protectedText = transcript
    .replace(/\b(एक|ek)\s+(और|aur)\b/gi, "$1__AUR__$2")
    .replace(/[।,.;!\n]+/g, "|")
    .replace(/\s+(?:और|aur|तथा|plus)\s+/gi, "|");

  return protectedText
    .split("|")
    .map((c) => c.replace(/__AUR__/g, " ").trim())
    .filter(Boolean);
}

function stripTrailingFillers(tokens: string[]): string[] {
  const res = [...tokens];
  while (res.length > 0 && FILLER_WORDS.has(res[res.length - 1].toLowerCase())) {
    res.pop();
  }
  while (res.length > 0 && FILLER_WORDS.has(res[0].toLowerCase())) {
    res.shift();
  }
  return res;
}

/**
 * Removes price expressions (e.g. "50 रुपये का", "10 rs") so prices are never
 * taken from speech or confused with quantities.
 */
function stripSpokenPrices(clause: string): string {
  return normalizeDigits(clause).replace(
    /\b\d+(?:\.\d+)?\s*(?:रुपये|रुपए|rupees|rupee|rs\.?|₹)\s*(?:का|की|के|ka|wala|wali)?/gi,
    " ",
  );
}

export function parseOrderTranscript(
  transcript: string,
  products: Product[],
): ParsedAction[] {
  const clauses = splitTranscriptClauses(stripSpokenPrices(transcript));
  const actions: ParsedAction[] = [];

  for (const rawClause of clauses) {
    const lower = rawClause.toLowerCase().trim();

    // 1. "ek aur" / "एक और"
    if (/^(?:एक|ek)\s+(?:और|aur)(?:\s+.*)?$/i.test(lower)) {
      actions.push({ type: "increment_last", rawClause, amount: 1 });
      continue;
    }

    // 2. Remove intent: "cheeni hata do", "Maggi cancel karo", "तीन पैकेट नमक एक हटा दो"
    const removeTrigger = REMOVE_TRIGGERS.find((t) => lower.includes(t));
    if (removeTrigger) {
      const idx = lower.indexOf(removeTrigger);
      const before = rawClause.slice(0, idx).trim();
      const tokens = stripTrailingFillers(tokenizeClause(before));

      let removeQty: number | undefined;
      let queryTokens = tokens;
      if (tokens.length > 0) {
        const lastQty = parseQuantityAt(tokens, tokens.length - 1);
        if (lastQty && tokens.length > 1) {
          removeQty = lastQty.value;
          queryTokens = tokens.slice(0, tokens.length - 1);
        }
      }
      const productQuery = queryTokens.join(" ").trim();
      const match = matchProduct(productQuery, products);
      actions.push({
        type: "remove",
        rawClause,
        productQuery,
        product: match.status === "matched" ? match.best?.product : undefined,
        candidates: match.candidates,
        removeQuantity: removeQty,
      });
      continue;
    }

    // 3. Update quantity intent: "चावल दो किलो कर दो"
    const updateTrigger = UPDATE_QTY_TRIGGERS.find((t) => lower.endsWith(t));
    if (updateTrigger) {
      const before = rawClause
        .slice(0, lower.lastIndexOf(updateTrigger))
        .trim();
      const tokens = stripTrailingFillers(tokenizeClause(before));
      let qtyIdx = -1;
      let qtyVal = 1;
      let consumed = 0;

      for (let i = 0; i < tokens.length; i++) {
        const q = parseQuantityAt(tokens, i);
        if (q) {
          qtyIdx = i;
          qtyVal = q.value;
          consumed = q.consumedTokens;
          break;
        }
      }

      if (qtyIdx >= 0) {
        const afterQty = tokens.slice(qtyIdx + consumed);
        const unit = afterQty.length > 0 ? parseUnit(afterQty[0]) : null;
        const productQuery = tokens.slice(0, qtyIdx).join(" ").trim();
        const match = matchProduct(productQuery, products);
        actions.push({
          type: "update_qty",
          rawClause,
          productQuery,
          quantity: qtyVal,
          spokenUnit: unit,
          product: match.status === "matched" ? match.best?.product : undefined,
          candidates: match.candidates,
        });
        continue;
      }
    }

    // 4. Standard ADD item(s): scan tokens for [qty] [unit] [product...]
    // Also handles clauses without comma between items, e.g. "5 पैकेट मैगी 1 लीटर दूध"
    const tokens = stripTrailingFillers(tokenizeClause(rawClause));
    if (tokens.length === 0) continue;

    let i = 0;
    while (i < tokens.length) {
      const q = parseQuantityAt(tokens, i);
      const quantity = q ? q.value : 1;
      i += q ? q.consumedTokens : 0;

      let spokenUnit: Unit | null = null;
      if (i < tokens.length) {
        const u = parseUnit(tokens[i]);
        if (u) {
          spokenUnit = u;
          i++;
        }
      }

      // Collect product tokens until next quantity token (if another item starts inline)
      const prodTokens: string[] = [];
      while (i < tokens.length) {
        if (prodTokens.length > 0 && parseQuantityAt(tokens, i) !== null) {
          break;
        }
        if (!FILLER_WORDS.has(tokens[i].toLowerCase())) {
          prodTokens.push(tokens[i]);
        }
        i++;
      }

      const productQuery = prodTokens.join(" ").trim();
      if (!productQuery) continue;

      const match = matchProduct(productQuery, products);
      if (match.status === "matched" && match.best) {
        const converted = convertQuantityToProductUnit(
          quantity,
          spokenUnit,
          match.best.product.unit,
        );
        // If units are incompatible (e.g. "kilo" spoken for a "packet" product), ask user via ambiguous
        if (converted === null) {
          actions.push({
            type: "ambiguous",
            rawClause,
            quantity,
            spokenUnit,
            productQuery,
            candidates: match.candidates,
          });
        } else {
          actions.push({
            type: "add",
            rawClause,
            quantity,
            spokenUnit,
            productQuery,
            product: match.best.product,
            effectiveQuantity: converted,
          });
        }
      } else if (match.status === "ambiguous") {
        actions.push({
          type: "ambiguous",
          rawClause,
          quantity,
          spokenUnit,
          productQuery,
          candidates: match.candidates,
        });
      } else {
        actions.push({
          type: "unmatched",
          rawClause,
          quantity,
          spokenUnit,
          productQuery,
        });
      }
    }
  }

  return actions;
}
