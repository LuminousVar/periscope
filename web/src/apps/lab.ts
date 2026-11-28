// The eBPF Lab window: runs guest-selftest and shows its PASS/FAIL lines as a table, plus a few
// one-click commands that are typed into the terminal.
import type { WindowManager } from "../desktop/wm";
import type { TerminalApp } from "./terminal";
import { icons } from "../desktop/icons";

const ITEMS: Array<[string, string]> = [
  ["uname", "Kernel and machine"],
  ["cpu-x86-64-v2", "CPU features (x86-64-v2)"],
  ["kernel-config", "Required kernel options"],
  ["btf", "BTF (/sys/kernel/btf/vmlinux)"],
  ["lsm-bpf", "BPF LSM active"],
  ["bpffs-tracefs", "bpffs and tracefs"],
  ["bpf-jit", "BPF JIT"],
  ["bpftool-probe", "bpftool feature probe"],
  ["hook-tracepoint", "Hook: tracepoint"],
  ["hook-kprobe", "Hook: kprobe"],
  ["hook-fentry", "Hook: fentry"],
  ["hook-lsm", "Hook: LSM"],
  ["bpftrace-execve", "bpftrace on sys_enter_execve"],
];

const COMMANDS: Array<[string, string]> = [
  ["uname -a", "uname -a\r"],
  ["bpftool prog list", "bpftool prog list\r"],
  ["Watch execve (bpftrace)", "bpftrace -e 'tracepoint:syscalls:sys_enter_execve { printf(\"%s %s\\n\", comm, str(args->filename)); }'\r"],
  ["Active LSMs", "cat /sys/kernel/security/lsm; echo\r"],
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function createLab(wm: WindowManager, terminal: TerminalApp, isRunning: () => boolean) {
  const win = wm.create({ id: "lab", title: "eBPF Lab", icon: icons.lab, width: 560, height: 600, minWidth: 360, minHeight: 300, place: "right" });
  win.body.innerHTML = `
    <div class="pane">
      <p class="muted">Checks that the guest kernel can do what eBPF-based EDR agents rely on.
        The results come from <code>guest-selftest</code> running in the terminal.</p>
      <div class="row">
        <button class="btn btn-primary" data-act="run">Run selftest</button>
        <span class="lab-summary muted" aria-live="polite">Not run in this session.</span>
      </div>
      <table class="results">
        <thead><tr><th>Check</th><th>Result</th><th class="num">Time</th></tr></thead>
        <tbody>${ITEMS.map(([id, label]) => `<tr data-item="${id}"><td title="${esc(id)}">${esc(label)}</td><td><span class="chip">·</span></td><td class="num"></td></tr>`).join("")}</tbody>
      </table>
      <h3>Try</h3>
      <div class="row wrap">${COMMANDS.map(([label], i) => `<button class="btn" data-cmd="${i}">${esc(label)}</button>`).join("")}</div>
      <p class="muted small">Commands are typed into the terminal. Ctrl+C there stops a running one.</p>
    </div>`;

  const summary = win.body.querySelector(".lab-summary") as HTMLElement;
  const runBtn = win.body.querySelector('[data-act="run"]') as HTMLButtonElement;

  const reset = () => {
    for (const tr of win.body.querySelectorAll<HTMLElement>("tr[data-item]")) {
      tr.querySelector(".chip")!.className = "chip";
      tr.querySelector(".chip")!.textContent = "·";
      tr.querySelector(".num")!.textContent = "";
      tr.removeAttribute("title");
    }
  };

  runBtn.addEventListener("click", () => {
    if (!isRunning()) {
      summary.textContent = "The VM is still starting.";
      return;
    }
    reset();
    summary.textContent = "Running…";
    terminal.type("guest-selftest\r");
  });
  win.body.addEventListener("click", (ev) => {
    const i = (ev.target as HTMLElement).closest<HTMLElement>("[data-cmd]")?.dataset.cmd;
    if (i !== undefined) terminal.type(COMMANDS[Number(i)][1]);
  });

  terminal.onLine((line) => {
    if (line.startsWith("== guest-selftest")) {
      reset();
      summary.textContent = "Running…";
      return;
    }
    const m = /^(PASS|FAIL) (\S+) \((\d+)s\): (.*)$/.exec(line);
    if (m) {
      const tr = win.body.querySelector<HTMLElement>(`tr[data-item="${CSS.escape(m[2])}"]`);
      if (tr) {
        const chip = tr.querySelector(".chip")!;
        chip.className = `chip ${m[1] === "PASS" ? "chip-pass" : "chip-fail"}`;
        chip.textContent = m[1];
        tr.querySelector(".num")!.textContent = `${m[3]} s`;
        tr.title = m[4];
      }
      return;
    }
    const d = /SELFTEST DONE pass=(\d+) fail=(\d+) seconds=(\d+)/.exec(line);
    if (d) {
      summary.textContent = `${d[1]} passed, ${d[2]} failed, ${d[3]} s`;
      summary.dataset.kind = d[2] === "0" ? "ok" : "error";
    }
  });
  return win;
}
