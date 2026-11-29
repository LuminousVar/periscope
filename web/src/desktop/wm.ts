// A small window manager for the page's desktop: draggable, resizable, focusable windows with
// minimize, maximize and close, and per-window geometry remembered in localStorage.
// Pointer Events only (mouse, pen and touch alike); transforms for movement so dragging stays
// on the compositor.

export type WinOptions = {
  id: string;
  title: string;
  icon: string; // inline SVG
  width: number;
  height: number;
  minWidth?: number;
  minHeight?: number;
  place?: "left" | "right" | "center"; // default center, cascaded
  closable?: boolean; // default true; false hides instead
  onResize?: () => void;
  onFocus?: () => void;
};

export type Win = {
  id: string;
  el: HTMLElement;
  body: HTMLElement;
  opts: WinOptions;
  setTitle(t: string): void;
  focus(): void;
  show(): void;
  hide(): void;
  minimize(): void;
  toggleMaximize(): void;
  isVisible(): boolean;
};

type Geom = { x: number; y: number; w: number; h: number; max?: boolean };

const TOPBAR = 30;
const DOCK = 78;
const STORE = "periscope.wm.";

function loadGeom(id: string): Geom | null {
  try {
    const g = JSON.parse(localStorage.getItem(STORE + id) || "null");
    if (g && [g.x, g.y, g.w, g.h].every((n: unknown) => typeof n === "number")) return g;
  } catch {}
  return null;
}
function saveGeom(id: string, g: Geom) {
  try {
    localStorage.setItem(STORE + id, JSON.stringify(g));
  } catch {}
}

export class WindowManager extends EventTarget {
  private wins = new Map<string, Win>();
  private z = 10;
  private cascade = 0;
  focused: Win | null = null;

  constructor(private layer: HTMLElement) {
    super();
    window.addEventListener("resize", () => {
      for (const w of this.wins.values()) this.clamp(w);
    });
  }

  get(id: string) {
    return this.wins.get(id);
  }

  all() {
    return [...this.wins.values()];
  }

  private area() {
    return { w: window.innerWidth, h: window.innerHeight - TOPBAR - DOCK };
  }

  private narrow() {
    return window.innerWidth < 720;
  }

  create(opts: WinOptions): Win {
    const existing = this.wins.get(opts.id);
    if (existing) return existing;

    const el = document.createElement("section");
    el.className = "win";
    el.dataset.id = opts.id;
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", opts.title);
    el.innerHTML = `
      <header class="win-bar">
        <span class="win-icon" aria-hidden="true">${opts.icon}</span>
        <span class="win-title"></span>
        <span class="win-buttons">
          <button class="win-btn" data-act="min" title="Minimize" aria-label="Minimize">
            <svg viewBox="0 0 12 12"><path d="M2 6.5h8" /></svg></button>
          <button class="win-btn" data-act="max" title="Maximize" aria-label="Maximize">
            <svg viewBox="0 0 12 12"><rect x="2.5" y="2.5" width="7" height="7" rx="1" /></svg></button>
          <button class="win-btn win-close" data-act="close" title="Close" aria-label="Close">
            <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg></button>
        </span>
      </header>
      <div class="win-body"></div>
      <div class="win-grip" data-edge="se" aria-hidden="true"></div>
      <div class="win-edge win-edge-e" data-edge="e" aria-hidden="true"></div>
      <div class="win-edge win-edge-s" data-edge="s" aria-hidden="true"></div>`;
    const titleEl = el.querySelector(".win-title") as HTMLElement;
    const body = el.querySelector(".win-body") as HTMLElement;
    titleEl.textContent = opts.title;

    const area = this.area();
    const w0 = Math.min(opts.width, area.w - 24);
    const h0 = Math.min(opts.height, area.h - 24);
    const step = this.cascade * 36;
    const x0 =
      opts.place === "left" ? 32 : opts.place === "right" ? area.w - w0 - 32 : (area.w - w0) / 2 + step - 36;
    const y0 = opts.place === "center" || !opts.place ? Math.max(16, (area.h - h0) / 2.6 + step - 36) : 28;
    if (!opts.place || opts.place === "center") this.cascade = (this.cascade + 1) % 4;
    let g: Geom = loadGeom(opts.id) ?? { w: w0, h: h0, x: Math.max(8, x0), y: Math.max(8, y0) };
    if (this.narrow()) g = { ...g, max: true };

    const win: Win = {
      id: opts.id,
      el,
      body,
      opts,
      setTitle: (t) => {
        titleEl.textContent = t;
        el.setAttribute("aria-label", t);
        this.dispatchEvent(new CustomEvent("change"));
      },
      focus: () => this.focus(win),
      show: () => {
        el.hidden = false;
        el.classList.remove("win-minimized");
        this.focus(win);
        this.dispatchEvent(new CustomEvent("change"));
        requestAnimationFrame(() => opts.onResize?.());
      },
      hide: () => {
        el.hidden = true;
        if (this.focused === win) this.focusTop();
        this.dispatchEvent(new CustomEvent("change"));
      },
      minimize: () => {
        el.classList.add("win-minimized");
        setTimeout(() => {
          if (el.classList.contains("win-minimized")) el.hidden = true;
        }, 160);
        if (this.focused === win) this.focusTop(win);
        this.dispatchEvent(new CustomEvent("change"));
      },
      toggleMaximize: () => {
        g.max = !g.max;
        apply();
        saveGeom(opts.id, g);
        requestAnimationFrame(() => opts.onResize?.());
      },
      isVisible: () => !el.hidden,
    };

    const apply = () => {
      if (g.max) {
        el.classList.add("win-max");
        el.style.transform = "";
        el.style.width = "";
        el.style.height = "";
      } else {
        el.classList.remove("win-max");
        el.style.width = `${g.w}px`;
        el.style.height = `${g.h}px`;
        el.style.transform = `translate(${Math.round(g.x)}px, ${Math.round(g.y)}px)`;
      }
    };
    (win as any)._geom = () => g;
    (win as any)._apply = apply;
    apply();

    el.addEventListener("pointerdown", () => this.focus(win), true);

    // buttons
    el.querySelector(".win-buttons")!.addEventListener("click", (ev) => {
      const act = (ev.target as HTMLElement).closest("button")?.dataset.act;
      if (act === "min") win.minimize();
      else if (act === "max") win.toggleMaximize();
      else if (act === "close") win.hide();
    });

    // drag by the title bar
    const bar = el.querySelector(".win-bar") as HTMLElement;
    bar.addEventListener("dblclick", (ev) => {
      if (!(ev.target as HTMLElement).closest("button")) win.toggleMaximize();
    });
    bar.addEventListener("pointerdown", (ev) => {
      if ((ev.target as HTMLElement).closest("button") || ev.button !== 0) return;
      if (g.max) return;
      ev.preventDefault();
      bar.setPointerCapture(ev.pointerId);
      const sx = ev.clientX, sy = ev.clientY, ox = g.x, oy = g.y;
      el.classList.add("win-moving");
      const move = (e: PointerEvent) => {
        const a = this.area();
        g.x = Math.min(Math.max(ox + e.clientX - sx, 40 - g.w), a.w - 40);
        g.y = Math.min(Math.max(oy + e.clientY - sy, 0), a.h - 28);
        apply();
      };
      const up = () => {
        el.classList.remove("win-moving");
        bar.removeEventListener("pointermove", move);
        bar.removeEventListener("pointerup", up);
        bar.removeEventListener("pointercancel", up);
        saveGeom(opts.id, g);
      };
      bar.addEventListener("pointermove", move);
      bar.addEventListener("pointerup", up);
      bar.addEventListener("pointercancel", up);
    });

    // resize by the right edge, bottom edge and corner
    for (const handle of el.querySelectorAll<HTMLElement>("[data-edge]")) {
      handle.addEventListener("pointerdown", (ev) => {
        if (g.max || ev.button !== 0) return;
        ev.preventDefault();
        handle.setPointerCapture(ev.pointerId);
        const edge = handle.dataset.edge!;
        const sx = ev.clientX, sy = ev.clientY, ow = g.w, oh = g.h;
        el.classList.add("win-moving");
        let pending = false;
        const move = (e: PointerEvent) => {
          if (edge.includes("e")) g.w = Math.max(opts.minWidth ?? 320, ow + e.clientX - sx);
          if (edge.includes("s")) g.h = Math.max(opts.minHeight ?? 200, oh + e.clientY - sy);
          apply();
          if (!pending) {
            pending = true;
            requestAnimationFrame(() => {
              pending = false;
              opts.onResize?.();
            });
          }
        };
        const up = () => {
          el.classList.remove("win-moving");
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", up);
          handle.removeEventListener("pointercancel", up);
          saveGeom(opts.id, g);
          opts.onResize?.();
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
        handle.addEventListener("pointercancel", up);
      });
    }

    el.hidden = true;
    this.layer.appendChild(el);
    this.wins.set(opts.id, win);
    return win;
  }

  private clamp(win: Win) {
    const g: Geom = (win as any)._geom();
    const a = this.area();
    g.w = Math.min(g.w, Math.max(320, a.w - 8));
    g.h = Math.min(g.h, Math.max(200, a.h - 8));
    g.x = Math.min(Math.max(g.x, 40 - g.w), a.w - 40);
    g.y = Math.min(Math.max(g.y, 0), a.h - 28);
    if (this.narrow()) g.max = true;
    (win as any)._apply();
    win.opts.onResize?.();
  }

  focus(win: Win) {
    if (this.focused === win && win.el.classList.contains("win-focused")) return;
    for (const w of this.wins.values()) w.el.classList.toggle("win-focused", w === win);
    win.el.style.zIndex = String(++this.z);
    this.focused = win;
    win.opts.onFocus?.();
    this.dispatchEvent(new CustomEvent("change"));
  }

  private focusTop(except?: Win) {
    const visible = this.all()
      .filter((w) => !w.el.hidden && w !== except && !w.el.classList.contains("win-minimized"))
      .sort((a, b) => Number(b.el.style.zIndex) - Number(a.el.style.zIndex));
    if (visible[0]) this.focus(visible[0]);
    else {
      this.focused = null;
      for (const w of this.wins.values()) w.el.classList.remove("win-focused");
    }
  }

  // Dock click: open, or bring to front, or minimize if it is already in front.
  toggle(id: string) {
    const w = this.wins.get(id);
    if (!w) return;
    if (w.el.hidden) w.show();
    else if (this.focused === w) w.minimize();
    else w.focus();
  }
}
