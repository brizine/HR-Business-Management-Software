/**
 * Pages are written as tagged templates: html`<p>${text}</p>`. Whatever is dropped into a template is
 * escaped unless it is itself a piece of html`…` (or raw()), so page text can never break the markup.
 */
class Safe {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}

export const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const raw = (s) => new Safe(String(s));

const piece = (v) => (v == null || v === false || v === true ? "" : Array.isArray(v) ? v.map(piece).join("") : v instanceof Safe ? v.s : esc(v));

export const html = (strings, ...vals) => new Safe(strings.reduce((out, s, i) => out + s + (i < vals.length ? piece(vals[i]) : ""), ""));

/** JSON for a <script type="application/ld+json"> block (a "<" inside it can't end the script). */
export const jsonLd = (data) => raw(`<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`);

/** "Lawn Technician" → "lawn-technician", for an address. */
export const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "job";
