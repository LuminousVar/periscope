// Documentation: the repository's Markdown docs, rendered at build time (web/build.ts writes
// docs/index.json and one HTML fragment per document), read in a two-pane window.
import type { WindowManager } from "../desktop/wm";
import { icons } from "../desktop/icons";

type DocEntry = { slug: string; title: string; summary: string };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function createDocs(wm: WindowManager) {
  const win = wm.create({ id: "docs", title: "Documentation", icon: icons.docs, width: 900, height: 620, minWidth: 460, minHeight: 320 });
  win.body.classList.add("app-split", "docs");
  win.body.innerHTML = `
    <nav class="side doc-list" aria-label="Documents"><p class="muted small">Loading…</p></nav>
    <article class="split-main doc" tabindex="0"></article>`;
  const list = win.body.querySelector(".doc-list") as HTMLElement;
  const article = win.body.querySelector(".doc") as HTMLElement;
  let entries: DocEntry[] = [];
  const cache = new Map<string, string>();
  let current = "";

  async function loadIndex() {
    if (entries.length) return;
    try {
      const res = await fetch("docs/index.json", { cache: "no-cache" });
      entries = await res.json();
      list.innerHTML = entries
        .map((e) => `<button class="side-item doc-item" data-doc="${esc(e.slug)}"><span class="doc-title">${esc(e.title)}</span><span class="doc-summary">${esc(e.summary)}</span></button>`)
        .join("");
    } catch {
      list.innerHTML = `<p class="muted small">The documentation is not part of this build.</p>`;
    }
  }

  async function open(slug: string, anchor = "") {
    await loadIndex();
    const entry = entries.find((e) => e.slug === slug) ?? entries[0];
    if (!entry) return;
    if (entry.slug !== current) {
      let html = cache.get(entry.slug);
      if (!html) {
        try {
          html = await (await fetch(`docs/${entry.slug}.html`)).text();
          cache.set(entry.slug, html);
        } catch {
          html = `<p>Could not load this document.</p>`;
        }
      }
      article.innerHTML = html;
      current = entry.slug;
      for (const b of list.querySelectorAll<HTMLElement>(".doc-item")) b.classList.toggle("active", b.dataset.doc === entry.slug);
    }
    const target = anchor ? article.querySelector(`#${CSS.escape(anchor)}`) : null;
    if (target) target.scrollIntoView({ block: "start" });
    else article.scrollTop = 0;
  }

  list.addEventListener("click", (ev) => {
    const slug = (ev.target as HTMLElement).closest<HTMLElement>("[data-doc]")?.dataset.doc;
    if (slug) open(slug);
  });
  // Links between documents are rewritten at build time to "#doc:<slug>" (optionally "#doc:<slug>:<anchor>").
  article.addEventListener("click", (ev) => {
    const a = (ev.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
    if (!a) return;
    const href = a.getAttribute("href")!;
    if (href.startsWith("#doc:")) {
      ev.preventDefault();
      const [slug, anchor] = href.slice(5).split(":");
      open(slug || current, anchor ?? "");
    } else if (href.startsWith("#")) {
      ev.preventDefault();
      article.querySelector(`#${CSS.escape(href.slice(1))}`)?.scrollIntoView({ block: "start" });
    }
  });

  const origShow = win.show;
  win.show = () => {
    origShow();
    if (!current) open("guide");
  };
  return {
    win,
    open(slug: string, anchor = "") {
      origShow();
      open(slug, anchor);
    },
  };
}
