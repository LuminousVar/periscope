// Settings: wallpaper, network relay, terminal, storage.
import type { WindowManager } from "../desktop/wm";
import type { TerminalApp } from "./terminal";
import { icons } from "../desktop/icons";
import { clearVmCache } from "../loader";
import { prefs } from "../prefs";
import { WALLPAPERS, creditUrl, currentWallpaper, setWallpaper, thumbUrl, type Wallpaper } from "../wallpapers";

export type SettingsSection = "wallpaper" | "network" | "terminal" | "storage";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const mib = (n: number) => `${Math.round(n / 1048576)} MiB`;

export function createSettings(wm: WindowManager, terminal: TerminalApp, desktop: HTMLElement, relayUrl: string) {
  const win = wm.create({ id: "settings", title: "Settings", icon: icons.settings, width: 760, height: 580, minWidth: 440, minHeight: 340 });
  const nav: Array<[SettingsSection, string, string]> = [
    ["wallpaper", "Wallpaper", icons.image],
    ["network", "Network", icons.net],
    ["terminal", "Terminal", icons.keyboard],
    ["storage", "Storage", icons.disk],
  ];
  win.body.classList.add("app-split");
  win.body.innerHTML = `
    <nav class="side" aria-label="Settings sections">
      ${nav.map(([id, label, icon]) => `<button class="side-item" data-sec="${id}"><span class="side-icon" aria-hidden="true">${icon}</span>${label}</button>`).join("")}
    </nav>
    <div class="split-main">
      <section class="sec" data-sec="wallpaper">
        <h2>Wallpaper</h2>
        <div class="wall-grid" role="radiogroup" aria-label="Wallpaper">
          ${WALLPAPERS.map((w) => `<button class="wall" role="radio" data-wall="${w.id}" aria-label="${esc(w.name)}">
              <img src="${thumbUrl(w)}" alt="" loading="lazy" decoding="async" width="160" height="90" /><span>${esc(w.name)}</span></button>`).join("")}
        </div>
        <p class="credit"></p>
      </section>

      <section class="sec" data-sec="network" hidden>
        <h2>Network</h2>
        <form class="group" data-form="relay">
          <div class="field">
            <label for="relay-url">Relay</label>
            <input id="relay-url" type="url" placeholder="wss://relay.example.org/ws?token=…" spellcheck="false" autocomplete="off" />
            <p class="hint">A c2w-net endpoint over WebSocket. The browser cannot open TCP connections itself,
              so without a relay the guest has no network.</p>
          </div>
          <div class="group-foot">
            <span class="net-state"></span>
            <button class="btn btn-primary" type="submit">Save and restart</button>
          </div>
        </form>
      </section>

      <section class="sec" data-sec="terminal" hidden>
        <h2>Terminal</h2>
        <div class="group">
          <div class="item">
            <div class="item-text"><div class="item-title">Font size</div></div>
            <div class="stepper" role="group" aria-label="Font size">
              <button class="btn btn-icon" data-font="-1" aria-label="Smaller">−</button>
              <span class="font-val num" aria-live="polite"></span>
              <button class="btn btn-icon" data-font="1" aria-label="Larger">+</button>
            </div>
          </div>
          <div class="item">
            <div class="item-text"><div class="item-title">Blinking cursor</div></div>
            <label class="switch"><input type="checkbox" data-pref="blink" /><span></span></label>
          </div>
        </div>
        <p class="hint">The guest follows the window's size; full-screen programs redraw when it changes.</p>
      </section>

      <section class="sec" data-sec="storage" hidden>
        <h2>Storage</h2>
        <div class="group">
          <div class="item">
            <div class="item-text"><div class="item-title">Downloaded VM</div><div class="item-sub cache-sub">Checking…</div></div>
            <button class="btn" data-act="clear">Clear</button>
          </div>
          <div class="item">
            <div class="item-text"><div class="item-title">Restart</div><div class="item-sub">A new machine from the snapshot. Nothing in the guest is kept.</div></div>
            <button class="btn" data-act="restart">Restart</button>
          </div>
        </div>
      </section>
    </div>`;

  const show = (sec: SettingsSection) => {
    for (const b of win.body.querySelectorAll<HTMLElement>(".side-item")) b.classList.toggle("active", b.dataset.sec === sec);
    for (const s of win.body.querySelectorAll<HTMLElement>(".sec")) s.hidden = s.dataset.sec !== sec;
    if (sec === "storage") refreshStorage();
  };
  win.body.querySelector(".side")!.addEventListener("click", (ev) => {
    const sec = (ev.target as HTMLElement).closest<HTMLElement>("[data-sec]")?.dataset.sec as SettingsSection | undefined;
    if (sec) show(sec);
  });

  // wallpaper
  const credit = win.body.querySelector(".credit") as HTMLElement;
  const markWallpaper = (w: Wallpaper) => {
    for (const b of win.body.querySelectorAll<HTMLElement>(".wall")) {
      const on = b.dataset.wall === w.id;
      b.classList.toggle("selected", on);
      b.setAttribute("aria-checked", String(on));
    }
    credit.innerHTML = `${esc(w.name)}: photo by <a href="${creditUrl(w)}" target="_blank" rel="noopener noreferrer">${esc(w.author)}</a> on Unsplash`;
  };
  win.body.querySelector(".wall-grid")!.addEventListener("click", (ev) => {
    const id = (ev.target as HTMLElement).closest<HTMLElement>("[data-wall]")?.dataset.wall;
    const w = WALLPAPERS.find((x) => x.id === id);
    if (w) {
      setWallpaper(desktop, w);
      markWallpaper(w);
    }
  });
  markWallpaper(currentWallpaper());

  // network
  const relay = win.body.querySelector("#relay-url") as HTMLInputElement;
  const netState = win.body.querySelector(".net-state") as HTMLElement;
  relay.value = relayUrl || prefs.get("relay", "");
  netState.textContent = relayUrl ? "Connected through the relay at load" : "Offline";
  netState.dataset.on = relayUrl ? "1" : "";
  win.body.querySelector('[data-form="relay"]')!.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const v = relay.value.trim();
    if (v && !/^wss?:\/\//.test(v)) {
      netState.textContent = "Use a wss:// address (ws:// only for localhost).";
      netState.dataset.err = "1";
      return;
    }
    prefs.set("relay", v);
    const q = new URLSearchParams(location.search);
    if (v) q.set("net", "delegate=" + v);
    else q.delete("net");
    location.search = q.toString();
  });

  // terminal
  const fontVal = win.body.querySelector(".font-val") as HTMLElement;
  const setFont = (px: number) => {
    px = Math.min(22, Math.max(10, px));
    terminal.setFontSize(px);
    prefs.set("fontSize", String(px));
    fontVal.textContent = `${px} px`;
  };
  fontVal.textContent = `${terminal.term.options.fontSize ?? 14} px`;
  const blink = win.body.querySelector('[data-pref="blink"]') as HTMLInputElement;
  blink.checked = prefs.get("blink", "1") === "1";
  terminal.term.options.cursorBlink = blink.checked;
  blink.addEventListener("change", () => {
    terminal.term.options.cursorBlink = blink.checked;
    prefs.set("blink", blink.checked ? "1" : "0");
  });

  // storage
  const cacheSub = win.body.querySelector(".cache-sub") as HTMLElement;
  async function refreshStorage() {
    try {
      const est = await navigator.storage.estimate();
      cacheSub.textContent = `${mib(est.usage ?? 0)} kept by this site, so a reload skips the download`;
    } catch {
      cacheSub.textContent = "Kept by this browser, so a reload skips the download";
    }
  }

  win.body.addEventListener("click", async (ev) => {
    const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-font],[data-act]");
    if (!el) return;
    if (el.dataset.font) setFont((terminal.term.options.fontSize ?? 14) + Number(el.dataset.font));
    if (el.dataset.act === "clear") {
      const n = await clearVmCache();
      cacheSub.textContent = n ? "Cleared. The next load downloads the VM again." : "Nothing was cached.";
    }
    if (el.dataset.act === "restart") location.reload();
  });

  show("wallpaper");
  return {
    win,
    open(sec: SettingsSection) {
      show(sec);
      win.show();
    },
  };
}
