// Fetches the VM files listed in manifest.json: chunked (each chunk under 25 MiB for Cloudflare
// Pages), every chunk checked against its SHA-256, gzip files inflated in the browser, and the
// chunks kept in Cache Storage so a reload does not download them again.

export type Chunk = { path: string; size: number; sha256: string };
export type VmFile = {
  name: string; // file name in the VM directory, e.g. "rootfs.bin"
  dest: string | null; // path in the emscripten FS, or null (e.g. the .wasm)
  size: number; // decoded size in bytes
  encoding: "identity" | "gzip";
  chunks: Chunk[];
};
export type Manifest = {
  version: 1;
  buildId: string;
  createdAt: string;
  base: string; // directory of the chunks and of the emscripten module, relative to the page
  module: string; // emscripten ES module (QEMU), relative to base
  args: string[]; // QEMU command line (c2w's args.json)
  files: VmFile[];
  source: Record<string, string>; // build provenance (commit, c2w version, guest kernel)
};

export type Progress = (file: string, done: number, total: number) => void;
export type LoadStats = { fromNetwork: number; fromCache: number };

const CACHE_PREFIX = "periscope-vm-";

export async function fetchManifest(): Promise<Manifest> {
  const res = await fetch("manifest.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(`manifest.json: HTTP ${res.status}`);
  const m = (await res.json()) as Manifest;
  if (m.version !== 1) throw new Error(`manifest version ${m.version} is not supported`);
  return m;
}

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function openCache(buildId: string): Promise<Cache | null> {
  try {
    if (!("caches" in self)) return null;
    // Drop chunks of older builds; they are never needed again.
    for (const key of await caches.keys()) {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE_PREFIX + buildId) await caches.delete(key);
    }
    return await caches.open(CACHE_PREFIX + buildId);
  } catch {
    return null; // private mode, blocked storage: download every time
  }
}

async function getChunk(url: string, chunk: Chunk, cache: Cache | null, stats: LoadStats): Promise<Uint8Array<ArrayBuffer>> {
  let res: Response | undefined;
  if (cache) {
    try {
      res = await cache.match(url);
    } catch {
      res = undefined;
    }
  }
  const fromCache = !!res;
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  }
  const body = await res.arrayBuffer();
  const digest = hex(await crypto.subtle.digest("SHA-256", body));
  if (digest !== chunk.sha256 || body.byteLength !== chunk.size) {
    if (fromCache && cache) await cache.delete(url).catch(() => {});
    throw new Error(`${chunk.path}: SHA-256 or size mismatch (got ${digest}, ${body.byteLength} bytes)`);
  }
  if (fromCache) stats.fromCache += body.byteLength;
  else stats.fromNetwork += body.byteLength;
  if (cache && !fromCache) {
    await cache.put(url, new Response(body, { headers: { "Content-Type": "application/octet-stream" } })).catch(() => {});
  }
  return new Uint8Array(body);
}

// True if every byte is 0. Zero runs are skipped when copying, so the pages of the big,
// mostly empty disk image are never touched (the browser keeps them uncommitted).
function isZero(b: Uint8Array): boolean {
  if (b.byteOffset % 4 === 0 && b.byteLength % 4 === 0) {
    const w = new Uint32Array(b.buffer, b.byteOffset, b.byteLength / 4);
    for (let i = 0; i < w.length; i++) if (w[i] !== 0) return false;
    return true;
  }
  for (let i = 0; i < b.length; i++) if (b[i] !== 0) return false;
  return true;
}

export async function loadFile(m: Manifest, f: VmFile, onProgress: Progress, cache: Cache | null, stats: LoadStats): Promise<Uint8Array> {
  const out = new Uint8Array(f.size);
  const compressed = f.chunks.reduce((n, c) => n + c.size, 0);
  let fetched = 0;
  let written = 0;

  const place = (data: Uint8Array) => {
    if (written + data.length > out.length) throw new Error(`${f.name}: more data than the manifest size`);
    if (!isZero(data)) out.set(data, written);
    written += data.length;
  };

  if (f.encoding === "identity") {
    for (const c of f.chunks) {
      place(await getChunk(m.base + c.path, c, cache, stats));
      fetched += c.size;
      onProgress(f.name, fetched, compressed);
    }
  } else {
    const ds = new DecompressionStream("gzip");
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();
    const drain = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        place(value);
      }
    })();
    try {
      for (const c of f.chunks) {
        const data = await getChunk(m.base + c.path, c, cache, stats);
        await writer.write(data);
        fetched += c.size;
        onProgress(f.name, fetched, compressed);
      }
      await writer.close();
    } catch (e) {
      await writer.abort(e).catch(() => {});
      throw e;
    }
    await drain;
  }
  if (written !== f.size) throw new Error(`${f.name}: decoded ${written} bytes, manifest says ${f.size}`);
  return out;
}

export async function loadAll(m: Manifest, onProgress: Progress, stats: LoadStats): Promise<Map<string, Uint8Array>> {
  const cache = await openCache(m.buildId);
  const result = new Map<string, Uint8Array>();
  // Small files first, so a broken deployment fails fast.
  const order = [...m.files].sort((a, b) => a.size - b.size);
  for (const f of order) result.set(f.name, await loadFile(m, f, onProgress, cache, stats));
  return result;
}

// Drop every cached VM build (Settings > Clear downloaded VM).
export async function clearVmCache(): Promise<number> {
  let n = 0;
  try {
    for (const key of await caches.keys()) {
      if (key.startsWith(CACHE_PREFIX) && (await caches.delete(key))) n++;
    }
  } catch {}
  return n;
}
