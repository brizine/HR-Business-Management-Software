import { and, eq, inArray, or } from "drizzle-orm";
import {
  ESTIMATE_PAGE_BOXES, ESTIMATE_WORD_KEYS, cleanEstimateDesign, fillTags, isDocBlock, pdfLayerDesign, phoneDesign, renderDesignBlock, standardEstimateDesign, withSavedRows,
  type Block, type EmailDesign, type Props, type TemplateVars,
} from "@crewdesk/shared";
import { db } from "../db";
import { companies, emailImages, estimateLayouts } from "../db/schema";
import { PUBLIC_API_URL } from "./channels";
import { HttpError } from "./errors";
import { storage } from "./storage";
import { cleanBlockText, cleanDesign, savedRows, templateVars } from "./templates";

/**
 * Estimate layouts (Resources → Estimate Layouts): designs made in the email template builder, with the estimate's
 * own blocks (see packages/shared/src/estimateDesign.ts). Which one an estimate uses, and that design filled in for
 * its customer.
 */
type Picks = { companyId: string; layoutId?: string | null; textLayoutId?: string | null; prepayOfferId?: string | null };

/** Layouts picked on a form must be the company's. */
export async function checkLayouts(companyId: string, ...ids: (string | null | undefined)[]) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return;
  const found = await db.select({ id: estimateLayouts.id }).from(estimateLayouts).where(and(eq(estimateLayouts.companyId, companyId), inArray(estimateLayouts.id, want)));
  if (found.length !== want.length) throw new HttpError(400, "That estimate layout doesn't exist");
}

/** The company's logo, for designs made from layouts saved before the builder. */
export async function logoUrlOf(companyId: string) {
  const [c] = await db.select({ logoKey: companies.logoKey }).from(companies).where(eq(companies.id, companyId));
  return c?.logoKey ? `${PUBLIC_API_URL}/public/company/${companyId}/logo` : null;
}

/** A layout's design as saved (a layout from before the builder made into one). */
export const designOf = async (row: typeof estimateLayouts.$inferSelect) => cleanEstimateDesign(row.layout, await logoUrlOf(row.companyId));

/**
 * The estimate blocks' words: formatted ones (headings, the offer's first line, the lines around the buttons) are
 * HTML with bold, colors and links only; one-line ones lose their paragraphs. The button words are plain.
 */
const RICH: Record<string, boolean> = {
  title: true, heading: true, sub: true, acceptSub: true, paygSub: true, note: false, body: false,
  // The boxes on the pages after an answer (thank-you, message sent, declined, the card page's instructions).
  ...Object.fromEntries(ESTIMATE_PAGE_BOXES.map((b) => [b.k, false])),
};
const PLAIN = ["acceptText", "prepayText", "paygText", "changesText", "declineText", ...ESTIMATE_WORD_KEYS];
export function cleanDocText(html: string, single: boolean) {
  const clean = cleanBlockText(html);
  return single ? clean.replace(/<\/p>\s*<p[^>]*>/g, "<br>").replace(/<\/?p[^>]*>/g, "").trim() : clean;
}
const wordsOf = (p: Props, fill: (v: string, html: boolean) => string): Props => ({
  ...p,
  ...Object.fromEntries(Object.entries(RICH).filter(([k]) => typeof p[k] === "string").map(([k, single]) => [k, fill(cleanDocText(p[k] as string, single), true)])),
  ...Object.fromEntries(PLAIN.filter((k) => typeof p[k] === "string").map((k) => [k, fill((p[k] as string).replace(/<[^>]*>/g, "").slice(0, 300), false)])),
});
/** An estimate block's words cleaned and filled in, its phone-only and PDF-only words (the layout's Mobile and PDF views) too. */
const docWords = (b: Block, fill: (v: string, html: boolean) => string): Block => ({ ...b, p: wordsOf(b.p, fill), ...(b.m ? { m: wordsOf(b.m, fill) } : {}), ...(b.pdf ? { pdf: wordsOf(b.pdf, fill) } : {}) });
/** A design as it's saved: every block's words cleaned (no scripts, no outside styles). */
export const cleanEstimateDesignForSave = (d: EmailDesign): EmailDesign => {
  const c = cleanDesign(d);
  return { ...c, rows: c.rows.map((r) => ({ ...r, columns: r.columns.map((col) => ({ ...col, blocks: col.blocks.map((b) => (isDocBlock(b.type) ? docWords(b, (v) => v) : b)) })) })) };
};

/**
 * The design for an estimate opened from an email (and its PDF), or from a text: its own layout, else the company's
 * default for that; a text falls back to the email one. Crewdesk's standard design when there's none.
 *
 * An estimate a prepay offer made looks first to the defaults for offers: from an email, its own layout, else the
 * offers' email default, else the estimates' one; from a text, its own, else the offers' text default, else the
 * offer's email layout (its own or the offers' default), and only then the estimates' text and email defaults. So
 * an offer never borrows a regular estimate's layout while it has one of its own to use.
 */
export async function designFor(e: Picks, via: "email" | "text"): Promise<EmailDesign> {
  const ids = [e.layoutId, e.textLayoutId].filter((x): x is string => !!x);
  const rows = await db.select().from(estimateLayouts)
    .where(and(eq(estimateLayouts.companyId, e.companyId), or(
      eq(estimateLayouts.isDefault, true), eq(estimateLayouts.isTextDefault, true), eq(estimateLayouts.isOfferDefault, true), eq(estimateLayouts.isOfferTextDefault, true),
      ...(ids.length ? [inArray(estimateLayouts.id, ids)] : []),
    )));
  const own = (id?: string | null) => (id ? rows.find((r) => r.id === id) : undefined);
  const offer = !!e.prepayOfferId;
  const offerEmail = offer ? own(e.layoutId) ?? rows.find((r) => r.isOfferDefault) : undefined;
  const emailOne = offerEmail ?? own(e.layoutId) ?? rows.find((r) => r.isDefault);
  const textOne = own(e.textLayoutId) ?? (offer ? rows.find((r) => r.isOfferTextDefault) ?? offerEmail : undefined) ?? rows.find((r) => r.isTextDefault) ?? emailOne;
  const pick = via === "text" ? textOne : emailOne;
  if (!pick) return standardEstimateDesign();
  // Saved rows (a header, a footer) follow their latest version.
  return withSavedRows(await designOf(pick), await savedRows(e.companyId)).design;
}

/** What the estimate's fill-ins come to: the company, the customer and the estimate ({{CUSTOMER_FIRST_NAME}}, {{PREPAY_SAVINGS}}…). */
export const estimateVars = (e: { companyId: string; id: string; customerId: string }) => templateVars(e.companyId, { estimateId: e.id, customerId: e.customerId });

/**
 * A design filled in for one estimate, as the customer's page draws it: the email builder's blocks as their HTML
 * (made, then filled in safely), the estimate's own blocks with their headings filled in.
 */
export function shownDesign(withPdf: EmailDesign, vars: TemplateVars) {
  // The PDF's own settings (the layout's PDF view) aren't the page's.
  const d = withoutPdf(withPdf);
  const width = Math.min(900, Math.max(320, typeof d.p.width === "number" ? d.p.width : 680));
  // On a phone the columns are one under another, a phone's width wide.
  const phoneD = phoneDesign(d), PHONE = 360;
  const designPhone = !!(d.m && Object.keys(d.m).length);
  return {
    ...d,
    rows: d.rows.map((r, ri) => {
      const total = r.columns.reduce((s, c) => s + c.span, 0) || 12;
      return {
        ...r,
        columns: r.columns.map((c, ci) => {
          const inner = Math.round(width * c.span / total) - (Number(c.p.padLeft) || 0) - (Number(c.p.padRight) || 0);
          const pc = phoneD.rows[ri].columns[ci];
          const innerPhone = PHONE - (Number(pc.p.padLeft) || 0) - (Number(pc.p.padRight) || 0);
          return {
            ...c,
            blocks: c.blocks.map((b, bi): Block & { html?: string; htmlPhone?: string } => {
              if (isDocBlock(b.type)) return docWords(b, (v, html) => fillTags(v, vars, { html }));
              const html = fillTags(renderDesignBlock(b, d, inner), vars, { html: true });
              const phone = designPhone || !!(b.m && Object.keys(b.m).length) || !!(c.m && Object.keys(c.m).length);
              return { id: b.id, type: b.type, p: { hideOn: b.p.hideOn ?? "" }, html, ...(phone ? { htmlPhone: fillTags(renderDesignBlock(pc.blocks[bi], phoneD, innerPhone), vars, { html: true }) } : {}) };
            }),
          };
        }),
      };
    }),
  };
}

/** A design without its PDF-only settings: as the page shows it. */
const withoutPdf = (d: EmailDesign): EmailDesign => {
  const strip = <T extends { pdf?: unknown }>(x: T): T => { if (!("pdf" in x)) return x; const { pdf: _pdf, ...rest } = x; return rest as T; };
  return { ...strip(d), rows: d.rows.map((r) => ({ ...strip(r), columns: r.columns.map((c) => ({ ...strip(c), blocks: c.blocks.map(strip) })) })) };
};

/**
 * A design filled in for one estimate's PDF: the PDF's own settings (the layout's PDF view) over the computer's, the
 * builder's blocks with their words (and links) filled in, and the estimate blocks' headings.
 */
export function pdfDesign(withLayers: EmailDesign, vars: TemplateVars): EmailDesign {
  const d = pdfLayerDesign(withLayers);
  const fill = (v: unknown, html: boolean) => (typeof v === "string" ? fillTags(v, vars, { html, plainLinks: true }) : v);
  return {
    ...d,
    rows: d.rows.map((r) => ({
      ...r,
      columns: r.columns.map((c) => ({
        ...c,
        blocks: c.blocks.map((b) => (isDocBlock(b.type)
          ? docWords(b, (v, html) => fillTags(v, vars, { html, plainLinks: true }))
          : { ...b, p: { ...b.p, html: fill(b.p.html, true) as string, text: fill(b.p.text, false) as string, alt: fill(b.p.alt, false) as string }, cells: b.cells?.map((row) => row.map((x) => fillTags(x, vars))), items: b.items?.map((i) => ({ ...i, text: i.text ? fillTags(i.text, vars) : i.text })) })),
      })),
    })),
  };
}

/**
 * Reads a picture a design shows, for its PDF: the company's logo, or one uploaded in the builder. Pictures from
 * anywhere else aren't fetched (they're left off the PDF).
 */
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function imageLoader(companyId: string) {
  return async (src: string): Promise<Buffer | null> => {
    const root = escapeRe(PUBLIC_API_URL.replace(/\/$/, ""));
    const logo = new RegExp(`^${root}/public/company/([0-9a-f-]{36})/logo`, "i").exec(src);
    if (logo) {
      if (logo[1] !== companyId) return null;
      const [c] = await db.select({ logoKey: companies.logoKey }).from(companies).where(eq(companies.id, companyId));
      return c?.logoKey ? storage.get(c.logoKey).catch(() => null) : null;
    }
    const pic = new RegExp(`^${root}/public/email-image/([0-9a-f-]{36})`, "i").exec(src);
    if (pic) {
      const [img] = await db.select({ key: emailImages.key }).from(emailImages).where(and(eq(emailImages.id, pic[1]), eq(emailImages.companyId, companyId)));
      return img ? storage.get(img.key).catch(() => null) : null;
    }
    return null;
  };
}
