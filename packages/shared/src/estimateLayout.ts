import { z } from "./zodCompat";

/**
 * Estimate layouts (Resources → Templates → Estimate Layouts): how an estimate looks, on the page the customer opens and on its
 * PDF. A company keeps as many as it likes and picks one for email and one for text (a text's link opens on a phone)
 * on each estimate template, estimate and prepay offer; one is the company default.
 *
 * A layout says whether the logo shows (where and how big), what's at the top, the order of the sections (the
 * prepay offer box, the program, the add-ons, the totals, notes, terms and the company's own text blocks), which
 * show and what they're called, and the color and font. The Accept / Pay As We Go buttons always come last.
 *
 * `DEFAULT_ESTIMATE_LAYOUT` is the estimate as it was before layouts. `cleanEstimateLayout` makes anything saved
 * whole (every section once, its own words only), and gives an older layout whatever was added since.
 */

export const ESTIMATE_LAYOUT_SECTIONS = ["offer", "program", "addons", "totals", "notes", "terms", "text"] as const;
export type EstimateLayoutSection = (typeof ESTIMATE_LAYOUT_SECTIONS)[number];
export const ESTIMATE_SECTION_NAMES: Record<EstimateLayoutSection, string> = {
  offer: "Prepay offer box", program: "The program (always included)", addons: "Add-ons", totals: "Totals", notes: "Notes", terms: "Terms", text: "Your text",
};
export const ESTIMATE_SECTION_HELP: Record<EstimateLayoutSection, string> = {
  offer: "On a prepay offer: the deadline, the saving and the two prices (prepay now, pay as we go). Not on other estimates.",
  program: "The packages and services that are always included. Its heading shows above them (blank: none).",
  addons: "What the customer can tick: services, and packages ticked whole.",
  totals: "Subtotal, discount, tax and total (and, on an offer, the prepay price).",
  notes: "The estimate's notes for the customer.",
  terms: "The estimate's terms.",
  text: "Your own words: a heading and text, with fill-ins.",
};
/** The heading each section has when its own is left blank ("" = none). */
export const ESTIMATE_SECTION_HEADINGS: Record<EstimateLayoutSection, string> = {
  offer: "", program: "", addons: "Add-ons", totals: "", notes: "Notes", terms: "Terms", text: "",
};
export const ADDONS_SUB = "Tick any you'd like added.";
/** The offer box's first line when its own is left blank. */
export const OFFER_LINE = "Prepay by {{ESTIMATE_VALID_UNTIL}} and save {{PREPAY_SAVINGS}}.";
export const MAX_LAYOUT_TEXT_BLOCKS = 6;

export const LOGO_ALIGNS = ["left", "center", "right"] as const;
export const LOGO_ALIGN_LABELS: Record<(typeof LOGO_ALIGNS)[number], string> = { left: "Left", center: "Centered", right: "Right" };
export const ESTIMATE_LOGO_SIZES = ["small", "normal", "large"] as const;
export const ESTIMATE_LOGO_SIZE_LABELS: Record<(typeof ESTIMATE_LOGO_SIZES)[number], string> = { small: "Small", normal: "Medium", large: "Large" };
/** The most room the logo gets, in CSS pixels on the page (the PDF uses the same in points). */
export const ESTIMATE_LOGO_BOX: Record<(typeof ESTIMATE_LOGO_SIZES)[number], { w: number; h: number }> = { small: { w: 140, h: 36 }, normal: { w: 200, h: 56 }, large: { w: 280, h: 84 } };
export const ESTIMATE_FONTS = ["sans", "serif"] as const;
export const ESTIMATE_FONT_LABELS: Record<(typeof ESTIMATE_FONTS)[number], string> = { sans: "Plain, modern", serif: "Classic (serif)" };
/** What's at the top right, beside the title. */
export const TOP_AMOUNTS = ["total", "none"] as const;
export const TOP_AMOUNT_LABELS: Record<(typeof TOP_AMOUNTS)[number], string> = { total: "The total (an open offer shows its two prices in the offer box instead)", none: "Nothing (the title gets the whole width)" };
/** The fill-ins a text block (and the offer line) can use. */
export const ESTIMATE_LAYOUT_FILL_INS = ["CUSTOMER_FIRST_NAME", "CUSTOMER_NAME", "COMPANY_NAME", "COMPANY_PHONE", "ESTIMATE_VALID_UNTIL", "PREPAY_SAVINGS"] as const;

const hex = z.string().regex(/^#[0-9a-f]{6}$/i, "Pick a color");
const words = (max: number) => z.string().max(max).default("");

export const estimateLayoutSectionSchema = z.object({
  key: z.enum(ESTIMATE_LAYOUT_SECTIONS),
  /** A text block's own id (so it can be moved and kept apart from the others). */
  id: z.string().regex(/^[a-z0-9-]{1,40}$/i).optional(),
  show: z.boolean().default(true),
  /** Blank: the standard heading (ESTIMATE_SECTION_HEADINGS). The offer box's first line. */
  heading: words(160),
  /** A text block's words; the add-ons' line under the heading. */
  body: words(3000),
});
export type EstimateLayoutSectionRow = z.infer<typeof estimateLayoutSectionSchema>;

export const estimateLayoutSchema = z.object({
  logo: z.object({
    show: z.boolean().default(true),
    place: z.enum(LOGO_ALIGNS).default("left"),
    size: z.enum(ESTIMATE_LOGO_SIZES).default("normal"),
  }).prefault({}),
  /** Buttons, checkboxes, headings and the offer box. */
  accent: hex.default("#1f7a3a"),
  font: z.enum(ESTIMATE_FONTS).default("sans"),
  header: z.object({
    /** "Estimate 1001 for Avery Sample". */
    number: z.boolean().default(true),
    /** The date and "good until". */
    dates: z.boolean().default(true),
    address: z.boolean().default(true),
    amount: z.enum(TOP_AMOUNTS).default("total"),
  }).prefault({}),
  program: z.object({
    /** Each round's price ("$52.00 per application"); off, only the package's season total. */
    roundPrices: z.boolean().default(true),
    /** The package's total for the season, on its heading. */
    seasonTotal: z.boolean().default(true),
    /** The small line under a service (quantity × price, visits, tax). */
    lineDetails: z.boolean().default(true),
  }).prefault({}),
  totals: z.object({ subtotal: z.boolean().default(true) }).prefault({}),
  sections: z.array(estimateLayoutSectionSchema).max(ESTIMATE_LAYOUT_SECTIONS.length - 1 + MAX_LAYOUT_TEXT_BLOCKS).default([]),
});
export type EstimateLayout = z.infer<typeof estimateLayoutSchema>;

export const DEFAULT_ESTIMATE_SECTIONS: EstimateLayoutSectionRow[] = (["offer", "program", "addons", "totals", "notes", "terms"] as const).map((key) => ({ key, show: true, heading: "", body: "" }));
export const DEFAULT_ESTIMATE_LAYOUT: EstimateLayout = estimateLayoutSchema.parse({ sections: DEFAULT_ESTIMATE_SECTIONS });

/** A saved layout made whole: every standard section once (missing ones added where they'd usually be), up to 6 text blocks. */
export function cleanEstimateLayout(raw: unknown): EstimateLayout {
  const parsed = estimateLayoutSchema.safeParse(raw ?? {});
  const l = parsed.success ? parsed.data : DEFAULT_ESTIMATE_LAYOUT;
  const seen = new Set<string>();
  const ids = new Set<string>();
  let blocks = 0;
  const sections: EstimateLayoutSectionRow[] = [];
  for (const s of l.sections) {
    if (s.key === "text") {
      if (blocks >= MAX_LAYOUT_TEXT_BLOCKS) continue;
      let id = s.id && !ids.has(s.id) ? s.id : `t${blocks + 1}`;
      while (ids.has(id)) id = `${id}x`;
      ids.add(id);
      blocks++;
      sections.push({ ...s, id });
      continue;
    }
    if (seen.has(s.key)) continue;
    seen.add(s.key);
    sections.push({ key: s.key, show: s.show, heading: s.heading, body: s.key === "addons" ? s.body : "" });
  }
  // Anything missing goes back after the section that usually comes before it.
  DEFAULT_ESTIMATE_SECTIONS.forEach((d, i) => {
    if (seen.has(d.key)) return;
    const before = DEFAULT_ESTIMATE_SECTIONS.slice(0, i).reverse().find((x) => seen.has(x.key));
    const at = before ? sections.findIndex((x) => x.key === before.key) + 1 : 0;
    sections.splice(at, 0, { ...d });
    seen.add(d.key);
  });
  return { ...l, sections };
}

/** A section's heading: its own, else the standard one. */
export const sectionHeading = (s: EstimateLayoutSectionRow) => s.heading.trim() || ESTIMATE_SECTION_HEADINGS[s.key];

/** Fills {{TAGS}} in a layout's words; unknown ones are left out. */
export function fillLayoutText(text: string, values: Partial<Record<(typeof ESTIMATE_LAYOUT_FILL_INS)[number], string>>) {
  return text.replace(/\{\{\s*([A-Z_]+)\s*\}\}/g, (_, k: string) => (values as Record<string, string | undefined>)[k] ?? "");
}

/** Saving a layout: a name, the layout, and whether it's the company's default. */
export const estimateLayoutSaveSchema = z.object({
  name: z.string().trim().min(1, "Name the layout").max(80),
  layout: estimateLayoutSchema,
});
export type EstimateLayoutSave = z.infer<typeof estimateLayoutSaveSchema>;
