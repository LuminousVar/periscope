// Local static server for dist/ with the headers QEMU-Wasm needs (COOP/COEP for
// SharedArrayBuffer), mirroring _headers on Cloudflare Pages.
//   bun run web/serve.ts [--dir dist] [--port 8080] [--host 127.0.0.1] [--no-isolation]
// --no-isolation leaves COOP/COEP/CORP out, like GitHub Pages, to test web/public/coi-sw.js.
import { resolve, join, normalize, extname } from "node:path";
import { statSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (name: string, def: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const root = resolve(opt("--dir", resolve(import.meta.dir, "../dist")));
const port = Number(opt("--port", "8080"));
const hostname = opt("--host", "127.0.0.1");
const isolation = !args.includes("--no-isolation");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
  ".part": "application/octet-stream",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

function headersFor(path: string): Headers {
  const h = new Headers({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Type": TYPES[extname(path)] ?? "application/octet-stream",
  });
  if (isolation) {
    h.set("Cross-Origin-Opener-Policy", "same-origin");
    h.set("Cross-Origin-Embedder-Policy", "require-corp");
    h.set("Cross-Origin-Resource-Policy", "same-origin");
  }
  if (path.startsWith("/vm/") || path.startsWith("/assets/")) h.set("Cache-Control", "public, max-age=31536000, immutable");
  else h.set("Cache-Control", "no-cache");
  return h;
}

const server = Bun.serve({
  port,
  hostname,
  async fetch(req) {
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405 });
    let path = decodeURIComponent(new URL(req.url).pathname);
    if (path.endsWith("/")) path += "index.html";
    const file = normalize(join(root, path));
    if (!file.startsWith(root + "/")) return new Response("forbidden", { status: 403 });
    try {
      if (!statSync(file).isFile()) throw new Error("not a file");
    } catch {
      return new Response("not found", { status: 404, headers: headersFor("/404") });
    }
    return new Response(req.method === "HEAD" ? null : Bun.file(file), { headers: headersFor(path) });
  },
});

console.log(`serving ${root} at http://${server.hostname}:${server.port}/ (COOP/COEP ${isolation ? "on" : "off"})`);
