"use client";

import React, { useCallback, useEffect, useState } from "react";
import { deleteBill, getAllBills } from "@/lib/db/bills";
import { exportBillsCsv } from "@/lib/db/csv";
import type { Bill } from "@/lib/db/schema";

export default function HistoryPage() {
  const [bills, setBills] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadBills = useCallback(async () => {
    try {
      setLoading(true);
      const list = await getAllBills();
      setBills(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBills();
  }, [loadBills]);

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this saved bill?")) return;
    await deleteBill(id);
    await loadBills();
  };

  const handleExportCsv = () => {
    const csv = exportBillsCsv(bills);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kirana-bills-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <main className="max-w-xl mx-auto px-4 py-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">Bill History ({bills.length})</h1>
          <p className="text-xs text-slate-500">Saved locally in IndexedDB.</p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={bills.length === 0}
          className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
        >
          Export CSV
        </button>
      </div>

      {loading ? (
        <div className="text-sm text-slate-500 py-8 text-center">Loading bills…</div>
      ) : bills.length === 0 ? (
        <div className="text-sm text-slate-500 py-8 text-center bg-white rounded-xl border border-slate-200">
          No saved bills yet.
        </div>
      ) : (
        <ul className="space-y-2.5">
          {bills.map((bill) => {
            const expanded = expandedId === bill.id;
            return (
              <li
                key={bill.id}
                className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : bill.id)}
                  className="w-full p-3.5 flex items-center justify-between text-left hover:bg-slate-50"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      ₹{bill.total.toFixed(2)}{" "}
                      <span className="font-normal text-slate-500">
                        · {bill.items.length} {bill.items.length === 1 ? "item" : "items"}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500">
                      {new Date(bill.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <span className="text-xs text-blue-600 font-medium">
                    {expanded ? "Hide" : "Details"}
                  </span>
                </button>

                {expanded && (
                  <div className="border-t border-slate-100 px-3.5 py-3 bg-slate-50 space-y-2.5">
                    <ul className="space-y-1 text-xs">
                      {bill.items.map((item, idx) => (
                        <li key={idx} className="flex justify-between">
                          <span>
                            {item.name} × {item.quantity} {item.unit} (@ ₹{item.unitPrice})
                          </span>
                          <span className="font-medium">₹{item.lineTotal.toFixed(2)}</span>
                        </li>
                      ))}
                    </ul>
                    {bill.transcript && (
                      <div className="text-[11px] text-slate-500 bg-white rounded p-2 border border-slate-200">
                        <strong>Transcript:</strong> {bill.transcript}
                      </div>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleDelete(bill.id)}
                        className="text-xs text-red-600 hover:underline"
                      >
                        Delete Bill
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
