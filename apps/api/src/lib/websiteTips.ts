import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sanitizeHtml from "sanitize-html";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  TIPS_MAX, TIP_HIDDEN_BLOCKS, TIP_SEASONS, WEBSITE_SERVICES, atTipWidth, designPictures, renderPageDesign, seasonOfDay, tipDesignFromHtml, tipInSeason, tipPictureId, tipSlug, tipText,
  type BlockType, type EmailDesign, type PagePicture, type SiteTip, type TipInput, type TipSeason, type WebsiteTip,
} from "@crewdesk/shared";
import { db } from "../db";
import { companies, emailImages, employees, websiteTips } from "../db/schema";
import { PUBLIC_API_URL } from "./channels";
import { HttpError } from "./errors";
import { emailImageType, imageSize } from "./images";
import { companyToday } from "./payRates";
import { findWebsiteDir } from "./sitePreview";
import { storage } from "./storage";
import { cleanDesign } from "./templates";
import { binWith } from "./binItems";

/**
 * Lawn tips for the public website. The office keeps them under Marketing → Website → Lawn Tips, building each in
 * the same builder as its email templates; the website's build reads the ones that are shown. The first time the
 * office opens Lawn Tips, the list starts from the three tips the site came with, so nothing on the site changes
 * until someone changes a tip.
 */

const LINK_OK = /^(https?:\/\/|mailto:|tel:|\/(?!\/))/i;

/** A tip's words as saved: headings, paragraphs, lists, bold, italics and links. Nothing that could run on the site. */
export function cleanTipHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ["p", "br", "strong", "b", "em", "i", "u", "s", "a", "h1", "h2", "h3", "ul", "ol", "li", "blockquote", "hr"],
    allowedAttributes: { a: ["href"], p: ["style"], h3: ["style"] },
    allowedStyles: { "*": { "text-align": [/^(left|right|center)$/] } },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowProtocolRelative: false,
    // The tip's title is the page's heading, so every heading inside it is the next size down.
    transformTags: { h1: "h3", h2: "h3", b: "strong", i: "em" },
  })
    // A link goes to a web address, an email, a phone number, or one of the site's own pages ("/weed-control/").
    // Any other link is taken off and its words are kept.
    .replace(/<a(?: href="([^"]*)")?>([\s\S]*?)<\/a>/g, (whole, href: string | undefined, words: string) => (href && LINK_OK.test(href.trim()) ? whole : words))
    .trim();
}

type BuiltIn = { slug: string; title: string; summary: string; service?: string; seasons?: string[]; body: string; confirm?: string };
/** The three tips the site came with (apps/website/src/tips.json), which the office's list starts from. None when the site isn't beside this server. */
export function builtInTips(): BuiltIn[] {
  const dir = process.env.WEBSITE_DIR ?? findWebsiteDir();
  const file = dir ? join(dir, "src", "tips.json") : null;
  if (!file || !existsSync(file)) return [];
  try {
    const list = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(list) ? list.filter((t) => t && typeof t.slug === "string" && typeof t.title === "string" && typeof t.body === "string") : [];
  } catch {
    return [];
  }
}

const seasonsOf = (list: unknown): TipSeason[] => TIP_SEASONS.filter((s) => Array.isArray(list) && list.includes(s));
const serviceOf = (key: unknown) => (WEBSITE_SERVICES.some((s) => s.key === key) ? (key as string) : null);

/** Starts the office's list from the site's own tips, once. After this the site shows what is kept here. Says whether this call was the start. */
export async function startTips(companyId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [c] = await tx.select({ at: companies.websiteTipsStartedAt }).from(companies).where(eq(companies.id, companyId)).for("update");
    if (!c || c.at) return false;
    // In the order the site has been showing them: this season's first, then by title. From here on the order is the office's.
    const season = seasonOfDay(await companyToday(companyId));
    const byTitle = [...builtInTips()].sort((a, b) => a.title.localeCompare(b.title));
    const own = [...byTitle.filter((t) => tipInSeason(seasonsOf(t.seasons), season)), ...byTitle.filter((t) => !tipInSeason(seasonsOf(t.seasons), season))];
    if (own.length) {
      await tx.insert(websiteTips).values(own.map((t, i) => ({
        companyId, slug: tipSlug(t.slug) || tipSlug(t.title), title: t.title, summary: t.summary ?? "", body: cleanTipHtml(t.body),
        seasons: seasonsOf(t.seasons), service: serviceOf(t.service), published: true, confirmNote: t.confirm ?? null, position: i + 1,
      }))).onConflictDoNothing();
    }
    await tx.update(companies).set({ websiteTipsStartedAt: new Date() }).where(eq(companies.id, companyId));
    return true;
  });
}

/** The office's list, in the order the office has put the tips in (the order the site lists them). Hidden ones are in it too. */
export async function listTips(companyId: string): Promise<{ season: TipSeason; tips: WebsiteTip[] }> {
  await startTips(companyId);
  const season = seasonOfDay(await companyToday(companyId));
  const rows = await db.select({ t: websiteTips, first: employees.firstName, last: employees.lastName }).from(websiteTips)
    .leftJoin(employees, eq(employees.id, websiteTips.updatedById)).where(eq(websiteTips.companyId, companyId)).orderBy(asc(websiteTips.position), asc(websiteTips.title));
  const tips = rows.map(({ t, first, last }): WebsiteTip => ({
    id: t.id, slug: t.slug, title: t.title, summary: t.summary, body: t.body, design: atTipWidth(t.design ?? tipDesignFromHtml(t.body)), seasons: seasonsOf(t.seasons), service: t.service, published: t.published,
    inSeason: tipInSeason(t.seasons, season), confirmNote: t.confirmNote, updatedAt: t.updatedAt.toISOString(), updatedBy: first ? `${first} ${last ?? ""}`.trim() : null,
  }));
  return { season, tips };
}

/** An address nobody else on the list has: the one asked for, or the title's, with a number after it when taken. */
async function freeSlug(companyId: string, wanted: string, exceptId?: string): Promise<string> {
  const base = tipSlug(wanted) || "tip";
  const taken = new Set((await db.select({ slug: websiteTips.slug }).from(websiteTips)
    .where(and(eq(websiteTips.companyId, companyId), exceptId ? ne(websiteTips.id, exceptId) : undefined))).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let n = 2; n < 200; n++) { const s = `${base.slice(0, 56)}-${n}`; if (!taken.has(s)) return s; }
  throw new HttpError(400, "Give the tip a different address");
}

/* ───────────── Pictures ───────────── */

/** The address a picture kept here is served at. */
const pictureUrl = (id: string) => `${PUBLIC_API_URL}/public/email-image/${id}`;
const PICTURE_IN_BODY = /\/public\/email-image\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi;

/**
 * The company's own uploaded pictures a design uses, with how big each is. A picture uploaded before sizes were
 * kept has its size read from the file now, and kept. A picture from anywhere else isn't in the answer, so the
 * website leaves it out.
 */
export async function picturesFor(companyId: string, design: EmailDesign): Promise<Map<string, PagePicture>> {
  const ids = [...new Set(designPictures(design).map(tipPictureId).filter((id): id is string => !!id))];
  const out = new Map<string, PagePicture>();
  if (!ids.length) return out;
  for (const img of await db.select().from(emailImages).where(and(eq(emailImages.companyId, companyId), inArray(emailImages.id, ids)))) {
    let size = img.width && img.height ? { width: img.width, height: img.height } : null;
    if (!size) {
      size = await storage.get(img.key).then(imageSize).catch(() => null);
      if (size) await db.update(emailImages).set(size).where(eq(emailImages.id, img.id));
    }
    if (size) out.set(img.id, { src: pictureUrl(img.id), ...size });
  }
  return out;
}

/** The pictures the shown tips use, as files, for the preview Crewdesk builds itself (a published site fetches them). */
export async function tipPictureFiles(companyId: string, tips: Pick<SiteTip, "body">[]): Promise<{ id: string; type: string; data: Buffer }[]> {
  const ids = [...new Set(tips.flatMap((t) => [...t.body.matchAll(PICTURE_IN_BODY)].map((m) => m[1].toLowerCase())))];
  if (!ids.length) return [];
  const out: { id: string; type: string; data: Buffer }[] = [];
  for (const img of await db.select().from(emailImages).where(and(eq(emailImages.companyId, companyId), inArray(emailImages.id, ids)))) {
    const data = await storage.get(img.key).catch(() => null);
    const type = data ? emailImageType(data) : null;
    if (data && type) out.push({ id: img.id, type, data });
  }
  return out;
}

/* ───────────── Saving ───────────── */

/** A tip's design as saved: its words cleaned, and without the blocks a web page doesn't draw. */
function cleanTipDesign(d: EmailDesign): EmailDesign {
  const clean = atTipWidth(cleanDesign(d));
  return { ...clean, rows: clean.rows.map((r) => ({ ...r, columns: r.columns.map((c) => ({ ...c, blocks: c.blocks.filter((b) => !TIP_HIDDEN_BLOCKS.includes(b.type as BlockType)) })) })) };
}

/**
 * What is kept for a tip: the design (when it was built in the builder) and the HTML the website shows, drawn
 * from the design here so the site's build only has to place it. A tip sent as plain formatted text keeps that.
 */
async function cleaned(companyId: string, b: TipInput) {
  const rest = { title: b.title, summary: b.summary, seasons: b.seasons, service: b.service ?? null, published: b.published };
  if (b.design) {
    const design = cleanTipDesign(b.design);
    const pictures = await picturesFor(companyId, design);
    const body = renderPageDesign(design, { topHeading: 2, pictures: (src) => pictures.get(tipPictureId(src) ?? "") ?? null });
    if (!tipText(body) && !/<img\b/.test(body)) throw new HttpError(400, "Write the tip");
    return { ...rest, design, body };
  }
  const body = cleanTipHtml(b.body ?? "");
  if (!tipText(body)) throw new HttpError(400, "Write the tip");
  return { ...rest, design: null, body };
}

export async function addTip(companyId: string, by: string, b: TipInput) {
  await startTips(companyId);
  const [{ n, top }] = await db.select({ n: sql<number>`count(*)::int`, top: sql<number | null>`min(${websiteTips.position})` }).from(websiteTips).where(eq(websiteTips.companyId, companyId));
  if (n >= TIPS_MAX) throw new HttpError(400, `Up to ${TIPS_MAX} tips. Delete one you no longer show first`);
  // A new tip goes to the top of the list: it was most likely written because it matters now. The office drags it down if not.
  const [row] = await db.insert(websiteTips).values({ companyId, ...(await cleaned(companyId, b)), slug: await freeSlug(companyId, b.slug || b.title), position: (top ?? 1) - 1, updatedById: by }).returning({ id: websiteTips.id });
  return row.id;
}

/** Saves a tip. The office has now read it, so the note asking them to check it goes. A new address is taken only when it's asked for. */
export async function saveTip(companyId: string, id: string, by: string, b: TipInput) {
  const [was] = await db.select().from(websiteTips).where(and(eq(websiteTips.id, id), eq(websiteTips.companyId, companyId)));
  if (!was) throw new HttpError(404, "Tip not found");
  const slug = b.slug && b.slug !== was.slug ? await freeSlug(companyId, b.slug, id) : was.slug;
  if (b.slug && slug !== tipSlug(b.slug)) throw new HttpError(400, "Another tip already has that address");
  await db.update(websiteTips).set({ ...(await cleaned(companyId, b)), slug, confirmNote: null, updatedById: by, updatedAt: new Date() }).where(eq(websiteTips.id, id));
  return id;
}

/**
 * Puts the tips in a new order: the ones named, top first, then any left out in the order they were in. The website
 * lists them this way.
 */
export async function reorderTips(companyId: string, ids: string[]) {
  await db.transaction(async (tx) => {
    const rows = await tx.select({ id: websiteTips.id }).from(websiteTips).where(eq(websiteTips.companyId, companyId)).orderBy(asc(websiteTips.position), asc(websiteTips.title)).for("update");
    const mine = new Set(rows.map((r) => r.id));
    const named = [...new Set(ids)];
    if (named.some((id) => !mine.has(id))) throw new HttpError(404, "Tip not found");
    const order = [...named, ...rows.map((r) => r.id).filter((id) => !named.includes(id))];
    for (const [i, id] of order.entries()) await tx.update(websiteTips).set({ position: i + 1 }).where(eq(websiteTips.id, id));
  });
}

/** A tip to the recycle bin. One the website was showing is kept hidden, so putting it back doesn't publish it by itself. */
export async function deleteTip(companyId: string, id: string, byId: string) {
  const [tip] = await db.select({ id: websiteTips.id, title: websiteTips.title, published: websiteTips.published }).from(websiteTips).where(and(eq(websiteTips.id, id), eq(websiteTips.companyId, companyId)));
  if (!tip) throw new HttpError(404, "Tip not found");
  await binWith({ companyId, byId }, "website", `Lawn tip: ${tip.title}`, tip.published ? "Was shown on the website: it comes back hidden" : "Was hidden", async (entry, tx) => {
    if (tip.published) await tx.update(websiteTips).set({ published: false }).where(eq(websiteTips.id, tip.id));
    await entry.take("website_tips", [tip.id]);
  });
}

/**
 * The tips the website shows, for its build: the ones marked shown, in the order the office has dragged them into
 * (the site lists them in exactly this order). Null until the office has opened Lawn Tips, which tells the site to
 * use its own.
 */
export async function siteTips(companyId: string): Promise<SiteTip[] | null> {
  const [c] = await db.select({ at: companies.websiteTipsStartedAt }).from(companies).where(eq(companies.id, companyId));
  if (!c?.at) return null;
  const rows = await db.select().from(websiteTips).where(and(eq(websiteTips.companyId, companyId), eq(websiteTips.published, true))).orderBy(asc(websiteTips.position), asc(websiteTips.title));
  return rows.map((t) => ({ slug: t.slug, title: t.title, summary: t.summary, service: t.service, seasons: seasonsOf(t.seasons), body: t.body, ...(t.confirmNote ? { confirm: t.confirmNote } : {}) }));
}
