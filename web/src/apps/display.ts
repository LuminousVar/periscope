// Display: the guest's screen (QEMU's VGA, 1024x768) drawn into a canvas, with keyboard and mouse
// going back to the guest. QEMU runs in workers; this side only reads and writes the shared
// block its web display publishes (see patches/qemu/0001-ui-web-display.patch for the layout).
import type { WindowManager } from "../desktop/wm";
import type { Vm } from "../vm";
import { icons } from "../desktop/icons";

// Indices into the shared block, in uint32 units.
const MAGIC = 0, SEQ = 2, DATA = 3, WIDTH = 4, HEIGHT = 5, STRIDE = 6;
const DX = 8, DY = 9, DW = 10, DH = 11, TAKEN = 12, INTERVAL = 13, IN_W = 14, IN_R = 15, RING_AT = 16;
const RING = 256;
const WD_MAGIC = 0x50534457;
const KEY = 1, ABS = 2, BTN = 3, WHEEL = 4;
// Refresh interval asked of QEMU: often while the window shows, rarely while it doesn't.
const VISIBLE_MS = 30, HIDDEN_MS = 3000;

// KeyboardEvent.code -> Linux evdev key code (QEMU maps those to its own key codes).
const EVDEV: Record<string, number> = {
  Escape: 1, Digit1: 2, Digit2: 3, Digit3: 4, Digit4: 5, Digit5: 6, Digit6: 7, Digit7: 8, Digit8: 9, Digit9: 10, Digit0: 11,
  Minus: 12, Equal: 13, Backspace: 14, Tab: 15, KeyQ: 16, KeyW: 17, KeyE: 18, KeyR: 19, KeyT: 20, KeyY: 21, KeyU: 22,
  KeyI: 23, KeyO: 24, KeyP: 25, BracketLeft: 26, BracketRight: 27, Enter: 28, ControlLeft: 29, KeyA: 30, KeyS: 31,
  KeyD: 32, KeyF: 33, KeyG: 34, KeyH: 35, KeyJ: 36, KeyK: 37, KeyL: 38, Semicolon: 39, Quote: 40, Backquote: 41,
  ShiftLeft: 42, Backslash: 43, KeyZ: 44, KeyX: 45, KeyC: 46, KeyV: 47, KeyB: 48, KeyN: 49, KeyM: 50, Comma: 51,
  Period: 52, Slash: 53, ShiftRight: 54, NumpadMultiply: 55, AltLeft: 56, Space: 57, CapsLock: 58,
  F1: 59, F2: 60, F3: 61, F4: 62, F5: 63, F6: 64, F7: 65, F8: 66, F9: 67, F10: 68, NumLock: 69, ScrollLock: 70,
  Numpad7: 71, Numpad8: 72, Numpad9: 73, NumpadSubtract: 74, Numpad4: 75, Numpad5: 76, Numpad6: 77, NumpadAdd: 78,
  Numpad1: 79, Numpad2: 80, Numpad3: 81, Numpad0: 82, NumpadDecimal: 83, IntlBackslash: 86, F11: 87, F12: 88,
  NumpadEnter: 96, ControlRight: 97, NumpadDivide: 98, PrintScreen: 99, AltRight: 100, Home: 102, ArrowUp: 103,
  PageUp: 104, ArrowLeft: 105, ArrowRight: 106, End: 107, ArrowDown: 108, PageDown: 109, Insert: 110, Delete: 111,
  Pause: 119, MetaLeft: 125, MetaRight: 126, ContextMenu: 127,
};

export function createDisplay(wm: WindowManager, vm: Vm) {
  // Sized to show the 1024x768 screen unscaled where it fits; the window manager shrinks it otherwise.
  const win = wm.create({ id: "display", title: "Display", icon: icons.display, width: 1028, height: 846, minWidth: 420, minHeight: 360 });
  win.body.classList.add("display-body");
  win.body.innerHTML = `
    <div class="display-bar">
      <div class="seg" role="group" aria-label="Screen">
        <button class="seg-btn on" data-vt="7" title="Ctrl+Alt+F7 in the guest">NetSurf</button>
        <button class="seg-btn" data-vt="1" title="Ctrl+Alt+F1 in the guest">Console</button>
      </div>
      <span class="muted small">Click the screen to type into it.</span>
    </div>
    <div class="display-screen">
      <canvas class="display-canvas" width="1024" height="768" tabindex="0" aria-label="Guest screen"></canvas>
      <p class="display-msg">The screen appears once the machine is running.</p>
    </div>`;
  const canvas = win.body.querySelector("canvas") as HTMLCanvasElement;
  const msg = win.body.querySelector(".display-msg") as HTMLElement;
  const ctx = canvas.getContext("2d", { alpha: false })!;

  let u32: Uint32Array | null = null;
  let i32: Int32Array | null = null;
  let heap32: Uint32Array | null = null;
  let lastSeq = -1;
  let full = true;
  let img: ImageData | null = null;
  let raf = 0;
  let interval = 0;

  const attach = () => {
    if (u32) return true;
    const d = vm.webDisplay();
    if (!d) return false;
    const words = RING_AT + RING * 4;
    u32 = new Uint32Array(d.buffer, d.base, words);
    i32 = new Int32Array(d.buffer, d.base, words);
    heap32 = new Uint32Array(d.buffer);
    if (u32[MAGIC] !== WD_MAGIC) {
      u32 = i32 = heap32 = null;
      msg.textContent = "This build of the machine has no display.";
      return false;
    }
    return true;
  };

  const askInterval = (ms: number) => {
    if (i32 && ms !== interval) {
      Atomics.store(i32, INTERVAL, ms);
      interval = ms;
    }
  };

  // Copy one rectangle of the guest's x8r8g8b8 surface into the canvas as RGBA.
  const blit = (data: number, stride: number, x: number, y: number, w: number, h: number) => {
    if (!img || img.width !== w || img.height !== h) img = new ImageData(w, h);
    const dst = new Uint32Array(img.data.buffer);
    const src = heap32!;
    for (let row = 0; row < h; row++) {
      let s = (data + (y + row) * stride + x * 4) >>> 2;
      let o = row * w;
      for (let col = 0; col < w; col++) {
        const p = src[s++];
        dst[o++] = 0xff000000 | ((p & 0xff) << 16) | (p & 0xff00) | ((p >>> 16) & 0xff);
      }
    }
    ctx.putImageData(img, x, y);
  };

  const draw = () => {
    raf = 0;
    if (!win.isVisible() || document.hidden) return;
    raf = requestAnimationFrame(draw);
    if (!attach()) return;
    const seq = Atomics.load(i32!, SEQ);
    if (seq & 1 || seq === lastSeq) return;
    const data = u32![DATA], width = u32![WIDTH], height = u32![HEIGHT], stride = u32![STRIDE];
    let x = u32![DX], y = u32![DY], w = u32![DW], h = u32![DH];
    if (Atomics.load(i32!, SEQ) !== seq) return; // QEMU was writing; try next frame
    if (!data || !width || !height || data % 4 || stride % 4) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      full = true;
    }
    if (full) [x, y, w, h, full] = [0, 0, width, height, false];
    if (w > 0 && h > 0) blit(data, stride, x, y, Math.min(w, width - x), Math.min(h, height - y));
    Atomics.store(i32!, TAKEN, seq);
    lastSeq = seq;
    msg.hidden = true;
  };

  // Every half second: start or stop drawing, and tell QEMU how often to refresh.
  setInterval(() => {
    const showing = win.isVisible() && !document.hidden;
    if (!attach()) return;
    askInterval(showing ? VISIBLE_MS : HIDDEN_MS);
    if (showing && !raf) raf = requestAnimationFrame(draw);
  }, 500);

  // ---- input ----------------------------------------------------------------------------------
  const push = (type: number, a: number, b = 0, c = 0) => {
    if (!i32) return;
    const w = Atomics.load(i32, IN_W) >>> 0;
    const r = Atomics.load(i32, IN_R) >>> 0;
    if (((w - r) >>> 0) >= RING) return; // QEMU is behind; drop rather than block
    const o = RING_AT + (w % RING) * 4;
    u32![o] = type;
    u32![o + 1] = a;
    u32![o + 2] = b;
    u32![o + 3] = c;
    Atomics.store(i32, IN_W, (w + 1) | 0);
  };

  const held = new Set<number>();
  canvas.addEventListener("keydown", (e) => {
    const k = EVDEV[e.code];
    if (k === undefined) return;
    e.preventDefault();
    if (e.repeat) return; // the guest repeats keys itself
    held.add(k);
    push(KEY, k, 1);
  });
  canvas.addEventListener("keyup", (e) => {
    const k = EVDEV[e.code];
    if (k === undefined) return;
    e.preventDefault();
    held.delete(k);
    push(KEY, k, 0);
  });
  // Release whatever is held when focus leaves, or the guest sees a stuck key.
  canvas.addEventListener("blur", () => {
    for (const k of held) push(KEY, k, 0);
    held.clear();
  });

  const pos = (e: PointerEvent | WheelEvent) => {
    const r = canvas.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) / r.width) * canvas.width);
    const y = Math.round(((e.clientY - r.top) / r.height) * canvas.height);
    return [Math.max(0, Math.min(canvas.width - 1, x)), Math.max(0, Math.min(canvas.height - 1, y))];
  };
  let lastPos = "";
  const move = (e: PointerEvent | WheelEvent) => {
    const [x, y] = pos(e);
    const key = `${x},${y}`;
    if (key === lastPos) return;
    lastPos = key;
    push(ABS, x, y);
  };
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerdown", (e) => {
    canvas.focus();
    if (e.button > 2) return;
    canvas.setPointerCapture(e.pointerId);
    move(e);
    push(BTN, e.button, 1);
    e.preventDefault();
  });
  canvas.addEventListener("pointerup", (e) => {
    if (e.button > 2) return;
    move(e);
    push(BTN, e.button, 0);
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  // Switch the guest's virtual terminal: X with NetSurf on vt7, the root console on tty1. The
  // host's own desktop usually takes Ctrl+Alt+Fn before the page sees it, hence the buttons.
  const CTRL = 29, ALT = 56, F1 = 59;
  win.body.querySelector(".seg")!.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-vt]");
    if (!b || !attach()) return;
    const fkey = F1 + Number(b.dataset.vt) - 1;
    for (const [k, down] of [[CTRL, 1], [ALT, 1], [fkey, 1], [fkey, 0], [ALT, 0], [CTRL, 0]]) push(KEY, k, down);
    for (const x of win.body.querySelectorAll(".seg-btn")) x.classList.toggle("on", x === b);
    canvas.focus();
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (!e.deltaY) return;
      move(e);
      push(WHEEL, e.deltaY < 0 ? 1 : 2);
    },
    { passive: false },
  );

  vm.addEventListener("status", () => {
    if (vm.status.phase === "error") msg.textContent = "The machine stopped.";
  });
  return win;
}
