// Per-viewer conveniences in localStorage (relay URL, font size). Every access is guarded:
// storage can be missing or blocked, and the page must work without it.
const PREFIX = "periscope.";

export const prefs = {
  get(name: string, fallback: string): string {
    try {
      return localStorage.getItem(PREFIX + name) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(name: string, value: string) {
    try {
      if (value) localStorage.setItem(PREFIX + name, value);
      else localStorage.removeItem(PREFIX + name);
    } catch {}
  },
};
