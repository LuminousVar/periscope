// The System window: what is running (build, VM shape), how the boot went, and the browser.
import type { WindowManager } from "../desktop/wm";
import type { Vm } from "../vm";
import { icons } from "../desktop/icons";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const mib = (n: number) => `${(n / 1048576).toFixed(1)} MiB`;
const secs = (ms?: number) => (ms === undefined ? "…" : `${(ms / 1000).toFixed(1)} s`);

export function createSystem(wm: WindowManager, vm: Vm) {
  const win = wm.create({ id: "system", title: "System", icon: icons.system, width: 560, height: 560, minWidth: 340, minHeight: 300 });

  const render = async () => {
    const m = vm.manifest;
    const shape = vm.shape();
    const t = vm.timings;
    let mem = "not available in this browser";
    const pm = (performance as any).measureUserAgentSpecificMemory;
    if (crossOriginIsolated && typeof pm === "function") {
      try {
        const r = await pm.call(performance);
        mem = mib(r.bytes);
      } catch {}
    }
    const rows = (pairs: Array<[string, string]>) =>
      pairs.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("");
    win.body.innerHTML = `
      <div class="pane">
        <h3>Guest</h3>
        <table class="kv">${rows([
          ["Hostname", vm.hostname],
          ["Kernel", m?.source.kernel ? `${m.source.kernel} (stock Ubuntu 24.04)` : "…"],
          ["CPU", shape.cpu ? `${shape.cpus} vCPU, QEMU model "${shape.cpu}" (emulated, TCG)` : "…"],
          ["Memory", shape.memory || "…"],
          ["Emulator", "QEMU-Wasm (container2wasm, patched)"],
          ["State", vm.status.text],
        ])}</table>
        <h3>This boot</h3>
        <table class="kv">${rows([
          ["Manifest", secs(t.manifest)],
          ["VM files ready", secs(t.downloaded)],
          ["QEMU resumed", secs(t.resumed)],
          ["Shell ready", secs(t.shell)],
          ["Downloaded", mib(vm.stats.fromNetwork)],
          ["From cache", mib(vm.stats.fromCache)],
        ])}</table>
        <h3>Build</h3>
        <table class="kv">${rows([
          ["Build", m?.buildId ?? "…"],
          ["Commit", m?.source.commit ? m.source.commit.slice(0, 12) : "…"],
          ["c2w", m?.source.c2w ?? "…"],
          ["Built", m?.createdAt ?? "…"],
        ])}</table>
        <h3>Browser</h3>
        <table class="kv">${rows([
          ["Cross-origin isolated", crossOriginIsolated ? "yes" : "no"],
          ["Logical CPUs", String(navigator.hardwareConcurrency ?? "?")],
          ["Page memory", mem],
          ["Service worker", navigator.serviceWorker?.controller ? "adds COOP/COEP (host sends none)" : "not used"],
        ])}</table>
        <div class="row"><button class="btn" data-act="refresh">Refresh</button></div>
      </div>`;
  };
  win.body.addEventListener("click", (ev) => {
    if ((ev.target as HTMLElement).closest('[data-act="refresh"]')) render();
  });
  const origShow = win.show;
  win.show = () => {
    origShow();
    render();
  };
  vm.addEventListener("status", () => {
    if (win.isVisible()) render();
  });
  return win;
}
