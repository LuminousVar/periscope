// Builds dist/: the frontend (Bun bundler) plus the VM files from c2w's raw output, split into
// chunks under 25 MiB (Cloudflare Pages' per-file limit) with a SHA-256 per chunk in
// manifest.json. Large files are gzipped first; the page inflates them with DecompressionStream.
//
//   bun run web/build.ts [--vm out/c2w] [--out dist] [--no-vm]
//
// --vm is the directory c2w --to-js wrote with LOAD_MODE=raw (out.js, *.wasm, args.json, pack/).
import { createHash } from "node:crypto";
import { createReadStream, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync, readFileSync } from "node:fs";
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
// web/public/ is served as is at the site root (coi-sw.js must sit next to index.html; wallpapers/).
cpSync(join(import.meta.dir, "public"), dist, { recursive: true });

// ---- documentation (the Documentation window) ---------------------------------------------------
// Each Markdown file becomes an HTML fragment in dist/docs/, plus docs/index.json for the list.
// Links between these files become "#doc:<slug>" so the window can follow them.
const DOCS = [
  { slug: "guide", file: "docs/USING.md", title: "Using Periscope", summary: "Terminal, browser, probes, settings, limits" },
  { slug: "relay", file: "docs/RELAY.md", title: "Connecting to the internet", summary: "Run the relay on your own server" },
  { slug: "overview", file: "README.md", title: "Project overview", summary: "Deploying, running locally, layout" },
  { slug: "architecture", file: "docs/ARCHITECTURE.md", title: "Architecture", summary: "Image, snapshot, page, resume, limits" },
  { slug: "unkernel", file: "docs/UNKERNEL.md", title: "Why not unkernel", summary: "The kernel choice, explained" },
  { slug: "versions", file: "VERSIONS.md", title: "Pinned versions", summary: "Every upstream input and its pin" },
  { slug: "credits", file: "docs/CREDITS.md", title: "Credits", summary: "Wallpapers and third-party software" },
];
const bySource = new Map(DOCS.map((d) => [basename(d.file).toLowerCase(), d.slug]));
const slugify = (t: string) =>
  t.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "").replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-");
function renderDoc(md: string): string {
  let html = Bun.markdown.html(md);
  // the README's logo points at files in the repository: show its alt text here
  html = html.replace(/<picture>[\s\S]*?alt="([^"]*)"[\s\S]*?<\/picture>/g, "$1");
  // ids on h2/h3, for anchors
  html = html.replace(/<(h[23])>([\s\S]*?)<\/\1>/g, (_m, tag, inner) => `<${tag} id="${slugify(inner)}">${inner}</${tag}>`);
  // links: other docs -> #doc:slug[:anchor]; web -> new tab; anything else (repo paths) -> plain text
  html = html.replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/g, (_m, href: string, text: string) => {
    if (/^https?:\/\//.test(href)) return `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    if (href.startsWith("#")) return `<a href="#doc::${href.slice(1)}">${text}</a>`;
    const m = /([^/]+\.md)(?:#(.*))?$/i.exec(href);
    const slug = m && bySource.get(m[1].toLowerCase());
    if (slug) return `<a href="#doc:${slug}${m![2] ? ":" + m![2] : ""}">${text}</a>`;
    return `<span class="path">${text}</span>`;
  });
  return html.replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, "</table></div>");
}
mkdirSync(join(dist, "docs"), { recursive: true });
const docIndex: Array<{ slug: string; title: string; summary: string }> = [];
for (const d of DOCS) {
  const src = join(repo, d.file);
  if (!existsSync(src)) {
    log(`docs: ${d.file} missing, skipped`);
    continue;
  }
  writeFileSync(join(dist, "docs", `${d.slug}.html`), renderDoc(readFileSync(src, "utf8")));
  docIndex.push({ slug: d.slug, title: d.title, summary: d.summary });
}
writeFileSync(join(dist, "docs", "index.json"), JSON.stringify(docIndex));
log(`docs: ${docIndex.length} documents`);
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
