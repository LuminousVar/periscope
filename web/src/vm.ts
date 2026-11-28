// The VM: fetches the files in manifest.json, starts QEMU-Wasm on them, and reports progress.
// Events (on the Vm EventTarget): "status" (this.status changed), "ready" (the guest shell
// printed its first prompt title), "exit" (QEMU stopped).
import type { Terminal } from "@xterm/xterm";
import { fetchManifest, loadAll, type LoadStats, type Manifest } from "./loader";
import { HOST_PREFIX } from "./brand";

export type Phase = "init" | "manifest" | "download" | "resume" | "session" | "running" | "error";
export type Status = { phase: Phase; text: string; progress?: number; detail?: string };

export type VmOptions = {
  term: Terminal;
  slave: any; // xterm-pty slave
  relayUrl: string;
  selftest: boolean;
};

function randomHex(bytes: number): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function randomMac(): string {
  // locally administered, unicast
  const b = crypto.getRandomValues(new Uint8Array(5));
  return ["02", ...Array.from(b, (x) => x.toString(16).padStart(2, "0"))].join(":");
}

const mib = (n: number) => (n / 1048576).toFixed(0);

export class Vm extends EventTarget {
  status: Status = { phase: "init", text: "Starting" };
  manifest?: Manifest;
  hostname = `${HOST_PREFIX}-${randomHex(3)}`;
  stats: LoadStats = { fromNetwork: 0, fromCache: 0 };
  // Milliseconds since navigation start for each step.
  timings: Record<string, number> = {};
  private module: any = null;

  // The shared block QEMU's web display publishes (patches/qemu/0001-ui-web-display.patch), or
  // null before the machine runs or on a build without it.
  webDisplay(): { buffer: SharedArrayBuffer; base: number } | null {
    const m = this.module;
    if (!m || typeof m._qemu_web_display !== "function" || !m.HEAPU8) return null;
    return { buffer: m.HEAPU8.buffer as SharedArrayBuffer, base: m._qemu_web_display() >>> 0 };
  }
  private lastWinsize = "";

  constructor(private opts: VmOptions) {
    super();
  }

  private set(s: Status) {
    this.status = s;
    this.dispatchEvent(new CustomEvent("status", { detail: s }));
  }

  private mark(name: string) {
    this.timings[name] = Math.round(performance.now());
  }

  // Shape of the VM, read back from QEMU's command line.
  shape() {
    const a = this.manifest?.args ?? [];
    const after = (flag: string) => {
      const i = a.indexOf(flag);
      return i >= 0 ? a[i + 1] : "";
    };
    return {
      memory: after("-m"),
      cpus: after("-smp").split(",")[0],
      cpu: after("-cpu"),
      accel: after("-accel"),
    };
  }

  // The guest polls /.lab/winsize (c2w-winsize); write it whenever the terminal is refit.
  setWinsize(cols: number, rows: number) {
    const v = `${cols} ${rows}\n`;
    if (v === this.lastWinsize || !this.module) return;
    try {
      this.module.FS.writeFile("/.lab/winsize", v);
      this.lastWinsize = v;
    } catch {}
  }

  shellReady() {
    if (this.status.phase === "running") return;
    this.mark("shell");
    this.set({ phase: "running", text: "Running" });
    this.dispatchEvent(new CustomEvent("ready"));
  }

  async start() {
    const { term, slave, relayUrl, selftest } = this.opts;
    try {
      this.set({ phase: "manifest", text: "Fetching manifest" });
      const manifest = await fetchManifest();
      this.manifest = manifest;
      this.mark("manifest");

      const total = manifest.files.reduce((n, f) => n + f.chunks.reduce((m, c) => m + c.size, 0), 0);
      const done = new Map<string, number>();
      this.set({ phase: "download", text: "Downloading the VM", progress: 0 });
      const files = await loadAll(
        manifest,
        (name, d) => {
          done.set(name, d);
          const sum = [...done.values()].reduce((a, b) => a + b, 0);
          this.set({
            phase: "download",
            text: this.stats.fromCache > this.stats.fromNetwork ? "Loading the VM from cache" : "Downloading the VM",
            progress: sum / total,
            detail: `${mib(sum)} / ${mib(total)} MiB · ${name}`,
          });
        },
        this.stats,
      );
      this.mark("downloaded");

      const wasm = manifest.files.find((f) => f.name.endsWith(".wasm"));
      if (!wasm) throw new Error("manifest has no .wasm file");

      this.set({ phase: "resume", text: "Resuming the VM" });
      const moduleUrl = new URL(manifest.base + manifest.module, location.href).href;
      const info = [
        `t: ${Math.round(Date.now() / 1000)}`,
        `r: ${randomHex(64)}`,
        `h: ${this.hostname}`,
        `s: ${term.cols} ${term.rows}`,
        ...(relayUrl ? [`n: ${randomMac()}`] : []),
        ...(selftest ? ["x: selftest"] : []),
      ].join("\n") + "\n";

      const readableCallbacks: any[] = [];
      slave.onReadable(() => {
        readableCallbacks.splice(0).forEach((cb) => cb());
      });

      const Module: any = {
        arguments: manifest.args,
        wasmBinary: files.get(wasm.name)!.buffer,
        mainScriptUrlOrBlob: moduleUrl,
        pty: slave,
        print: (s: string) => console.log("[qemu]", s),
        printErr: (s: string) => console.warn("[qemu]", s),
        onExit: (code: number) => {
          this.set({ phase: "error", text: `The VM stopped (exit ${code})` });
          this.dispatchEvent(new CustomEvent("exit", { detail: code }));
        },
        preRun: [
          (mod: any) => {
            try {
              mod.FS.mkdir("/pack");
            } catch {}
            for (const f of manifest.files) {
              if (f.dest) mod.FS.writeFile(f.dest, files.get(f.name)!, { canOwn: true });
            }
            mod.FS.writeFile("/pack/info", info);
            try {
              mod.FS.mkdir("/.lab");
            } catch {}
            mod.FS.writeFile("/.lab/winsize", `${term.cols} ${term.rows}\n`);
            this.lastWinsize = `${term.cols} ${term.rows}\n`;
          },
          // xterm-pty and emscripten's TTY: poll() must see pty readability (c2w's example does this).
          (mod: any) => {
            mod.TTY.stream_ops.poll = (_s: unknown, _t: number, notifyCallback: any) => {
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
          },
        ],
      };
      if (relayUrl) Module.websocket = { url: relayUrl };

      const { default: initEmscriptenModule } = await import(/* webpackIgnore: true */ moduleUrl);
      this.module = await initEmscriptenModule(Module);
      this.mark("resumed");
      if (this.status.phase !== "running") this.set({ phase: "session", text: "Starting the session" });
    } catch (e: any) {
      console.error(e);
      this.set({ phase: "error", text: `Boot failed: ${e?.message ?? e}` });
    }
  }
}
