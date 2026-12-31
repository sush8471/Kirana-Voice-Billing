import { fetchCachedBinary, gunzip, pickWasmBinary } from "./modelCache";

export interface AsrWord {
  text: string;
  start: number;
  end: number;
  join?: boolean;
}

export type AsrEvent =
  | { type: "commit"; words: AsrWord[] }
  | { type: "replace"; words: AsrWord[] }
  | { type: "partial"; open: AsrWord[]; tail: AsrWord[] }
  | { type: "eou"; at: number; p: number };

export interface AsrContextOptions {
  title?: string;
  description?: string;
  caption?: string;
  score?: number;
}

export interface AsrEngineInfo {
  threads: number;
  relaxedSimd: boolean;
  crossOriginIsolated: boolean;
  hasSetContext: boolean;
  modelLoadMs: number;
  fromCache: boolean;
}

export interface AsrCallbacks {
  onDownloadProgress?: (loadedBytes: number, totalBytes: number, stage: string) => void;
  onEvents?: (events: AsrEvent[]) => void;
  onError?: (error: string) => void;
}

const MODEL_FILE = "hi-mr-ur.tzf";
const MODEL_URL = "/models/hi-mr-ur.tzf.gz";
const VAD_URL = "/models/silero_vad.onnx.gz";
const LANG_CODE = "hi";

export class TinyAsrClient {
  private worker: Worker | null = null;
  private readyPromise: Promise<AsrEngineInfo> | null = null;
  private stopResolver: ((finishMs: number) => void) | null = null;

  async init(callbacks: AsrCallbacks = {}): Promise<AsrEngineInfo> {
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = (async () => {
      const canMT =
        typeof self !== "undefined" &&
        self.crossOriginIsolated &&
        typeof SharedArrayBuffer === "function";
      const threads = canMT
        ? Math.min(4, navigator.hardwareConcurrency || 1)
        : 1;

      callbacks.onDownloadProgress?.(0, 1, "Loading WASM & VAD…");
      const [stWasm, vadRes, mtWasm] = await Promise.all([
        pickWasmBinary("tinyasr"),
        fetchCachedBinary(VAD_URL).then((r) => gunzip(r.buffer)),
        threads > 1 ? pickWasmBinary("tinyasr-mt").catch(() => null) : Promise.resolve(null),
      ]);

      const worker = new Worker("/workers/asr-worker.js");
      this.worker = worker;

      const engineMeta = await new Promise<{
        threads: number;
        hasSetContext: boolean;
      }>((resolve, reject) => {
        worker.onmessage = (ev) => {
          const m = ev.data;
          if (m.type === "ready") {
            resolve({ threads: m.threads, hasSetContext: m.hasSetContext });
          } else if (m.type === "error") {
            reject(new Error(m.text));
          }
        };
        worker.onerror = (e) => reject(new Error(e.message || "Worker failed"));

        const transfer: Transferable[] = [stWasm.buffer, vadRes];
        if (mtWasm) transfer.push(mtWasm.buffer);

        worker.postMessage(
          {
            type: "init",
            wasm: stWasm.buffer,
            vad: vadRes,
            mt: mtWasm ? mtWasm.buffer : null,
            threads,
          },
          transfer,
        );
      });

      const { buffer: compressedModel, fromCache } = await fetchCachedBinary(
        MODEL_URL,
        (got, total) => callbacks.onDownloadProgress?.(got, total, "Downloading Hindi/Hinglish model…"),
      );

      callbacks.onDownloadProgress?.(1, 1, "Decompressing & loading model…");
      const modelBuf = await gunzip(compressedModel);

      const modelLoadMs = await new Promise<number>((resolve, reject) => {
        worker.onmessage = (ev) => {
          const m = ev.data;
          if (m.type === "loaded") {
            resolve(m.ms);
          } else if (m.type === "events") {
            callbacks.onEvents?.(m.ev);
          } else if (m.type === "stopped") {
            this.stopResolver?.(m.finishMs);
            this.stopResolver = null;
          } else if (m.type === "error") {
            callbacks.onError?.(m.text);
            reject(new Error(m.text));
          }
        };
        worker.postMessage(
          { type: "model", file: MODEL_FILE, buf: modelBuf },
          [modelBuf],
        );
      });

      // Keep ongoing message handler attached
      worker.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === "events") {
          callbacks.onEvents?.(m.ev);
        } else if (m.type === "stopped") {
          this.stopResolver?.(m.finishMs);
          this.stopResolver = null;
        } else if (m.type === "error") {
          callbacks.onError?.(m.text);
        }
      };

      return {
        threads: engineMeta.threads,
        relaxedSimd: stWasm.relaxed,
        crossOriginIsolated: Boolean(canMT),
        hasSetContext: engineMeta.hasSetContext,
        modelLoadMs,
        fromCache,
      };
    })();

    return this.readyPromise;
  }

  startSession(context?: AsrContextOptions) {
    if (!this.worker) throw new Error("ASR worker not initialized");
    this.worker.postMessage({
      type: "start",
      file: MODEL_FILE,
      lang: LANG_CODE,
      context,
    });
  }

  pushAudio(pcm16k: Float32Array) {
    if (!this.worker) return;
    this.worker.postMessage({ type: "audio", x: pcm16k }, [pcm16k.buffer]);
  }

  stopSession(): Promise<number> {
    if (!this.worker) return Promise.resolve(0);
    return new Promise((resolve) => {
      this.stopResolver = resolve;
      this.worker!.postMessage({ type: "stop" });
    });
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
  }
}

export function formatAsrWords(words: AsrWord[]): string {
  return words
    .map((w, i) => {
      if (w.text === "\n" || w.text === "\n\n") return w.text;
      return (i > 0 && !w.join ? " " : "") + w.text;
    })
    .join("");
}
