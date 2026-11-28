import "@xterm/xterm/css/xterm.css";
import "./style.css";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { openpty } from "xterm-pty";
import { fetchManifest, loadAll, type Manifest } from "./loader";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $("status");
const progressEl = $("progress");
const progressBar = $<HTMLProgressElement>("progress-bar");
const progressText = $("progress-text");
const buildEl = $("build");
const relayInput = $<HTMLInputElement>("relay-url");

function setStatus(text: string, kind: "info" | "ok" | "error" = "info") {
  statusEl.textContent = text;
  statusEl.dataset.kind = kind;
}

function fail(msg: string): never {
  setStatus(msg, "error");
  throw new Error(msg);
}

// ---- query parameters -------------------------------------------------------------------------
// ?net=delegate=wss://host/path  c2w-net over WebSocket (the only mode that can carry agent traffic)
// ?selftest=1                    run guest-selftest on the console after boot (used by CI)
const params = new URLSearchParams(location.search);
const net = params.get("net") ?? "";
const relayUrl = net.startsWith("delegate=") ? net.slice("delegate=".length) : "";
const selftest = params.get("selftest") === "1";

try {
  relayInput.value = relayUrl || localStorage.getItem("ebpf-lab-relay") || "";
} catch {
  relayInput.value = relayUrl;
}
$("relay-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const v = relayInput.value.trim();
  const q = new URLSearchParams(location.search);
  if (v) {
    if (!/^wss?:\/\//.test(v)) {
      setStatus("Relay URL must start with wss:// (or ws:// for localhost)", "error");
      return;
    }
    q.set("net", "delegate=" + v);
  } else {
    q.delete("net");
  }
  try {
    if (v) localStorage.setItem("ebpf-lab-relay", v);
    else localStorage.removeItem("ebpf-lab-relay");
  } catch {}
  location.search = q.toString();
});

// ---- environment checks -----------------------------------------------------------------------
if (!crossOriginIsolated) {
  fail("This page is not cross-origin isolated (COOP/COEP headers missing), so SharedArrayBuffer is off and QEMU cannot start.");
}
if (typeof DecompressionStream === "undefined" || !crypto?.subtle) {
  fail("This browser lacks DecompressionStream or WebCrypto. Use a current Chrome, Edge, or Firefox over https or localhost.");
}

// ---- terminal ---------------------------------------------------------------------------------
const term = new Terminal({
  scrollback: 20000,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontSize: 14,
  convertEol: false,
  theme: { background: "#0b0e14" },
});
const fit = new FitAddon();
term.loadAddon(fit);
term.open($("terminal"));
fit.fit();
const { master, slave } = openpty();
term.loadAddon(master);

// For the CI smoke test and for copy-out: the whole terminal buffer as text.
(window as any).ebpfLab = {
  term,
  dump(): string {
    const b = term.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
    return lines.join("\n");
  },
};

$("run-selftest").addEventListener("click", () => {
  term.input("guest-selftest\r", true);
  term.focus();
});

function randomHex(bytes: number): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function randomMac(): string {
  // locally administered, unicast
  const b = crypto.getRandomValues(new Uint8Array(5));
  return ["02", ...Array.from(b, (x) => x.toString(16).padStart(2, "0"))].join(":");
}

function infoFile(): string {
  // Read by /usr/local/libexec/c2w-handshake in the guest.
  const lines = [
    `t: ${Math.round(Date.now() / 1000)}`,
    `r: ${randomHex(64)}`,
    `h: ebpf-lab-${randomHex(3)}`,
    `s: ${term.cols} ${term.rows}`,
  ];
  if (relayUrl) lines.push(`n: ${randomMac()}`);
  if (selftest) lines.push("x: selftest");
  return lines.join("\n") + "\n";
}

const mb = (n: number) => (n / 1048576).toFixed(0);

async function boot() {
  setStatus("Fetching manifest");
  const manifest: Manifest = await fetchManifest();
  buildEl.textContent = `build ${manifest.buildId} · ${manifest.source.kernel ?? ""} · ${manifest.source.commit?.slice(0, 7) ?? ""}`;

  const totals = new Map<string, number>(manifest.files.map((f) => [f.name, f.chunks.reduce((n, c) => n + c.size, 0)]));
  const all = [...totals.values()].reduce((a, b) => a + b, 0);
  const done = new Map<string, number>();
  progressEl.hidden = false;
  setStatus("Downloading the VM (cached after the first visit)");
  const files = await loadAll(manifest, (name, d) => {
    done.set(name, d);
    const sum = [...done.values()].reduce((a, b) => a + b, 0);
    progressBar.value = sum / all;
    progressText.textContent = `${name}: ${mb(d)}/${mb(totals.get(name)!)} MiB · total ${mb(sum)}/${mb(all)} MiB`;
  });
  progressEl.hidden = true;

  const wasm = manifest.files.find((f) => f.name.endsWith(".wasm"));
  if (!wasm) fail("manifest has no .wasm file");

  setStatus(relayUrl ? `Resuming the VM (network via ${relayUrl})` : "Resuming the VM (no network)");
  const moduleUrl = new URL(manifest.base + manifest.module, location.href).href;
  const Module: any = {
    arguments: manifest.args,
    wasmBinary: files.get(wasm.name)!.buffer,
    mainScriptUrlOrBlob: moduleUrl,
    pty: slave,
    print: (s: string) => console.log("[qemu]", s),
    printErr: (s: string) => console.warn("[qemu]", s),
    preRun: [] as Array<(mod: any) => void>,
  };
  if (relayUrl) Module.websocket = { url: relayUrl };

  Module.preRun.push((mod: any) => {
    try {
      mod.FS.mkdir("/pack");
    } catch {}
    for (const f of manifest.files) {
      if (!f.dest) continue;
      mod.FS.writeFile(f.dest, files.get(f.name)!, { canOwn: true });
    }
    mod.FS.writeFile("/pack/info", infoFile());
  });

  // xterm-pty and emscripten's TTY: poll() must see pty readability (same as c2w's example).
  const readableCallbacks: any[] = [];
  slave.onReadable(() => {
    readableCallbacks.splice(0).forEach((cb) => cb());
  });
  Module.preRun.push((mod: any) => {
    mod.TTY.stream_ops.poll = (_stream: unknown, _timeout: number, notifyCallback: any) => {
      if (slave.readable) return 1;
      if (notifyCallback != null) {
        notifyCallback.registerCleanupFunc(() => {
          const i = readableCallbacks.indexOf(notifyCallback);
          if (i !== -1) readableCallbacks.splice(i, 1);
        });
        readableCallbacks.push(notifyCallback);
      }
      return 0;
    };
  });

  const { default: initEmscriptenModule } = await import(/* webpackIgnore: true */ moduleUrl);
  await initEmscriptenModule(Module);
  setStatus("VM running. Click the terminal to type.", "ok");
  term.focus();
}

window.addEventListener("resize", () => fit.fit());
boot().catch((e) => {
  console.error(e);
  setStatus(`Boot failed: ${e?.message ?? e}`, "error");
});
