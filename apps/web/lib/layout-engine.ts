/**
 * Page layouts without touching each page: finds the boxes on a page (cards and other blocks)
 * and the items inside them (fields, details, filters, buttons), gives each a stable id from
 * its heading or label, and puts them in the owner's saved order with CSS `order`. Only
 * containers laid out with flex or grid can be reordered this way, which covers the boxes on
 * a page and the field grids, filter bars, button rows and stacks inside them.
 */
import type { PageLayouts } from "@crewdesk/shared";

export type PageLayout = Record<string, string[]>;

/** In a page's layout, this key lists the boxes and items the owner hid. */
export const HIDDEN_KEY = "__hidden";
/** …and this one each resized box's width, as "<box id>|<percent>". */
export const WIDTH_KEY = "__width";
export const WIDTHS = [25, 33, 50, 67, 75, 100] as const;
export const WIDTH_LABELS: Record<number, string> = { 25: "¼", 33: "⅓", 50: "½", 67: "⅔", 75: "¾", 100: "Full" };
const snapWidth = (w: number) => WIDTHS.reduce((best, x) => (Math.abs(x - w) < Math.abs(best - w) ? x : best), 100);

/**
 * A box's height, set in the layout editor: "auto" (as tall as its content), or a height in pixels it stays within,
 * scrolling inside. A box that can grow long (data-lheight-default on it) starts at its default until one is set.
 */
export const HEIGHT_KEY = "__height";
export const HEIGHT_PRESETS = { short: 280, medium: 480, tall: 760 } as const;
export type HeightPreset = keyof typeof HEIGHT_PRESETS;
export const HEIGHT_CHOICES: [HeightPreset | "auto", string][] = [["auto", "Auto"], ["short", "Short"], ["medium", "Medium"], ["tall", "Tall"]];
export const HEIGHT_MIN = 160;
export const HEIGHT_MAX = 1600;
export function readHeights(layout: PageLayout | undefined) {
  return new Map((layout?.[HEIGHT_KEY] ?? []).map((v) => {
    const i = v.lastIndexOf("|");
    const raw = v.slice(i + 1);
    const h: number | "auto" = raw === "auto" ? "auto" : Math.round(Number(raw));
    return [v.slice(0, i), h] as const;
  }).filter(([, h]) => h === "auto" || (Number.isFinite(h) && h >= HEIGHT_MIN && h <= HEIGHT_MAX)));
}
export function writeHeights(heights: Map<string, number | "auto">) {
  return [...heights].map(([id, h]) => `${id}|${h}`);
}
/** The height a box has now: what was set for it, else its own default (in pixels), else none (as tall as its content). */
export function heightOf(box: HTMLElement, heights: Map<string, number | "auto">): number | null {
  const set = heights.get(box.dataset.lid ?? "");
  if (set === "auto") return null;
  if (typeof set === "number") return set;
  const def = box.dataset.lheightDefault as HeightPreset | undefined;
  return def && def in HEIGHT_PRESETS ? HEIGHT_PRESETS[def] : null;
}
/** The preset a height matches, for the editor's buttons. */
export const presetOf = (h: number | null): HeightPreset | "auto" | null => (h == null ? "auto" : (Object.entries(HEIGHT_PRESETS).find(([, v]) => v === h)?.[0] as HeightPreset | undefined) ?? null);

/**
 * …and this one the column each box in a column section sits in, as "<box id>|<column>" (1 is the left). A column
 * section (marked data-lcolumns, e.g. the customer page's two columns) keeps its columns: each box stacks in its
 * own column at its own height, and can move up or down in it, or to another column.
 */
export const COLS_KEY = "__cols";
export function readCols(layout: PageLayout | undefined) {
  return new Map((layout?.[COLS_KEY] ?? []).map((v) => { const i = v.lastIndexOf("|"); return [v.slice(0, i), Number(v.slice(i + 1))] as const; }).filter(([, c]) => Number.isInteger(c) && c >= 1 && c <= 6));
}
export function writeCols(cols: Map<string, number>) {
  return [...cols].map(([id, c]) => `${id}|${c}`);
}

/** A column section's columns, left to right, as x ranges on screen. */
export function columnTracks(section: HTMLElement) {
  const r = section.getBoundingClientRect();
  const cs = getComputedStyle(section);
  const widths = cs.gridTemplateColumns.split(/\s+/).map((v) => parseFloat(v)).filter((n) => Number.isFinite(n) && n > 0);
  const gap = parseFloat(cs.columnGap) || 0;
  let x = r.left;
  return widths.map((w) => { const t = { left: x, right: x + w, gap }; x += w + gap; return t; });
}
/** The column (1 = left) under an x on screen, in a column section. */
export function columnAt(section: HTMLElement, x: number) {
  const tracks = columnTracks(section);
  if (!tracks.length) return 1;
  const i = tracks.findIndex((t) => x < t.right + t.gap / 2);
  return (i < 0 ? tracks.length - 1 : i) + 1;
}

/** The space between boxes stacked in a column. */
const COLUMN_GAP = 16;
/**
 * Stacks a column section's boxes: each in its column, under the one before it there, at its own height. The
 * section is a grid of 1px rows, filled densely, so each box takes the first free space in its column.
 */
export function respan(section: HTMLElement) {
  const count = Math.max(1, columnTracks(section).length);
  for (const b of Array.from(section.querySelectorAll<HTMLElement>("[data-lincol='1']"))) {
    if (b.closest("[data-lcolumns]") !== section) continue;
    b.style.gridColumn = String(Math.min(Number(b.dataset.lcolumn) || 1, count));
    const cs = getComputedStyle(b);
    if (cs.display === "none") { b.style.gridRowEnd = ""; continue; }
    const h = b.getBoundingClientRect().height + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
    b.style.gridRowEnd = `span ${Math.max(1, Math.ceil(h + COLUMN_GAP))}`;
  }
}
/** Boxes in column sections are restacked when they change size (a box opening, a list loading). */
let resized: ResizeObserver | null = null;
const watched = new WeakSet<Element>();
function watchSize(el: HTMLElement) {
  if (typeof ResizeObserver === "undefined" || watched.has(el)) return;
  resized ??= new ResizeObserver((entries) => {
    const sections = new Set<HTMLElement>();
    for (const e of entries) {
      if (!e.target.isConnected) { resized!.unobserve(e.target); watched.delete(e.target); continue; }
      const s = e.target.closest("[data-lcolumns]") as HTMLElement | null;
      if (s) sections.add(s);
    }
    if (sections.size) requestAnimationFrame(() => sections.forEach(respan));
  });
  watched.add(el);
  resized.observe(el);
}

export function readWidths(layout: PageLayout | undefined) {
  return new Map((layout?.[WIDTH_KEY] ?? []).map((v) => { const i = v.lastIndexOf("|"); return [v.slice(0, i), Number(v.slice(i + 1))] as const; }).filter(([, w]) => WIDTHS.includes(w as never)));
}
export function writeWidths(widths: Map<string, number>) {
  return [...widths].map(([id, w]) => `${id}|${w}`);
}

/** Pages with ids in the address share a layout, e.g. every /people/<id>. */
export function pageKey(pathname: string) {
  return (
    pathname
      .split("/")
      .map((seg) => (/^[0-9a-f-]{16,}$/i.test(seg) || /^\d+$/.test(seg) ? ":id" : seg))
      .join("/") || "/"
  );
}

/** Inside a box, these hold items that can be reordered. */
const ITEM_CONTAINERS = ".formgrid, .filters, .row, .stack, .grid, .settings-tabs, .tabs";
/** Never treated as boxes or items. */
const SKIP = "script, style, template, .layout-editor-bar, .mix-window-backdrop, [role=dialog], .box-tools, .box-expand-backdrop";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

/** A readable name for an element: its heading, label, legend or first words. */
function nameOf(el: Element): string {
  const own = (sel: string) => el.querySelector(sel)?.textContent?.trim();
  const direct = Array.from(el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())?.textContent?.trim();
  const candidates = [
    el.matches("h1, h2, h3, legend, button, a, strong, summary") ? el.textContent?.trim() : undefined,
    el.getAttribute("aria-label") ?? undefined,
    own(":scope > h1, :scope > h2, :scope > h3, :scope > legend, :scope > summary, :scope > .muted, :scope > strong"),
    el.matches("label") ? direct : undefined,
    own("h1, h2, h3, legend, summary"),
    (el as HTMLInputElement).placeholder || undefined,
    direct,
    el.textContent?.trim(),
  ];
  const name = candidates.find((c) => c && c.length > 0) ?? el.tagName.toLowerCase();
  return name.replace(/\s+/g, " ").slice(0, 48);
}

const HEADING = ":scope > h1, :scope > h2, :scope > h3, :scope > legend, :scope > summary, :scope > div > h2, :scope > div > h3, :scope > details > summary";
/** The element's first class, ignoring the editor's own (layout-dragging etc.), or its tag. */
const firstClass = (el: Element | null | undefined) => {
  if (!el) return "";
  const cls = Array.from(el.classList).find((c) => !c.startsWith("layout-"));
  return cls ?? el.tagName.toLowerCase();
};

/**
 * A box's id comes from its heading when it has one; otherwise from its structure (not its
 * text), so editing what's in it doesn't lose its place. Items use their label. `data-lkey` fixes the
 * id whatever the label says: something that was renamed keeps its place in layouts saved before.
 */
function idBaseOf(el: Element, kind: "box" | "item") {
  const fixed = (el as HTMLElement).dataset?.lkey;
  if (fixed) return slug(fixed);
  if (kind === "item") return slug(nameOf(el));
  const heading = el.querySelector(HEADING)?.textContent?.trim();
  if (heading) return slug(heading);
  return slug(`${firstClass(el)}-${firstClass(el.firstElementChild)}`) || "box";
}

/**
 * A form whose heading names the record ("Edit Barricade 4FL") used to take its id from that heading, so a layout
 * arranged on the "New Product" form never reached the same form opened on a product, and one arranged on a
 * product's form reached that product alone. Those forms now carry `data-lkey`: one id, whichever record is open.
 * A layout saved under a form's old heading-made id (`from`) still counts while nothing at all is saved under its
 * fixed id (`to`): this gives the layout as though it had been saved under the fixed one.
 */
export function withFixedKeys(layout: PageLayout | undefined, renames: [from: string, to: string][]): PageLayout | undefined {
  if (!layout) return layout;
  let out = layout;
  for (const [from, to] of renames) {
    if (from === to) continue;
    const under = (id: string, s: string) => s === id || s.startsWith(`${id}>`) || s.startsWith(`${id}|`);
    const has = (id: string) => Object.entries(out).some(([k, v]) => under(id, k) || v.some((s) => under(id, s)));
    if (has(to) || !has(from)) continue;
    const swap = (s: string) => (under(from, s) ? to + s.slice(from.length) : s);
    out = Object.fromEntries(Object.entries(out).map(([k, v]) => [swap(k), v.map(swap)]));
  }
  return out;
}

/** What the editor shows on a box: its name (data-ltitle), its heading, or "Box: " and its first couple of item labels. */
function boxLabel(el: Element) {
  const titled = (el as HTMLElement).dataset?.ltitle;
  if (titled) return titled.slice(0, 48);
  const heading = el.querySelector(HEADING)?.textContent?.trim();
  if (heading) return heading.replace(/\s+/g, " ").slice(0, 48);
  const labels = Array.from(el.querySelectorAll("label, .muted, strong, legend")).map((n) => (n.childNodes[0]?.textContent ?? "").trim()).filter(Boolean);
  if (labels.length) return `Box: ${labels.slice(0, 2).join(", ")}${labels.length > 2 ? "…" : ""}`.slice(0, 48);
  const text = el.textContent?.replace(/\s+/g, " ").trim();
  return text ? `“${text.slice(0, 40)}${text.length > 40 ? "…" : ""}”` : "Box";
}

function children(container: Element) {
  // Things the owner hid are display:none, but still count, so ids don't shift around them.
  // Flattened wrappers (display: contents) have no box of their own, so they never look visible.
  return Array.from(container.children).filter((c) => {
    const el = c as HTMLElement;
    if (c.matches(".pagehead")) return true;
    if (c.matches(SKIP)) return false;
    return el.offsetParent !== null || el.dataset.lhidden === "1" || el.dataset.lexpanded === "1" || (el.dataset.lflat === "1" && el.children.length > 0);
  });
}

/** Saved items move into the slots saved items occupy; anything new stays where the page put it. */
export function arrange(domOrder: string[], saved: string[] | undefined) {
  if (!saved?.length) return domOrder;
  const present = new Set(domOrder);
  const savedHere = saved.filter((id) => present.has(id));
  const savedSet = new Set(savedHere);
  let next = 0;
  return domOrder.map((id) => (savedSet.has(id) ? savedHere[next++] : id));
}

export interface Scanned {
  containers: Map<string, HTMLElement[]>;
}

/**
 * Tags everything on the page and applies `layout`. Returns each container's children in their
 * current visual order, which the editor uses when something is dragged.
 */
export function applyLayout(root: HTMLElement, saved: PageLayout | undefined, editing: boolean): Scanned {
  const containers = new Map<string, HTMLElement[]>();

  root.dataset.lid = "page";
  // Every box on the page shares one space so it can go anywhere: wrappers around boxes (two-column
  // sections, tab panels) step aside with display: contents, and each box gets a width.
  const boxes: HTMLElement[] = [];
  const sections: HTMLElement[] = [];
  const gather = (container: Element, depth: number) => {
    for (const el of children(container) as HTMLElement[]) {
      // A column section stays one piece on the page; its boxes are arranged within it (below).
      if (depth < 2 && el.matches("[data-lcolumns]")) { boxes.push(el); sections.push(el); continue; }
      // data-lkeep: a layout that must stay together (e.g. a lesson's side menu and content) is one box.
      const wrapper = depth < 2 && !el.matches(".card, .pagehead, [data-lkeep], " + SKIP) && (el.matches(".grid") || !!el.querySelector(":scope > .card"));
      if (wrapper) {
        el.dataset.lflat = "1";
        delete el.dataset.lid;
        for (const inner of children(el) as HTMLElement[]) inner.dataset.lhalf = el.matches(".grid.cols-2") ? "1" : "";
        gather(el, depth + 1);
      } else boxes.push(el);
    }
  };
  gather(root, 0);

  // A box with a fixed id (data-lkey) that used to be known by its heading: what was saved under the heading still counts.
  const layout = withFixedKeys(saved, boxes.flatMap((b): [string, string][] => {
    const heading = b.dataset.lkey ? b.querySelector(HEADING)?.textContent?.trim() : "";
    return heading ? [[`page/${slug(heading)}`, `page/${slug(b.dataset.lkey!)}`]] : [];
  }));
  const hidden = new Set(layout?.[HIDDEN_KEY] ?? []);
  const widths = readWidths(layout);
  const heights = readHeights(layout);
  const tagChildren = (container: Element, key: string, kind: "box" | "item") => tagList(children(container) as HTMLElement[], key, kind);
  const tagList = (kids: HTMLElement[], key: string, kind: "box" | "item") => {
    if (kids.length < 2) return [];
    const used = new Map<string, number>();
    const ids = kids.map((el) => {
      const base = el.matches(".pagehead") ? "page-heading" : idBaseOf(el, kind) || el.tagName.toLowerCase();
      const n = (used.get(base) ?? 0) + 1;
      used.set(base, n);
      const id = `${key}/${n > 1 ? `${base}-${n}` : base}`;
      el.dataset.lid = id;
      el.dataset.lkind = kind;
      el.dataset.lname = kind === "box" ? boxLabel(el) : nameOf(el);
      el.dataset.lparent = key;
      if (hidden.has(id) && !el.matches(".pagehead")) el.dataset.lhidden = "1";
      else delete el.dataset.lhidden;
      // data-lpinned: the page keeps it where it is (a property's notes, always the last rows of their box).
      const movable = editing && !el.matches(".pagehead, [data-lcolumns], [data-lpinned]");
      if (movable) el.setAttribute("draggable", "true");
      else if (el.dataset.ldrag) el.removeAttribute("draggable");
      el.dataset.ldrag = movable ? "1" : "";
      return id;
    });
    const order = arrange(ids, layout?.[key]);
    const byId = new Map(kids.map((el, i) => [ids[i], el]));
    order.forEach((id, i) => { byId.get(id)!.style.order = String(i); });
    const visual = order.map((id) => byId.get(id)!);
    containers.set(key, visual);
    return visual;
  };

  const tagItems = (box: HTMLElement) => {
    const boxId = box.dataset.lid!;
    const inner = [box, ...Array.from(box.querySelectorAll<HTMLElement>(ITEM_CONTAINERS))].filter((c) => {
      if (c.closest("table, " + SKIP)) return false;
      const d = getComputedStyle(c).display;
      return d.includes("flex") || d.includes("grid");
    });
    const seen = new Map<string, number>();
    // data-lgroup: rows there can be any number of (a product's rates, one row each) are arranged as one. They
    // share a key and count once, so the rows after them keep their own keys however many there are.
    const groups = new Map<string, string>();
    for (const c of inner) {
      const kind = slug(firstClass(c));
      const group = c.dataset.lgroup ? `${kind}/${c.dataset.lgroup}` : "";
      let key = group ? groups.get(group) : undefined;
      if (!key) {
        const n = (seen.get(kind) ?? 0) + 1;
        seen.set(kind, n);
        key = c === box ? `${boxId}>` : `${boxId}>${kind}-${n}`;
        if (group) groups.set(group, key);
      }
      tagChildren(c, key, "item");
    }
  };

  const placed = tagList(boxes, "page", "box");
  for (const b of placed) {
    // Default: full width, or half for boxes that sat in a two-column section.
    const w = b.matches(".pagehead, [data-lcolumns]") ? 100 : widths.get(b.dataset.lid!) ?? (b.dataset.lhalf === "1" ? 50 : 100);
    b.dataset.lwidth = String(w);
    b.style.flex = w === 100 ? "0 0 100%" : `0 0 calc(${w}% - ${(16 * (1 - w / 100)).toFixed(2)}px)`;
    if (!b.matches(".pagehead, [data-lcolumns]")) { tagItems(b); sizeBox(b, heights); }
  }

  // Column sections: their columns step aside, and every box in them is one of the section's boxes, kept in the
  // column it's saved in (else the one the page put it in), stacked at its own height.
  const cols = readCols(layout);
  for (const section of sections) {
    const key = section.dataset.lid;
    if (!key) continue;
    const cards: HTMLElement[] = [];
    (children(section) as HTMLElement[]).forEach((col, i) => {
      col.dataset.lflat = "1";
      delete col.dataset.lid;
      for (const c of children(col) as HTMLElement[]) { c.dataset.lhome = String(i + 1); cards.push(c); }
    });
    Object.assign(section.style, { gridAutoFlow: "row dense", gridAutoRows: "1px", rowGap: "0px", alignItems: "start" });
    for (const c of tagList(cards, key, "box")) {
      c.dataset.lincol = "1";
      c.dataset.lcolumn = String(cols.get(c.dataset.lid!) ?? (Number(c.dataset.lhome) || 1));
      c.style.alignSelf = "start";
      tagItems(c);
      sizeBox(c, heights);
      watchSize(c);
    }
    respan(section);
  }
  return { containers };
}

/**
 * Gives a box its height: within it, what doesn't fit scrolls, and its heading row stays at the top while it does.
 * An expanded box (opened in a window over the page) has no limit.
 */
function sizeBox(box: HTMLElement, heights: Map<string, number | "auto">) {
  const h = heightOf(box, heights);
  const head = box.querySelector(HEADING);
  // The box's own child that holds its heading (the heading itself, or the row it sits in) stays put as it scrolls.
  let row: Element | null = head;
  while (row && row.parentElement !== box) row = row.parentElement;
  for (const old of Array.from(box.querySelectorAll(":scope > [data-lhead]"))) if (old !== row) delete (old as HTMLElement).dataset.lhead;
  if (row) (row as HTMLElement).dataset.lhead = "1";
  if (h) {
    if (box.dataset.lheight !== String(h)) box.dataset.lheight = String(h);
    box.style.setProperty("--lbox-height", `${h}px`);
  } else if (box.dataset.lheight) {
    delete box.dataset.lheight;
    box.style.removeProperty("--lbox-height");
  }
}

/** The new order of a container after dropping `moving` just before or after `target`. */
export function moveWithin(visual: HTMLElement[], moving: HTMLElement, target: HTMLElement, after: boolean) {
  const ids = visual.map((el) => el.dataset.lid!);
  if (!ids.includes(moving.dataset.lid!) || !ids.includes(target.dataset.lid!) || moving === target) return null;
  const rest = ids.filter((id) => id !== moving.dataset.lid);
  rest.splice(rest.indexOf(target.dataset.lid!) + (after ? 1 : 0), 0, moving.dataset.lid!);
  return rest.join() === ids.join() ? null : rest;
}

/** Whether a drop at (x, y) lands after `target`: its right half in a row, its lower half in a column. */
export function dropsAfter(target: HTMLElement, x: number, y: number) {
  const r = target.getBoundingClientRect();
  const parent = target.parentElement ? getComputedStyle(target.parentElement) : null;
  const horizontal = !!parent && ((parent.display.includes("flex") && !parent.flexDirection.startsWith("column")) || (parent.display.includes("grid") && r.width < (target.parentElement!.getBoundingClientRect().width * 0.9)));
  return horizontal ? x > r.left + r.width / 2 : y > r.top + r.height / 2;
}

/**
 * Where a box lands when dropped at (x, y) on another box: beside it (outer quarter of either side,
 * the two then share the space) or above / below it.
 */
export function boxDrop(target: HTMLElement, x: number, y: number): "left" | "right" | "before" | "after" {
  const r = target.getBoundingClientRect();
  if (x < r.left + r.width * 0.25) return "left";
  if (x > r.right - r.width * 0.25) return "right";
  return y < r.top + r.height / 2 ? "before" : "after";
}

/** Widths after putting a box beside another: the target's width is split between the two. */
export function besideWidths(widths: Map<string, number>, moving: HTMLElement, target: HTMLElement) {
  const next = new Map(widths);
  const half = snapWidth(Math.max(25, Number(target.dataset.lwidth ?? 100) / 2));
  next.set(target.dataset.lid!, half);
  next.set(moving.dataset.lid!, half);
  return next;
}

export const isEmptyLayout = (l: PageLayout | undefined) => !l || !Object.entries(l).some(([k, v]) => (k !== HIDDEN_KEY && k !== WIDTH_KEY && k !== COLS_KEY && k !== HEIGHT_KEY) || v.length);
export type { PageLayouts };
