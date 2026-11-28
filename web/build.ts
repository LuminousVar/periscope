// Builds dist/: the frontend (Bun bundler) plus the VM files from c2w's raw output, split into
// chunks under 25 MiB (Cloudflare Pages' per-file limit) with a SHA-256 per chunk in
// manifest.json. Large files are gzipped first; the page inflates them with DecompressionStream.
//
//   bun run web/build.ts [--vm out/c2w] [--out dist] [--no-vm]
//
// --vm is the directory c2w --to-js wrote with LOAD_MODE=raw (out.js, *.wasm, args.json, pack/).
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createGzip } from "node:zlib";
import { execFileSync } from "node:child_process";

const CHUNK = 24 * 1024 * 1024; // < 25 MiB
const GZIP_MIN = 1024 * 1024; // gzip files at least this large ...
const NO_GZIP = new Set(["bzImage"]); // ... except ones that are already compressed

const repo = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);
const opt = (name: string, def: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? resolve(args[i + 1]) : def;
};
const vmDir = opt("--vm", join(repo, "out/c2w"));
const dist = opt("--out", join(repo, "dist"));
const withVm = !args.includes("--no-vm");

type Chunk = { path: string; size: number; sha256: string };
type VmFile = { name: string; dest: string | null; size: number; sha256: string; encoding: "identity" | "gzip"; chunks: Chunk[] };

function log(msg: string) {
  console.log(`[build] ${msg}`);
}

// ---- frontend ---------------------------------------------------------------------------------
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
const fe = await Bun.build({
  entrypoints: [join(import.meta.dir, "index.html")],
  outdir: dist,
  minify: true,
  sourcemap: "linked",
  naming: { entry: "[name].[ext]", chunk: "assets/[name]-[hash].[ext]", asset: "assets/[name]-[hash].[ext]" },
});
if (!fe.success) {
  for (const l of fe.logs) console.error(l);
  process.exit(1);
}
copyFileSync(join(repo, "_headers"), join(dist, "_headers"));
// web/public/* is served as is at the site root (coi-sw.js must sit next to index.html).
for (const n of readdirSync(join(import.meta.dir, "public"))) copyFileSync(join(import.meta.dir, "public", n), join(dist, n));
log(`frontend: ${fe.outputs.map((o) => o.path.replace(dist + "/", "")).join(", ")}`);

if (!withVm) {
  log("--no-vm: frontend only");
  process.exit(0);
}

// ---- VM files ---------------------------------------------------------------------------------
for (const need of ["out.js", "args.json", "pack"]) {
  if (!existsSync(join(vmDir, need))) {
    console.error(`${vmDir} has no ${need}. Run the c2w conversion with --build-arg LOAD_MODE=raw first.`);
    process.exit(1);
  }
}
const wasmName = readdirSync(vmDir).find((n) => n.endsWith(".wasm"));
if (!wasmName) {
  console.error(`${vmDir} has no .wasm`);
  process.exit(1);
}
const qemuArgs: string[] = JSON.parse(readFileSync(join(vmDir, "args.json"), "utf8"));
if (!Array.isArray(qemuArgs) || !qemuArgs.every((a) => typeof a === "string")) throw new Error("args.json is not a string array");

const inputs: Array<{ src: string; name: string; dest: string | null }> = [{ src: join(vmDir, wasmName), name: wasmName, dest: null }];
for (const n of readdirSync(join(vmDir, "pack")).sort()) {
  inputs.push({ src: join(vmDir, "pack", n), name: n, dest: `/pack/${n}` });
}

// Chunks go to a staging dir first; the final directory name is the build id, derived from the
// content, so every published path is immutable.
const staging = join(dist, "vm", "_staging");
mkdirSync(staging, { recursive: true });

async function pack(src: string, name: string, dest: string | null): Promise<VmFile> {
  const size = statSync(src).size;
  const encoding: VmFile["encoding"] = size >= GZIP_MIN && !NO_GZIP.has(name) ? "gzip" : "identity";
  const rawHash = createHash("sha256");
  const chunks: Chunk[] = [];
  let buf: Buffer[] = [];
  let bufLen = 0;
  const flush = () => {
    if (bufLen === 0) return;
    const data = Buffer.concat(buf, bufLen);
    const path = `${name}.${String(chunks.length).padStart(3, "0")}.part`;
    writeFileSync(join(staging, path), data);
    chunks.push({ path, size: data.length, sha256: createHash("sha256").update(data).digest("hex") });
    buf = [];
    bufLen = 0;
  };
  const push = (b: Buffer) => {
    let off = 0;
    while (off < b.length) {
      const take = Math.min(CHUNK - bufLen, b.length - off);
      buf.push(b.subarray(off, off + take));
      bufLen += take;
      off += take;
      if (bufLen === CHUNK) flush();
    }
  };

  const raw = createReadStream(src, { highWaterMark: 4 * 1024 * 1024 });
  if (encoding === "gzip") {
    const gz = createGzip({ level: 6 });
    raw.on("data", (b: Buffer) => rawHash.update(b));
    raw.pipe(gz);
    for await (const b of gz) push(b as Buffer);
  } else {
    for await (const b of raw) {
      rawHash.update(b as Buffer);
      push(b as Buffer);
    }
  }
  flush();
  const packed = chunks.reduce((n, c) => n + c.size, 0);
  log(`${name}: ${(size / 1048576).toFixed(1)} MiB -> ${chunks.length} chunk(s), ${(packed / 1048576).toFixed(1)} MiB (${encoding})`);
  return { name, dest, size, sha256: rawHash.digest("hex"), encoding, chunks };
}

const files: VmFile[] = [];
for (const i of inputs) files.push(await pack(i.src, i.name, i.dest));

const idHash = createHash("sha256");
idHash.update(JSON.stringify(qemuArgs));
idHash.update(readFileSync(join(vmDir, "out.js")));
for (const f of files) idHash.update(`${f.name}:${f.sha256}\n`);
const buildId = idHash.digest("hex").slice(0, 16);
const vmBase = join(dist, "vm", buildId);
mkdirSync(vmBase, { recursive: true });
for (const n of readdirSync(staging)) {
  copyFileSync(join(staging, n), join(vmBase, n));
}
rmSync(staging, { recursive: true, force: true });
copyFileSync(join(vmDir, "out.js"), join(vmBase, "out.js"));

const git = (...a: string[]) => {
  try {
    return execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
};
const kver = /^ARG KVER=(\S+)/m.exec(readFileSync(join(repo, "guest/Dockerfile"), "utf8"))?.[1] ?? "";
const manifest = {
  version: 1,
  buildId,
  createdAt: new Date().toISOString(),
  base: `vm/${buildId}/`,
  module: "out.js",
  args: qemuArgs,
  files,
  source: {
    commit: process.env.GITHUB_SHA || git("rev-parse", "HEAD"),
    c2w: git("-C", "c2w", "describe", "--tags", "--always") || "v0.8.5",
    kernel: kver,
  },
};
writeFileSync(join(dist, "manifest.json"), JSON.stringify(manifest, null, 2));

const biggest = Math.max(...readdirSync(vmBase).map((n) => statSync(join(vmBase, n)).size));
if (biggest >= 25 * 1024 * 1024) throw new Error(`a file in ${vmBase} is ${biggest} bytes, over 25 MiB`);
const total = files.reduce((n, f) => n + f.chunks.reduce((m, c) => m + c.size, 0), 0);
log(`manifest: build ${buildId}, ${files.length} files, ${(total / 1048576).toFixed(1)} MiB to download, largest file ${(biggest / 1048576).toFixed(1)} MiB`);
log(`dist: ${dist}`);
void basename;
