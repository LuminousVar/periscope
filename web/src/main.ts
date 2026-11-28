import "@xterm/xterm/css/xterm.css";
import "./style.css";
import { WindowManager } from "./desktop/wm";
import { mountBoot, mountDock, mountTopbar, toast } from "./desktop/shell";
import { icons } from "./desktop/icons";
import { createTerminal } from "./apps/terminal";
import { createLab } from "./apps/lab";
import { createAgent } from "./apps/agent";
import { createSettings } from "./apps/settings";
import { createSystem } from "./apps/system";
import { prefs } from "./prefs";
import { Vm } from "./vm";

// ---- cross-origin isolation --------------------------------------------------------------------
// QEMU-Wasm needs SharedArrayBuffer, so the page must be cross-origin isolated (COOP + COEP).
// Cloudflare Pages and web/serve.ts send those headers. Hosts that cannot (GitHub Pages) get them
// from coi-sw.js, a service worker that adds them; it needs one reload to take control.
async function ensureIsolation(): Promise<boolean> {
  if (crossOriginIsolated) return true;
  if (!("serviceWorker" in navigator) || !isSecureContext) return false;
  let tried = false;
  try {
    tried = sessionStorage.getItem("ebpf-lab.coi-reload") === "1";
  } catch {}
  if (tried) return false;
  try {
    await navigator.serviceWorker.register("./coi-sw.js", { scope: "./" });
    await navigator.serviceWorker.ready;
    sessionStorage.setItem("ebpf-lab.coi-reload", "1");
  } catch {
    return false;
  }
  location.reload();
  return new Promise(() => {}); // the reload takes over
}

const root = document.getElementById("desktop")!;
const params = new URLSearchParams(location.search);
const net = params.get("net") ?? "";
const relayUrl = net.startsWith("delegate=") ? net.slice("delegate=".length) : "";
const selftest = params.get("selftest") === "1";
const relayHost = relayUrl ? (() => { try { return new URL(relayUrl).host; } catch { return relayUrl; } })() : "";

const boot = mountBoot(root);

async function main() {
  if (!(await ensureIsolation())) {
    boot.update({
      phase: "error",
      text: "This page is not cross-origin isolated, so QEMU-Wasm cannot start.",
      detail: "Serve it with COOP/COEP headers (Cloudflare Pages via _headers, or bun run web/serve.ts), over https or localhost.",
    });
    return;
  }
  try {
    sessionStorage.removeItem("ebpf-lab.coi-reload");
  } catch {}
  if (typeof DecompressionStream === "undefined" || !crypto?.subtle) {
    boot.update({ phase: "error", text: "This browser lacks DecompressionStream or WebCrypto.", detail: "Use a current Chrome, Edge, or Firefox." });
    return;
  }

  const layer = document.createElement("div");
  layer.className = "windows";
  root.appendChild(layer);
  const wm = new WindowManager(layer);
  const topbar = mountTopbar(root, wm, relayHost);

  const terminal = createTerminal(wm, Number(prefs.get("fontSize", "14")) || 14);
  const vm = new Vm({ term: terminal.term, slave: terminal.slave, relayUrl, selftest });
  terminal.onFit((cols, rows) => vm.setWinsize(cols, rows));
  // The guest's prompt sets the window title (OSC 0) on every prompt; the first one means the
  // shell is up. A selftest autorun prints before the first prompt, so its header counts too.
  terminal.onTitle(() => vm.shellReady());
  terminal.onLine((l) => {
    if (l.startsWith("== guest-selftest")) vm.shellReady();
  });

  const running = () => vm.status.phase === "running";
  createLab(wm, terminal, running);
  createAgent(wm);
  createSettings(wm, terminal, relayUrl);
  createSystem(wm, vm);

  mountDock(root, wm, [
    { id: "terminal", label: "Terminal", icon: icons.terminal },
    { id: "lab", label: "eBPF Lab", icon: icons.lab },
    { id: "agent", label: "EDR Agent", icon: icons.agent },
    { id: "settings", label: "Settings", icon: icons.settings },
    { id: "system", label: "System", icon: icons.system },
  ]);

  let resumeNoted = false;
  vm.addEventListener("status", () => {
    topbar.setStatus(vm.status);
    if (vm.status.phase === "resume" && !resumeNoted) {
      resumeNoted = true;
      terminal.term.write("\x1b[2m[ resuming the VM from its snapshot; the shell appears in a few seconds ]\x1b[0m\r\n");
    }
    boot.update(vm.status);
    if (vm.status.phase === "resume" || vm.status.phase === "session" || vm.status.phase === "running") boot.dismiss();
  });
  vm.addEventListener("ready", () => {
    terminal.fit();
    terminal.term.focus();
  });

  // For the CI smoke test and for copy-out.
  (window as any).ebpfLab = { term: terminal.term, vm, dump: () => terminal.dump() };

  toast(
    root,
    `<strong>Every reload is a new machine.</strong> Fresh machine-id and hostname each time. If you install an EDR agent here, each reload registers a new host: lab tenant only.`,
  );

  window.addEventListener("resize", () => terminal.fit());
  await vm.start();
}

main().catch((e) => {
  console.error(e);
  boot.update({ phase: "error", text: `Boot failed: ${e?.message ?? e}` });
});
