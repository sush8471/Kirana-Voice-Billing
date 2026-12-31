// Hindi, Hinglish, Devanagari digit, and Indian fraction number parser.

const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
};

export function normalizeDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] ?? d);
}

const CARDINAL_WORDS: Record<string, number> = {
  // 1 - 10
  एक: 1, ek: 1,
  दो: 2, do: 2,
  तीन: 3, teen: 3,
  चार: 4, char: 4, chaar: 4,
  पाँच: 5, पांच: 5, paanch: 5, panch: 5,
  छह: 6, छः: 6, छे: 6, chheh: 6, cheh: 6, che: 6,
  सात: 7, saat: 7,
  आठ: 8, aath: 8,
  नौ: 9, nau: 9,
  दस: 10, das: 10,
  // 11 - 20
  ग्यारह: 11, gyarah: 11,
  बारह: 12, barah: 12,
  तेरह: 13, terah: 13,
  चौदह: 14, chaudah: 14,
  पंद्रह: 15, पन्द्रह: 15, pandrah: 15,
  सोलह: 16, solah: 16,
  सत्रह: 17, satrah: 17,
  अठारह: 18, atharah: 18,
  उन्नीस: 19, unnis: 19,
  बीस: 20, bees: 20,
  // Tens / common shop numbers
  पच्चीस: 25, pachis: 25, pachchis: 25,
  तीस: 30, tees: 30,
  चालीस: 40, chalis: 40,
  पचास: 50, pachas: 50,
  साठ: 60, saath: 60,
  सत्तर: 70, sattar: 70,
  अस्सी: 80, assi: 80,
  नब्बे: 90, nabbe: 90,
  // English numbers sometimes emitted by ASR
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  dozen: 12,
};

const MULTIPLIER_WORDS: Record<string, number> = {
  सौ: 100,
  sau: 100,
  हज़ार: 1000,
  हजार: 1000,
  hazaar: 1000,
  hazar: 1000,
};

const PAV_WORDS = new Set(["पाव", "पाओ", "पाऊ", "pav", "pao"]);
const AADHA_WORDS = new Set(["आधा", "आधी", "aadha", "aadhi", "adha", "adhi"]);
const PAUNE_WORDS = new Set(["पौने", "paune"]);
const SAVA_WORDS = new Set(["सवा", "sava", "sawa"]);
const DEDH_WORDS = new Set(["डेढ़", "डेढ", "dedh"]);
const DHAI_WORDS = new Set(["ढाई", "dhai"]);

export interface ParsedQuantity {
  value: number;
  consumedTokens: number;
}

function parseSimpleNumber(token: string): number | null {
  const norm = normalizeDigits(token).toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(norm)) {
    return Number(norm);
  }
  if (norm in CARDINAL_WORDS) {
    return CARDINAL_WORDS[norm];
  }
  return null;
}

/**
 * Attempts to parse a quantity starting at `tokens[startIndex]`.
 * Handles digits, Hindi/Hinglish words, fractions (pav, aadha, paune, sava, dedh, dhai),
 * and multipliers (sau, hazaar).
 */
export function parseQuantityAt(
  tokens: string[],
  startIndex: number,
): ParsedQuantity | null {
  if (startIndex >= tokens.length) return null;

  const t0 = normalizeDigits(tokens[startIndex]).toLowerCase();
  const t1 =
    startIndex + 1 < tokens.length
      ? normalizeDigits(tokens[startIndex + 1]).toLowerCase()
      : "";

  // 1. "ek pav" -> 0.25, "ek aadha" -> 0.5
  if ((t0 === "एक" || t0 === "ek" || t0 === "1") && PAV_WORDS.has(t1)) {
    return { value: 0.25, consumedTokens: 2 };
  }
  if (PAV_WORDS.has(t0)) {
    return { value: 0.25, consumedTokens: 1 };
  }

  // 2. "aadha" / "आधा" -> 0.5 (or "aadha sau" -> 50)
  if (AADHA_WORDS.has(t0)) {
    if (t1 in MULTIPLIER_WORDS) {
      return { value: 0.5 * MULTIPLIER_WORDS[t1], consumedTokens: 2 };
    }
    return { value: 0.5, consumedTokens: 1 };
  }

  // 3. "paune" / "पौने": alone = 0.75, before N = N - 0.25
  if (PAUNE_WORDS.has(t0)) {
    const nextNum = t1 ? parseSimpleNumber(t1) : null;
    if (nextNum !== null && nextNum >= 1) {
      const t2 =
        startIndex + 2 < tokens.length
          ? normalizeDigits(tokens[startIndex + 2]).toLowerCase()
          : "";
      if (t2 in MULTIPLIER_WORDS) {
        return {
          value: (nextNum - 0.25) * MULTIPLIER_WORDS[t2],
          consumedTokens: 3,
        };
      }
      return { value: nextNum - 0.25, consumedTokens: 2 };
    }
    return { value: 0.75, consumedTokens: 1 };
  }

  // 4. "sava" / "सवा": alone = 1.25, before N = N + 0.25
  if (SAVA_WORDS.has(t0)) {
    const nextNum = t1 ? parseSimpleNumber(t1) : null;
    if (nextNum !== null && nextNum >= 1) {
      const t2 =
        startIndex + 2 < tokens.length
          ? normalizeDigits(tokens[startIndex + 2]).toLowerCase()
          : "";
      if (t2 in MULTIPLIER_WORDS) {
        return {
          value: (nextNum + 0.25) * MULTIPLIER_WORDS[t2],
          consumedTokens: 3,
        };
      }
      return { value: nextNum + 0.25, consumedTokens: 2 };
    }
    return { value: 1.25, consumedTokens: 1 };
  }

  // 5. "dedh" / "डेढ़" -> 1.5 (or "dedh sau" -> 150)
  if (DEDH_WORDS.has(t0)) {
    if (t1 in MULTIPLIER_WORDS) {
      return { value: 1.5 * MULTIPLIER_WORDS[t1], consumedTokens: 2 };
    }
    return { value: 1.5, consumedTokens: 1 };
  }

  // 6. "dhai" / "ढाई" -> 2.5 (or "dhai sau" -> 250)
  if (DHAI_WORDS.has(t0)) {
    if (t1 in MULTIPLIER_WORDS) {
      return { value: 2.5 * MULTIPLIER_WORDS[t1], consumedTokens: 2 };
    }
    return { value: 2.5, consumedTokens: 1 };
  }

  // 7. Standalone "sau" -> 100
  if (t0 in MULTIPLIER_WORDS) {
    return { value: MULTIPLIER_WORDS[t0], consumedTokens: 1 };
  }

  // 8. Cardinal or digit (optionally followed by "sau"/"hazaar", or repeated stutter "एक एक" -> 1)
  const base = parseSimpleNumber(t0);
  if (base !== null) {
    if (t1 in MULTIPLIER_WORDS) {
      return { value: base * MULTIPLIER_WORDS[t1], consumedTokens: 2 };
    }
    // Handle ASR stutter like "एक एक किलो चीनी" (#93)
    const nextNum = t1 ? parseSimpleNumber(t1) : null;
    if (nextNum !== null && nextNum === base) {
      return { value: base, consumedTokens: 2 };
    }
    return { value: base, consumedTokens: 1 };
  }

  return null;
}
