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
import { getAllProducts, seedSampleProductsIfEmpty, upsertProduct } from "@/lib/db/products";
import type { BillItem, Product, Unit } from "@/lib/db/schema";
import type { ProductCandidate } from "@/lib/parser/fuzzy";
import { parseOrderTranscript } from "@/lib/parser/orderParser";
import { convertQuantityToProductUnit } from "@/lib/parser/units";
import { BottomSheet } from "@/components/BottomSheet";
import {
  AlertIcon,
  CheckIcon,
  ChevronDownIcon,
  MinusIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from "@/components/Icons";
import { ProductFormSheet } from "@/components/ProductFormSheet";
import {
  VoiceRecorder,
  VoiceVisualizer,
} from "@/components/VoiceRecorder";

interface AmbiguousPrompt {
  id: string;
  rawClause: string;
  productQuery: string;
  quantity: number;
  spokenUnit: Product["unit"] | null;
  candidates: ProductCandidate[];
}

interface UnmatchedNotice {
  id: string;
  text: string;
  clause?: string;
}

interface ToastState {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

function roundQty(q: number): number {
  return Math.round(q * 1000) / 1000;
}

function roundMoney(m: number): number {
  return Math.round(m * 100) / 100;
}

function makeId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function vibrate(ms: number) {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(ms);
    } catch {
      // Vibration is best-effort feedback only.
    }
  }
}

function stepForUnit(unit: Unit): number {
  if (unit === "kilo" || unit === "litre") return 0.25;
  if (unit === "gram" || unit === "ml") return 100;
  return 1;
}

function dedupeCandidates(candidates: ProductCandidate[]): ProductCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((c) => {
    const key = `${c.product.name.toLowerCase()}|${c.product.unit}|${c.product.price}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isFillerClause(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 2) return true;
  return /^(hello|hi|hey|ok|okay|thank you|thanks|हाँ|हां|जी|अच्छा|ठीक है|हैलो)[\s.,!?]*$/i.test(
    trimmed,
  );
}

const SPEAK_HINTS = [
  "do kilo cheeni, ek Parle-G",
  "ek kilo aata, dedh kilo daal",
  "teen packet Maggi, ek litre doodh",
  "ek kilo pyaz, do kilo aloo",
  "ek litre sarso tel, ek packet namak",
  "do packet bread, ek Amul Butter",
  "aadha kilo paneer, do anda",
  "ek dozen kela, ek Colgate",
];

function SpeakHint() {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setIndex((prev) => {
        let next = Math.floor(Math.random() * SPEAK_HINTS.length);
        if (next === prev) next = (next + 1) % SPEAK_HINTS.length;
        return next;
      });
    }, 2500);
    return () => clearInterval(id);
  }, []);

  return (
    <span key={index} className="inline-block text-muted animate-fade-in">
      Hold &amp; speak: “{SPEAK_HINTS[index]}”
    </span>
  );
}

function QtyInput({
  value,
  label,
  onCommit,
}: {
  value: number;
  label: string;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [lastValue, setLastValue] = useState(value);

  if (value !== lastValue) {
    setLastValue(value);
    setDraft(String(value));
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      value={draft}
      onChange={(e) => {
        const raw = e.target.value;
        if (!/^\d*\.?\d*$/.test(raw)) return;
        setDraft(raw);
        const num = Number(raw);
        if (raw !== "" && Number.isFinite(num) && num > 0) onCommit(num);
      }}
      onBlur={() => {
        const num = Number(draft);
        if (!draft || !Number.isFinite(num) || num <= 0) setDraft(String(value));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className="w-16 h-11 text-center text-base font-bold tabular-nums bg-card rounded-xl border border-line focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25"
    />
  );
}

export default function BillingPage() {
  const clientRef = useRef<TinyAsrClient | null>(null);
  const micRef = useRef<MicHandle | null>(null);
  const recordingStartRef = useRef<number>(0);
  const activeSessionRef = useRef<boolean>(false);
  const sessionStartedRef = useRef<boolean>(false);
  const committedRef = useRef<AsrWord[]>([]);
  const chunkPeakRef = useRef<number>(0);

  const [products, setProducts] = useState<Product[]>([]);
  const [engineInfo, setEngineInfo] = useState<AsrEngineInfo | null>(null);
  const [asrError, setAsrError] = useState<string | null>(null);
  const [dlStage, setDlStage] = useState("Loading speech model…");
  const [dlProgress, setDlProgress] = useState<{ got: number; total: number } | null>(
    null,
  );

  const [isRecording, setIsRecording] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [level, setLevel] = useState(0);
  const [micWarning, setMicWarning] = useState<string | null>(null);

  const [committedWords, setCommittedWords] = useState<AsrWord[]>([]);
  const [openWords, setOpenWords] = useState<AsrWord[]>([]);
  const [tailWords, setTailWords] = useState<AsrWord[]>([]);
  const [allTranscripts, setAllTranscripts] = useState<string[]>([]);

  const [billItems, setBillItems] = useState<BillItem[]>([]);
  const [ambiguousQueue, setAmbiguousQueue] = useState<AmbiguousPrompt[]>([]);
  const [unmatchedNotices, setUnmatchedNotices] = useState<UnmatchedNotice[]>([]);
  const [showUnmatched, setShowUnmatched] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [showManual, setShowManual] = useState(false);
  const [manualSearch, setManualSearch] = useState("");
  const [pendingClause, setPendingClause] = useState<string | null>(null);

  const showToast = useCallback(
    (message: string, actionLabel?: string, onAction?: () => void) => {
      setToast({ id: Date.now(), message, actionLabel, onAction });
    },
    [],
  );

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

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
      const nextLevel = Math.min(1, chunkPeakRef.current * 3);
      setLevel(nextLevel);
      chunkPeakRef.current = 0;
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
    (transcript: string, catalog: Product[] = products) => {
      if (!transcript.trim()) return;
      const actions = parseOrderTranscript(transcript, catalog);
      const newAmbiguous: AmbiguousPrompt[] = [];
      const newUnmatched: UnmatchedNotice[] = [];
      const addedLabels: string[] = [];

      for (const act of actions) {
        if (act.type === "add") {
          addOrIncrementItem(act.product, act.effectiveQuantity);
          addedLabels.push(
            `${act.product.name} × ${roundQty(act.effectiveQuantity)}`,
          );
        } else if (act.type === "ambiguous") {
          const candidates = dedupeCandidates(act.candidates);
          if (candidates.length === 1) {
            const chosen = candidates[0].product;
            const qty =
              convertQuantityToProductUnit(
                act.quantity,
                act.spokenUnit,
                chosen.unit,
              ) ?? act.quantity;
            addOrIncrementItem(chosen, qty);
            addedLabels.push(`${chosen.name} × ${roundQty(qty)}`);
          } else {
            newAmbiguous.push({
              id: makeId(),
              rawClause: act.rawClause,
              productQuery: act.productQuery,
              quantity: act.quantity,
              spokenUnit: act.spokenUnit,
              candidates,
            });
          }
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
            newUnmatched.push({
              id: makeId(),
              text: `Could not find “${act.productQuery || act.rawClause}” to remove`,
            });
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
            newUnmatched.push({
              id: makeId(),
              text: `Could not find “${act.rawClause}” to update`,
            });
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
          if (!isFillerClause(act.rawClause)) {
            newUnmatched.push({
              id: makeId(),
              text: act.rawClause.trim(),
              clause: act.rawClause.trim(),
            });
          }
        }
      }

      if (newAmbiguous.length > 0) {
        setAmbiguousQueue((prev) => [...prev, ...newAmbiguous]);
        setShowManual(false);
        setPendingClause(null);
      }
      if (newUnmatched.length > 0) {
        setUnmatchedNotices((prev) => {
          const combined = [...prev, ...newUnmatched];
          const seen = new Set<string>();
          const deduped: UnmatchedNotice[] = [];
          for (let i = combined.length - 1; i >= 0; i--) {
            if (seen.has(combined[i].text)) continue;
            seen.add(combined[i].text);
            deduped.unshift(combined[i]);
          }
          return deduped.slice(-8);
        });
      }
      if (addedLabels.length === 1) {
        showToast(`Added ${addedLabels[0]}`);
      } else if (addedLabels.length > 1) {
        showToast(`Added ${addedLabels.length} items to bill`);
      }
    },
    [products, addOrIncrementItem, showToast],
  );

  const startRecording = useCallback(async () => {
    if (!engineInfo || !clientRef.current || activeSessionRef.current || isFinishing) {
      return;
    }
    setMicWarning(null);
    committedRef.current = [];
    setCommittedWords([]);
    setOpenWords([]);
    setTailWords([]);
    chunkPeakRef.current = 0;
    setLevel(0);

    try {
      activeSessionRef.current = true;
      sessionStartedRef.current = false;
      let peak = 0;
      let heardSamples = 0;
      let rawMode = true;

      const onChunk = (pcm: Float32Array) => {
        if (!activeSessionRef.current) return;
        for (let i = 0; i < pcm.length; i++) {
          const abs = Math.abs(pcm[i]);
          if (abs > peak) peak = abs;
        }
        if (peak > chunkPeakRef.current) chunkPeakRef.current = peak;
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
      sessionStartedRef.current = true;

      recordingStartRef.current = performance.now();
      setIsRecording(true);
      vibrate(12);
      showToast(
        "Tip: keep holding 1–2 seconds after speaking for accurate input",
      );
    } catch (err: unknown) {
      activeSessionRef.current = false;
      sessionStartedRef.current = false;
      setIsRecording(false);
      let msg = "Microphone unavailable. Use Manual Add below.";
      if (err instanceof DOMException) {
        if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
          msg = "Microphone permission denied. Allow mic access or add items manually.";
        } else if (err.name === "NotFoundError") {
          msg = "No microphone detected. Add items manually.";
        } else {
          msg = `Microphone error (${err.message}). Add items manually.`;
        }
      } else if (err instanceof Error) {
        msg = `Mic unavailable (${err.message}). Add items manually.`;
      }
      setMicWarning(msg);
    }
  }, [engineInfo, isFinishing, contextDescription, showToast]);

  const stopRecording = useCallback(async () => {
    if (!activeSessionRef.current) return;
    activeSessionRef.current = false;
    setIsRecording(false);
    setLevel(0);

    const durationMs = performance.now() - recordingStartRef.current;
    micRef.current?.close();
    micRef.current = null;

    if (!sessionStartedRef.current) {
      committedRef.current = [];
      setCommittedWords([]);
      setOpenWords([]);
      setTailWords([]);
      return;
    }
    sessionStartedRef.current = false;

    setIsFinishing(true);
    await clientRef.current?.stopSession();
    setIsFinishing(false);
    vibrate(8);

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
      convertQuantityToProductUnit(prompt.quantity, prompt.spokenUnit, chosen.unit) ??
      prompt.quantity;
    addOrIncrementItem(chosen, qty);
    setAmbiguousQueue((prev) => prev.filter((p) => p.id !== prompt.id));
    showToast(`Added ${chosen.name} × ${roundQty(qty)}`);
  };

  const skipAmbiguous = () => {
    setAmbiguousQueue((prev) => prev.slice(1));
  };

  const removeItem = (productId: string) => {
    const idx = billItems.findIndex((i) => i.productId === productId);
    if (idx < 0) return;
    const removed = billItems[idx];
    setBillItems((prev) => prev.filter((i) => i.productId !== productId));
    showToast(`Removed ${removed.name}`, "Undo", () => {
      setBillItems((prev) => {
        if (prev.some((i) => i.productId === removed.productId)) return prev;
        const next = [...prev];
        next.splice(Math.min(idx, next.length), 0, removed);
        return next;
      });
    });
  };

  const updateItemQty = (productId: string, newQty: number) => {
    if (!Number.isFinite(newQty) || newQty <= 0) {
      removeItem(productId);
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

  const handleClearBill = () => {
    if (billItems.length === 0) return;
    const previous = billItems;
    setBillItems([]);
    showToast("Bill cleared", "Undo", () => setBillItems(previous));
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
    setShowUnmatched(false);
    showToast(`Saved bill · ₹${saved.total.toFixed(2)} (${saved.items.length} items)`);
  };

  const handleAddUnmatchedProduct = async (values: {
    name: string;
    aliases: string[];
    unit: Unit;
    price: number;
  }) => {
    const clause = pendingClause;
    await upsertProduct(values);
    const list = await getAllProducts();
    setProducts(list);
    setPendingClause(null);
    if (!clause) {
      showToast(`Added “${values.name}” to products`);
      return;
    }
    setUnmatchedNotices((prev) => prev.filter((n) => n.clause !== clause));
    applyParsedTranscript(clause, list);
    showToast(`Added “${values.name}” to products`);
  };

  const filteredManualProducts = useMemo(() => {
    const q = manualSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 20);
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.aliases.some((a) => a.toLowerCase().includes(q)),
    );
  }, [products, manualSearch]);

  const quickAddProducts = useMemo(() => {
    const seen = new Set<string>();
    const list: Product[] = [];
    for (const p of products) {
      const key = p.name.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(p);
      if (list.length >= 8) break;
    }
    return list;
  }, [products]);

  const committedText = formatAsrWords(committedWords);
  const openText = formatAsrWords(openWords);
  const tailText = formatAsrWords(tailWords);
  const hasLiveTranscript = Boolean(committedText || openText || tailText);
  const lastTranscript = allTranscripts[allTranscripts.length - 1] ?? "";
  const activePrompt = ambiguousQueue[0] ?? null;

  const closeManual = () => {
    setShowManual(false);
    setManualSearch("");
  };

  let micMain = "Hold to speak";
  let micSub = "बोलने के लिए दबाए रखें";
  if (!engineInfo) {
    micMain = "Preparing voice…";
    micSub = "आवाज़ इंजन तैयार हो रहा है";
  } else if (isFinishing) {
    micMain = "Processing…";
    micSub = "समझ रहे हैं…";
  } else if (isRecording) {
    micMain = "Release to add items";
    micSub = "छोड़ने पर आइटम जुड़ेंगे";
  }

  return (
    <>
      <main className="billing-main max-w-2xl mx-auto px-4 pt-4 space-y-3">
        {!engineInfo && !asrError && (
          <section className="rounded-2xl bg-card border border-line p-3.5 space-y-2">
            <div className="flex justify-between gap-2 text-xs font-semibold text-ink">
              <span>{dlStage}</span>
              {dlProgress && dlProgress.total > 1 && (
                <span className="tabular-nums text-muted">
                  {(dlProgress.got / 1e6).toFixed(1)} /{" "}
                  {(dlProgress.total / 1e6).toFixed(1)} MB
                </span>
              )}
            </div>
            <div className="h-2 rounded-full bg-paper overflow-hidden">
              <div
                className="h-full bg-brand transition-all"
                style={{
                  width:
                    dlProgress && dlProgress.total > 0
                      ? `${Math.min(100, Math.round((dlProgress.got / dlProgress.total) * 100))}%`
                      : "35%",
                }}
              />
            </div>
          </section>
        )}

        {asrError && (
          <div className="flex items-start gap-2 text-sm text-danger bg-danger-soft border border-danger/20 rounded-2xl p-3">
            <AlertIcon className="w-5 h-5 shrink-0 mt-0.5" />
            <span>Voice engine error: {asrError}. Manual billing still works.</span>
          </div>
        )}
        {micWarning && (
          <div className="flex items-start gap-2 text-sm text-brand-dark bg-brand-soft border border-brand/20 rounded-2xl p-3">
            <AlertIcon className="w-5 h-5 shrink-0 mt-0.5" />
            <span>{micWarning}</span>
          </div>
        )}

        {unmatchedNotices.length > 0 && (
          <section className="rounded-2xl bg-card border border-line overflow-hidden">
            <button
              type="button"
              aria-expanded={showUnmatched}
              onClick={() => setShowUnmatched((v) => !v)}
              className="w-full min-h-12 px-3.5 flex items-center justify-between gap-2 text-left"
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-muted">
                <AlertIcon className="w-4 h-4 text-brand shrink-0" />
                {unmatchedNotices.length}{" "}
                {unmatchedNotices.length === 1 ? "phrase" : "phrases"} not understood
              </span>
              <ChevronDownIcon
                className={`w-4 h-4 text-muted shrink-0 transition-transform ${
                  showUnmatched ? "rotate-180" : ""
                }`}
              />
            </button>
            {showUnmatched && (
              <div className="border-t border-line divide-y divide-line">
                {unmatchedNotices.map((notice) => (
                  <div
                    key={notice.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-sm text-ink min-w-0 break-words">
                      “{notice.text}”
                    </span>
                    {notice.clause && (
                      <button
                        type="button"
                        onClick={() => {
                          setPendingClause(notice.clause ?? null);
                          setShowUnmatched(false);
                        }}
                        className="shrink-0 min-h-11 px-3 rounded-lg bg-brand-soft text-brand-dark text-xs font-bold hover:bg-brand/15"
                      >
                        Add product
                      </button>
                    )}
                  </div>
                ))}
                <div className="px-3.5 py-1.5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setUnmatchedNotices([]);
                      setShowUnmatched(false);
                    }}
                    className="min-h-11 px-3 rounded-lg text-sm font-semibold text-danger hover:bg-danger-soft"
                  >
                    Dismiss all
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        <section className="rounded-2xl bg-card border border-line shadow-sm overflow-hidden">
          <div className="px-3.5 py-2 border-b border-line flex items-center justify-between gap-2 bg-paper/60">
            <h2 className="text-sm font-bold text-ink">
              Current bill{" "}
              <span className="font-semibold text-muted">({billItems.length})</span>
            </h2>
            <div className="flex items-center gap-1">
              {billItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearBill}
                  className="min-h-11 px-2.5 rounded-lg text-xs font-semibold text-danger hover:bg-danger-soft"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowManual(true)}
                className="min-h-11 px-3 rounded-lg bg-brand-soft text-brand-dark text-xs font-bold inline-flex items-center gap-1 hover:bg-brand/15"
              >
                <PlusIcon className="w-4 h-4" />
                Add item
              </button>
            </div>
          </div>

          {billItems.length === 0 ? (
            <div className="px-4 pt-4 pb-5">
              {quickAddProducts.length > 0 ? (
                <>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-2 text-center">
                    Quick add
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2 max-w-md mx-auto">
                    {quickAddProducts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          addOrIncrementItem(p, 1);
                          showToast(`Added ${p.name} × 1`);
                        }}
                        className="min-h-11 px-3 py-2 rounded-xl bg-paper border border-line flex items-center justify-between gap-2 text-left text-sm font-semibold text-ink hover:border-brand active:scale-[0.98] transition"
                      >
                        <span className="truncate">{p.name}</span>
                        <span className="shrink-0 text-xs font-medium text-muted tabular-nums">
                          ₹{p.price}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="py-2 text-center text-sm text-muted">
                  Add products from the Products tab to use quick add.
                </p>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {billItems.map((item) => {
                const step = stepForUnit(item.unit);
                return (
                  <li key={item.productId} className="px-3.5 py-3 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[15px] font-bold text-ink break-words">
                          {item.name}
                        </div>
                        <div className="text-xs text-muted">
                          ₹{item.unitPrice} / {item.unit}
                        </div>
                      </div>
                      <div className="text-base font-extrabold text-ink tabular-nums shrink-0">
                        ₹{item.lineTotal.toFixed(2)}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Decrease ${item.name}`}
                          onClick={() =>
                            updateItemQty(
                              item.productId,
                              Math.max(step, roundQty(item.quantity - step)),
                            )
                          }
                          className="w-11 h-11 rounded-xl border border-line bg-paper text-ink grid place-items-center active:bg-line/60"
                        >
                          <MinusIcon className="w-4 h-4" />
                        </button>
                        <QtyInput
                          value={item.quantity}
                          label={`Quantity of ${item.name}`}
                          onCommit={(next) => updateItemQty(item.productId, next)}
                        />
                        <button
                          type="button"
                          aria-label={`Increase ${item.name}`}
                          onClick={() =>
                            updateItemQty(
                              item.productId,
                              roundQty(item.quantity + step),
                            )
                          }
                          className="w-11 h-11 rounded-xl border border-line bg-paper text-ink grid place-items-center active:bg-line/60"
                        >
                          <PlusIcon className="w-4 h-4" />
                        </button>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${item.name}`}
                        onClick={() => removeItem(item.productId)}
                        className="w-11 h-11 rounded-xl grid place-items-center text-danger hover:bg-danger-soft active:bg-danger-soft"
                      >
                        <TrashIcon className="w-5 h-5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>

      {toast && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(var(--tabbar-h)+var(--safe-bottom)+9.5rem)] md:bottom-[10rem] z-[60] w-[calc(100%-2rem)] max-w-md animate-fade-in">
          <div className="flex items-center justify-between gap-3 rounded-xl bg-ink text-white px-4 py-2.5 shadow-xl text-sm">
            <span className="flex items-center gap-2 min-w-0 break-words">
              <CheckIcon className="w-4 h-4 shrink-0 text-leaf-soft" />
              {toast.message}
            </span>
            {toast.actionLabel && (
              <button
                type="button"
                onClick={() => {
                  toast.onAction?.();
                  setToast(null);
                }}
                className="shrink-0 min-h-10 px-3 rounded-lg bg-white/15 text-brand-soft font-bold text-sm hover:bg-white/25"
              >
                {toast.actionLabel}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="billing-dock fixed inset-x-0 z-30 px-3 pb-2.5 md:px-4 md:pb-3">
        <div className="max-w-2xl mx-auto">
          <div className="flex justify-center mb-2">
            <div className="inline-flex items-center gap-2 max-w-full rounded-full border border-line bg-card/95 backdrop-blur px-3 py-1.5 shadow-sm">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isRecording
                    ? "bg-danger animate-pulse"
                    : engineInfo
                      ? "bg-leaf"
                      : "bg-brand"
                }`}
              />
              {isRecording && (
                <VoiceVisualizer
                  active
                  level={level}
                  visualizerBars={16}
                  className="w-10 shrink-0"
                />
              )}
              <p
                aria-live="polite"
                className="min-w-0 text-xs sm:text-sm leading-snug text-center line-clamp-2"
              >
                {hasLiveTranscript ? (
                  <>
                    <span className="text-ink">{committedText}</span>
                    {openText && <span className="text-muted"> {openText}</span>}
                    {tailText && (
                      <span className="text-muted/70 italic"> {tailText}</span>
                    )}
                  </>
                ) : isRecording ? (
                  <span className="text-ink/80">
                    Listening… बोलिए · छोड़ने पर आइटम जुड़ेंगे
                  </span>
                ) : lastTranscript ? (
                  <span className="text-muted">“{lastTranscript}”</span>
                ) : (
                  <SpeakHint />
                )}
              </p>
              {isFinishing && (
                <span className="text-xs font-semibold text-brand shrink-0">
                  Parsing…
                </span>
              )}
            </div>
          </div>

          <div className="bg-card/95 backdrop-blur border border-line rounded-2xl shadow-[0_8px_30px_rgba(28,25,23,0.12)] p-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-semibold text-muted uppercase tracking-wider">
                  Total
                </div>
                <div className="text-2xl font-extrabold text-ink leading-none tabular-nums">
                  ₹{total.toFixed(2)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <VoiceRecorder
                  recording={isRecording}
                  disabled={!engineInfo || isFinishing}
                  level={level}
                  mainLabel={micMain}
                  subLabel={micSub}
                  onStart={startRecording}
                  onStop={() => {
                    void stopRecording();
                  }}
                />
                <button
                  type="button"
                  disabled={billItems.length === 0}
                  onClick={handleSaveBill}
                  className="min-h-11 px-5 rounded-xl bg-leaf text-white text-sm font-bold shadow-sm hover:bg-leaf-dark active:scale-[0.98] disabled:bg-line disabled:text-muted/70 disabled:shadow-none transition"
                >
                  Save bill
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <BottomSheet
        open={activePrompt !== null}
        onClose={skipAmbiguous}
        title={
          ambiguousQueue.length > 1
            ? `Which item? (1 of ${ambiguousQueue.length})`
            : "Which item did you mean?"
        }
      >
        {activePrompt && (
          <div className="space-y-3">
            <p className="text-sm text-muted">
              Heard{" "}
              <strong className="text-ink">“{activePrompt.rawClause}”</strong>
              {" · "}qty {activePrompt.quantity}
              {activePrompt.spokenUnit ? ` ${activePrompt.spokenUnit}` : ""}
            </p>
            <div className="space-y-2">
              {activePrompt.candidates.map((c) => (
                <button
                  key={c.product.id}
                  type="button"
                  onClick={() => resolveAmbiguous(activePrompt, c.product)}
                  className="w-full min-h-14 px-3 py-2.5 rounded-xl bg-paper border border-line hover:border-brand active:scale-[0.99] flex items-center justify-between gap-3 text-left transition"
                >
                  <span className="min-w-0">
                    <span className="block text-base font-bold text-ink truncate">
                      {c.product.name}
                    </span>
                    <span className="block text-xs text-muted truncate">
                      heard “{c.matchedAlias}”
                      {c.product.aliases.length > 0
                        ? ` · ${c.product.aliases.slice(0, 3).join(", ")}`
                        : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-bold text-ink tabular-nums">
                    ₹{c.product.price}
                    <span className="text-xs font-medium text-muted">
                      /{c.product.unit}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={skipAmbiguous}
              className="w-full h-12 rounded-xl border border-line bg-card text-sm font-semibold text-muted hover:text-ink hover:bg-paper"
            >
              Skip this item
            </button>
          </div>
        )}
      </BottomSheet>

      <BottomSheet open={showManual} onClose={closeManual} title="Add item manually">
        <div className="space-y-3">
          <div className="relative">
            <SearchIcon className="w-5 h-5 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={manualSearch}
              onChange={(e) => setManualSearch(e.target.value)}
              placeholder="Search product… e.g. cheeni, Parle-G"
              className="w-full h-12 pl-10 pr-3 text-base rounded-xl border border-line bg-paper text-ink placeholder:text-muted/60 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25"
            />
          </div>

          {filteredManualProducts.length === 0 ? (
            <div className="py-4 text-center space-y-3">
              <p className="text-sm text-muted">
                No product matches “{manualSearch.trim()}”.
              </p>
              {manualSearch.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    const clause = manualSearch.trim();
                    closeManual();
                    setPendingClause(clause);
                  }}
                  className="min-h-11 px-4 rounded-xl bg-brand-soft text-brand-dark text-sm font-bold"
                >
                  Add “{manualSearch.trim()}” as new product
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredManualProducts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    addOrIncrementItem(p, 1);
                    showToast(`Added ${p.name} × 1`);
                  }}
                  className="w-full min-h-14 px-3 py-2 rounded-xl bg-paper border border-line hover:border-brand active:scale-[0.99] flex items-center justify-between gap-3 text-left transition"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-ink truncate">
                      {p.name}
                    </span>
                    {p.aliases.length > 0 && (
                      <span className="block text-xs text-muted truncate">
                        {p.aliases.slice(0, 3).join(", ")}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    <span className="text-sm font-bold text-ink tabular-nums">
                      ₹{p.price}
                      <span className="text-xs font-medium text-muted">
                        /{p.unit}
                      </span>
                    </span>
                    <span className="w-9 h-9 rounded-lg bg-brand-soft text-brand-dark grid place-items-center">
                      <PlusIcon className="w-4 h-4" />
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={closeManual}
            className="w-full h-12 rounded-xl bg-brand text-white text-sm font-bold hover:bg-brand-dark transition"
          >
            Done
          </button>
        </div>
      </BottomSheet>

      {pendingClause && (
        <ProductFormSheet
          key={pendingClause}
          open
          title="Add product"
          submitLabel="Add product"
          initial={{ name: pendingClause, aliases: [pendingClause] }}
          onClose={() => setPendingClause(null)}
          onSubmit={handleAddUnmatchedProduct}
        />
      )}
    </>
  );
}
