"use client";

import { useId, useState, type FormEvent } from "react";
import { UNITS, type Unit } from "@/lib/db/schema";
import { BottomSheet } from "./BottomSheet";

export interface ProductFormValues {
  name: string;
  aliases: string[];
  unit: Unit;
  price: number;
}

interface ProductFormSheetProps {
  open: boolean;
  title: string;
  submitLabel: string;
  initial?: Partial<ProductFormValues>;
  onClose: () => void;
  onSubmit: (values: ProductFormValues) => void | Promise<void>;
}

const inputClass =
  "w-full h-12 px-3.5 text-base rounded-xl border border-line bg-paper text-ink placeholder:text-muted/60 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25";

export function ProductFormSheet({
  open,
  title,
  submitLabel,
  initial,
  onClose,
  onSubmit,
}: ProductFormSheetProps) {
  const idPrefix = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [aliasesText, setAliasesText] = useState((initial?.aliases ?? []).join(", "));
  const [unit, setUnit] = useState<Unit>(initial?.unit ?? "kilo");
  const [price, setPrice] = useState(
    initial?.price !== undefined ? String(initial.price) : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedPrice = Number(price);
    if (!name.trim()) {
      setError("Product name is required.");
      return;
    }
    if (price.trim() === "" || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setError("Enter a valid price (0 or more).");
      return;
    }

    const aliases = aliasesText
      .split(/[,;|]/)
      .map((a) => a.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      await onSubmit({
        name: name.trim(),
        aliases,
        unit,
        price: parsedPrice,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={title}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor={`${idPrefix}-name`}
            className="block text-sm font-semibold text-ink mb-1.5"
          >
            Product name
          </label>
          <input
            id={`${idPrefix}-name`}
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Cheeni"
            className={inputClass}
          />
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-aliases`}
            className="block text-sm font-semibold text-ink mb-1.5"
          >
            Aliases{" "}
            <span className="font-normal text-muted">
              (Hindi &amp; English, comma-separated)
            </span>
          </label>
          <input
            id={`${idPrefix}-aliases`}
            type="text"
            value={aliasesText}
            onChange={(e) => setAliasesText(e.target.value)}
            placeholder="e.g. चीनी, cheeni, sugar"
            className={inputClass}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor={`${idPrefix}-unit`}
              className="block text-sm font-semibold text-ink mb-1.5"
            >
              Unit
            </label>
            <select
              id={`${idPrefix}-unit`}
              value={unit}
              onChange={(e) => setUnit(e.target.value as Unit)}
              className={inputClass}
            >
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-price`}
              className="block text-sm font-semibold text-ink mb-1.5"
            >
              Price (₹ / {unit})
            </label>
            <input
              id={`${idPrefix}-price`}
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              required
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="46"
              className={inputClass}
            />
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="text-sm text-danger bg-danger-soft border border-danger/20 rounded-xl px-3 py-2.5"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={saving}
          className="w-full h-12 rounded-xl bg-brand text-white text-sm font-bold hover:bg-brand-dark active:scale-[0.99] transition disabled:opacity-50"
        >
          {saving ? "Saving…" : submitLabel}
        </button>
      </form>
    </BottomSheet>
  );
}
