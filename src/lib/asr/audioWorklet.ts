// Microphone capture + AudioWorklet resampling to mono Float32 16 kHz [-1, 1].
// Adapted from https://github.com/dkaraush/tinyasr (commit c2e03f2) web/index.html (openMic)

export interface MicHandle {
  stream: MediaStream;
  ctx: AudioContext;
  close: () => void;
}

const WORKLET_PROCESSOR_CODE = `
class Resample16kProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.r = sampleRate / 16000;
    this.t = 0;
    this.p = 0;
    this.q = 0;
    this.o = [];
  }
  process(inputs) {
    const c = inputs[0]?.[0];
    if (!c) return true;
    const r = this.r;
    const n = c.length;
    const x = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const a = j > 0 ? c[j - 1] : this.p;
      const b = c[j];
      const d = j + 1 < n ? c[j + 1] : c[j];
      x[j] = r >= 2 ? (a + b + d) / 3 : b;
    }
    let t = this.t;
    while (t < n - 1) {
      const k = Math.floor(t);
      const f = t - k;
      const a = k < 0 ? this.q : x[k];
      this.o.push(a + (x[k + 1] - a) * f);
      t += r;
    }
    this.t = t - n;
    this.p = c[n - 1];
    this.q = x[n - 1];
    if (this.o.length >= 640) {
      const out = Float32Array.from(this.o);
      this.o = [];
      this.port.postMessage(out, [out.buffer]);
    }
    return true;
  }
}
registerProcessor("resample-16k", Resample16kProcessor);
`;

export async function openMic(
  raw: boolean,
  onChunk: (pcm16k: Float32Array) => void,
): Promise<MicHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: raw
      ? {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        }
      : { channelCount: 1 },
  });

  const ctx = new AudioContext();
  const blobUrl = URL.createObjectURL(
    new Blob([WORKLET_PROCESSOR_CODE], { type: "text/javascript" }),
  );
  try {
    await ctx.audioWorklet.addModule(blobUrl);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }

  const src = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "resample-16k");
  node.port.onmessage = (ev: MessageEvent<Float32Array>) => onChunk(ev.data);
  src.connect(node);
  if (ctx.state === "suspended") await ctx.resume();

  return {
    stream,
    ctx,
    close: () => {
      node.disconnect();
      src.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
    },
  };
}
