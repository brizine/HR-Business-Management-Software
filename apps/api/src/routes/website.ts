import { createHash, randomBytes } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  INSTANT_MISSING_WORDS, WANTS_A_SPOT_TAG, WEBSITE_MIN_FILL_MS, WEBSITE_REQUEST_STATUSES, applicationSchema, areaForZip, customerName, describePricing, hoursLines, portalOfferSchema, portalRequestOptionsSchema, splitName, tipOrderSchema, tipSchema, visitNumber,
  instantStartSchema, websiteGuardSchema, websiteKindWords, websiteRequestDetailsSchema, websiteRequestSchema, websiteServiceLabel, websiteSettings, websiteSettingsSchema,
  websiteSpamReason, websiteYardLabel, toE164, sizeDifference, type PricedService, type WebsiteRequestStatus, type WebsiteSettings,
  type DeliveryMethod, type NewCustomerDelivery,
} from "@crewdesk/shared";
import { trackDefaults } from "../lib/companyDefaults";
import { db } from "../db";
import { companies, crmTags, customerNotes, customers, estimateTemplates, estimates, jobs, portalOffers, properties, propertyAssignments, serviceTypes, visits, websiteRequests } from "../db/schema";
import { companyDayOf, requestOptions, workOrderFromRequest } from "../lib/portalRequests";
import { createOffer, offersPage, updateOffer } from "../lib/portalOffers";
import { authenticate, requireRole } from "../lib/auth";
import { recordConsent } from "../lib/consents";
import { assignCustomer, nextCustomerNumber, recordTagChanges, type Tx } from "../lib/crm";
import { HttpError, notFound, parse } from "../lib/errors";
import { placeProperty } from "../lib/mapCodes";
import { notify, staffWithRole } from "../lib/notify";
import { publicJobs, submitApplication } from "../lib/hiring";
import { companyToday } from "../lib/payRates";
import { billingSettings, portalUrl } from "../lib/invoices";
import { refreshSitePreview, type SiteFacts } from "../lib/sitePreview";
import { addTip, deleteTip, listTips, reorderTips, saveTip, siteTips, startTips, tipPictureFiles } from "../lib/websiteTips";
import { startInstant } from "../lib/instantStart";
import { moveToCustomer } from "../lib/instantCheck";
import { instantOn, instantPhotoSource, instantPhotoTile, instantReadiness, locateAddress, suggestAddresses, PHOTO_MAX_ZOOM, PHOTO_MIN_ZOOM } from "../lib/instantEstimate";
import { binBy, binOne, binWith } from "../lib/binItems";

const AREA = "customers" as const;
type Company = typeof companies.$inferSelect;
type Request = typeof websiteRequests.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
/** How long after step one the same visitor can still add step two. */
const DETAILS_WINDOW_MS = 2 * 60 * 60 * 1000;
/** Continue tapped twice, or the form sent again after an error: the same request, not a second one. */
const SAME_REQUEST_MS = 30 * 60 * 1000;

/**
 * The company a visit to the website is for. A Crewdesk that serves one real company needs nothing in
 * the address; one that serves several is told which (`?company=`).
 */
async function siteCompany(id?: string | null): Promise<Company | null> {
  if (id) {
    if (!UUID.test(id)) return null;
    const [c] = await db.select().from(companies).where(eq(companies.id, id));
    return c ?? null;
  }
  const real = await db.select().from(companies).where(isNull(companies.testOfCompanyId));
  const on = real.filter((c) => websiteSettings(c.websiteSettings).enabled);
  if (on.length === 1) return on[0];
  return !on.length && real.length === 1 ? real[0] : null;
}

/** What the site may show: the company facts kept in Crewdesk. Nothing here is private. */
function publicFacts(c: Company, s: WebsiteSettings) {
  return {
    enabled: true as const,
    company: {
      id: c.id, name: c.name, phone: c.phone, email: c.email,
      addressLine1: c.addressLine1, addressLine2: c.addressLine2, city: c.city, state: c.state, zip: c.zip,
      licenseNo: c.pesticideLicenseNo,
    },
    accepting: s.accepting,
    hours: s.hours,
    hoursLines: hoursLines(s.hours),
    areas: s.areas,
    // The site's "My Account" button: the link set on Marketing → Website, else this company's Crewdesk customer portal.
    loginUrl: s.loginUrl ?? portalUrl(c.id),
    reviewUrl: c.templateDefaults?.reviewUrl ?? null,
    /** The number the site's Text button opens: only when the company texts from Crewdesk. */
    textNumber: c.texting?.fromNumber ?? null,
  };
}

/**
 * The facts and open jobs for the preview Crewdesk builds itself. The preview is for the owner's eyes, so it
 * shows what is set here even while requests from the public site are still switched off.
 */
export async function previewFacts(): Promise<SiteFacts | null> {
  const c = await siteCompany();
  if (!c) return null;
  const tips = await siteTips(c.id);
  const { jobs: open, general } = await publicJobs(c.id);
  // The pictures in the tips and in the job postings, for the build to keep copies of.
  return { info: publicFacts(c, websiteSettings(c.websiteSettings)), jobs: open, general, tips, pictures: await tipPictureFiles(c.id, [...(tips ?? []), ...open.map((j) => ({ body: j.html }))]) };
}

/** What the request says, for the customer's timeline. */
function requestNote(r: Pick<Request, "kind" | "street" | "zip" | "phone" | "email" | "services" | "yard" | "message" | "textConsent" | "page" | "referrer" | "campaign">) {
  const lines = [websiteKindWords(r.kind).note];
  const wants = [r.services.map(websiteServiceLabel).join(", "), websiteYardLabel(r.yard)].filter(Boolean).join(". ");
  if (wants) lines.push(`Asked about: ${wants}.`);
  if (r.message) lines.push(`"${r.message}"`);
  const address = [r.street, r.zip].filter(Boolean).join(", ");
  lines.push(`${address ? `Address: ${address}. ` : ""}Phone: ${r.phone}.${r.email ? ` Email: ${r.email}.` : ""}`);
  lines.push(r.textConsent ? "Agreed to texts about this request." : "Did not agree to texts.");
  const from = [r.page ? `page ${r.page}` : "", r.referrer ? `came from ${r.referrer}` : "", r.campaign ? `ad tags ${r.campaign}` : ""].filter(Boolean).join("; ");
  if (from) lines.push(`Sent from ${from}.`);
  return lines.join("\n");
}

const sameStreet = (a: string, b: string) => a.trim().toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ");

/** The "Wants a spot" tag, made the first time it's needed. */
async function wantsASpotTag(tx: Tx, companyId: string) {
  const [have] = await tx.select().from(crmTags).where(and(eq(crmTags.companyId, companyId), sql`lower(${crmTags.name}) = ${WANTS_A_SPOT_TAG.toLowerCase()}`));
  if (have) return have.id;
  const [made] = await tx.insert(crmTags).values({ companyId, name: WANTS_A_SPOT_TAG, color: "orange", description: "Asked on the website for a place when the routes have room" }).returning();
  return made.id;
}

/**
 * Files a request: the customer whose phone it came from, or a new lead (source "Website") with the property
 * at the address. A waiting-list request tags them "Wants a spot". The note on their timeline says what
 * they asked for. Returns what to remember on the request.
 */
async function fileRequest(tx: Tx, company: Company, r: Request) {
  const companyId = company.id;
  const s = websiteSettings(company.websiteSettings);
  const [known] = await tx.select().from(customers)
    .where(and(eq(customers.companyId, companyId), or(eq(customers.phone, r.phone), eq(customers.altPhone, r.phone))))
    .orderBy(sql`case ${customers.status} when 'active' then 0 when 'lead' then 1 else 2 end`, desc(customers.createdAt)).limit(1);
  let customer = known;
  let propertyId: string | null = null;
  if (known) {
    const theirs = await tx.select({ id: properties.id, street: properties.street }).from(propertyAssignments)
      .innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
      .where(and(eq(propertyAssignments.customerId, known.id), isNull(propertyAssignments.endDate)));
    propertyId = (r.street && theirs.find((p) => sameStreet(p.street, r.street))?.id) || null;
  } else {
    const { firstName, lastName } = splitName(r.name);
    const city = areaForZip(s.areas, r.zip)?.city ?? null;
    const state = company.state?.trim().toUpperCase().slice(0, 2) || "OK";
    const number = await nextCustomerNumber(tx, companyId);
    [customer] = await tx.insert(customers).values({
      companyId, number, firstName, lastName, phone: r.phone, email: r.email, source: "Website", status: "lead",
      billingStreet: r.street || null, billingCity: city, billingState: state, billingZip: r.zip,
      // The company's choice for new customers where they gave what it needs; texts only where they agreed to them.
      delivery: websiteDelivery(r, (await billingSettings(companyId, tx)).newCustomerDelivery),
    }).returning();
    // A message from the Contact Us page may come without an address: a lead, and no property.
    if (r.street) {
      const [prop] = await tx.insert(properties).values({ companyId, street: r.street, city, state, zip: r.zip }).returning();
      await assignCustomer(tx, { companyId, propertyId: prop.id, customerId: customer.id, role: "bill_to", startDate: await companyToday(companyId) });
      propertyId = prop.id;
    }
  }
  if (r.kind === "waitlist") {
    const tagId = await wantsASpotTag(tx, companyId);
    if (!customer.tagIds.includes(tagId)) {
      const after = [...customer.tagIds, tagId];
      await tx.update(customers).set({ tagIds: after, updatedAt: new Date() }).where(eq(customers.id, customer.id));
      await recordTagChanges(tx, { companyId, before: customer.tagIds, after, customerId: customer.id, source: "website", byId: null });
    }
  }
  // They ticked the texts box: that's their agreement to texts about their service, kept on their record. It's for the
  // number they typed, so it counts when that's the number they're texted at (not when it matched their other phone).
  const texted = toE164(customer.phone) ?? toE164(customer.altPhone);
  if (r.textConsent && !customer.textServiceAt && !customer.textOptOutAt && texted && texted === toE164(r.phone)) {
    await tx.update(customers).set({ textServiceAt: r.textConsentAt ?? new Date() }).where(eq(customers.id, customer.id));
    await recordConsent({ companyId, customerId: customer.id, kind: "text_service", granted: true, by: { source: "website" }, wording: r.textConsentWording ?? null, method: "Ticked the texts box on the request form", phone: texted }, tx);
  }
  const [note] = await tx.insert(customerNotes).values({ companyId, customerId: customer.id, kind: "note", body: requestNote(r) }).returning();
  return {
    customerId: customer.id, propertyId, matchedExisting: !!known, noteId: note.id, madeProperty: !known ? propertyId : null,
    emailMatchCustomerId: r.email ? await otherCustomerWithEmail(tx, companyId, customer.id, r.email) : null,
  };
}

/** Another customer who already has this email (the office is told, so one person is not kept twice). */
async function otherCustomerWithEmail(tx: Tx, companyId: string, customerId: string, email: string) {
  const [other] = await tx.select({ id: customers.id }).from(customers)
    .where(and(eq(customers.companyId, companyId), ne(customers.id, customerId), or(sql`lower(${customers.email}) = ${email}`, sql`lower(${customers.billingEmail}) = ${email}`))).limit(1);
  return other?.id ?? null;
}

/** The public side: what the website reads and what its forms send. No sign-in; every company fact here is already public. */
export const publicWebsiteRoutes: FastifyPluginAsync = async (app) => {
  const perTenMinutes = (max: number) => ({ config: { rateLimit: { max, timeWindow: "10 minutes" } } });
  const requestLimit = Number(process.env.WEBSITE_RATE_LIMIT ?? 10);

  /** The facts the site shows (and whether it is taking new customers or keeping a waiting list). */
  app.get<{ Querystring: { company?: string } }>("/info", async (req, reply) => {
    const c = await siteCompany(req.query.company);
    if (!c) return reply.code(404).send({ error: "No website is set up here" });
    const s = websiteSettings(c.websiteSettings);
    // Never a kept copy: the office flips the switch and looks at the site straight away, and a minute-old answer
    // there reads as a switch that does nothing. It is one small answer per page view.
    reply.header("Cache-Control", "no-cache, no-store, max-age=0");
    if (!s.enabled) return { enabled: false as const };
    // The instant estimate only once it's chosen and everything it needs is ready; otherwise the request form.
    const instant = await instantOn(c, s);
    const photo = instant ? await instantPhotoSource(c.id) : null;
    return {
      ...publicFacts(c, s), asOf: Date.now(),
      ask: instant ? "instant" as const : "form" as const,
      instant: instant ? { maxSqFt: s.instantMaxSqFt, photo: { minZoom: PHOTO_MIN_ZOOM, maxZoom: PHOTO_MAX_ZOOM, attribution: photo?.attribution ?? "" } } : null,
    };
  });

  /** The instant estimate's company, while visitors can use it (else a 404 the page treats as "use the request form"). */
  async function instantCompany(id: string | null | undefined) {
    const c = await siteCompany(id);
    const s = websiteSettings(c?.websiteSettings);
    if (!c || !s.enabled || !(await instantOn(c, s))) throw new HttpError(404, "The instant estimate isn't switched on", "instant_off");
    return c;
  }

  /** Address suggestions as a visitor types (Oklahoma's 911 addresses, nearest the service area first). */
  app.get<{ Querystring: { q?: string; company?: string } }>("/instant/suggest", perTenMinutes(400), async (req) => {
    const c = await instantCompany(req.query.company);
    return suggestAddresses(c.id, req.query.q ?? "");
  });

  /** The address a visitor picked: where it is, and whether it's in the service area. */
  app.post("/instant/locate", perTenMinutes(80), async (req) => {
    const body = parse(z.object({ address: z.string().trim().min(5, "Type your street address").max(200), company: z.string().optional() }), req.body);
    const c = await instantCompany(body.company);
    const { found, served } = await locateAddress(c.id, body.address);
    if (!found) return { found: null, served: false };
    // Outside the area: no map for it, just the words to say so.
    return served ? { found, served } : { found: { label: found.label }, served };
  });

  /** The aerial photo for the instant estimate's map, a tile at a time, for the service area only. */
  app.get<{ Params: { z: string; x: string; y: string }; Querystring: { company?: string } }>("/instant/photo/:z/:x/:y", perTenMinutes(2000), async (req, reply) => {
    const c = await instantCompany(req.query.company);
    const t = await instantPhotoTile(c.id, Number(req.params.z), Number(req.params.x), Number(req.params.y.replace(/\.(jpe?g|png)$/i, "")));
    if ("error" in t) return reply.code(t.error).send({ error: t.error === 404 ? "Outside the area served" : t.error === 400 ? "No such tile" : "The photo server didn't answer" });
    reply.header("Content-Type", t.type).header("Cache-Control", "public, max-age=86400");
    return reply.send(t.body);
  });

  /**
   * The instant estimate: the address, the visitor's shading and their details in; a new lead with its estimate out,
   * and the link to that estimate's page (see lib/instantStart). A bot's is kept as spam and gets no estimate.
   */
  app.post("/instant/start", perTenMinutes(requestLimit), async (req) => {
    const body = parse(instantStartSchema, req.body);
    const c = await instantCompany(body.company);
    if (body.elapsedMs != null && body.elapsedMs < WEBSITE_MIN_FILL_MS && !body.trap?.trim()) throw new HttpError(400, "Please send that once more", "too_fast");
    const spamReason = websiteSpamReason({ trap: body.trap, elapsedMs: body.elapsedMs, texts: [body.name, body.address] });
    if (spamReason) {
      await db.insert(websiteRequests).values({
        companyId: c.id, kind: "instant", name: body.name, phone: body.phone, email: body.email ?? null, street: body.address, status: "spam", spamReason,
        page: body.page ?? null, referrer: body.referrer ?? null, campaign: body.campaign ?? null, tokenHash: hashToken(randomBytes(24).toString("hex")),
      });
      return { held: true as const };
    }
    const prefer = (await billingSettings(c.id)).newCustomerDelivery;
    return startInstant(c, body, async (r) => websiteDelivery(r, prefer));
  });

  /** Step one of the request form. Saved straight away; the answer carries what step two needs. */
  app.post("/requests", perTenMinutes(requestLimit), async (req) => {
    const body = parse(websiteRequestSchema, req.body);
    const c = await siteCompany(body.company);
    const s = websiteSettings(c?.websiteSettings);
    if (!c || !s.enabled) throw new HttpError(503, "Requests from the website are not switched on", "website_off");
    if (body.elapsedMs != null && body.elapsedMs < WEBSITE_MIN_FILL_MS && !body.trap?.trim()) throw new HttpError(400, "Please send that once more", "too_fast");
    const token = randomBytes(24).toString("hex");
    const street = body.street ?? "";
    const spamReason = websiteSpamReason({ trap: body.trap, elapsedMs: body.elapsedMs, texts: [body.name, street] });
    // An estimate asked for while the routes are full is a place on the waiting list; the other forms are what they say.
    const kind = body.kind !== "estimate" ? body.kind : s.accepting === "waitlist" ? "waitlist" : "estimate";
    const services = body.services?.length ? body.services : body.service ? [body.service] : [];

    // The same phone and street a moment ago: that request again, with a fresh pass for step two.
    const [again] = await db.select().from(websiteRequests)
      .where(and(eq(websiteRequests.companyId, c.id), eq(websiteRequests.phone, body.phone), gt(websiteRequests.createdAt, new Date(Date.now() - SAME_REQUEST_MS))))
      .orderBy(desc(websiteRequests.createdAt)).limit(1);
    if (again && again.kind === kind && sameStreet(again.street, street)) {
      await db.update(websiteRequests).set({ tokenHash: hashToken(token) }).where(eq(websiteRequests.id, again.id));
      return { id: again.id, token, kind: again.kind };
    }

    const filed = await db.transaction(async (tx) => {
      const [r] = await tx.insert(websiteRequests).values({
        companyId: c.id, kind, name: body.name, phone: body.phone, street, zip: body.zip ?? null,
        city: areaForZip(s.areas, body.zip)?.city ?? null,
        email: body.email ?? null, yard: body.yard ?? null, message: body.message || null, services,
        textConsent: body.textConsent, textConsentAt: body.textConsent ? new Date() : null, textConsentWording: body.textConsent ? body.consentWording ?? null : null,
        page: body.page ?? null, referrer: body.referrer ?? null, campaign: body.campaign ?? null,
        status: spamReason ? "spam" : "new", spamReason, tokenHash: hashToken(token),
      }).returning();
      if (spamReason) return { r, madeProperty: null as string | null };
      const { madeProperty, ...link } = await fileRequest(tx, c, r);
      await tx.update(websiteRequests).set(link).where(eq(websiteRequests.id, r.id));
      return { r, madeProperty };
    });
    if (!spamReason) {
      // The pin and map code are found after the visitor has their answer.
      if (filed.madeProperty) void placeProperty(c.id, filed.madeProperty);
      notify(c.id, await staffWithRole(c.id, "manager", AREA), {
        kind: "customers.website_request",
        title: websiteKindWords(kind).notice,
        body: `${[body.name, [street, body.zip].filter(Boolean).join(", ")].filter(Boolean).join(", ")}. ${body.phone}`,
        link: { screen: "website-requests" },
      });
    }
    return { id: filed.r.id, token, kind };
  });

  /** Step two: email, services, front or whole yard, anything else. Added to the request step one saved. */
  app.post<{ Params: { id: string } }>("/requests/:id/details", perTenMinutes(requestLimit * 3), async (req) => {
    const body = parse(websiteRequestDetailsSchema, req.body);
    if (!UUID.test(req.params.id)) notFound("Request");
    const [r] = await db.select().from(websiteRequests).where(eq(websiteRequests.id, req.params.id));
    if (!r || r.tokenHash !== hashToken(body.token) || Date.now() - r.createdAt.getTime() > DETAILS_WINDOW_MS) notFound("Request");
    await db.transaction(async (tx) => {
      const set: Partial<Request> = {
        email: body.email ?? r.email, services: body.services.length ? body.services : r.services,
        yard: body.yard ?? r.yard, message: body.message || r.message, detailsAt: new Date(),
      };
      if (r.customerId && body.email) {
        const [mine] = await tx.select().from(customers).where(eq(customers.id, r.customerId));
        // A lead this request made takes the email; a customer already on file keeps what the office has for them.
        if (mine && !r.matchedExisting && !mine.email) await tx.update(customers).set({ email: body.email, updatedAt: new Date() }).where(eq(customers.id, mine.id));
        set.emailMatchCustomerId = await otherCustomerWithEmail(tx, r.companyId, r.customerId, body.email);
      }
      await tx.update(websiteRequests).set(set).where(eq(websiteRequests.id, r.id));
      if (r.noteId) await tx.update(customerNotes).set({ body: requestNote({ ...r, ...set } as Request) }).where(eq(customerNotes.id, r.noteId));
    });
    return { ok: true };
  });

  /** The job templates switched on, each with its application, and the "next available position" line while it is on. */
  app.get<{ Querystring: { company?: string } }>("/jobs", async (req, reply) => {
    const c = await siteCompany(req.query.company);
    if (!c || !websiteSettings(c.websiteSettings).enabled) return reply.code(404).send({ error: "No website is set up here" });
    // Never an answer kept from a minute ago: the page takes jobs off and puts them on by what this says.
    reply.header("Cache-Control", "no-cache, no-store, max-age=0");
    return publicJobs(c.id);
  });

  /** The lawn tips the site shows, for its build. `tips` is null until the office keeps tips here: the site then uses its own. */
  app.get<{ Querystring: { company?: string } }>("/tips", async (req, reply) => {
    const c = await siteCompany(req.query.company);
    if (!c || !websiteSettings(c.websiteSettings).enabled) return reply.code(404).send({ error: "No website is set up here" });
    reply.header("Cache-Control", "public, max-age=60");
    return { tips: await siteTips(c.id) };
  });

  /** A job application from the site: onto the Hiring board, behind the same checks as the request form. */
  app.post<{ Params: { jobId: string } }>("/jobs/:jobId/apply", perTenMinutes(requestLimit), async (req) => {
    const body = parse(applicationSchema, req.body);
    const guard = parse(websiteGuardSchema, req.body);
    if (!UUID.test(req.params.jobId)) notFound("Job");
    const [job] = await db.select().from(jobs).where(and(eq(jobs.id, req.params.jobId), eq(jobs.status, "open")));
    if (!job) notFound("Job");
    const [c] = await db.select().from(companies).where(eq(companies.id, job.companyId));
    if (!c || !websiteSettings(c.websiteSettings).enabled) notFound("Job");
    // A program's application gets the same answer as a person's and goes nowhere.
    if (websiteSpamReason({ trap: guard.trap, elapsedMs: guard.elapsedMs, texts: [body.firstName, body.lastName] })) return { ok: true };
    if (guard.elapsedMs! < WEBSITE_MIN_FILL_MS) throw new HttpError(400, "Please send that once more", "too_fast");
    await submitApplication(job, body, { ip: req.ip, source: "website" });
    return { ok: true };
  });
};

/** The office's side (Marketing → Website): the settings the site reads, and the requests it sends. */
/** How a new customer from the website gets invoices: the company's choice when they gave what it needs, and texts only with their agreement. */
function websiteDelivery(r: { textConsent?: boolean | null; email?: string | null; street?: string | null }, prefer: NewCustomerDelivery = "auto"): DeliveryMethod[] {
  if (prefer === "paper" && r.street) return ["paper"];
  if (prefer === "email" && r.email) return ["email"];
  return r.textConsent ? ["text"] : ["email"];
}

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));

  const company = async (id: string) => (await db.select().from(companies).where(eq(companies.id, id)))[0];

  app.get("/", async (req) => {
    const c = await company(req.user.companyId);
    const s = websiteSettings(c.websiteSettings);
    const counts = await db.select({ status: websiteRequests.status, n: sql<number>`count(*)::int` }).from(websiteRequests)
      .where(eq(websiteRequests.companyId, c.id)).groupBy(websiteRequests.status);
    const count = (k: WebsiteRequestStatus) => counts.find((r) => r.status === k)?.n ?? 0;
    // The usual wait for an answer: the middle one of the last 90 days' answered requests.
    const [{ typical }] = await db.select({
      typical: sql<number | null>`percentile_cont(0.5) within group (order by extract(epoch from (${websiteRequests.answeredAt} - ${websiteRequests.createdAt})) / 60)`,
    }).from(websiteRequests).where(and(eq(websiteRequests.companyId, c.id), eq(websiteRequests.status, "answered"), gt(websiteRequests.createdAt, sql`now() - interval '90 days'`)));
    const [tag] = await db.select({ id: crmTags.id }).from(crmTags).where(and(eq(crmTags.companyId, c.id), sql`lower(${crmTags.name}) = ${WANTS_A_SPOT_TAG.toLowerCase()}`));
    return {
      settings: s,
      facts: publicFacts(c, s),
      counts: { new: count("new"), answered: count("answered"), spam: count("spam") },
      typicalAnswerMinutes: typical == null ? null : Math.round(Number(typical)),
      wantsASpotTagId: tag?.id ?? null,
      instant: await instantReadiness(c),
    };
  });

  /** The instant estimate's settings (Marketing → Website → Getting requests): what it still needs, and its outlines and template. */
  app.get("/instant", async (req) => {
    const c = await company(req.user.companyId);
    return { settings: websiteSettings(c.websiteSettings), ...(await instantReadiness(c)) };
  });

  /** Marketing → Website → Getting requests: try an address against the service area, as a visitor would. */
  app.post("/instant/check-address", async (req) => {
    const { address } = parse(z.object({ address: z.string().trim().min(3, "Type an address").max(200) }), req.body);
    return locateAddress(req.user.companyId, address);
  });

  app.put("/settings", async (req) => {
    const patch = parse(websiteSettingsSchema, req.body);
    const c = await company(req.user.companyId);
    const next = websiteSettings({ ...websiteSettings(c.websiteSettings), ...patch } as Partial<WebsiteSettings>);
    if (patch.instantTemplateId) {
      const [t] = await db.select({ id: estimateTemplates.id }).from(estimateTemplates).where(and(eq(estimateTemplates.id, patch.instantTemplateId), eq(estimateTemplates.companyId, c.id)));
      if (!t) throw new HttpError(400, "Choose one of your estimate templates");
    }
    // The instant estimate can only be chosen once everything it needs is there.
    if (next.ask === "instant") {
      const { missing } = await instantReadiness({ id: c.id, websiteSettings: next });
      if (missing.length) throw new HttpError(400, `The instant estimate isn't ready yet: ${missing.map((m) => INSTANT_MISSING_WORDS[m]).join(" ")}`, "instant_not_ready");
    }
    await db.update(companies).set({ websiteSettings: next }).where(eq(companies.id, c.id));
    // The preview shows the change by the time the office opens it.
    refreshSitePreview();
    return next;
  });

  /* ── Lawn tips: what the site's Lawn Tips pages say ── */

  /** The office's tips, this season's first. The first time, the list starts from the three the site came with. */
  app.get("/tips", async (req) => {
    // From the first look on, the site reads its tips from here: the preview is built again to match.
    if (await startTips(req.user.companyId)) refreshSitePreview();
    return listTips(req.user.companyId);
  });

  /** The tips dragged into a new order (the order the website lists them in). */
  app.put("/tips/order", async (req) => {
    await reorderTips(req.user.companyId, parse(tipOrderSchema, req.body).ids);
    refreshSitePreview();
    return listTips(req.user.companyId);
  });

  app.post("/tips", async (req) => {
    const id = await addTip(req.user.companyId, req.user.sub, parse(tipSchema, req.body));
    refreshSitePreview();
    return { id, ...(await listTips(req.user.companyId)) };
  });

  app.put<{ Params: { id: string } }>("/tips/:id", async (req) => {
    if (!UUID.test(req.params.id)) notFound("Tip");
    const id = await saveTip(req.user.companyId, req.params.id, req.user.sub, parse(tipSchema, req.body));
    refreshSitePreview();
    return { id, ...(await listTips(req.user.companyId)) };
  });

  app.delete<{ Params: { id: string } }>("/tips/:id", async (req) => {
    if (!UUID.test(req.params.id)) notFound("Tip");
    await deleteTip(req.user.companyId, req.params.id, req.user.sub);
    refreshSitePreview();
    return listTips(req.user.companyId);
  });

  app.get<{ Querystring: { status?: string; limit?: string } }>("/requests", async (req) => {
    const { companyId } = req.user;
    const status = WEBSITE_REQUEST_STATUSES.find((k) => k === req.query.status) ?? "new";
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 300);
    const rows = await db.select().from(websiteRequests)
      .where(and(eq(websiteRequests.companyId, companyId), eq(websiteRequests.status, status)))
      .orderBy(desc(websiteRequests.createdAt)).limit(limit);
    const ids = [...new Set(rows.flatMap((r) => [r.customerId, r.emailMatchCustomerId, r.phoneMatchCustomerId]).filter((x): x is string => !!x))];
    const people = ids.length ? await db.select().from(customers).where(and(eq(customers.companyId, companyId), inArray(customers.id, ids))) : [];
    const who = (id: string | null) => {
      const p = people.find((x) => x.id === id);
      return p ? { id: p.id, number: p.number, name: customerName(p), status: p.status } : null;
    };
    // From the portal: the work order a request became, and the finished service a re-treat is about.
    const visitIds = [...new Set(rows.flatMap((r) => [r.visitId, r.retreatVisitId]).filter((x): x is string => !!x))];
    const vs = visitIds.length ? await db.select({ id: visits.id, number: visits.number, title: visits.title, status: visits.status, date: visits.date, completedAt: visits.completedAt })
      .from(visits).where(and(eq(visits.companyId, companyId), inArray(visits.id, visitIds))) : [];
    const today = visitIds.length ? await companyToday(companyId) : "";
    const opts = rows.some((r) => r.retreatVisitId) ? await requestOptions(companyId) : null;
    // Added from an offer on the portal's Home: the offer by name.
    const offerIds = [...new Set(rows.map((r) => r.offerId).filter((x): x is string => !!x))];
    const offers = offerIds.length ? await db.select({ id: portalOffers.id, title: portalOffers.title, mode: portalOffers.mode }).from(portalOffers).where(inArray(portalOffers.id, offerIds)) : [];
    // An instant estimate: the estimate it made, where it stands.
    const estIds = [...new Set(rows.map((r) => r.estimateId).filter((x): x is string => !!x))];
    const ests = estIds.length ? await db.select({ id: estimates.id, number: estimates.number, status: estimates.status, totalCents: estimates.totalCents, verifiedAt: estimates.verifiedAt,
      shadedSqFt: estimates.shadedSqFt, verifiedSqFt: estimates.verifiedSqFt, startedAt: estimates.startedAt })
      .from(estimates).where(and(eq(estimates.companyId, companyId), inArray(estimates.id, estIds))) : [];
    // The day each was asked, where the company is: the days since the service are counted from it.
    const askedOn = new Map<string, string>();
    for (const r of rows) if (r.retreatVisitId) askedOn.set(r.id, await companyDayOf(companyId, r.createdAt));
    return rows.map(({ tokenHash: _t, ...r }) => {
      const wo = vs.find((x) => x.id === r.visitId);
      const of = vs.find((x) => x.id === r.retreatVisitId);
      const doneOn = of ? of.date ?? of.completedAt?.toISOString().slice(0, 10) ?? null : null;
      const daysAgo = doneOn ? Math.max(0, Math.round((Date.parse(`${askedOn.get(r.id) ?? r.createdAt.toISOString().slice(0, 10)}T00:00:00Z`) - Date.parse(`${doneOn}T00:00:00Z`)) / 86_400_000)) : null;
      return {
        ...r, customer: who(r.customerId), emailMatch: who(r.emailMatchCustomerId), phoneMatch: who(r.phoneMatchCustomerId),
        estimate: (() => {
          const x = ests.find((y) => y.id === r.estimateId);
          // Verified: how far the size checked is from the customer's shading.
          return x ? { ...x, difference: x.verifiedAt && x.shadedSqFt != null && x.verifiedSqFt != null ? sizeDifference(x.shadedSqFt, x.verifiedSqFt).words : null } : null;
        })(),
        offer: r.offerId ? { id: r.offerId, title: offers.find((x) => x.id === r.offerId)?.title ?? null, approval: offers.find((x) => x.id === r.offerId)?.mode === "approval" } : r.offerDiscountCents != null ? { id: null, title: null, approval: false } : null,
        workOrder: wo ? { id: wo.id, number: wo.number, label: visitNumber(wo.number), status: wo.status, date: wo.date } : null,
        retreat: r.retreatVisitId ? { visitId: of?.id ?? null, label: of ? visitNumber(of.number) : null, what: of?.title ?? "A service that's since been removed", doneOn, daysAgo, guaranteed: daysAgo != null && !!opts && opts.retreatDays > 0 && daysAgo <= opts.retreatDays, days: opts?.retreatDays ?? 0 } : null,
        // The office can put it on the waiting list in one click when there's something to make it from.
        canList: r.kind === "portal" && r.status !== "spam" && !wo && !!r.propertyId && (!!r.retreatVisitId || r.serviceTypeIds.length > 0),
        today,
      };
    });
  });

  /** The work order a request from the portal asks for, put on the waiting list (once: asking again gives the same one). */
  app.post<{ Params: { id: string } }>("/requests/:id/work-order", async (req) => {
    const r = await mine(req.user.companyId, req.params.id);
    if (r.status === "spam") throw new HttpError(400, "Let it through first");
    return workOrderFromRequest(req.user.companyId, r.id, req.user.sub);
  });

  /* Offers on the portal's Home: made, changed, switched on and off, and how each is doing. */
  app.get("/portal-offers", async (req) => offersPage(req.user.companyId));
  app.post("/portal-offers", async (req) => createOffer(req.user.companyId, parse(portalOfferSchema, req.body), req.user.sub));
  const offerId = (id: string) => { if (!UUID.test(id)) notFound("Offer"); return id; };
  app.put<{ Params: { id: string } }>("/portal-offers/:id", async (req) => updateOffer(req.user.companyId, offerId(req.params.id), parse(portalOfferSchema, req.body)));
  /** On: customers start seeing it on its first day. Off: it's gone from their Home at once (what they added stays). */
  app.post<{ Params: { id: string } }>("/portal-offers/:id/enabled", async (req) => {
    const { on } = parse(z.object({ on: z.boolean() }), req.body);
    const [row] = await db.update(portalOffers).set({ enabled: on, updatedAt: new Date() }).where(and(eq(portalOffers.id, offerId(req.params.id)), eq(portalOffers.companyId, req.user.companyId))).returning();
    if (!row) notFound("Offer");
    return { ok: true, enabled: row.enabled };
  });
  /**
   * Removes an offer, to the recycle bin. What customers added from it stays on the requests list and the waiting
   * list. One that was on is kept off, so putting it back doesn't show it to customers by itself.
   */
  app.delete<{ Params: { id: string } }>("/portal-offers/:id", async (req) => {
    const [offer] = await db.select({ id: portalOffers.id, title: portalOffers.title, enabled: portalOffers.enabled }).from(portalOffers).where(and(eq(portalOffers.id, offerId(req.params.id)), eq(portalOffers.companyId, req.user.companyId)));
    if (!offer) notFound("Offer");
    await binWith(binBy(req), "website", `Portal offer: ${offer.title}`, offer.enabled ? "Was on: it comes back turned off" : "Was off", async (entry, tx) => {
      if (offer.enabled) await tx.update(portalOffers).set({ enabled: false }).where(eq(portalOffers.id, offer.id));
      await entry.take("portal_offers", [offer.id]);
    });
    return { ok: true };
  });

  /** Requests from the portal: which services customers can ask for there, and the office's choices about them. */
  app.get("/portal-requests", async (req) => {
    const { companyId } = req.user;
    const types = await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), eq(serviceTypes.active, true), eq(serviceTypes.kind, "service")))
      .orderBy(asc(serviceTypes.sortOrder), asc(serviceTypes.name));
    return {
      options: await requestOptions(companyId),
      services: types.map((t) => ({ id: t.id, name: t.name, offered: t.portalRequest, price: describePricing(t as unknown as PricedService), bySize: t.pricing !== "flat" })),
    };
  });
  app.put("/portal-requests", async (req) => trackDefaults(req.user, "Website page", ["portalRequests"], async () => {
    const { companyId } = req.user;
    const body = parse(portalRequestOptionsSchema.extend({ serviceTypeIds: z.array(z.string().uuid()).max(200) }), req.body);
    const { serviceTypeIds, ...options } = body;
    await db.transaction(async (tx) => {
      await tx.update(companies).set({ portalRequestOptions: options }).where(eq(companies.id, companyId));
      await tx.update(serviceTypes).set({ portalRequest: false }).where(and(eq(serviceTypes.companyId, companyId), eq(serviceTypes.portalRequest, true)));
      if (serviceTypeIds.length) await tx.update(serviceTypes).set({ portalRequest: true }).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, serviceTypeIds), eq(serviceTypes.kind, "service")));
    });
    return { ok: true };
  }));

  const mine = async (companyId: string, id: string) => {
    const [r] = UUID.test(id) ? await db.select().from(websiteRequests).where(and(eq(websiteRequests.id, id), eq(websiteRequests.companyId, companyId))) : [];
    if (!r) notFound("Request");
    return r;
  };

  /** Answered (someone called, texted or sent the estimate), or back to waiting for an answer. */
  app.post<{ Params: { id: string }; Body: { answered?: boolean } }>("/requests/:id/answered", async (req) => {
    const r = await mine(req.user.companyId, req.params.id);
    if (r.status === "spam") throw new HttpError(400, "Let it through first");
    const answered = req.body?.answered !== false;
    await db.update(websiteRequests).set(answered ? { status: "answered", answeredAt: new Date(), answeredById: req.user.sub } : { status: "new", answeredAt: null, answeredById: null })
      .where(eq(websiteRequests.id, r.id));
    return { ok: true };
  });

  /** A held request was a real person after all: file it like any other. */
  app.post<{ Params: { id: string } }>("/requests/:id/not-spam", async (req) => {
    const r = await mine(req.user.companyId, req.params.id);
    if (r.status !== "spam") throw new HttpError(400, "That request isn't being held");
    const c = await company(req.user.companyId);
    const made = await db.transaction(async (tx) => {
      const { madeProperty, ...link } = await fileRequest(tx, c, r);
      await tx.update(websiteRequests).set({ ...link, status: "new", spamReason: null }).where(eq(websiteRequests.id, r.id));
      return madeProperty;
    });
    if (made) await placeProperty(c.id, made);
    return { ok: true };
  });

  /**
   * An instant estimate always makes a new lead; when the phone or email they gave is an existing customer's and the
   * office decides it's the same person, this moves the property and estimate onto that customer and deletes the lead.
   */
  app.post<{ Params: { id: string } }>("/requests/:id/move", async (req) => {
    const r = await mine(req.user.companyId, req.params.id);
    const { customerId } = parse(z.object({ customerId: z.string().uuid() }), req.body ?? {});
    return moveToCustomer(req.user.companyId, r.id, customerId);
  });

  /** Throws a held request away. Filed requests stay: they are the record of what was asked. */
  app.delete<{ Params: { id: string } }>("/requests/:id", async (req) => {
    const r = await mine(req.user.companyId, req.params.id);
    if (r.status !== "spam") throw new HttpError(400, "Only held requests can be deleted");
    await binOne(binBy(req), "website", "website_requests", r.id, `Held website request: ${r.name}`, r.spamReason ?? null);
    return { ok: true };
  });
};

export default routes;
