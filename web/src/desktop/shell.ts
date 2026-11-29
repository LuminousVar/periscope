// The desktop chrome around the windows: top bar, dock, boot screen, and notices.
import type { WindowManager } from "./wm";
import type { Status } from "../vm";
import { icons } from "./icons";
import { BRAND, LOGO, LOGO_SMALL, OS_NAME } from "../brand";

export type DockApp = { id: string; label: string; icon: string };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function mountTopbar(root: HTMLElement, wm: WindowManager, net: string) {
  const bar = document.createElement("div");
  bar.className = "topbar";
  bar.innerHTML = `
    <span class="tb-brand">${LOGO_SMALL}${BRAND}</span>
    <span class="tb-app"></span>
    <span class="tb-spacer"></span>
    <span class="tb-item tb-vm" title="VM state"><span class="dot"></span><span class="tb-vm-text">Starting</span></span>
    <span class="tb-item tb-net" title="${esc(net ? `Network via ${net}` : "No network (no relay set)")}">${net ? icons.net : icons.netOff}<span>${net ? "relay" : "offline"}</span></span>
    <span class="tb-item tb-clock num"></span>`;
  root.appendChild(bar);
  const app = bar.querySelector(".tb-app") as HTMLElement;
  wm.addEventListener("change", () => {
    app.textContent = wm.focused ? (wm.focused.el.querySelector(".win-title")?.textContent ?? "") : "";
  });
  const clock = bar.querySelector(".tb-clock") as HTMLElement;
  const tick = () => {
    clock.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };
  tick();
  setInterval(tick, 15000);
  const vmText = bar.querySelector(".tb-vm-text") as HTMLElement;
  const vmItem = bar.querySelector(".tb-vm") as HTMLElement;
  return {
    setStatus(s: Status) {
      vmItem.dataset.phase = s.phase;
      vmText.textContent =
        s.phase === "download" && s.progress !== undefined ? `${s.text} ${Math.round(s.progress * 100)}%` : s.text;
    },
  };
}

export function mountDock(root: HTMLElement, wm: WindowManager, apps: DockApp[]) {
  const dock = document.createElement("nav");
  dock.className = "dock";
  dock.setAttribute("aria-label", "Apps");
  dock.innerHTML = apps
    .map(
      (a) => `<button class="dock-item" data-app="${a.id}" aria-label="${esc(a.label)}">
        <span class="dock-icon dock-${a.id}">${a.icon}</span><span class="dock-tip">${esc(a.label)}</span><span class="dock-dot"></span></button>`,
    )
    .join("");
  root.appendChild(dock);
  dock.addEventListener("click", (ev) => {
    const id = (ev.target as HTMLElement).closest<HTMLElement>("[data-app]")?.dataset.app;
    if (id) wm.toggle(id);
  });
  const sync = () => {
    for (const b of dock.querySelectorAll<HTMLElement>("[data-app]")) {
      const w = wm.get(b.dataset.app!);
      b.classList.toggle("open", !!w && (!w.el.hidden || w.el.classList.contains("win-minimized")));
      b.classList.toggle("active", !!w && wm.focused === w && !w.el.hidden);
    }
  };
  wm.addEventListener("change", sync);
  sync();
}

// Full-screen boot card while the VM files load; it fades once QEMU has resumed.
export function mountBoot(root: HTMLElement) {
  const el = document.createElement("div");
  el.className = "boot";
  el.innerHTML = `
    <div class="boot-card" role="status" aria-live="polite">
      <div class="boot-logo">${LOGO}</div>
      <div class="boot-title">${BRAND}</div>
      <div class="boot-sub">${OS_NAME} · x86_64 · emulated in your browser</div>
      <div class="boot-bar"><div class="boot-fill"></div></div>
      <div class="boot-text">Starting</div>
      <div class="boot-detail muted small"></div>
    </div>`;
  root.appendChild(el);
  const fill = el.querySelector(".boot-fill") as HTMLElement;
  const text = el.querySelector(".boot-text") as HTMLElement;
  const detail = el.querySelector(".boot-detail") as HTMLElement;
  let gone = false;
  return {
    update(s: Status) {
      if (gone) return;
      text.textContent = s.text;
      detail.textContent = s.detail ?? "";
      el.dataset.phase = s.phase;
      const p = s.phase === "manifest" ? 0.02 : s.phase === "download" ? 0.04 + (s.progress ?? 0) * 0.86 : s.phase === "resume" ? 0.94 : 1;
      fill.style.transform = `scaleX(${p})`;
      if (s.phase === "error") el.classList.add("boot-error");
    },
    dismiss() {
      if (gone) return;
      gone = true;
      el.classList.add("boot-gone");
      setTimeout(() => el.remove(), 500);
    },
  };
}

export function toast(root: HTMLElement, html: string, ms = 12000) {
  const t = document.createElement("div");
  t.className = "toast";
  t.setAttribute("role", "status");
  t.innerHTML = `<div class="toast-body">${html}</div><button class="win-btn" aria-label="Dismiss"><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg></button>`;
  const close = () => {
    t.classList.add("toast-gone");
    setTimeout(() => t.remove(), 300);
  };
  t.querySelector("button")!.addEventListener("click", close);
  root.appendChild(t);
  if (ms > 0) setTimeout(close, ms);
}
