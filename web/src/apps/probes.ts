// Probes: runs guest-selftest in the terminal and shows its results, one row per check, plus a
// few commands worth trying (typed into the terminal, shown exactly as they will run).
import type { WindowManager } from "../desktop/wm";
import type { TerminalApp } from "./terminal";
import { icons } from "../desktop/icons";

const CHECKS: Array<[string, string]> = [
  ["uname", "Kernel"],
  ["cpu-x86-64-v2", "CPU features"],
  ["kernel-config", "Kernel options"],
  ["btf", "BTF"],
  ["lsm-bpf", "BPF LSM active"],
  ["bpffs-tracefs", "bpffs, tracefs"],
  ["bpf-jit", "BPF JIT"],
  ["bpftool-probe", "bpftool feature probe"],
  ["hook-tracepoint", "tracepoint"],
  ["hook-kprobe", "kprobe"],
  ["hook-fentry", "fentry"],
  ["hook-lsm", "LSM hook"],
  ["bpftrace-execve", "bpftrace, execve"],
];

const TRY: string[] = [
  "bpftool prog list",
  "cat /sys/kernel/security/lsm; echo",
  "bpftrace -e 'tracepoint:syscalls:sys_enter_execve { printf(\"%s %s\\n\", comm, str(args->filename)); }'",
  "ls /sys/kernel/btf | head",
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function createProbes(wm: WindowManager, terminal: TerminalApp, isRunning: () => boolean) {
  const win = wm.create({ id: "probes", title: "Probes", icon: icons.probes, width: 520, height: 620, minWidth: 360, minHeight: 320, place: "right" });
  win.body.innerHTML = `
    <div class="pane probes">
      <div class="probes-head">
        <div>
          <div class="probes-title">Kernel checks</div>
          <div class="probes-sum muted" aria-live="polite">What eBPF-based agents need from this kernel.</div>
        </div>
        <button class="btn btn-primary" data-act="run">Run</button>
      </div>
      <ul class="checks">
        ${CHECKS.map(([id, label]) => `<li data-check="${id}"><span class="dot" aria-hidden="true"></span><span class="check-name">${esc(label)}</span><span class="check-detail muted"></span><span class="check-time num muted"></span></li>`).join("")}
      </ul>
      <h2>Try in the terminal</h2>
      <ul class="try">
        ${TRY.map((c, i) => `<li><button class="try-cmd" data-try="${i}" title="Type into the terminal"><code>${esc(c)}</code></button></li>`).join("")}
      </ul>
      <p class="muted small">Ctrl+C in the terminal stops a running command.</p>
    </div>`;

  const sum = win.body.querySelector(".probes-sum") as HTMLElement;
  const reset = () => {
    for (const li of win.body.querySelectorAll<HTMLElement>("[data-check]")) {
      li.dataset.state = "";
      li.querySelector(".check-detail")!.textContent = "";
      li.querySelector(".check-time")!.textContent = "";
      li.title = "";
    }
  };

  win.body.addEventListener("click", (ev) => {
    const t = ev.target as HTMLElement;
    if (t.closest('[data-act="run"]')) {
      if (!isRunning()) {
        sum.textContent = "The machine is still starting.";
        return;
      }
      reset();
      sum.textContent = "Running in the terminal…";
      terminal.type("guest-selftest\r");
    }
    const i = t.closest<HTMLElement>("[data-try]")?.dataset.try;
    if (i !== undefined) terminal.type(TRY[Number(i)] + "\r");
  });

  // Times come from the page, not the selftest: the guest's clock runs slow while it is busy (about
  // half speed during the selftest), so its own numbers understate how long things take.
  let startedAt = 0;
  let lastAt = 0;
  const short = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);

  terminal.onLine((line) => {
    if (line.startsWith("== guest-selftest")) {
      startedAt = lastAt = performance.now();
      reset();
      sum.textContent = "Running in the terminal…";
      delete sum.dataset.kind;
      return;
    }
    const m = /^(PASS|FAIL) (\S+) \((\d+)s\): (.*)$/.exec(line);
    if (m) {
      const li = win.body.querySelector<HTMLElement>(`[data-check="${CSS.escape(m[2])}"]`);
      if (li) {
        li.dataset.state = m[1].toLowerCase();
        const now = performance.now();
        li.querySelector(".check-time")!.textContent = short(startedAt ? Math.round((now - lastAt) / 1000) : Number(m[3]));
        lastAt = now;
        // The useful part of the detail, shortened: "31 program types available, 1 not" etc.
        li.querySelector(".check-detail")!.textContent = m[4].replace(/; full output .*$/, "").replace(/\s*\(\/usr\/local\/lib\/ebpf-lab\/bpf\/.*\)$/, "");
        li.title = m[4];
      }
      return;
    }
    const d = /SELFTEST DONE pass=(\d+) fail=(\d+) seconds=(\d+)/.exec(line);
    if (d) {
      const took = short(startedAt ? Math.round((performance.now() - startedAt) / 1000) : Number(d[3]));
      sum.textContent = d[2] === "0" ? `All ${d[1]} passed in ${took}` : `${d[2]} failed, ${d[1]} passed (${took})`;
      startedAt = 0;
      sum.dataset.kind = d[2] === "0" ? "ok" : "error";
    }
  });
  return win;
}
