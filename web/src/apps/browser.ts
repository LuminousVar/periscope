// Browser: opens web pages in w3m, a text-mode browser, in the Terminal. Mainstream graphical
// browsers don't fit the guest's 1 GiB of memory; w3m starts in seconds even under emulation.
// Needs a relay (Settings > Network) to reach the internet.
import type { WindowManager } from "../desktop/wm";
import type { TerminalApp } from "./terminal";
import { icons } from "../desktop/icons";

// Sites that read well as text.
const SHORTCUTS: Array<[string, string]> = [
  ["DuckDuckGo Lite", "https://lite.duckduckgo.com/lite/"],
  ["Wikipedia", "https://en.m.wikipedia.org/"],
  ["Hacker News", "https://news.ycombinator.com/"],
  ["NPR text", "https://text.npr.org/"],
  ["Ubuntu packages", "https://packages.ubuntu.com/noble/"],
];

const KEYS: Array<[string, string]> = [
  ["U", "open a URL"],
  ["Tab, Shift+Tab", "next or previous link"],
  ["Enter", "follow the link"],
  ["B", "back"],
  ["/", "search the page"],
  ["q then y", "quit w3m"],
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// "example.org" -> "https://example.org/"; anything that is not http(s) after that is refused.
export function normalizeUrl(input: string): string | null {
  const t = input.trim();
  if (!t || /[\s\x00-\x1f]/.test(t)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

// Single-quoted for the guest's shell; a quote inside becomes '\''.
const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function createBrowser(wm: WindowManager, terminal: TerminalApp, nav: { openSettings(s: "network"): void }, online: boolean) {
  const win = wm.create({ id: "browser", title: "Browser", icon: icons.globe, width: 540, height: 640, minWidth: 360, minHeight: 320 });
  win.body.innerHTML = `
    <div class="pane browser">
      <form class="url-bar" data-form="go">
        <input type="text" name="url" placeholder="Address, e.g. en.m.wikipedia.org" spellcheck="false" autocomplete="off" aria-label="Address" />
        <button class="btn btn-primary" type="submit">Open</button>
      </form>
      <p class="url-msg small" aria-live="polite"></p>
      ${
        online
          ? ""
          : `<div class="offline">
               <span class="note-icon" aria-hidden="true">${icons.netOff}</span>
               <span>Offline. Pages need a relay to reach the internet.</span>
               <button class="btn" data-act="relay">Set relay</button>
             </div>`
      }
      <div class="alt-browser">
        <span>For pages with pictures and layout, NetSurf runs in the Display window.</span>
        <button class="btn" data-act="display">Open Display</button>
      </div>
      <h2>Shortcuts</h2>
      <ul class="shortcuts">
        ${SHORTCUTS.map(([name, url], i) => `<li><button class="shortcut" data-go="${i}"><span>${esc(name)}</span><span class="muted small">${esc(new URL(url).host)}</span></button></li>`).join("")}
      </ul>
      <h2>Keys in w3m</h2>
      <dl class="keys">${KEYS.map(([k, v]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(v)}</dd>`).join("")}</dl>
      <p class="muted small">Pages open in the Terminal with w3m. Start from a shell prompt; if w3m is already open, press U there instead.</p>
    </div>`;

  const input = win.body.querySelector('input[name="url"]') as HTMLInputElement;
  const msg = win.body.querySelector(".url-msg") as HTMLElement;
  const open = (raw: string) => {
    const url = normalizeUrl(raw);
    if (!url) {
      msg.textContent = "That is not an http or https address.";
      return;
    }
    msg.textContent = "";
    terminal.type(`w3m ${shellQuote(url)}\r`);
  };

  win.body.querySelector('[data-form="go"]')!.addEventListener("submit", (ev) => {
    ev.preventDefault();
    open(input.value);
  });
  win.body.addEventListener("click", (ev) => {
    const t = ev.target as HTMLElement;
    const i = t.closest<HTMLElement>("[data-go]")?.dataset.go;
    if (i !== undefined) open(SHORTCUTS[Number(i)][1]);
    if (t.closest('[data-act="relay"]')) nav.openSettings("network");
    if (t.closest('[data-act="display"]')) {
      const d = wm.get("display");
      d?.show();
      d?.focus();
    }
  });
  return win;
}
