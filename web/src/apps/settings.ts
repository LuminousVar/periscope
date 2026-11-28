// The Settings window: network relay, terminal font size, and the downloaded-VM cache.
import type { WindowManager } from "../desktop/wm";
import type { TerminalApp } from "./terminal";
import { icons } from "../desktop/icons";
import { clearVmCache } from "../loader";
import { prefs } from "../prefs";

export function createSettings(wm: WindowManager, terminal: TerminalApp, relayUrl: string) {
  const win = wm.create({ id: "settings", title: "Settings", icon: icons.settings, width: 520, height: 470, minWidth: 340, minHeight: 280 });
  win.body.innerHTML = `
    <div class="pane">
      <h3>Network</h3>
      <form class="stack" data-form="relay">
        <label for="relay-url">Relay (c2w-net over WebSocket)</label>
        <input id="relay-url" type="url" placeholder="wss://relay.example.org/ws?token=…" spellcheck="false" autocomplete="off" />
        <p class="muted small">Without a relay the VM has no network. A browser cannot open TCP connections,
          so guest traffic goes through a relay you run (Phase 3 provides a locked-down one).
          Changing it restarts the VM.</p>
        <div class="row"><button class="btn btn-primary" type="submit">Apply and restart</button>
          <span class="form-msg small" aria-live="polite"></span></div>
      </form>
      <h3>Terminal</h3>
      <div class="row">
        <label for="font-size">Font size</label>
        <input id="font-size" type="range" min="11" max="20" step="1" />
        <span class="font-size-val num"></span>
      </div>
      <h3>Downloaded VM</h3>
      <p class="muted small">The VM files are kept in this browser's Cache Storage, so a reload does not
        download them again. Clearing frees the space; the next load downloads everything.</p>
      <div class="row">
        <button class="btn" data-act="clear">Clear downloaded VM</button>
        <button class="btn" data-act="restart">Restart the VM</button>
        <span class="cache-msg small muted" aria-live="polite"></span>
      </div>
    </div>`;

  const relay = win.body.querySelector("#relay-url") as HTMLInputElement;
  const msg = win.body.querySelector(".form-msg") as HTMLElement;
  relay.value = relayUrl || prefs.get("relay", "");
  win.body.querySelector('[data-form="relay"]')!.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const v = relay.value.trim();
    if (v && !/^wss?:\/\//.test(v)) {
      msg.textContent = "Must start with wss:// (or ws:// for localhost).";
      return;
    }
    prefs.set("relay", v);
    const q = new URLSearchParams(location.search);
    if (v) q.set("net", "delegate=" + v);
    else q.delete("net");
    location.search = q.toString();
  });

  const size = win.body.querySelector("#font-size") as HTMLInputElement;
  const sizeVal = win.body.querySelector(".font-size-val") as HTMLElement;
  size.value = String(terminal.term.options.fontSize ?? 14);
  sizeVal.textContent = `${size.value} px`;
  size.addEventListener("input", () => {
    sizeVal.textContent = `${size.value} px`;
    terminal.setFontSize(Number(size.value));
    prefs.set("fontSize", size.value);
  });

  const cacheMsg = win.body.querySelector(".cache-msg") as HTMLElement;
  win.body.addEventListener("click", async (ev) => {
    const act = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "clear") {
      const n = await clearVmCache();
      cacheMsg.textContent = n ? "Cleared. The next load downloads the VM again." : "Nothing cached.";
    } else if (act === "restart") {
      location.reload();
    }
  });
  return win;
}
