// Devanagari <-> Latin phonetic normalization for Indian kirana product matching.

const DEVA_CONSONANTS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n",
  च: "c", छ: "ch", ज: "j", झ: "jh", ञ: "n",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n",
  त: "t", थ: "th", द: "d", ध: "dh", न: "n",
  प: "p", फ: "f", ब: "b", भ: "bh", म: "m",
  य: "y", र: "r", ल: "l", व: "v",
  श: "s", ष: "s", स: "s", ह: "h",
  क़: "k", ख़: "kh", ग़: "g", ज़: "j", ड़: "r", ढ़: "rh", फ़: "f",
};

const DEVA_VOWELS: Record<string, string> = {
  अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u",
  ऋ: "ri", ए: "e", ऐ: "e", ओ: "o", औ: "o",
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u",
  "ृ": "ri", "े": "e", "ै": "e", "ो": "o", "ौ": "o",
  "ं": "n", "ँ": "n", "ः": "h", "्": "", "़": "",
};

/**
 * Transliterates Devanagari text to a basic Latin string and normalizes both
 * Devanagari and Latin into a phonetic consonant/vowel skeleton for fuzzy matching.
 */
export function toPhoneticKey(input: string): string {
  let out = "";
  const s = input.normalize("NFC").toLowerCase();

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch in DEVA_CONSONANTS) {
      out += DEVA_CONSONANTS[ch];
    } else if (ch in DEVA_VOWELS) {
      out += DEVA_VOWELS[ch];
    } else if (/[a-z0-9]/.test(ch)) {
      out += ch;
    } else if (ch === " " || ch === "-" || ch === "_") {
      out += " ";
    }
  }

  // Normalize common English/Hinglish spelling variations into a shared skeleton
  return out
    .replace(/ph/g, "f")
    .replace(/sh/g, "s")
    .replace(/chh/g, "c")
    .replace(/ch/g, "c")
    .replace(/ck/g, "k")
    .replace(/q/g, "k")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/aa/g, "a")
    // Collapse repeated characters (e.g. "parle" vs "parlle")
    .replace(/(.)\1+/g, "$1")
    // Strip internal vowels after first character to absorb ASR vowel drift
    // (e.g. "namak" vs "naamak", "dettol" vs "detail", "parle" vs "parli")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      if (word.length <= 2) return word;
      return word[0] + word.slice(1).replace(/[aeiou]/g, "");
    })
    .join(" ");
}
