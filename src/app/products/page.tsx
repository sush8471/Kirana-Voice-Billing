"use client";

import React, { useCallback, useEffect, useState } from "react";
import { exportProductsCsv, parseProductsCsv } from "@/lib/db/csv";
import {
  bulkImportProducts,
  clearProducts,
  deleteProduct,
  getAllProducts,
  restoreProducts,
  seedSampleProductsIfEmpty,
  upsertProduct,
} from "@/lib/db/products";
import type { Product } from "@/lib/db/schema";
import { BottomSheet } from "@/components/BottomSheet";
import {
  AlertIcon,
  DownloadIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/Icons";
import { ProductFormSheet } from "@/components/ProductFormSheet";
import { Toast } from "@/components/Toast";

interface ToastState {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);

  const [showCsvImport, setShowCsvImport] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [csvErrors, setCsvErrors] = useState<string[]>([]);

  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [clearing, setClearing] = useState(false);

  const showToast = useCallback(
    (message: string, actionLabel?: string, onAction?: () => void) => {
      setToast({ id: Date.now(), message, actionLabel, onAction });
    },
    [],
  );

  const loadProducts = useCallback(async () => {
    try {
      await seedSampleProductsIfEmpty();
      const list = await getAllProducts();
      setProducts(list);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load products");
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await seedSampleProductsIfEmpty();
        const list = await getAllProducts();
        if (active) setProducts(list);
      } catch (err: unknown) {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load products");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const startEdit = (p: Product) => {
    setEditing(p);
    setFormOpen(true);
  };

  const handleDelete = async (p: Product) => {
    setError(null);
    await deleteProduct(p.id);
    setProducts((prev) => prev.filter((x) => x.id !== p.id));
    showToast(`Deleted “${p.name}”`, "Undo", async () => {
      await upsertProduct({
        id: p.id,
        name: p.name,
        aliases: p.aliases,
        unit: p.unit,
        price: p.price,
      });
      await loadProducts();
    });
  };

  const handleCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setCsvErrors([]);
  };

  const handleImportCsv = async () => {
    setError(null);
    const result = parseProductsCsv(csvText);
    setCsvErrors(result.errors);
    if (result.products.length === 0) {
      setError("No valid products found in CSV.");
      return;
    }
    const count = await bulkImportProducts(result.products);
    setCsvText("");
    setShowCsvImport(false);
    await loadProducts();
    showToast(`Imported ${count} products`);
  };

  const handleClearAll = async () => {
    if (products.length === 0) return;
    setError(null);
    setClearing(true);
    try {
      const previous = products;
      await clearProducts();
      setProducts([]);
      setShowClearConfirm(false);
      showToast(`Removed all ${previous.length} products`, "Undo", async () => {
        await restoreProducts(previous);
        await loadProducts();
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to remove products");
    } finally {
      setClearing(false);
    }
  };

  const handleExportCsv = () => {
    const csv = exportProductsCsv(products);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kirana-products-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const query = search.trim().toLowerCase();
  const filtered = query
    ? products.filter(
        (p) =>
          p.name.toLowerCase().includes(query) ||
          p.aliases.some((a) => a.toLowerCase().includes(query)),
      )
    : products;

  return (
    <>
      <main className="max-w-2xl mx-auto px-4 pt-4 pb-24 md:pb-8 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-ink">
              Products{" "}
              <span className="text-base font-semibold text-muted">
                ({products.length})
              </span>
            </h1>
            <p className="text-sm text-muted mt-0.5">
              Hindi &amp; English aliases improve voice matching. Tap a row to edit.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            className="shrink-0 min-h-11 px-4 rounded-xl bg-brand text-white text-sm font-bold inline-flex items-center gap-1.5 hover:bg-brand-dark active:scale-[0.98] transition"
          >
            <PlusIcon className="w-4 h-4" />
            Add
          </button>
        </div>

        <div className="relative">
          <SearchIcon className="w-5 h-5 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search product or alias"
            className="w-full h-12 pl-10 pr-3 text-base rounded-xl border border-line bg-card text-ink placeholder:text-muted/60 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25"
          />
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setShowCsvImport(true)}
            className="flex-1 min-h-11 px-3 rounded-xl border border-line bg-card text-sm font-semibold text-ink inline-flex items-center justify-center gap-1.5 hover:bg-paper transition"
          >
            <UploadIcon className="w-4 h-4" />
            Import CSV
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={products.length === 0}
            className="flex-1 min-h-11 px-3 rounded-xl border border-line bg-card text-sm font-semibold text-ink inline-flex items-center justify-center gap-1.5 hover:bg-paper disabled:opacity-40 transition"
          >
            <DownloadIcon className="w-4 h-4" />
            Export CSV
          </button>
        </div>

        {products.length > 0 && (
          <button
            type="button"
            onClick={() => setShowClearConfirm(true)}
            className="w-full min-h-11 px-3 rounded-xl border border-danger/20 bg-danger-soft/50 text-sm font-semibold text-danger inline-flex items-center justify-center gap-1.5 hover:bg-danger-soft transition"
          >
            <TrashIcon className="w-4 h-4" />
            Remove all CSV products
          </button>
        )}

        {error && (
          <div className="text-sm text-danger bg-danger-soft border border-danger/20 rounded-2xl p-3">
            {error}
          </div>
        )}

        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-16 rounded-2xl bg-card border border-line animate-pulse"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl bg-card border border-line px-4 py-10 text-center space-y-3">
            <p className="text-base font-bold text-ink">
              {products.length === 0 ? "No products yet" : "No matches"}
            </p>
            <p className="text-sm text-muted">
              {products.length === 0
                ? "Add your first product so voice orders can match it."
                : `Nothing matches “${search.trim()}”. Try a Hindi or English alias.`}
            </p>
            {products.length === 0 && (
              <button
                type="button"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
                className="min-h-11 px-4 rounded-xl bg-brand text-white text-sm font-bold"
              >
                Add first product
              </button>
            )}
          </div>
        ) : (
          <ul className="rounded-2xl bg-card border border-line shadow-sm divide-y divide-line overflow-hidden">
            {filtered.map((p) => (
              <li key={p.id} className="flex items-stretch">
                <button
                  type="button"
                  onClick={() => startEdit(p)}
                  className="flex-1 min-w-0 min-h-14 px-3.5 py-2.5 text-left flex items-center justify-between gap-3 hover:bg-paper/70 transition-colors"
                >
                  <span className="min-w-0">
                    <span className="block text-[15px] font-bold text-ink truncate">
                      {p.name}
                    </span>
                    {p.aliases.length > 0 && (
                      <span className="block text-xs text-muted truncate">
                        {p.aliases.slice(0, 4).join(", ")}
                        {p.aliases.length > 4 ? ` +${p.aliases.length - 4}` : ""}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs font-bold px-2 py-1 rounded-lg bg-brand-soft text-brand-dark tabular-nums">
                    ₹{p.price}/{p.unit}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(p)}
                  aria-label={`Delete ${p.name}`}
                  className="w-12 shrink-0 grid place-items-center text-muted hover:text-danger hover:bg-danger-soft active:bg-danger-soft transition-colors"
                >
                  <TrashIcon className="w-5 h-5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>

      {formOpen && (
        <ProductFormSheet
          key={editing?.id ?? "new"}
          open
          title={editing ? "Edit product" : "New product"}
          submitLabel={editing ? "Save changes" : "Add product"}
          initial={
            editing
              ? {
                  name: editing.name,
                  aliases: editing.aliases,
                  unit: editing.unit,
                  price: editing.price,
                }
              : undefined
          }
          onClose={() => setFormOpen(false)}
          onSubmit={async (values) => {
            const saved = await upsertProduct({ ...values, id: editing?.id });
            setFormOpen(false);
            await loadProducts();
            showToast(
              editing ? `Updated “${saved.name}”` : `Added “${saved.name}”`,
            );
          }}
        />
      )}

      <BottomSheet
        open={showCsvImport}
        onClose={() => setShowCsvImport(false)}
        title="Import products from CSV"
      >
        <div className="space-y-3">
          <p className="text-sm text-muted">
            Columns:{" "}
            <code className="text-xs bg-paper px-1.5 py-0.5 rounded border border-line">
              name,aliases,unit,price
            </code>
            . Separate aliases with <code className="text-xs">;</code>.
          </p>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={handleCsvFile}
            className="block w-full text-sm text-muted file:mr-3 file:min-h-10 file:py-2 file:px-3 file:rounded-lg file:border file:border-line file:bg-paper file:text-ink file:text-sm file:font-semibold"
          />
          <textarea
            rows={6}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={"name,aliases,unit,price\nCheeni,चीनी; cheeni; sugar,kilo,46"}
            className="w-full text-sm font-mono p-3 rounded-xl border border-line bg-paper text-ink placeholder:text-muted/60 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25"
          />
          {csvErrors.length > 0 && (
            <ul className="text-sm text-brand-dark bg-brand-soft border border-brand/20 rounded-xl p-3 space-y-1">
              {csvErrors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={handleImportCsv}
            disabled={!csvText.trim()}
            className="w-full h-12 rounded-xl bg-brand text-white text-sm font-bold disabled:opacity-40"
          >
            Import rows
          </button>
        </div>
      </BottomSheet>

      <BottomSheet
        open={showClearConfirm}
        onClose={() => {
          if (!clearing) setShowClearConfirm(false);
        }}
        title="Remove all CSV products?"
      >
        <div className="space-y-3">
          <div className="flex items-start gap-2 text-sm text-danger bg-danger-soft border border-danger/20 rounded-xl p-3">
            <AlertIcon className="w-5 h-5 shrink-0 mt-0.5" />
            <span>
              This will delete all {products.length} products from your catalog,
              including CSV-imported ones. You can Undo right after.
            </span>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowClearConfirm(false)}
              disabled={clearing}
              className="flex-1 h-12 rounded-xl border border-line bg-card text-sm font-semibold text-ink hover:bg-paper disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleClearAll}
              disabled={clearing || products.length === 0}
              className="flex-1 h-12 rounded-xl bg-danger text-white text-sm font-bold hover:bg-danger/90 disabled:opacity-50"
            >
              {clearing ? "Removing…" : "Remove all"}
            </button>
          </div>
        </div>
      </BottomSheet>

      {toast && (
        <Toast
          key={toast.id}
          message={toast.message}
          actionLabel={toast.actionLabel}
          onAction={toast.onAction}
          onClose={() => setToast(null)}
        />
      )}
    </>
  );
}
