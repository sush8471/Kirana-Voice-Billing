"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openMic, type MicHandle } from "@/lib/asr/audioWorklet";
import {
  formatAsrWords,
  TinyAsrClient,
  type AsrEngineInfo,
  type AsrEvent,
  type AsrWord,
} from "@/lib/asr/tinyasrClient";
import { saveBill } from "@/lib/db/bills";
import { getAllProducts, seedSampleProductsIfEmpty } from "@/lib/db/products";
import type { BillItem, Product } from "@/lib/db/schema";
import type { ProductCandidate } from "@/lib/parser/fuzzy";
import { parseOrderTranscript } from "@/lib/parser/orderParser";
import { convertQuantityToProductUnit } from "@/lib/parser/units";

interface AmbiguousPrompt {
  id: string;
  rawClause: string;
  productQuery: string;
  quantity: number;
  spokenUnit: Product["unit"] | null;
  candidates: ProductCandidate[];
}

function roundQty(q: number): number {
  return Math.round(q * 1000) / 1000;
}

function roundMoney(m: number): number {
  return Math.round(m * 100) / 100;
}

export default function BillingPage() {
  const clientRef = useRef<TinyAsrClient | null>(null);
  const micRef = useRef<MicHandle | null>(null);
  const recordingStartRef = useRef<number>(0);
  const activeSessionRef = useRef<boolean>(false);
  const committedRef = useRef<AsrWord[]>([]);

  const [products, setProducts] = useState<Product[]>([]);
  const [engineInfo, setEngineInfo] = useState<AsrEngineInfo | null>(null);
  const [asrError, setAsrError] = useState<string | null>(null);
  const [dlStage, setDlStage] = useState("Loading speech model…");
  const [dlProgress, setDlProgress] = useState<{ got: number; total: number } | null>(
    null,
  );

  const [isRecording, setIsRecording] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [micWarning, setMicWarning] = useState<string | null>(null);

  const [committedWords, setCommittedWords] = useState<AsrWord[]>([]);
  const [openWords, setOpenWords] = useState<AsrWord[]>([]);
  const [tailWords, setTailWords] = useState<AsrWord[]>([]);
  const [allTranscripts, setAllTranscripts] = useState<string[]>([]);

  const [billItems, setBillItems] = useState<BillItem[]>([]);
  const [ambiguousQueue, setAmbiguousQueue] = useState<AmbiguousPrompt[]>([]);
  const [unmatchedNotices, setUnmatchedNotices] = useState<string[]>([]);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // Manual quick-add state
  const [showManual, setShowManual] = useState(false);
  const [manualSearch, setManualSearch] = useState("");

  useEffect(() => {
    seedSampleProductsIfEmpty()
      .then(() => getAllProducts())
      .then((list) => setProducts(list))
      .catch((err: unknown) => {
        setAsrError(err instanceof Error ? err.message : "Failed to load products");
      });
  }, []);

  useEffect(() => {
    const client = new TinyAsrClient();
    clientRef.current = client;

    client
      .init({
        onDownloadProgress: (got, total, stage) => {
          setDlStage(stage);
          setDlProgress(total > 0 ? { got, total } : null);
        },
        onEvents: (events: AsrEvent[]) => {
          for (const ev of events) {
            if (ev.type === "commit") {
              committedRef.current = [...committedRef.current, ...ev.words];
              setCommittedWords(committedRef.current);
              setOpenWords([]);
              setTailWords([]);
            } else if (ev.type === "replace") {
              committedRef.current = [...ev.words];
              setCommittedWords(committedRef.current);
              setOpenWords([]);
              setTailWords([]);
            } else if (ev.type === "partial") {
              setOpenWords(ev.open);
              setTailWords(ev.tail);
            }
          }
        },
        onError: (err) => setAsrError(err),
      })
      .then((info) => {
        setEngineInfo(info);
        setDlProgress(null);
      })
      .catch((err: unknown) => {
        setAsrError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      micRef.current?.close();
      client.dispose();
    };
  }, []);

  useEffect(() => {
    if (!isRecording) return;
    const id = setInterval(() => {
      setElapsedMs(performance.now() - recordingStartRef.current);
    }, 50);
    return () => clearInterval(id);
  }, [isRecording]);

  const contextDescription = useMemo(() => {
    const terms = new Set<string>();
    for (const p of products) {
      terms.add(p.name);
      for (const a of p.aliases) terms.add(a);
    }
    return Array.from(terms).join(", ");
  }, [products]);

  const addOrIncrementItem = useCallback((product: Product, qty: number) => {
    const cleanQty = roundQty(qty);
    if (cleanQty <= 0) return;

    setBillItems((prev) => {
      const idx = prev.findIndex((item) => item.productId === product.id);
      if (idx >= 0) {
        const next = [...prev];
        const newQty = roundQty(next[idx].quantity + cleanQty);
        next[idx] = {
          ...next[idx],
          quantity: newQty,
          lineTotal: roundMoney(newQty * next[idx].unitPrice),
        };
        return next;
      }
      return [
        ...prev,
        {
          productId: product.id,
          name: product.name,
          quantity: cleanQty,
          unit: product.unit,
          unitPrice: product.price,
          lineTotal: roundMoney(cleanQty * product.price),
        },
      ];
    });
  }, []);

  const applyParsedTranscript = useCallback(
    (transcript: string) => {
      if (!transcript.trim()) return;
      const actions = parseOrderTranscript(transcript, products);
      const newAmbiguous: AmbiguousPrompt[] = [];
      const newUnmatched: string[] = [];

      for (const act of actions) {
        if (act.type === "add") {
          addOrIncrementItem(act.product, act.effectiveQuantity);
        } else if (act.type === "ambiguous") {
          newAmbiguous.push({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            rawClause: act.rawClause,
            productQuery: act.productQuery,
            quantity: act.quantity,
            spokenUnit: act.spokenUnit,
            candidates: act.candidates,
          });
        } else if (act.type === "remove") {
          if (act.product) {
            const targetId = act.product.id;
            setBillItems((prev) => {
              if (!act.removeQuantity) {
                return prev.filter((item) => item.productId !== targetId);
              }
              return prev
                .map((item) => {
                  if (item.productId !== targetId) return item;
                  const rem = roundQty(item.quantity - act.removeQuantity!);
                  if (rem <= 0) return null;
                  return {
                    ...item,
                    quantity: rem,
                    lineTotal: roundMoney(rem * item.unitPrice),
                  };
                })
                .filter((x): x is BillItem => x !== null);
            });
          } else {
            newUnmatched.push(`Remove "${act.productQuery || act.rawClause}"`);
          }
        } else if (act.type === "update_qty") {
          if (act.product) {
            const target = act.product;
            const converted =
              convertQuantityToProductUnit(
                act.quantity,
                act.spokenUnit,
                target.unit,
              ) ?? act.quantity;
            setBillItems((prev) =>
              prev.map((item) =>
                item.productId === target.id
                  ? {
                      ...item,
                      quantity: roundQty(converted),
                      lineTotal: roundMoney(converted * item.unitPrice),
                    }
                  : item,
              ),
            );
          } else {
            newUnmatched.push(`Update "${act.rawClause}"`);
          }
        } else if (act.type === "increment_last") {
          setBillItems((prev) => {
            if (prev.length === 0) return prev;
            const next = [...prev];
            const last = next[next.length - 1];
            const newQty = roundQty(last.quantity + act.amount);
            next[next.length - 1] = {
              ...last,
              quantity: newQty,
              lineTotal: roundMoney(newQty * last.unitPrice),
            };
            return next;
          });
        } else if (act.type === "unmatched") {
          newUnmatched.push(act.rawClause);
        }
      }

      if (newAmbiguous.length > 0) {
        setAmbiguousQueue((prev) => [...prev, ...newAmbiguous]);
      }
      if (newUnmatched.length > 0) {
        setUnmatchedNotices((prev) => [...prev, ...newUnmatched]);
      }
    },
    [products, addOrIncrementItem],
  );

  const startRecording = useCallback(async () => {
    if (!engineInfo || !clientRef.current || activeSessionRef.current || isFinishing) {
      return;
    }
    setMicWarning(null);
    setSaveMessage(null);
    committedRef.current = [];
    setCommittedWords([]);
    setOpenWords([]);
    setTailWords([]);

    try {
      activeSessionRef.current = true;
      let peak = 0;
      let heardSamples = 0;
      let rawMode = true;

      const onChunk = (pcm: Float32Array) => {
        if (!activeSessionRef.current) return;
        for (let i = 0; i < pcm.length; i++) {
          const abs = Math.abs(pcm[i]);
          if (abs > peak) peak = abs;
        }
        heardSamples += pcm.length;

        if (heardSamples >= 2 * 16000 && peak < 0.001 && micRef.current) {
          if (rawMode) {
            rawMode = false;
            heardSamples = 0;
            micRef.current.close();
            openMic(false, onChunk)
              .then((newMic) => {
                if (activeSessionRef.current) micRef.current = newMic;
                else newMic.close();
              })
              .catch((err: unknown) => {
                setMicWarning(err instanceof Error ? err.message : String(err));
              });
          } else if (heardSamples < 2 * 16000 + pcm.length) {
            setMicWarning("Microphone appears muted. You can still add items manually.");
          }
        }
        clientRef.current?.pushAudio(pcm);
      };

      const mic = await openMic(true, onChunk);
      if (!activeSessionRef.current) {
        mic.close();
        return;
      }
      micRef.current = mic;

      clientRef.current.startSession(
        contextDescription ? { description: contextDescription, score: 1.5 } : undefined,
      );

      recordingStartRef.current = performance.now();
      setElapsedMs(0);
      setIsRecording(true);
    } catch (err: unknown) {
      activeSessionRef.current = false;
      setIsRecording(false);
      let msg = "Microphone unavailable. Use Manual Add below.";
      if (err instanceof DOMException) {
        if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
          msg = "Microphone permission denied. Allow mic access or use Manual Add.";
        } else if (err.name === "NotFoundError") {
          msg = "No microphone detected. Use Manual Add.";
        } else {
          msg = `Microphone error (${err.message}). Use Manual Add.`;
        }
      } else if (err instanceof Error) {
        msg = `Mic unavailable (${err.message}). Use Manual Add.`;
      }
      setMicWarning(msg);
    }
  }, [engineInfo, isFinishing, contextDescription]);

  const stopRecording = useCallback(async () => {
    if (!activeSessionRef.current) return;
    activeSessionRef.current = false;
    setIsRecording(false);
    setIsFinishing(true);

    const durationMs = performance.now() - recordingStartRef.current;
    micRef.current?.close();
    micRef.current = null;

    await clientRef.current?.stopSession();
    setIsFinishing(false);

    if (durationMs < 250) {
      committedRef.current = [];
      setCommittedWords([]);
      setOpenWords([]);
      setTailWords([]);
      return;
    }

    const finalTranscript = formatAsrWords(committedRef.current).trim();
    if (finalTranscript) {
      setAllTranscripts((prev) => [...prev, finalTranscript]);
      applyParsedTranscript(finalTranscript);
    }
  }, [applyParsedTranscript]);

  const resolveAmbiguous = (prompt: AmbiguousPrompt, chosen: Product) => {
    const qty =
      convertQuantityToProductUnit(
        prompt.quantity,
        prompt.spokenUnit,
        chosen.unit,
      ) ?? prompt.quantity;
    addOrIncrementItem(chosen, qty);
    setAmbiguousQueue((prev) => prev.filter((p) => p.id !== prompt.id));
  };

  const updateItemQty = (productId: string, newQty: number) => {
    if (!Number.isFinite(newQty) || newQty <= 0) {
      setBillItems((prev) => prev.filter((i) => i.productId !== productId));
      return;
    }
    const q = roundQty(newQty);
    setBillItems((prev) =>
      prev.map((i) =>
        i.productId === productId
          ? { ...i, quantity: q, lineTotal: roundMoney(q * i.unitPrice) }
          : i,
      ),
    );
  };

  const total = useMemo(
    () => roundMoney(billItems.reduce((sum, i) => sum + i.lineTotal, 0)),
    [billItems],
  );

  const handleSaveBill = async () => {
    if (billItems.length === 0) return;
    const saved = await saveBill(billItems, allTranscripts.join(" | "));
    setBillItems([]);
    setAllTranscripts([]);
    setCommittedWords([]);
    setOpenWords([]);
    setTailWords([]);
    setAmbiguousQueue([]);
    setUnmatchedNotices([]);
    setSaveMessage(`Saved bill ₹${saved.total.toFixed(2)} (${saved.items.length} items)`);
  };

  const filteredManualProducts = useMemo(() => {
    const q = manualSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 12);
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.aliases.some((a) => a.toLowerCase().includes(q)),
    );
  }, [products, manualSearch]);

  const committedText = formatAsrWords(committedWords);
  const openText = formatAsrWords(openWords);
  const tailText = formatAsrWords(tailWords);

  return (
    <main className="max-w-2xl mx-auto px-4 pt-4 pb-44 space-y-3.5">
      {/* Model Download Progress / Engine Ready Pill */}
      {!engineInfo && !asrError && (
        <div className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2 shadow-2xs">
          <div className="flex justify-between text-xs font-medium text-slate-700">
            <span>{dlStage}</span>
            {dlProgress && dlProgress.total > 1 && (
              <span>
                {(dlProgress.got / 1e6).toFixed(1)} / {(dlProgress.total / 1e6).toFixed(1)} MB
              </span>
            )}
          </div>
          <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-all"
              style={{
                width:
                  dlProgress && dlProgress.total > 0
                    ? `${Math.min(100, Math.round((dlProgress.got / dlProgress.total) * 100))}%`
                    : "35%",
              }}
            />
          </div>
        </div>
      )}

      {asrError && (
        <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl p-3">
          Voice engine error: {asrError}. Manual billing still works.
        </div>
      )}
      {micWarning && (
        <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
          {micWarning}
        </div>
      )}
      {saveMessage && (
        <div className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl p-3 font-semibold flex items-center justify-between">
          <span>{saveMessage}</span>
          <button
            type="button"
            onClick={() => setSaveMessage(null)}
            className="text-emerald-700 hover:text-emerald-950"
          >
            ✕
          </button>
        </div>
      )}

      {/* Compact Live Transcript Strip */}
      <section className="rounded-2xl bg-white border border-slate-200 px-4 py-3 shadow-2xs">
        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                isRecording
                  ? "bg-red-500 animate-ping"
                  : engineInfo
                    ? "bg-emerald-500"
                    : "bg-amber-400"
              }`}
            />
            <span>Voice Transcript</span>
          </div>
          {isRecording && (
            <span className="text-red-600 font-bold">
              Listening {(elapsedMs / 1000).toFixed(1)}s
            </span>
          )}
          {isFinishing && <span className="text-blue-600">Parsing…</span>}
        </div>
        <div className="min-h-10 text-base leading-snug text-slate-900">
          {committedText || openText || tailText ? (
            <>
              <span>{committedText}</span>
              {openText && <span className="text-slate-600"> {openText}</span>}
              {tailText && <span className="text-slate-400 italic"> {tailText}</span>}
            </>
          ) : (
            <span className="text-sm text-slate-400">
              Hold the mic button below &amp; say e.g. &ldquo;do kilo cheeni, ek Parle-G&rdquo;
            </span>
          )}
        </div>
      </section>

      {/* Disambiguation Prompts */}
      {ambiguousQueue.length > 0 && (
        <section className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 space-y-2.5">
          <div className="text-xs font-bold text-amber-900 uppercase tracking-wider">
            Clarify Item ({ambiguousQueue.length})
          </div>
          {ambiguousQueue.map((prompt) => (
            <div
              key={prompt.id}
              className="bg-white rounded-xl border border-amber-200 p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-slate-700">
                <span>
                  Heard: <strong className="text-slate-900">&ldquo;{prompt.rawClause}&rdquo;</strong>{" "}
                  (qty {prompt.quantity}
                  {prompt.spokenUnit ? ` ${prompt.spokenUnit}` : ""})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setAmbiguousQueue((prev) => prev.filter((p) => p.id !== prompt.id))
                  }
                  className="text-slate-500 hover:text-slate-900 font-medium"
                >
                  Skip
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {prompt.candidates.map((c) => (
                  <button
                    key={c.product.id}
                    type="button"
                    onClick={() => resolveAmbiguous(prompt, c.product)}
                    className="px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-semibold border border-amber-300"
                  >
                    {c.product.name} · ₹{c.product.price}/{c.product.unit}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Unmatched Speech Notice */}
      {unmatchedNotices.length > 0 && (
        <section className="rounded-2xl bg-slate-100 border border-slate-200 p-3 text-xs text-slate-700 flex items-center justify-between gap-2">
          <span>
            <strong>Not matched:</strong> {unmatchedNotices.join(" · ")}
          </span>
          <button
            type="button"
            onClick={() => setUnmatchedNotices([])}
            className="text-slate-600 font-semibold hover:text-slate-900 shrink-0"
          >
            Dismiss
          </button>
        </section>
      )}

      {/* Current Bill Card (Hero) */}
      <section className="rounded-2xl bg-white border border-slate-200 shadow-2xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <h2 className="text-sm font-bold text-slate-900">
            Current Bill ({billItems.length})
          </h2>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="text-xs font-semibold text-blue-600 hover:text-blue-800"
            >
              {showManual ? "Hide Manual Add" : "+ Add Manually"}
            </button>
            {billItems.length > 0 && (
              <button
                type="button"
                onClick={() => setBillItems([])}
                className="text-xs font-semibold text-red-600 hover:text-red-800"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Quick Manual Add */}
        {showManual && (
          <div className="p-3 bg-blue-50/50 border-b border-slate-200 space-y-2">
            <input
              type="search"
              value={manualSearch}
              onChange={(e) => setManualSearch(e.target.value)}
              placeholder="Search product to tap & add (e.g. cheeni, Parle-G)…"
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
              {filteredManualProducts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    addOrIncrementItem(p, 1);
                    setSaveMessage(null);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50 text-xs font-medium text-slate-800 shadow-2xs"
                >
                  + {p.name} <span className="text-slate-500">₹{p.price}/{p.unit}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {billItems.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-1.5">
            <p className="text-sm font-medium text-slate-500">No items in bill yet</p>
            <p className="text-xs text-slate-400">
              Speak an order or tap <strong>+ Add Manually</strong> above
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {billItems.map((item) => (
              <li
                key={item.productId}
                className="px-4 py-3 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {item.name}
                  </div>
                  <div className="text-xs text-slate-500">
                    ₹{item.unitPrice} / {item.unit}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Decrease ${item.name}`}
                    onClick={() => updateItemQty(item.productId, item.quantity - 0.5)}
                    className="w-9 h-9 rounded-lg border border-slate-300 bg-slate-50 text-slate-800 text-base font-bold hover:bg-slate-100 active:bg-slate-200"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={item.quantity}
                    onChange={(e) =>
                      updateItemQty(item.productId, Number(e.target.value))
                    }
                    className="w-14 h-9 text-center text-sm font-bold text-slate-900 bg-white rounded-lg border border-slate-300"
                  />
                  <button
                    type="button"
                    aria-label={`Increase ${item.name}`}
                    onClick={() => updateItemQty(item.productId, item.quantity + 0.5)}
                    className="w-9 h-9 rounded-lg border border-slate-300 bg-slate-50 text-slate-800 text-base font-bold hover:bg-slate-100 active:bg-slate-200"
                  >
                    +
                  </button>
                </div>

                <div className="w-20 text-right shrink-0">
                  <div className="text-sm font-bold text-slate-900">
                    ₹{item.lineTotal.toFixed(2)}
                  </div>
                  <button
                    type="button"
                    onClick={() => updateItemQty(item.productId, 0)}
                    className="text-[11px] font-medium text-red-600 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Thumb-Zone Bottom Dock: Total + Save + Hold-to-Speak */}
      <div className="fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur border-t border-slate-200 px-4 pt-2.5 pb-3.5 z-20 shadow-[0_-4px_20px_rgba(15,23,42,0.06)]">
        <div className="max-w-2xl mx-auto space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-slate-500 uppercase tracking-wider">
                Total
              </span>
              <div className="text-2xl font-extrabold text-slate-900 leading-none">
                ₹{total.toFixed(2)}
              </div>
            </div>
            <button
              type="button"
              disabled={billItems.length === 0}
              onClick={handleSaveBill}
              className="px-6 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-bold shadow-sm hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 transition-colors"
            >
              Save Bill
            </button>
          </div>

          <button
            type="button"
            disabled={!engineInfo || isFinishing}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              startRecording();
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              stopRecording();
            }}
            onPointerCancel={() => stopRecording()}
            className={`w-full py-3.5 rounded-2xl text-base font-bold shadow-md select-none touch-none flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:bg-slate-200 disabled:text-slate-400 ${
              isRecording
                ? "bg-red-600 text-white ring-4 ring-red-200"
                : "bg-blue-600 text-white hover:bg-blue-700"
            }`}
          >
            <svg
              className="w-5 h-5 shrink-0"
              fill="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3Zm5-3a1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V20h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-2.07A7 7 0 0 1 5 11a1 1 0 1 1 2 0 5 5 0 0 0 10 0Z" />
            </svg>
            <span>
              {!engineInfo
                ? "Preparing Voice Engine…"
                : isRecording
                  ? "Release to Add Items"
                  : isFinishing
                    ? "Processing…"
                    : "Hold to Speak Order"}
            </span>
          </button>
        </div>
      </div>
    </main>
  );
}
