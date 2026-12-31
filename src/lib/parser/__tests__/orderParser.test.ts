import { describe, expect, it } from "vitest";
import { SAMPLE_PRODUCTS } from "@/lib/db/products";
import type { Product } from "@/lib/db/schema";
import { parseOrderTranscript } from "../orderParser";

const CATALOG: Product[] = SAMPLE_PRODUCTS.map((p, idx) => ({
  ...p,
  id: `p_${idx + 1}`,
  updatedAt: 0,
}));

// Add extra products tested in the 93 real runs
const EXTRA_CATALOG: Product[] = [
  ...CATALOG,
  {
    id: "extra_mirch",
    name: "Hari Mirch",
    aliases: ["हरी मिर्च", "hari mirch", "mirch"],
    unit: "kilo",
    price: 80,
    updatedAt: 0,
  },
  {
    id: "extra_jeera",
    name: "Jeera",
    aliases: ["जीरा", "jeera"],
    unit: "kilo",
    price: 420,
    updatedAt: 0,
  },
  {
    id: "extra_haldi",
    name: "Haldi",
    aliases: ["हल्दी", "haldi"],
    unit: "kilo",
    price: 260,
    updatedAt: 0,
  },
  {
    id: "extra_gehu",
    name: "Gehu",
    aliases: ["गेहूँ", "गेहूं", "gehu"],
    unit: "kilo",
    price: 34,
    updatedAt: 0,
  },
];

describe("orderParser — real tinyasr transcripts", () => {
  it("parses Hinglish + Devanagari multi-item orders (#13, #22, #31)", () => {
    const r1 = parseOrderTranscript("2 किलो चीनी एक पार्ले जी.", EXTRA_CATALOG);
    expect(r1).toHaveLength(2);
    expect(r1[0]).toMatchObject({ type: "add", quantity: 2, product: { name: "Cheeni" } });
    expect(r1[1]).toMatchObject({ type: "add", quantity: 1, product: { name: "Parle-G" } });

    // Joined unit+product "किलोचीनी" and phonetic drift "चायवती" (#31)
    const r2 = parseOrderTranscript("एक चायवती, एक किलोचीनी, एक दूध.", EXTRA_CATALOG);
    expect(r2).toHaveLength(3);
    expect(r2[0]).toMatchObject({ type: "add", quantity: 1, product: { name: "Chai Patti" } });
    expect(r2[1]).toMatchObject({ type: "add", quantity: 1, product: { name: "Cheeni" } });
    expect(r2[2]).toMatchObject({ type: "add", quantity: 1, product: { name: "Doodh" } });

    // No comma between items + Devanagari number word (#13)
    const r3 = parseOrderTranscript("पाँच पैकेट मैगी 1 लीटर दूध.", EXTRA_CATALOG);
    expect(r3).toHaveLength(2);
    expect(r3[0]).toMatchObject({ type: "add", quantity: 5, product: { name: "Maggi" } });
    expect(r3[1]).toMatchObject({ type: "add", quantity: 1, product: { name: "Doodh" } });
  });

  it("handles phonetic drifts from real runs (प्यास->Pyaaz, नामक->Namak, पाटली जी->Parle-G)", () => {
    const r1 = parseOrderTranscript("तीन किलो आलू, 2 किलो प्यास.", EXTRA_CATALOG);
    expect(r1[0]).toMatchObject({ type: "add", quantity: 3, product: { name: "Aalu" } });
    expect(r1[1]).toMatchObject({ type: "add", quantity: 2, product: { name: "Pyaaz" } });

    const r2 = parseOrderTranscript("एक पाटली जी", EXTRA_CATALOG);
    expect(r2[0]).toMatchObject({ type: "add", quantity: 1, product: { name: "Parle-G" } });
  });

  it("parses Indian fractions (pav, aadha, paune, sava, dedh, dhai)", () => {
    const pav = parseOrderTranscript("एक पाओ हरी मिर्च.", EXTRA_CATALOG);
    expect(pav[0]).toMatchObject({ type: "add", quantity: 0.25, product: { name: "Hari Mirch" } });

    const aadha = parseOrderTranscript("आधा लीटर दूध.", EXTRA_CATALOG);
    expect(aadha[0]).toMatchObject({ type: "add", quantity: 0.5, product: { name: "Doodh" } });

    const pauneDo = parseOrderTranscript("पौने दो किलो आटा.", EXTRA_CATALOG);
    expect(pauneDo[0]).toMatchObject({ type: "add", quantity: 1.75, product: { name: "Aata" } });

    const savaDo = parseOrderTranscript("सवा दो लीटर सरसों का तेल.", EXTRA_CATALOG);
    expect(savaDo[0]).toMatchObject({ type: "add", quantity: 2.25, product: { name: "Sarso Tel" } });

    const dedh = parseOrderTranscript("डेढ़ किलो आटा", EXTRA_CATALOG);
    expect(dedh[0]).toMatchObject({ type: "add", quantity: 1.5, product: { name: "Aata" } });

    const dhaiSau = parseOrderTranscript("ढाई सौ ग्राम चायपत्ती.", EXTRA_CATALOG);
    expect(dhaiSau[0]).toMatchObject({
      type: "add",
      quantity: 250,
      effectiveQuantity: 250,
      product: { name: "Chai Patti" },
    });
  });

  it("converts compatible units (gram->kilo, ml->litre, dozen->piece)", () => {
    const spices = parseOrderTranscript("200 ग्राम जीरा और 100 ग्राम हल्दी.", EXTRA_CATALOG);
    expect(spices[0]).toMatchObject({
      type: "add",
      quantity: 200,
      effectiveQuantity: 0.2,
      product: { name: "Jeera" },
    });
    expect(spices[1]).toMatchObject({
      type: "add",
      quantity: 100,
      effectiveQuantity: 0.1,
      product: { name: "Haldi" },
    });

    const oil = parseOrderTranscript("500 ml सरसों का तेल.", EXTRA_CATALOG);
    expect(oil[0]).toMatchObject({
      type: "add",
      quantity: 500,
      effectiveQuantity: 0.5,
      product: { name: "Sarso Tel" },
    });

    const eggs = parseOrderTranscript("दो डसन अंडे", EXTRA_CATALOG);
    expect(eggs[0]).toMatchObject({
      type: "add",
      quantity: 2,
      effectiveQuantity: 24,
      product: { name: "Anda" },
    });
  });

  it("parses corrections (hata do, cancel karo, kar do, ek aur)", () => {
    const rem = parseOrderTranscript("दो किलो चीनी, एक आटा, चीनी हटा दो", EXTRA_CATALOG);
    expect(rem[2]).toMatchObject({ type: "remove", product: { name: "Cheeni" } });

    const cancel = parseOrderTranscript("दो Maggi, Maggi कैंसिल करो", EXTRA_CATALOG);
    expect(cancel[1]).toMatchObject({ type: "remove", product: { name: "Maggi" } });

    const inc = parseOrderTranscript("एक पार्ले जी, एक और", EXTRA_CATALOG);
    expect(inc[1]).toMatchObject({ type: "increment_last", amount: 1 });

    const upd = parseOrderTranscript("चावल दो किलो कर दो", EXTRA_CATALOG);
    expect(upd[0]).toMatchObject({
      type: "update_qty",
      quantity: 2,
      spokenUnit: "kilo",
    });
  });

  it("never guesses on ambiguous variants and never takes prices from speech", () => {
    // Two rice products (Chawal, Basmati Chawal) -> ambiguous if query could match both or uncertain
    const twoSizes: Product[] = [
      { id: "1", name: "Maggi Small", aliases: ["मैगी छोटा"], unit: "packet", price: 10, updatedAt: 0 },
      { id: "2", name: "Maggi Big", aliases: ["मैगी बड़ा"], unit: "packet", price: 28, updatedAt: 0 },
    ];
    const amb = parseOrderTranscript("दो मैगी", twoSizes);
    expect(amb[0].type).toBe("ambiguous");

    // Spoken price "50 रुपये" is stripped and never used as quantity or price
    const withPrice = parseOrderTranscript("50 रुपये का दो किलो चीनी", EXTRA_CATALOG);
    expect(withPrice[0]).toMatchObject({
      type: "add",
      quantity: 2,
      product: { name: "Cheeni", price: 46 },
    });
  });
});
