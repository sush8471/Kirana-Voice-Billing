"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { deleteBill, getAllBills } from "@/lib/db/bills";
import { exportBillsCsv } from "@/lib/db/csv";
import type { Bill } from "@/lib/db/schema";

export default function HistoryPage() {
  const [bills, setBills] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [startOfDayTs, setStartOfDayTs] = useState<number>(0);

  const loadBills = useCallback(async () => {
    try {
      setLoading(true);
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      setStartOfDayTs(startOfDay.getTime());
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

  const todayStats = useMemo(() => {
    if (!startOfDayTs) return { count: 0, total: 0 };
    const todayBills = bills.filter((b) => b.createdAt >= startOfDayTs);
    const total = todayBills.reduce((s, b) => s + b.total, 0);
    return { count: todayBills.length, total };
  }, [bills, startOfDayTs]);

  return (
    <main className="max-w-2xl mx-auto px-4 py-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Bill History ({bills.length})
          </h1>
          <p className="text-xs text-slate-500">Saved locally on this device.</p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={bills.length === 0}
          className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40"
        >
          Export CSV
        </button>
      </div>

      {/* Today's Summary */}
      <section className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-2xs">
          <div className="text-xs font-medium text-slate-500">Today&apos;s Sales</div>
          <div className="text-xl font-extrabold text-slate-900 mt-0.5">
            ₹{todayStats.total.toFixed(2)}
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-2xs">
          <div className="text-xs font-medium text-slate-500">Today&apos;s Bills</div>
          <div className="text-xl font-extrabold text-slate-900 mt-0.5">
            {todayStats.count}
          </div>
        </div>
      </section>

      {loading ? (
        <div className="text-sm text-slate-500 py-8 text-center">Loading bills…</div>
      ) : bills.length === 0 ? (
        <div className="text-sm text-slate-500 py-10 text-center bg-white rounded-2xl border border-slate-200">
          No saved bills yet. Save a bill from the Billing tab.
        </div>
      ) : (
        <ul className="space-y-2.5">
          {bills.map((bill) => {
            const expanded = expandedId === bill.id;
            return (
              <li
                key={bill.id}
                className="rounded-2xl bg-white border border-slate-200 shadow-2xs overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : bill.id)}
                  className="w-full p-4 flex items-center justify-between text-left hover:bg-slate-50"
                >
                  <div>
                    <div className="text-base font-bold text-slate-900">
                      ₹{bill.total.toFixed(2)}{" "}
                      <span className="text-xs font-medium text-slate-500">
                        · {bill.items.length} {bill.items.length === 1 ? "item" : "items"}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {new Date(bill.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <span className="text-xs text-blue-600 font-semibold">
                    {expanded ? "Hide" : "Details"}
                  </span>
                </button>

                {expanded && (
                  <div className="border-t border-slate-100 px-4 py-3 bg-slate-50 space-y-2.5">
                    <ul className="space-y-1.5 text-xs text-slate-800">
                      {bill.items.map((item, idx) => (
                        <li key={idx} className="flex justify-between">
                          <span>
                            {item.name} × {item.quantity} {item.unit} (@ ₹{item.unitPrice})
                          </span>
                          <span className="font-semibold">₹{item.lineTotal.toFixed(2)}</span>
                        </li>
                      ))}
                    </ul>
                    {bill.transcript && (
                      <div className="text-[11px] text-slate-600 bg-white rounded-lg p-2.5 border border-slate-200">
                        <strong>Voice:</strong> {bill.transcript}
                      </div>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleDelete(bill.id)}
                        className="text-xs font-semibold text-red-600 hover:underline"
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
