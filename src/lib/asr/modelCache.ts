// Model & WASM download, gzip decompression, and Cache Storage persistence.

const CACHE_NAME = "tinyasr-assets-v1";

export async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  if (typeof DecompressionStream === "undefined") {
    throw new Error(
      "This browser does not support DecompressionStream (gzip). Please use a modern Chrome, Edge, or Safari.",
    );
  }
  return new Response(
    new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
}

export async function fetchCachedBinary(
  url: string,
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) {
        const buf = await hit.arrayBuffer();
        onProgress?.(buf.byteLength, buf.byteLength);
        return { buffer: buf, fromCache: true };
      }
    } catch {
      // Ignore Cache Storage errors (e.g. private browsing restrictions)
    }
  }

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  }

  const total = Number(res.headers.get("content-length")) || 0;
  let buffer: ArrayBuffer;

  if (res.body && onProgress) {
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let got = 0;
    onProgress(0, total);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.byteLength;
      onProgress(got, total);
    }
    buffer = await new Blob(parts as BlobPart[]).arrayBuffer();
  } else {
    buffer = await res.arrayBuffer();
  }

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(
        url,
        new Response(buffer.slice(0), {
          headers: { "Content-Type": "application/octet-stream" },
        }),
      );
    } catch {
      // Ignore Cache Storage write failures
    }
  }

  return { buffer, fromCache: false };
}

export async function pickWasmBinary(
  baseName: "tinyasr" | "tinyasr-mt",
): Promise<{ buffer: ArrayBuffer; relaxed: boolean }> {
  try {
    const { buffer } = await fetchCachedBinary(`/wasm/${baseName}-relaxed.wasm`);
    if (WebAssembly.validate(buffer)) {
      return { buffer, relaxed: true };
    }
  } catch {
    // Fallback to standard SIMD build
  }
  const { buffer } = await fetchCachedBinary(`/wasm/${baseName}.wasm`);
  return { buffer, relaxed: false };
}
