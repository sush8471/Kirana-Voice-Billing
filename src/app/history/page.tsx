"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { deleteBill, getAllBills, restoreBill } from "@/lib/db/bills";
import { exportBillsCsv } from "@/lib/db/csv";
import type { Bill } from "@/lib/db/schema";
import {
  ChevronDownIcon,
  ClockIcon,
  DownloadIcon,
  ReceiptIcon,
  TrashIcon,
} from "@/components/Icons";
import { Toast } from "@/components/Toast";

interface ToastState {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export default function HistoryPage() {
  const [bills, setBills] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [todayStart, setTodayStart] = useState<number>(0);
  const [toast, setToast] = useState<ToastState | null>(null);

  const loadBills = useCallback(async () => {
    try {
      setLoading(true);
      setTodayStart(startOfDay(Date.now()));
      const list = await getAllBills();
      setBills(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBills();
  }, [loadBills]);

  const handleDelete = useCallback(async (bill: Bill) => {
    await deleteBill(bill.id);
    setBills((prev) => prev.filter((b) => b.id !== bill.id));
    setExpandedId((prev) => (prev === bill.id ? null : prev));
    setToast({
      id: Date.now(),
      message: `Deleted bill · ₹${bill.total.toFixed(2)}`,
      actionLabel: "Undo",
      onAction: async () => {
        await restoreBill(bill);
        setBills((prev) =>
          [...prev, bill].sort((a, b) => b.createdAt - a.createdAt),
        );
      },
    });
  }, []);

  const handleExportCsv = useCallback(() => {
    const csv = exportBillsCsv(bills);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kirana-bills-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setToast({
      id: Date.now(),
      message: `Exported ${bills.length} bills`,
    });
  }, [bills]);

  const todayStats = useMemo(() => {
    if (!todayStart) return { count: 0, total: 0 };
    const todayBills = bills.filter((b) => b.createdAt >= todayStart);
    const total = todayBills.reduce((s, b) => s + b.total, 0);
    return { count: todayBills.length, total };
  }, [bills, todayStart]);

  const groups = useMemo(() => {
    if (!todayStart) return [];
    const map = new Map<string, { label: string; total: number; bills: Bill[] }>();
    for (const bill of bills) {
      const dayStart = startOfDay(bill.createdAt);
      const key = new Date(dayStart).toDateString();
      let label: string;
      if (dayStart === todayStart) {
        label = "Today";
      } else if (dayStart === todayStart - 86400000) {
        label = "Yesterday";
      } else {
        label = new Date(bill.createdAt).toLocaleDateString("en-IN", {
          weekday: "short",
          day: "numeric",
          month: "short",
        });
      }
      const existing = map.get(key);
      if (existing) {
        existing.bills.push(bill);
        existing.total += bill.total;
      } else {
        map.set(key, { label, total: bill.total, bills: [bill] });
      }
    }
    return Array.from(map.values());
  }, [bills, todayStart]);

  return (
    <>
      <main className="max-w-2xl mx-auto px-4 pt-4 pb-24 md:pb-8 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-ink">
              History{" "}
              <span className="text-base font-semibold text-muted">
                ({bills.length})
              </span>
            </h1>
            <p className="text-sm text-muted mt-0.5">Saved on this device.</p>
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={bills.length === 0}
            className="shrink-0 min-h-11 px-3.5 rounded-xl border border-line bg-card text-sm font-semibold text-ink inline-flex items-center gap-1.5 hover:bg-paper disabled:opacity-40 transition"
          >
            <DownloadIcon className="w-4 h-4" />
            Export CSV
          </button>
        </div>

        <section className="rounded-2xl bg-card border border-line p-4 grid grid-cols-2 divide-x divide-line">
          <div className="pr-3">
            <div className="text-xs font-semibold text-muted">Today&apos;s sales</div>
            <div className="text-2xl font-extrabold text-ink tabular-nums mt-1">
              ₹{todayStats.total.toFixed(2)}
            </div>
          </div>
          <div className="pl-3">
            <div className="text-xs font-semibold text-muted">Bills today</div>
            <div className="text-2xl font-extrabold text-ink tabular-nums mt-1">
              {todayStats.count}
            </div>
          </div>
        </section>

        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-16 rounded-2xl bg-card border border-line animate-pulse"
              />
            ))}
          </div>
        ) : bills.length === 0 ? (
          <div className="rounded-2xl bg-card border border-line px-4 py-10 text-center space-y-3">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-brand-soft text-brand grid place-items-center">
              <ReceiptIcon className="w-7 h-7" />
            </div>
            <div>
              <p className="text-base font-bold text-ink">No saved bills yet</p>
              <p className="text-sm text-muted mt-1">
                Save a bill from the Billing tab and it will show up here.
              </p>
            </div>
            <Link
              href="/"
              className="inline-flex items-center min-h-11 px-4 rounded-xl bg-brand text-white text-sm font-bold"
            >
              Go to billing
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <section key={group.label} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-muted flex items-center gap-1.5">
                    <ClockIcon className="w-3.5 h-3.5" />
                    {group.label}
                  </h2>
                  <span className="text-xs font-semibold text-muted tabular-nums">
                    ₹{group.total.toFixed(2)}
                  </span>
                </div>
                <ul className="rounded-2xl bg-card border border-line shadow-sm divide-y divide-line overflow-hidden">
                  {group.bills.map((bill) => {
                    const expanded = expandedId === bill.id;
                    return (
                      <li key={bill.id}>
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() =>
                            setExpandedId(expanded ? null : bill.id)
                          }
                          className="w-full min-h-16 px-3.5 py-3 flex items-center justify-between gap-3 text-left hover:bg-paper/70 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-base font-extrabold text-ink tabular-nums">
                              ₹{bill.total.toFixed(2)}
                            </div>
                            <div className="text-xs text-muted mt-0.5">
                              {new Date(bill.createdAt).toLocaleTimeString(
                                "en-IN",
                                { hour: "2-digit", minute: "2-digit" },
                              )}{" "}
                              · {bill.items.length}{" "}
                              {bill.items.length === 1 ? "item" : "items"}
                            </div>
                          </div>
                          <ChevronDownIcon
                            className={`w-5 h-5 text-muted shrink-0 transition-transform ${
                              expanded ? "rotate-180" : ""
                            }`}
                          />
                        </button>

                        {expanded && (
                          <div className="border-t border-line bg-paper/50 px-3.5 py-3 space-y-3">
                            <ul className="space-y-2 text-sm">
                              {bill.items.map((item, idx) => (
                                <li
                                  key={idx}
                                  className="flex items-start justify-between gap-3"
                                >
                                  <span className="min-w-0 text-ink">
                                    <span className="font-semibold">
                                      {item.name}
                                    </span>
                                    <span className="text-xs text-muted">
                                      {" "}
                                      · {item.quantity} {item.unit} × ₹
                                      {item.unitPrice}
                                    </span>
                                  </span>
                                  <span className="shrink-0 font-bold text-ink tabular-nums">
                                    ₹{item.lineTotal.toFixed(2)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                            {bill.transcript && (
                              <div className="text-xs text-muted bg-card rounded-xl p-2.5 border border-line">
                                <span className="font-semibold text-ink">
                                  Voice:{" "}
                                </span>
                                {bill.transcript}
                              </div>
                            )}
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={() => handleDelete(bill)}
                                className="min-h-11 px-3 rounded-lg text-sm font-semibold text-danger hover:bg-danger-soft inline-flex items-center gap-1.5"
                              >
                                <TrashIcon className="w-4 h-4" />
                                Delete bill
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </main>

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
