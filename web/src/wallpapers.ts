// Desktop wallpapers: ten photos from the Unsplash collection that unkernel's desktop also draws
// from (via Lorem Picsum), stored with the site (web/public/wallpapers) so the page makes no
// third-party requests. Unsplash License; credits here, in Settings, and in docs/CREDITS.md.
import { prefs } from "./prefs";

export type Wallpaper = { id: string; name: string; author: string; unsplash: string };

export const WALLPAPERS: Wallpaper[] = [
  { id: "1022", name: "Aurora", author: "Vashishtha Jogi", unsplash: "bClr95glx6k" },
  { id: "1019", name: "Storm", author: "Patrick Fore", unsplash: "V6s1cmE39XM" },
  { id: "1002", name: "Earth", author: "NASA", unsplash: "6-jTZysYY_U" },
  { id: "1041", name: "Swell", author: "Tim Marshall", unsplash: "yEOCA6oiVqg" },
  { id: "1016", name: "Canyon", author: "Philippe Wuyts", unsplash: "_h7aBovKia4" },
  { id: "1018", name: "Highlands", author: "Andrew Ridley", unsplash: "Kt5hRENuotI" },
  { id: "1015", name: "Fjord", author: "Alexey Topolyanskiy", unsplash: "-oWyJoSqBRM" },
  { id: "1051", name: "Still lake", author: "Ales Krivec", unsplash: "HkTMcmlMOUQ" },
  { id: "122", name: "Night city", author: "Vadim Sherbakov", unsplash: "xS_RzdD5CFE" },
  { id: "1044", name: "Mist", author: "Steve Carter", unsplash: "Ixp4YhCKZkI" },
];

export const imageUrl = (w: Wallpaper) => `wallpapers/${w.id}.webp`;
export const thumbUrl = (w: Wallpaper) => `wallpapers/${w.id}-thumb.webp`;
export const creditUrl = (w: Wallpaper) => `https://unsplash.com/photos/${encodeURIComponent(w.unsplash)}`;

export function currentWallpaper(): Wallpaper {
  const id = prefs.get("wallpaper", WALLPAPERS[0].id);
  return WALLPAPERS.find((w) => w.id === id) ?? WALLPAPERS[0];
}

// Shows the thumbnail at once (it is tiny), then swaps in the full image when it has loaded.
export function applyWallpaper(el: HTMLElement, w: Wallpaper) {
  el.style.backgroundImage = `url("${thumbUrl(w)}")`;
  el.dataset.wallpaper = w.id;
  const img = new Image();
  img.decoding = "async";
  img.onload = () => {
    if (el.dataset.wallpaper === w.id) el.style.backgroundImage = `url("${imageUrl(w)}")`;
  };
  img.src = imageUrl(w);
}

export function setWallpaper(el: HTMLElement, w: Wallpaper) {
  prefs.set("wallpaper", w.id);
  applyWallpaper(el, w);
  el.dispatchEvent(new CustomEvent("wallpaper", { detail: w }));
}
