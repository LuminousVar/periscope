// System: what this machine is, how this session started, and a copyable summary for reports.
import type { WindowManager } from "../desktop/wm";
import type { Vm } from "../vm";
import { icons } from "../desktop/icons";
import { OS_NAME } from "../brand";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const gib = (n: number) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GiB` : `${Math.round(n / 1048576)} MiB`);
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function createSystem(wm: WindowManager, vm: Vm, relayHost: string) {
  const win = wm.create({ id: "system", title: "System", icon: icons.system, width: 560, height: 560, minWidth: 380, minHeight: 320 });

  const facts = () => {
    const m = vm.manifest;
    const shape = vm.shape();
    const rootfs = m?.files.find((f) => f.name === "rootfs.bin");
    const memMb = parseInt(shape.memory, 10);
    return {
      os: OS_NAME,
      kernel: m?.source.kernel ? `Linux ${m.source.kernel}` : "Linux",
      hostname: vm.hostname,
      cpu: shape.cpu ? `${shape.cpus} × QEMU TCG (${shape.cpu}), emulated` : "…",
      memory: Number.isFinite(memMb) ? gib(memMb * 1048576) : "…",
      disk: rootfs ? `${gib(rootfs.size)} ext4, held in this tab` : "…",
      emulator: `QEMU-Wasm 8.2, container2wasm ${m?.source.c2w ?? ""}`.trim(),
      network: relayHost ? `Through ${relayHost}` : "Offline",
      build: m ? `${m.buildId} · ${m.source.commit?.slice(0, 7) ?? "?"} · ${m.createdAt.slice(0, 10)}` : "…",
    };
  };

  const render = () => {
    const f = facts();
    const t = vm.timings;
    // Startup as three spans: files ready, QEMU resumed, shell ready.
    const spans: Array<[string, number, string]> = [];
    if (t.downloaded !== undefined) spans.push(["Files", t.downloaded, vm.stats.fromNetwork > vm.stats.fromCache ? "downloaded" : "from cache"]);
    if (t.resumed !== undefined && t.downloaded !== undefined) spans.push(["Resume", t.resumed - t.downloaded, "QEMU loads the snapshot"]);
    if (t.shell !== undefined && t.resumed !== undefined) spans.push(["Session", t.shell - t.resumed, "settings applied, shell up"]);
    const total = spans.reduce((n, s) => n + s[1], 0);
    const rows: Array<[string, string]> = [
      ["Hostname", f.hostname],
      ["Processor", f.cpu],
      ["Memory", f.memory],
      ["Disk", f.disk],
      ["Emulator", f.emulator],
      ["Network", f.network],
    ];
    win.body.innerHTML = `
      <div class="pane about">
        <div class="about-head">
          <div class="about-mark" aria-hidden="true">${icons.terminal}</div>
          <div>
            <div class="about-name">${esc(f.os)}</div>
            <div class="about-sub">${esc(f.kernel)} · x86_64</div>
          </div>
          <span class="state-pill" data-phase="${vm.status.phase}">${esc(vm.status.text)}</span>
        </div>
        <dl class="specs">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
        <h2>Startup</h2>
        ${
          total > 0
            ? `<div class="timeline" role="img" aria-label="Startup timeline">${spans
                .map(([k, ms], i) => `<span class="tl-seg tl-${i}" style="flex-grow:${Math.max(ms, total * 0.04)}" title="${esc(k)} ${secs(ms)}"></span>`)
                .join("")}</div>
               <div class="tl-legend">${spans
                 .map(([k, ms, note], i) => `<div><span class="tl-dot tl-${i}"></span><b>${esc(k)}</b> ${secs(ms)}<span class="muted"> · ${esc(note)}</span></div>`)
                 .join("")}</div>
               ${t.shell !== undefined ? `<p class="muted small">Shell ready ${secs(t.shell)} after the page started loading.</p>` : ""}`
            : `<p class="muted">Still starting.</p>`
        }
        <div class="about-foot">
          <span class="mono small muted">build ${esc(f.build)}</span>
          <button class="btn" data-act="copy"><span class="btn-icon-inline" aria-hidden="true">${icons.copy}</span>Copy details</button>
        </div>
      </div>`;
  };

  const summary = () => {
    const f = facts();
    const t = vm.timings;
    return [
      `${f.os}, ${f.kernel}, x86_64`,
      `hostname ${f.hostname}`,
      `cpu ${f.cpu}`,
      `memory ${f.memory}, disk ${f.disk}`,
      `${f.emulator}`,
      `network ${f.network}`,
      `startup: files ${t.downloaded ?? "?"} ms, resumed ${t.resumed ?? "?"} ms, shell ${t.shell ?? "?"} ms`,
      `browser ${navigator.userAgent}`,
      `build ${f.build}`,
    ].join("\n");
  };

  win.body.addEventListener("click", async (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-act="copy"]');
    if (!btn) return;
    try {
      await navigator.clipboard.writeText(summary());
      btn.lastChild!.textContent = "Copied";
      setTimeout(() => render(), 1500);
    } catch {
      btn.lastChild!.textContent = "Copy blocked";
    }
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
