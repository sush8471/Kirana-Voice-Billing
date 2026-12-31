// Recognition Web Worker for tinyasr (WebAssembly).
// Adapted from https://github.com/dkaraush/tinyasr (commit c2e03f2) web/index.html (#threads-src + #worker-src)

let MEM = null;
let H = 0;
let ctl = null;
let runTask = null;

const mem = () => new Uint8Array(MEM.buffer);

function str(p) {
  if (!p) return null;
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}

const SPIN = 2000;

function parallel_for(n, task, ctx) {
  ctl[1] = n;
  ctl[4] = task;
  ctl[5] = ctx;
  Atomics.store(ctl, 2, 0);
  Atomics.store(ctl, 3, 0);
  Atomics.add(ctl, 0, 1);
  Atomics.notify(ctl, 0);
  for (;;) {
    const i = Atomics.add(ctl, 2, 1);
    if (i >= n) break;
    runTask(task, ctx, i);
  }
  for (let k = 0, done; (done = Atomics.load(ctl, 3)) < H; k++) {
    if (k > SPIN) Atomics.wait(ctl, 3, done, 1);
  }
}

async function instantiate(m, name) {
  const now = () => performance.now() / 1000;
  if (
    m.mt &&
    m.threads > 1 &&
    self.crossOriginIsolated &&
    typeof SharedArrayBuffer === "function"
  ) {
    const helpers = [];
    let timeout;
    try {
      MEM = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
      ctl = new Int32Array(new SharedArrayBuffer(64));
      const mod = new WebAssembly.Module(m.mt);
      const ex = new WebAssembly.Instance(mod, {
        env: { memory: MEM, now, parallel_for },
      }).exports;
      runTask = ex[name + "_web_task"];
      if (!runTask) throw new Error("not a threaded build");
      const STACK = 1 << 20;
      const alloc = ex[name + "_alloc"];
      await new Promise((resolve, reject) => {
        let up = 0;
        timeout = setTimeout(() => reject(new Error("helper startup timed out")), 10000);
        for (let k = 1; k < m.threads; k++) {
          const w = new Worker("/workers/asr-helper.js");
          helpers.push(w);
          w.onerror = w.onmessageerror = (e) => {
            e.preventDefault();
            reject(e);
          };
          w.onmessage = () => {
            if (++up === m.threads - 1) resolve();
          };
          w.postMessage({
            mod,
            name,
            memory: MEM,
            ctl,
            top: alloc(STACK) + STACK,
            tls: alloc(ex.__tls_size.value),
            spin: SPIN,
          });
        }
      });
      H = helpers.length;
      for (const w of helpers) {
        w.onerror = w.onmessageerror = w.onmessage = null;
      }
      return ex;
    } catch (err) {
      helpers.forEach((w) => w.terminate());
      runTask = null;
      H = 0;
      console.warn(name + ": falling back to single thread", err);
    } finally {
      clearTimeout(timeout);
    }
  }
  const ex = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), {
    env: { now },
  }).exports;
  MEM = ex.memory;
  H = 0;
  return ex;
}

let x = null;
const models = {};
const BEAM = 1;
let S = 0;
let M = 0;
let vad = null;

function put(b) {
  const p = x.tinyasr_alloc(b.length);
  mem().set(b, p);
  return [p, b.length];
}

function cstr(s) {
  return put(new TextEncoder().encode(s + "\0"));
}

function free([p, n]) {
  x.tinyasr_dealloc(p, n);
}

function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try {
    return f(p);
  } finally {
    x.tinyasr_dealloc(p, a.length * 4);
  }
}

function load(file, buf) {
  if (models[file]) return;
  const a = put(new Uint8Array(buf));
  const v = put(vad);
  const err = x.tinyasr_alloc(256);
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  free(a);
  free(v);
  const e = str(err);
  x.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || "could not load " + file);
  if (H) x.tinyasr_set_parallel_for(m, x.tinyasr_web_parallel_for(), 0, H + 1);
  models[file] = m;
}

function create(make, lang) {
  const l = cstr(lang || "");
  const err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const p = make(l[0], err, 512);
  const e = str(err);
  free(l);
  x.tinyasr_dealloc(err, 512);
  if (!p) throw new Error(e || "could not start recognition");
  return p;
}

const newSession = (lang) =>
  create((l, err, n) => x.tinyasr_session_new(M, l, x.tinyasr_clock(), BEAM, 0, err, n), lang);

function applyContext(session, context) {
  if (!session || typeof x.tinyasr_session_set_context !== "function") return;
  if (!context || (!context.title && !context.description && !context.caption)) {
    x.tinyasr_session_set_context(session, 0, 0, 0, 0);
    return;
  }
  const t = context.title ? cstr(context.title) : null;
  const d = context.description ? cstr(context.description) : null;
  const c = context.caption ? cstr(context.caption) : null;
  const score = typeof context.score === "number" ? context.score : 1.5;
  x.tinyasr_session_set_context(session, t ? t[0] : 0, d ? d[0] : 0, c ? c[0] : 0, score);
  if (t) free(t);
  if (d) free(d);
  if (c) free(c);
}

function stop() {
  if (!S) return 0;
  const t0 = performance.now();
  const ev = JSON.parse(str(x.tinyasr_session_finish(S)));
  const finishMs = performance.now() - t0;
  postMessage({ type: "events", ev });
  x.tinyasr_session_free(S);
  S = 0;
  return finishMs;
}

onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      vad = new Uint8Array(m.vad);
      x = await instantiate(m, "tinyasr");
      postMessage({
        type: "ready",
        threads: H + 1,
        hasSetContext: typeof x.tinyasr_session_set_context === "function",
      });
    } else if (m.type === "model") {
      const t = performance.now();
      load(m.file, m.buf);
      postMessage({ type: "loaded", file: m.file, ms: performance.now() - t });
    } else if (m.type === "start") {
      stop();
      M = models[m.file];
      if (!M) throw new Error("Model not loaded: " + m.file);
      S = newSession(m.lang);
      if (m.context) applyContext(S, m.context);
    } else if (m.type === "audio") {
      if (S) {
        const json = str(withPcm(m.x, (p) => x.tinyasr_session_push(S, p, m.x.length)));
        postMessage({ type: "events", ev: JSON.parse(json) });
      }
    } else if (m.type === "stop") {
      const finishMs = stop();
      postMessage({ type: "stopped", finishMs });
    }
  } catch (err) {
    postMessage({ type: "error", text: String((err && err.stack) || err) });
  }
};
