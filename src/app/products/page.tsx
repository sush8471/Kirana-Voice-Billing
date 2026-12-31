"use client";

import React, { useCallback, useEffect, useState } from "react";
import { exportProductsCsv, parseProductsCsv } from "@/lib/db/csv";
import {
  bulkImportProducts,
  deleteProduct,
  getAllProducts,
  seedSampleProductsIfEmpty,
  upsertProduct,
} from "@/lib/db/products";
import { UNITS, type Product, type Unit } from "@/lib/db/schema";

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Add / Edit form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [aliasesText, setAliasesText] = useState("");
  const [unit, setUnit] = useState<Unit>("kilo");
  const [price, setPrice] = useState("");

  // CSV Import modal/panel state
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [csvErrors, setCsvErrors] = useState<string[]>([]);

  const loadProducts = useCallback(async () => {
    try {
      setLoading(true);
      await seedSampleProductsIfEmpty();
      const list = await getAllProducts();
      setProducts(list);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load products");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setAliasesText("");
    setUnit("kilo");
    setPrice("");
    setShowForm(false);
  };

  const startEdit = (p: Product) => {
    setEditingId(p.id);
    setName(p.name);
    setAliasesText(p.aliases.join(", "));
    setUnit(p.unit);
    setPrice(String(p.price));
    setShowForm(true);
    setStatusMsg(null);
    setError(null);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);

    const parsedPrice = Number(price);
    if (!name.trim()) {
      setError("Product name is required.");
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setError("Enter a valid non-negative price.");
      return;
    }

    const aliases = aliasesText
      .split(/[,;|]/)
      .map((a) => a.trim())
      .filter(Boolean);

    await upsertProduct({
      id: editingId ?? undefined,
      name: name.trim(),
      aliases,
      unit,
      price: parsedPrice,
    });

    setStatusMsg(editingId ? `Updated "${name.trim()}".` : `Added "${name.trim()}".`);
    resetForm();
    await loadProducts();
  };

  const handleDelete = async (p: Product) => {
    if (!confirm(`Delete "${p.name}"?`)) return;
    await deleteProduct(p.id);
    setStatusMsg(`Deleted "${p.name}".`);
    await loadProducts();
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
    setStatusMsg(null);
    const result = parseProductsCsv(csvText);
    setCsvErrors(result.errors);
    if (result.products.length === 0) {
      setError("No valid products found in CSV.");
      return;
    }
    const count = await bulkImportProducts(result.products);
    setStatusMsg(`Imported ${count} products.`);
    setCsvText("");
    setShowCsvImport(false);
    await loadProducts();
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

  const filtered = products.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.aliases.some((a) => a.toLowerCase().includes(q))
    );
  });

  return (
    <main className="max-w-xl mx-auto px-4 py-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">Products ({products.length})</h1>
          <p className="text-xs text-slate-500">
            Add Hindi (Devanagari) &amp; English aliases for better voice matching.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            resetForm();
            setShowForm(true);
          }}
          className="px-3 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          + Add
        </button>
      </div>

      {/* Action bar */}
      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search product or alias..."
          className="flex-1 min-w-44 px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button
          type="button"
          onClick={() => setShowCsvImport((v) => !v)}
          className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium hover:bg-slate-50"
        >
          CSV Import
        </button>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={products.length === 0}
          className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
        >
          CSV Export
        </button>
      </div>

      {error && (
        <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
          {statusMsg}
        </div>
      )}

      {/* CSV Import Panel */}
      {showCsvImport && (
        <section className="rounded-xl bg-white border border-slate-200 p-4 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Import Products from CSV</h2>
            <button
              type="button"
              onClick={() => setShowCsvImport(false)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Close
            </button>
          </div>
          <p className="text-xs text-slate-500">
            Columns: <code>name,aliases,unit,price</code> (separate multiple aliases with{" "}
            <code>;</code>).
          </p>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={handleCsvFile}
            className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700"
          />
          <textarea
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={"name,aliases,unit,price\nCheeni,चीनी; cheeni; sugar,kilo,46"}
            className="w-full text-xs font-mono p-2.5 rounded-lg border border-slate-200 bg-slate-50"
          />
          {csvErrors.length > 0 && (
            <ul className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 space-y-0.5">
              {csvErrors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={handleImportCsv}
            disabled={!csvText.trim()}
            className="w-full py-2 rounded-lg bg-blue-600 text-white text-sm font-medium disabled:opacity-50"
          >
            Import Rows
          </button>
        </section>
      )}

      {/* Add / Edit Form */}
      {showForm && (
        <form
          onSubmit={handleSaveProduct}
          className="rounded-xl bg-white border border-slate-200 p-4 space-y-3 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">
              {editingId ? "Edit Product" : "New Product"}
            </h2>
            <button
              type="button"
              onClick={resetForm}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Product Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Cheeni"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Aliases (comma-separated, Hindi &amp; English)
              </label>
              <input
                type="text"
                value={aliasesText}
                onChange={(e) => setAliasesText(e.target.value)}
                placeholder="e.g. चीनी, cheeni, sugar"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Unit
              </label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value as Unit)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Price (₹ / {unit})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="46"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
          </div>
          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
          >
            {editingId ? "Save Changes" : "Add Product"}
          </button>
        </form>
      )}

      {/* Product List */}
      {loading ? (
        <div className="text-sm text-slate-500 py-8 text-center">Loading products…</div>
      ) : filtered.length === 0 ? (
        <div className="text-sm text-slate-500 py-8 text-center bg-white rounded-xl border border-slate-200">
          No matching products.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          {filtered.map((p) => (
            <li key={p.id} className="p-3.5 flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <div className="font-semibold text-sm text-slate-900">
                  {p.name}{" "}
                  <span className="font-normal text-slate-500">
                    · ₹{p.price} / {p.unit}
                  </span>
                </div>
                {p.aliases.length > 0 && (
                  <div className="text-xs text-slate-500 truncate">
                    {p.aliases.join(", ")}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => startEdit(p)}
                  className="px-2.5 py-1 rounded-md text-xs border border-slate-200 hover:bg-slate-50"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(p)}
                  className="px-2.5 py-1 rounded-md text-xs border border-slate-200 text-red-600 hover:bg-red-50"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
