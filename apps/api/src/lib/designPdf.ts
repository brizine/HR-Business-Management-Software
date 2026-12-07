import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import { SOCIAL_NETWORKS, isDocBlock, safeHref, type Block, type EmailDesign } from "@crewdesk/shared";

/**
 * A design from the email builder drawn as a letter-size PDF: its rows (backgrounds the width of the page's content),
 * columns side by side, and blocks: titles, paragraphs and lists (bold, italic, underline, colors and links kept),
 * pictures (the company's own, uploaded in the builder), buttons, dividers, spacers, tables, social and menu links.
 * A video, an HTML block and anything else that can't be on paper is left off. Another document's blocks (an
 * estimate's program…) are drawn by `doc`. Sizes are the design's pixels scaled to the page's 7½ inch width.
 */

export const PAGE_W = 612, PAGE_H = 792, MARGIN = 36, CONTENT_W = PAGE_W - 2 * MARGIN;
const BOTTOM = PAGE_H - 44;

/** Something drawn at a place: `h` tall, drawn with its top-left corner at (x, y) (y from the top of the page). */
export type Chunk = { h: number; draw: (page: PDFPage, x: number, y: number) => void };

export type Family = "helvetica" | "times" | "courier";
const FAMILY_FONTS: Record<Family, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  courier: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};
/** The PDF family closest to one of the builder's fonts. */
export const familyOf = (name: unknown): Family => {
  const n = typeof name === "string" ? name : "";
  return /georgia|times/i.test(n) ? "times" : /courier/i.test(n) ? "courier" : "helvetica";
};
export class Fonts {
  private cache = new Map<string, PDFFont>();
  constructor(private doc: PDFDocument) {}
  async load() { for (const f of Object.keys(FAMILY_FONTS) as Family[]) for (let i = 0; i < 4; i++) this.cache.set(`${f}${i}`, await this.doc.embedFont(FAMILY_FONTS[f][i])); }
  get(f: Family, bold = false, italic = false) { return this.cache.get(`${f}${(bold ? 1 : 0) + (italic ? 2 : 0)}`)!; }
}

/* ───────────── Reading settings safely ───────────── */

export const num = (v: unknown, d: number, min = -Infinity, max = Infinity) => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN; return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
export const str = (v: unknown) => (typeof v === "string" ? v : "");
const flag = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
/** A CSS color as a PDF one (null for none/transparent or anything unreadable). */
export function color(v: unknown): RGB | null {
  const s = str(v).trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return rgb(...(m[1].split("").map((c) => parseInt(c + c, 16) / 255) as [number, number, number]));
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) { if (m[2] === "00") return null; return rgb(parseInt(m[1].slice(0, 2), 16) / 255, parseInt(m[1].slice(2, 4), 16) / 255, parseInt(m[1].slice(4, 6), 16) / 255); }
  const r = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(s);
  if (r) { if (r[4] !== undefined && Number(r[4]) === 0) return null; return rgb(Math.min(255, Number(r[1])) / 255, Math.min(255, Number(r[2])) / 255, Math.min(255, Number(r[3])) / 255); }
  return null;
}
export const INK = rgb(0.11, 0.13, 0.19), GREY = rgb(0.4, 0.44, 0.52), RULE = rgb(0.82, 0.84, 0.87);
/** Standard PDF fonts cover Windows-1252 only: curly quotes and dashes made plain, anything else (emoji) left out. */
export const pdfText = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/ /g, " ").replace(/[^\x20-\x7E\xA0-\xFF\n]/g, "");

/* ───────────── Words ───────────── */

type Run = { text: string; bold: boolean; italic: boolean; underline: boolean; strike: boolean; color: RGB | null; small: boolean };
type Para = { runs: Run[]; bullet?: string; indent: number };
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === "#") { const c = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(c) ? String.fromCodePoint(c) : ""; }
  return ENT[e.toLowerCase()] ?? m;
});
/** The block's words (cleaned HTML: paragraphs, lists, bold, italic, colors, links) as paragraphs of styled runs. */
export function htmlParas(html: string, o: { bold?: boolean; linkColor?: RGB | null } = {}): Para[] {
  const paras: Para[] = [];
  let cur: Para = { runs: [], indent: 0 };
  const stack: { tag: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: RGB | null; small?: boolean }[] = [];
  const lists: { ordered: boolean; n: number }[] = [];
  const style = () => {
    const s = { bold: !!o.bold, italic: false, underline: false, strike: false, color: null as RGB | null, small: false };
    for (const x of stack) { if (x.bold !== undefined) s.bold = x.bold; if (x.italic) s.italic = true; if (x.underline) s.underline = true; if (x.strike) s.strike = true; if (x.color !== undefined) s.color = x.color; if (x.small) s.small = true; }
    return s;
  };
  const flush = () => { if (cur.runs.some((r) => r.text.trim()) || cur.bullet) paras.push(cur); cur = { runs: [], indent: lists.length ? 1 : 0 }; };
  const re = /<(\/?)([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[4] !== undefined) { const t = decode(m[4]).replace(/\s+/g, " "); if (t) cur.runs.push({ text: t, ...style() }); continue; }
    const close = m[1] === "/", tag = m[2].toLowerCase(), attrs = m[3] ?? "";
    if (tag === "br") { cur.runs.push({ text: "\n", ...style() }); continue; }
    if (["p", "div", "h1", "h2", "h3", "blockquote"].includes(tag)) { flush(); if (!close && /^h[1-3]$/.test(tag)) stack.push({ tag, bold: true }); if (close) popTo(tag); continue; }
    if (tag === "ul" || tag === "ol") { flush(); if (close) lists.pop(); else lists.push({ ordered: tag === "ol", n: 0 }); continue; }
    if (tag === "li") {
      flush();
      if (!close) { const l = lists[lists.length - 1]; if (l) l.n++; cur = { runs: [], indent: Math.max(1, lists.length), bullet: l?.ordered ? `${l.n}.` : "•" }; }
      continue;
    }
    if (close) { popTo(tag); continue; }
    const css = /style\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? "";
    const cssColor = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(css)?.[1];
    const fontColor = tag === "font" ? /color\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] : undefined;
    const entry: (typeof stack)[number] = { tag };
    if (tag === "b" || tag === "strong" || /font-weight\s*:\s*(bold|[6-9]00)/i.test(css)) entry.bold = true;
    if (tag === "i" || tag === "em" || /font-style\s*:\s*italic/i.test(css)) entry.italic = true;
    if (tag === "u" || /underline/i.test(css)) entry.underline = true;
    if (tag === "s" || tag === "strike" || /line-through/i.test(css)) entry.strike = true;
    if (tag === "sup" || tag === "sub") entry.small = true;
    if (tag === "a") { entry.underline = true; entry.color = o.linkColor ?? null; }
    if (cssColor || fontColor) entry.color = color(cssColor ?? fontColor);
    stack.push(entry);
  }
  flush();
  return paras;
  function popTo(tag: string) { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].tag === tag) { stack.splice(i); return; } }
}

/** How wide words are drawn: letter by letter, as drawText draws them (its own measure allows for kerning it doesn't draw). */
export const widthOf = (font: PDFFont, text: string, size: number) => { let w = 0; for (const ch of text) w += font.widthOfTextAtSize(ch, size); return w; };

/** Words laid out in lines across `width`: one chunk per line, so a long paragraph can go onto the next page. */
export function textChunks(paras: Para[], o: { fonts: Fonts; family: Family; size: number; color: RGB; lineHeight: number; align: string; width: number; gap: number; letterSpacing?: number }): Chunk[] {
  const out: Chunk[] = [];
  const lh = o.size * o.lineHeight;
  paras.forEach((p, pi) => {
    const indent = p.indent * o.size * 1.6;
    type Word = { text: string; font: PDFFont; size: number; color: RGB; underline: boolean; strike: boolean; w: number; space: number };
    const words: (Word | "br")[] = [];
    for (const r of p.runs) {
      const font = o.fonts.get(o.family, r.bold, r.italic), size = r.small ? o.size * 0.75 : o.size;
      const parts = pdfText(r.text).split(/(\n| )/);
      for (const part of parts) {
        if (part === "\n") { words.push("br"); continue; }
        if (part === " ") { const last = words[words.length - 1]; if (last && last !== "br") last.space = widthOf(font, " ", size); continue; }
        if (!part) continue;
        words.push({ text: part, font, size, color: r.color ?? o.color, underline: r.underline, strike: r.strike, w: widthOf(font, part, size), space: 0 });
      }
    }
    const avail = Math.max(20, o.width - indent);
    const lines: Word[][] = [[]];
    let lw = 0;
    for (const w of words) {
      if (w === "br") { lines.push([]); lw = 0; continue; }
      const line = lines[lines.length - 1];
      const prevSpace = line.length ? line[line.length - 1].space : 0;
      if (line.length && lw + prevSpace + w.w > avail) { lines.push([w]); lw = w.w; } else { lw += prevSpace + w.w; line.push(w); }
    }
    lines.forEach((line, li) => {
      const width = line.reduce((s, w, i) => s + w.w + (i < line.length - 1 ? w.space : 0), 0);
      const last = li === lines.length - 1;
      const extra = last && pi < paras.length - 1 ? o.gap : 0;
      out.push({
        h: lh + extra,
        draw: (page, x, y) => {
          let cx = x + indent + (o.align === "center" ? (avail - width) / 2 : o.align === "right" ? avail - width : 0);
          if (li === 0 && p.bullet) { const f = o.fonts.get(o.family); page.drawText(p.bullet, { x: x + indent - f.widthOfTextAtSize(p.bullet, o.size) - o.size * 0.5, y: PAGE_H - y - o.size - (lh - o.size) / 2, size: o.size, font: f, color: o.color }); }
          for (const w of line) {
            const base = PAGE_H - y - o.size - (lh - o.size) / 2;
            page.drawText(w.text, { x: cx, y: base, size: w.size, font: w.font, color: w.color });
            if (w.underline) page.drawLine({ start: { x: cx, y: base - 1.5 }, end: { x: cx + w.w, y: base - 1.5 }, thickness: 0.6, color: w.color });
            if (w.strike) page.drawLine({ start: { x: cx, y: base + w.size * 0.3 }, end: { x: cx + w.w, y: base + w.size * 0.3 }, thickness: 0.6, color: w.color });
            cx += w.w + w.space;
          }
        },
      });
    });
  });
  return out;
}
/** Plain words (no formatting) in lines. */
export const plainChunks = (text: string, o: Parameters<typeof textChunks>[1] & { bold?: boolean }) =>
  textChunks(text.split(/\n{2,}/).map((p) => ({ runs: [{ text: p, bold: !!o.bold, italic: false, underline: false, strike: false, color: null, small: false }], indent: 0 })), o);

/** A rectangle with rounded corners (pdf-lib draws SVG paths from the top left). */
export function roundRect(page: PDFPage, x: number, y: number, w: number, h: number, r: number, o: { fill?: RGB | null; border?: RGB | null; borderWidth?: number }) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (!rr) { page.drawRectangle({ x, y: PAGE_H - y - h, width: w, height: h, color: o.fill ?? undefined, borderColor: o.border ?? undefined, borderWidth: o.border ? o.borderWidth ?? 1 : 0 }); return; }
  const d = `M ${rr} 0 H ${w - rr} A ${rr} ${rr} 0 0 1 ${w} ${rr} V ${h - rr} A ${rr} ${rr} 0 0 1 ${w - rr} ${h} H ${rr} A ${rr} ${rr} 0 0 1 0 ${h - rr} V ${rr} A ${rr} ${rr} 0 0 1 ${rr} 0 Z`;
  page.drawSvgPath(d, { x, y: PAGE_H - y, color: o.fill ?? undefined, borderColor: o.border ?? undefined, borderWidth: o.border ? o.borderWidth ?? 1 : 0 });
}

/* ───────────── Blocks ───────────── */

export type DrawCtx = {
  doc: PDFDocument; fonts: Fonts; scale: number; family: Family; design: EmailDesign;
  images: Map<string, PDFImage | null>;
  /** Another document's block (an estimate's), `width` wide. */
  doc_: (b: Block, width: number, ctx: DrawCtx) => Chunk[];
};
const space = (h: number): Chunk => ({ h, draw: () => {} });

function blockChunks(b: Block, width: number, c: DrawCtx): Chunk[] {
  const p = b.p, k = c.scale;
  if (p.hideOn === "desktop") return [];
  const padT = num(p.padTop, 0, 0, 120) * k, padB = num(p.padBottom, 0, 0, 120) * k, padL = num(p.padLeft, 0, 0, 120) * k, padR = num(p.padRight, 0, 0, 120) * k;
  const inner = Math.max(10, width - padL - padR);
  const shift = (chunks: Chunk[]): Chunk[] => chunks.map((ch) => ({ h: ch.h, draw: (page, x, y) => ch.draw(page, x + padL, y) }));
  const padded = (chunks: Chunk[]) => (chunks.length ? [space(padT), ...shift(chunks), space(padB)] : []);
  const family = p.font ? familyOf(p.font) : c.family;
  const ink = color(p.color) ?? INK;
  if (isDocBlock(b.type)) return padded(c.doc_(b, inner, c));
  switch (b.type) {
    case "title": case "paragraph": case "text": case "list": {
      const size = num(p.size, b.type === "title" ? 23 : 14, 6, 120) * k;
      const paras = htmlParas(str(p.html), { bold: b.type === "title" || p.weight === "700", linkColor: color(p.linkColor) ?? color(c.design.p.linkColor) });
      return padded(textChunks(paras, { fonts: c.fonts, family, size, color: ink, lineHeight: num(p.lineHeight, 1.2, 0.8, 4), align: str(p.align) || "left", width: inner, gap: num(p.paraSpacing, b.type === "list" ? 0 : 16, 0, 80) * k }));
    }
    case "image": {
      const img = c.images.get(str(p.src));
      if (!img) return [];
      const natural = img.width * k;
      const w = Math.min(inner, flag(p.autoWidth, true) ? natural : inner * num(p.width, 100, 5, 100) / 100);
      const h = img.height * (w / img.width);
      const align = str(p.align) || "center";
      return padded([{ h, draw: (page, x, y) => page.drawImage(img, { x: x + (align === "center" ? (inner - w) / 2 : align === "right" ? inner - w : 0), y: PAGE_H - y - h, width: w, height: h }) }]);
    }
    case "button": {
      const label = pdfText(str(p.text) || "Button");
      const size = num(p.size, 14, 6, 80) * k, font = c.fonts.get(family, p.weight === "700");
      const tw = font.widthOfTextAtSize(label, size);
      const cl = num(p.cPadLeft, 20, 0, 80) * k, cr = num(p.cPadRight, 20, 0, 80) * k, ct = num(p.cPadTop, 5, 0, 60) * k, cb = num(p.cPadBottom, 5, 0, 60) * k;
      const lh = size * num(p.lineHeight, 2, 0.8, 4);
      const w = Math.min(inner, flag(p.autoWidth, true) ? tw + cl + cr : inner * num(p.width, 100, 10, 100) / 100);
      const h = lh + ct + cb;
      const align = str(p.align) || "center";
      const bg = color(p.bg), fg = color(p.color) ?? rgb(1, 1, 1), bw = num(p.borderWidth, 0, 0, 30) * k;
      return padded([{ h, draw: (page, x, y) => {
        const bx = x + (align === "center" ? (inner - w) / 2 : align === "right" ? inner - w : 0);
        roundRect(page, bx, y, w, h, num(p.radius, 4, 0, 60) * k, { fill: bg, border: bw ? color(p.borderColor) : null, borderWidth: bw });
        page.drawText(label, { x: bx + (w - tw) / 2, y: PAGE_H - y - ct - (lh + size * 0.7) / 2, size, font, color: fg });
      } }]);
    }
    case "divider": {
      const t = flag(p.transparent, false) ? 0 : num(p.lineWidth, 1, 1, 30) * k;
      const w = inner * num(p.width, 100, 1, 100) / 100, align = str(p.align) || "center";
      const style = str(p.style), line = color(p.color) ?? RULE;
      return padded([{ h: Math.max(t, 1), draw: (page, x, y) => { if (!t) return; const sx = x + (align === "center" ? (inner - w) / 2 : align === "right" ? inner - w : 0); page.drawLine({ start: { x: sx, y: PAGE_H - y - t / 2 }, end: { x: sx + w, y: PAGE_H - y - t / 2 }, thickness: t, color: line, dashArray: style === "dashed" ? [4 * t, 2 * t] : style === "dotted" ? [t, t] : undefined }); } }]);
    }
    case "spacer": return [space(num(p.height, 60, 1, 400) * k)];
    case "table": {
      const cells = b.cells ?? [];
      if (!cells.length) return [];
      const cols = Math.max(1, ...cells.map((r) => r.length)), cw = inner / cols, size = num(p.size, 14, 6, 80) * k, cp = 6 * k + 2;
      const bw = num(p.borderWidth, 1, 0, 30) * k, bc = color(p.borderColor) ?? RULE;
      return padded(cells.map((r, ri) => {
        const head = ri === 0 && flag(p.header, true);
        const font = c.fonts.get(family, head ? str(p.headerWeight || "700") === "700" : p.weight === "700");
        const fg = head ? color(p.headerColor) ?? GREY : ink;
        const bg = head ? color(p.headerBg) : flag(p.alternate, false) && ri % 2 === 0 ? rgb(0.96, 0.96, 0.96) : color(p.bg);
        const texts = Array.from({ length: cols }, (_, ci) => plainChunks(r[ci] ?? "", { fonts: c.fonts, family, size, color: fg, lineHeight: num(p.lineHeight, 1.2, 0.8, 4), align: str(p.align) || "left", width: cw - 2 * cp, gap: 0, bold: font === c.fonts.get(family, true) }));
        const h = Math.max(size * 1.4, ...texts.map((t) => t.reduce((s, x) => s + x.h, 0))) + 2 * cp;
        return { h, draw: (page, x, y) => {
          for (let ci = 0; ci < cols; ci++) {
            page.drawRectangle({ x: x + ci * cw, y: PAGE_H - y - h, width: cw, height: h, color: bg ?? undefined, borderColor: bw ? bc : undefined, borderWidth: bw });
            let ty = y + cp;
            for (const t of texts[ci]) { t.draw(page, x + ci * cw + cp, ty); ty += t.h; }
          }
        } };
      }));
    }
    case "menu": {
      const items = (b.items ?? []).map((i) => i.text).filter(Boolean);
      if (!items.length) return [];
      const sep = str(p.separator).slice(0, 3);
      return padded(plainChunks(items.join(sep ? ` ${sep} ` : "    "), { fonts: c.fonts, family, size: num(p.size, 14, 6, 80) * k, color: color(p.linkColor) ?? ink, lineHeight: 1.4, align: str(p.align) || "center", width: inner, gap: 0 }));
    }
    case "social": {
      const nets = (b.items ?? []).map((i) => SOCIAL_NETWORKS[i.net]).filter((x) => !!x);
      if (!nets.length) return [];
      const size = num(p.size, 32, 16, 64) * k * 0.8, gap = num(p.spacing, 5, 0, 40) * k * 2;
      const total = nets.length * size + (nets.length - 1) * gap, align = str(p.align) || "center";
      const font = c.fonts.get("helvetica", true);
      return padded([{ h: size, draw: (page, x, y) => {
        let cx = x + (align === "center" ? (inner - total) / 2 : align === "right" ? inner - total : 0);
        for (const n of nets) {
          page.drawCircle({ x: cx + size / 2, y: PAGE_H - y - size / 2, size: size / 2, color: color(n.color) ?? GREY });
          const mark = pdfText(n.mark), fs = size * (mark.length > 2 ? 0.32 : mark.length > 1 ? 0.4 : 0.52);
          if (mark) page.drawText(mark, { x: cx + (size - font.widthOfTextAtSize(mark, fs)) / 2, y: PAGE_H - y - size / 2 - fs * 0.35, size: fs, font, color: rgb(1, 1, 1) });
          cx += size + gap;
        }
      } }]);
    }
    default: return [];
  }
}

/** The pictures a design shows (the company's own, read by `load`), embedded once each. */
async function loadImages(doc: PDFDocument, d: EmailDesign, load: (src: string) => Promise<Buffer | null>) {
  const out = new Map<string, PDFImage | null>();
  for (const r of d.rows) for (const c of r.columns) for (const b of c.blocks) {
    if (b.type !== "image") continue;
    const src = safeHref(b.p.src);
    if (!src || out.has(src)) continue;
    let img: PDFImage | null = null;
    try {
      const buf = await load(src);
      if (buf && buf[0] === 0x89 && buf[1] === 0x50) img = await doc.embedPng(buf);
      else if (buf && buf[0] === 0xff && buf[1] === 0xd8) img = await doc.embedJpg(buf);
    } catch { img = null; }
    out.set(src, img);
  }
  return out;
}

/**
 * Draws a design onto new pages of `doc`. A one-column row flows onto the next page between its lines; a row with
 * columns side by side starts a new page when it doesn't fit. `footer` goes at the very end.
 */
export async function drawDesign(doc: PDFDocument, d: EmailDesign, o: {
  load: (src: string) => Promise<Buffer | null>; doc: DrawCtx["doc_"]; title: string;
  /** The first page keeps its top for something of the caller's (the addresses an envelope's windows show): the design starts `top` points down. */
  first?: { top: number; draw: (page: PDFPage, fonts: Fonts) => void };
}) {
  const fonts = new Fonts(doc);
  await fonts.load();
  const width = num(d.p.width, 680, 320, 900);
  const ctx: DrawCtx = { doc, fonts, scale: CONTENT_W / width, family: familyOf(d.p.font), design: d, images: await loadImages(doc, d, o.load), doc_: o.doc };
  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = o.first ? o.first.top : MARGIN;
  if (o.first) o.first.draw(page, fonts);
  const pages = [page];
  const newPage = () => { page = doc.addPage([PAGE_W, PAGE_H]); pages.push(page); y = MARGIN; };
  for (const r of d.rows) {
    if (r.p.hideOn === "desktop") continue;
    const total = r.columns.reduce((s, c) => s + c.span, 0) || 12;
    // As on the page: the row's content area is its own colour, else the design's content colour, else the row's (white is the paper).
    const area = color(r.p.contentBg) ?? color(d.p.contentBg) ?? color(r.p.bg);
    const rowBg = area && !(area.red > 0.99 && area.green > 0.99 && area.blue > 0.99) ? area : null, contentBg = null as ReturnType<typeof color>;
    const cols = r.columns.map((c) => {
      const w = CONTENT_W * c.span / total;
      const pl = num(c.p.padLeft, 0, 0, 120) * ctx.scale, pr = num(c.p.padRight, 0, 0, 120) * ctx.scale;
      const pt = num(c.p.padTop, 0, 0, 120) * ctx.scale, pb = num(c.p.padBottom, 0, 0, 120) * ctx.scale;
      const chunks = c.blocks.flatMap((b) => blockChunks(b, w - pl - pr, ctx));
      return { c, w, pl, pt, pb, chunks, h: pt + pb + chunks.reduce((s, x) => s + x.h, 0), bg: color(c.p.bg) };
    });
    if (cols.length === 1) {
      // Flows: lines are placed one by one, with the row's colour behind each page's part.
      const col = cols[0];
      const placed: { page: PDFPage; y: number; ch: Chunk }[] = [];
      const parts: { page: PDFPage; top: number; bottom: number }[] = [];
      let top = y;
      y += col.pt;
      for (const ch of col.chunks) {
        if (y + ch.h > BOTTOM && y > MARGIN + col.pt + 1) { parts.push({ page, top, bottom: y }); newPage(); top = y; }
        placed.push({ page, y, ch });
        y += ch.h;
      }
      y += col.pb;
      parts.push({ page, top, bottom: y });
      for (const part of parts) {
        if (rowBg) part.page.drawRectangle({ x: MARGIN, y: PAGE_H - part.bottom, width: CONTENT_W, height: part.bottom - part.top, color: rowBg });
        if (contentBg) part.page.drawRectangle({ x: MARGIN, y: PAGE_H - part.bottom, width: CONTENT_W, height: part.bottom - part.top, color: contentBg });
        if (col.bg) part.page.drawRectangle({ x: MARGIN, y: PAGE_H - part.bottom, width: col.w, height: part.bottom - part.top, color: col.bg });
      }
      for (const pl of placed) pl.ch.draw(pl.page, MARGIN + col.pl, pl.y);
      continue;
    }
    // Columns side by side: the row goes whole onto the page.
    const h = Math.max(...cols.map((x) => x.h));
    if (y + h > BOTTOM && y > MARGIN) newPage();
    if (rowBg) page.drawRectangle({ x: MARGIN, y: PAGE_H - y - h, width: CONTENT_W, height: h, color: rowBg });
    if (contentBg) page.drawRectangle({ x: MARGIN, y: PAGE_H - y - h, width: CONTENT_W, height: h, color: contentBg });
    let x = MARGIN;
    for (const col of cols) {
      if (col.bg) page.drawRectangle({ x, y: PAGE_H - y - h, width: col.w, height: h, color: col.bg });
      const valign = r.p.valign === "middle" ? (h - col.h) / 2 : r.p.valign === "bottom" ? h - col.h : 0;
      let cy = y + col.pt + valign;
      for (const ch of col.chunks) { ch.draw(page, x + col.pl, cy); cy += ch.h; }
      x += col.w;
    }
    y += h;
  }
  // Page numbers when it runs onto more than one page.
  if (pages.length > 1) {
    const f = fonts.get("helvetica");
    pages.forEach((pg, i) => { const t = pdfText(`${o.title} · page ${i + 1} of ${pages.length}`); pg.drawText(t, { x: PAGE_W - MARGIN - f.widthOfTextAtSize(t, 8), y: 22, size: 8, font: f, color: GREY }); });
  }
  return { fonts, ctx, lastPage: page, y };
}
