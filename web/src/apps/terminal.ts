// The Terminal window: the guest's serial console (ttyS0) through xterm-pty.
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { openpty } from "xterm-pty";
import type { WindowManager, Win } from "../desktop/wm";
import { icons } from "../desktop/icons";

export type TerminalApp = {
  term: Terminal;
  slave: any;
  win: Win;
  fit(): void;
  type(text: string): void;
  onLine(cb: (line: string) => void): void;
  onTitle(cb: (title: string) => void): void;
  onFit(cb: (cols: number, rows: number) => void): void;
  setFontSize(px: number): void;
  dump(): string;
};

export function createTerminal(wm: WindowManager, fontSize: number): TerminalApp {
  const lineListeners: Array<(l: string) => void> = [];
  const titleListeners: Array<(t: string) => void> = [];
  let fitAddon: FitAddon;
  const fitListeners: Array<(cols: number, rows: number) => void> = [];

  const win = wm.create({
    id: "terminal",
    title: "Terminal",
    icon: icons.terminal,
    // Big by default: it is the main window.
    width: Math.round(Math.min(1060, Math.max(560, window.innerWidth * 0.6))),
    height: Math.round(Math.min(680, Math.max(320, (window.innerHeight - 108) * 0.82))),
    place: "left",
    minWidth: 360,
    minHeight: 220,
    onResize: () => app.fit(),
    onFocus: () => term.focus(),
  });
  win.body.classList.add("term-body");
  const host = document.createElement("div");
  host.className = "term-host";
  win.body.appendChild(host);

  const term = new Terminal({
    scrollback: 20000,
    fontFamily: '"JetBrains Mono", "Cascadia Code", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize,
    lineHeight: 1.15,
    cursorBlink: true,
    allowProposedApi: true,
    theme: {
      background: "#0d1117",
      foreground: "#d6dde6",
      cursor: "#7aa2ff",
      selectionBackground: "#2c3e66",
      black: "#1b1f27", red: "#ff7b72", green: "#56d364", yellow: "#e3b341",
      blue: "#79c0ff", magenta: "#d2a8ff", cyan: "#76e3ea", white: "#c9d1d9",
      brightBlack: "#6e7681", brightRed: "#ffa198", brightGreen: "#7ee787", brightYellow: "#f2cc60",
      brightBlue: "#a5d6ff", brightMagenta: "#e2c5ff", brightCyan: "#b3f0ff", brightWhite: "#f0f6fc",
    },
  });
  fitAddon = new FitAddon();
  term.loadAddon(fitAddon);

  win.show();
  term.open(host);
  // The WebGL renderer keeps output smooth; fall back to the DOM renderer if WebGL is missing or lost.
  try {
    const gl = new WebglAddon();
    gl.onContextLoss(() => gl.dispose());
    term.loadAddon(gl);
  } catch {
    console.warn("WebGL renderer unavailable; using the DOM renderer");
  }

  const { master, slave } = openpty();
  term.loadAddon(master);

  // Whole logical lines (joined across soft wraps) as they complete, for the Lab window.
  term.onLineFeed(() => {
    const b = term.buffer.active;
    let y = b.baseY + b.cursorY - 1;
    if (y < 0) return;
    const parts: string[] = [];
    let line = b.getLine(y);
    while (line) {
      parts.unshift(line.translateToString(true));
      if (!line.isWrapped || y <= 0) break;
      line = b.getLine(--y);
    }
    const text = parts.join("");
    for (const cb of lineListeners) cb(text);
  });
  term.onTitleChange((t) => {
    if (t) win.setTitle(`Terminal · ${t}`);
    for (const cb of titleListeners) cb(t);
  });

  const app: TerminalApp = {
    term,
    slave,
    win,
    fit() {
      if (!win.isVisible()) return;
      try {
        fitAddon.fit();
      } catch {}
      for (const cb of fitListeners) cb(term.cols, term.rows);
    },
    type(text: string) {
      term.input(text, true);
      wm.focus(win);
      term.focus();
    },
    onLine(cb) {
      lineListeners.push(cb);
    },
    onTitle(cb) {
      titleListeners.push(cb);
    },
    onFit(cb) {
      fitListeners.push(cb);
    },
    setFontSize(px: number) {
      term.options.fontSize = px;
      app.fit();
    },
    dump() {
      const b = term.buffer.active;
      const lines: string[] = [];
      for (let i = 0; i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
      return lines.join("\n");
    },
  };
  app.fit();
  return app;
}
