import { and, asc, desc, eq, gt, inArray, ne, or, sql } from "drizzle-orm";
import {
  asTreatedArea, customerName, estimateLineAmount, lineTaxRate, measureTotals, onlinePriceFor, packageToLines, splitName, taxRateFor, toE164, websiteKindWords, websiteSettings,
  type InstantStartInput, type LawnSizes,
} from "@crewdesk/shared";
import { db } from "../db";
import {
  companies, customerNotes, customers, estimateLines, estimateTemplates, estimates, measurements, packageLines, packages, properties, serviceTypes, websiteRequests,
} from "../db/schema";
import { WEB_URL } from "./channels";
import { recordConsent } from "./consents";
import { assignCustomer, nextCustomerNumber, type Tx } from "./crm";
import { randomToken } from "./crypto";
import { HttpError } from "./errors";
import { updateTotals } from "./estimateResponses";
import { instantPhotoSource, locateAddress } from "./instantEstimate";
import { billingSettings } from "./invoices";
import { assignMapCode } from "./mapCodes";
import { notify, staffWithRole } from "./notify";
import { companyToday } from "./payRates";

/**
 * The instant estimate, step two: the visitor's address, their shading and their details go in; Crewdesk makes a
 * new lead, the property with the shading as its measurement ("drawn by the customer"), and a real estimate from the
 * template the office chose, priced for that lawn with each service's customer-measured price. The visitor goes
 * straight to that estimate's own page. Nothing reaches the waiting list until the office verifies the measurement.
 */

type Company = typeof companies.$inferSelect;
type Template = typeof estimateTemplates.$inferSelect;
type LineRow = Omit<typeof estimateLines.$inferInsert, "estimateId" | "sortOrder">;

/** A shape must lie this close to the address (meters): the lawn at their address, not one down the street. */
const NEAR_M = 300;
/** Less than this isn't a lawn yet (square feet). */
const MIN_SQ_FT = 100;
/** The same visitor sending again this soon (fixing their shading) updates their estimate instead of making another. */
const SAME_VISITOR_MS = 30 * 60 * 1000;
const AREA = "customers" as const;

/** An instant estimate that can't go ahead, with the code the website page shows its own words for. */
export class InstantRefusal extends HttpError {
  constructor(message: string, code: "address_not_found" | "outside_area" | "far_away" | "no_lawn" | "too_big" | "cant_price" | "not_ready") {
    super(400, message, code);
  }
}

/** Meters between two points (near enough for a lawn). */
function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const y = (a.lat - b.lat) * 111_320;
  const x = (a.lng - b.lng) * 111_320 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(x, y);
}

/**
 * The lawn's sizes from the customer's shading, in whole square feet: the total after cut-outs, the front and back
 * (null where none was shaded, so a back-yard-only service isn't priced for a yard that isn't there), and anything else.
 */
export function shadedSizes(shapes: InstantStartInput["shapes"]): LawnSizes & { lawnSqFt: number; frontSqFt: number | null; backSqFt: number | null; otherSqFt: number | null } {
  const t = measureTotals(shapes);
  const some = (n: number) => (n >= 1 ? Math.round(n) : null);
  const total = Math.round(t.netSqFt), front = some(t.frontSqFt), back = some(t.backSqFt);
  const rest = total - (front ?? 0) - (back ?? 0);
  return { lawnSqFt: total, frontSqFt: front, backSqFt: back, otherSqFt: rest >= 1 && (front != null || back != null) ? rest : null };
}

/**
 * The template's lines priced for the shaded lawn with each service's customer-measured price: its package's rounds
 * and its add-ons. An optional add-on that can't be priced for this lawn (a back-yard service with no back yard
 * shaded, a lawn past its largest size) is left off; anything else that can't be priced is named in `missing`.
 */
export async function instantLines(companyId: string, t: Template, sizes: LawnSizes) {
  const pkgIds = [...new Set([t.packageId, ...t.lines.map((l) => l.packageId)].filter((x): x is string => !!x))];
  const pkgs = pkgIds.length ? await db.select().from(packages).where(and(eq(packages.companyId, companyId), inArray(packages.id, pkgIds))) : [];
  const rounds = pkgIds.length ? await db.select().from(packageLines).where(inArray(packageLines.packageId, pkgIds)).orderBy(asc(packageLines.sortOrder)) : [];
  const roundsOf = (id: string) => rounds.filter((r) => r.packageId === id);
  const ids = [...new Set([...rounds.map((r) => r.serviceTypeId), ...t.lines.map((l) => l.serviceTypeId)].filter((x): x is string => !!x))];
  const services = ids.length ? await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, ids))) : [];
  // A new lead has no tax rate of its own: the company's.
  const rate = taxRateFor({ settings: await billingSettings(companyId), customer: null, property: null });
  const svc = (id: string | null) => services.find((s) => s.id === id);
  type Extra = { visits: number; optional: boolean; selected: boolean; recommended: boolean; packageId: string | null; packageRoundId: string | null };
  const line = (l: { serviceTypeId: string | null; description: string; quantity: number; unitPriceCents: number | null; budgetedHours: number | null; lawnArea: string }, extra: Extra & { sized?: boolean }): LineRow => {
    const s = svc(l.serviceTypeId);
    const row = {
      serviceTypeId: l.serviceTypeId, propertyId: null, description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents ?? 0, visits: extra.visits,
      taxRate: lineTaxRate(s?.taxable, rate), incomeAccountCode: s?.incomeAccountCode ?? "4000", lawnArea: l.lawnArea as never, lawnAreaSqFt: null, treatedArea: asTreatedArea(s?.treatedArea),
      costCents: null, costAuto: !!l.serviceTypeId, budgetedHours: l.budgetedHours, optional: extra.optional, selected: extra.optional ? extra.selected : true, recommended: extra.recommended,
      packageId: extra.packageId, packageRoundId: extra.packageRoundId,
      // Priced from the shaded lawn (not a round's or a template line's own price, nor a flat price): the "Online price list".
      onlinePriced: !!extra.sized && !!s && s.pricing !== "flat",
    };
    return { ...row, amountCents: estimateLineAmount(row) };
  };
  const priced = (ls: { serviceTypeId: string | null; description: string; quantity: number; budgetedHours?: number | null; unitPriceCents: number | null }[]) =>
    packageToLines(ls, services as never, sizes, onlinePriceFor as never);
  const missing: string[] = [], leftOff: string[] = [];
  const out: LineRow[] = [];
  let program: string | null = null;

  // The program: the template's package, every round priced for the lawn (or at the round's own price).
  if (t.packageId) {
    const main = pkgs.find((p) => p.id === t.packageId);
    const tr = roundsOf(t.packageId);
    if (!main || !main.active || !tr.length) throw new InstantRefusal("The instant estimate's program isn't set up", "not_ready");
    priced(tr).forEach((l, i) => {
      if (l.unitPriceCents == null) missing.push(l.description);
      out.push(line(l, { visits: 1, optional: false, selected: true, recommended: false, packageId: main.id, packageRoundId: tr[i].id, sized: tr[i].unitPriceCents == null }));
    });
    program = main.name;
  }
  // The add-ons (and anything always included): a package's rounds together, or a service.
  for (const tl of t.lines) {
    if (tl.packageId) {
      const p = pkgs.find((x) => x.id === tl.packageId);
      const rs = p?.active ? roundsOf(p.id) : [];
      if (!p || !rs.length) continue;
      const ls = priced(rs);
      if (ls.some((l) => l.unitPriceCents == null)) {
        if (tl.optional) { leftOff.push(p.name); continue; }
        missing.push(p.name);
      }
      ls.forEach((l, i) => out.push(line(l, { visits: 1, optional: tl.optional, selected: tl.selected, recommended: tl.recommended, packageId: p.id, packageRoundId: rs[i].id, sized: rs[i].unitPriceCents == null })));
      continue;
    }
    const [l] = priced([{ serviceTypeId: tl.serviceTypeId ?? null, description: tl.description, quantity: tl.quantity, unitPriceCents: tl.unitPriceCents ?? null }]);
    if (l.unitPriceCents == null) {
      if (tl.optional) { leftOff.push(tl.description); continue; }
      missing.push(tl.description);
    }
    out.push(line(l, { visits: tl.visits, optional: tl.optional, selected: tl.selected, recommended: tl.recommended, packageId: null, packageRoundId: null, sized: tl.unitPriceCents == null }));
  }
  return { lines: out, missing, leftOff, program };
}

/** The template the instant estimate offers, while it's still there and active. */
async function theTemplate(c: Company) {
  const s = websiteSettings(c.websiteSettings);
  const [t] = s.instantTemplateId ? await db.select().from(estimateTemplates).where(and(eq(estimateTemplates.id, s.instantTemplateId), eq(estimateTemplates.companyId, c.id))) : [];
  if (!t || !t.active) throw new InstantRefusal("The instant estimate isn't set up", "not_ready");
  return t;
}

/** Another customer with this phone or email: the office is told (a new lead is always made; see startInstant). */
async function lookalikes(tx: Tx, companyId: string, customerId: string, phone: string, email: string | null) {
  const [byPhone] = await tx.select({ id: customers.id }).from(customers)
    .where(and(eq(customers.companyId, companyId), ne(customers.id, customerId), or(eq(customers.phone, phone), eq(customers.altPhone, phone))))
    .orderBy(sql`case ${customers.status} when 'active' then 0 when 'lead' then 1 else 2 end`, desc(customers.createdAt)).limit(1);
  const [byEmail] = email ? await tx.select({ id: customers.id }).from(customers)
    .where(and(eq(customers.companyId, companyId), ne(customers.id, customerId), or(sql`lower(${customers.email}) = ${email}`, sql`lower(${customers.billingEmail}) = ${email}`))).limit(1) : [];
  return { phoneMatchCustomerId: byPhone?.id ?? null, emailMatchCustomerId: byEmail?.id ?? null };
}

function instantNote(r: { street: string; zip: string | null; phone: string; email: string | null; textConsent: boolean; page: string | null; referrer: string | null; campaign: string | null }, sqFt: number, program: string | null) {
  const lines = [websiteKindWords("instant").note];
  lines.push(`Shaded ${sqFt.toLocaleString("en-US")} sq ft on the aerial photo${program ? ` and was priced for ${program}` : ""}. The office verifies the measurement before any service is scheduled.`);
  lines.push(`Address: ${[r.street, r.zip].filter(Boolean).join(", ")}. Phone: ${r.phone}.${r.email ? ` Email: ${r.email}.` : ""}`);
  lines.push(r.textConsent ? "Agreed to texts about this request." : "Did not agree to texts.");
  const from = [r.page ? `page ${r.page}` : "", r.referrer ? `came from ${r.referrer}` : "", r.campaign ? `ad tags ${r.campaign}` : ""].filter(Boolean).join("; ");
  if (from) lines.push(`Sent from ${from}.`);
  return lines.join("\n");
}

const sameText = (a: string, b: string) => a.trim().toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ");

/**
 * Makes the instant estimate (see the top of this file) and returns its link. The visitor's estimate is always on a
 * new lead, never on an existing customer found by their phone: the estimate's page shows the customer's name, email
 * and address and can put a card on their account, so it must only ever show what this visitor typed. A phone or
 * email that's already a customer's is flagged for the office instead.
 */
export async function startInstant(c: Company, body: InstantStartInput, delivery: (r: { textConsent: boolean; email: string | null; street: string }) => Promise<string[]>) {
  const s = websiteSettings(c.websiteSettings);
  const { found, served } = await locateAddress(c.id, body.address);
  if (!found) throw new InstantRefusal("We couldn't find that address. Check it, or send us the request form", "address_not_found");
  if (!served) throw new InstantRefusal("We don't serve that address yet", "outside_area");
  const points = body.shapes.flatMap((sh) => sh.points);
  if (points.some(([lat, lng]) => metersBetween({ lat, lng }, found) > NEAR_M)) throw new InstantRefusal("Shade the lawn at your address only", "far_away");
  const sizes = shadedSizes(body.shapes);
  if (sizes.lawnSqFt < MIN_SQ_FT) throw new InstantRefusal("Shade your lawn on the photo first", "no_lawn");
  if (sizes.lawnSqFt > s.instantMaxSqFt) throw new InstantRefusal(`Your lawn is bigger than we price online (${s.instantMaxSqFt.toLocaleString("en-US")} sq ft). Send us the request form and we'll measure it for you`, "too_big");
  const t = await theTemplate(c);
  const { lines, missing, program } = await instantLines(c.id, t, sizes);
  if (missing.length || !lines.length) throw new InstantRefusal("We can't price your lawn online. Send us the request form and we'll measure it for you", "cant_price");

  const today = await companyToday(c.id);
  const photo = await instantPhotoSource(c.id).catch(() => null);
  const shapes = body.shapes.map((sh, i) => ({ id: `c${i + 1}`, kind: sh.kind, zone: sh.kind === "turf" ? sh.zone : null, label: null, points: sh.points }));
  const measured = measureTotals(shapes);
  const measurement = {
    name: body.name, address: found.label, lat: found.lat, lng: found.lng, zoom: 20, imagery: photo ? `Oklahoma leaf-off aerial photo (${photo.layers})` : null, pinLat: found.lat, pinLng: found.lng,
    shapes, netSqFt: measured.netSqFt, frontSqFt: measured.frontSqFt, backSqFt: measured.backSqFt, drawnBy: "customer", updatedAt: new Date(),
  };
  const propertySizes = { lawnSqFt: sizes.lawnSqFt, frontSqFt: sizes.frontSqFt, backSqFt: sizes.backSqFt, otherSqFt: sizes.otherSqFt };

  // The same visitor again a moment later (they went back to fix their shading): their estimate, re-priced.
  const [again] = await db.select().from(websiteRequests)
    .where(and(eq(websiteRequests.companyId, c.id), eq(websiteRequests.kind, "instant"), eq(websiteRequests.phone, body.phone), gt(websiteRequests.createdAt, new Date(Date.now() - SAME_VISITOR_MS))))
    .orderBy(desc(websiteRequests.createdAt)).limit(1);
  if (again && again.estimateId && sameText(again.street, found.street) && sameText(again.name, body.name)) {
    const [e] = await db.select().from(estimates).where(eq(estimates.id, again.estimateId));
    if (e && e.status === "sent" && e.token) {
      await db.transaction(async (tx) => {
        if (again.measurementId) await tx.update(measurements).set(measurement).where(eq(measurements.id, again.measurementId));
        if (again.propertyId) await tx.update(properties).set({ ...propertySizes, updatedAt: new Date() }).where(eq(properties.id, again.propertyId));
        await tx.delete(estimateLines).where(eq(estimateLines.estimateId, e.id));
        const saved = await tx.insert(estimateLines).values(lines.map((l, i) => ({ ...l, estimateId: e.id, sortOrder: i }))).returning();
        await updateTotals(tx, e.id, saved, {}, null);
        await tx.update(estimates).set({ shadedSqFt: sizes.lawnSqFt }).where(eq(estimates.id, e.id));
        if (again.noteId) await tx.update(customerNotes).set({ body: instantNote(again, sizes.lawnSqFt, program) }).where(eq(customerNotes.id, again.noteId));
      });
      return { token: e.token, link: `${WEB_URL}/estimate/${e.token}`, again: true };
    }
  }

  // The address's own state when the lookup gave one (the Census lookup's "…, OK, 73069"); the 911 list is Oklahoma's.
  const state = /,\s*([A-Z]{2}),?\s*\d{5}/.exec(found.label)?.[1] ?? "OK";
  const made = await db.transaction(async (tx) => {
    const [r] = await tx.insert(websiteRequests).values({
      companyId: c.id, kind: "instant", name: body.name, phone: body.phone, email: body.email ?? null, street: found.street, city: found.city, zip: found.zip,
      textConsent: body.textConsent, textConsentAt: body.textConsent ? new Date() : null, textConsentWording: body.textConsent ? body.consentWording ?? null : null,
      page: body.page ?? null, referrer: body.referrer ?? null, campaign: body.campaign ?? null, status: "new", tokenHash: randomToken(24),
      // Everything comes at once (there's no second step to wait for).
      detailsAt: new Date(),
    }).returning();
    const { firstName, lastName } = splitName(body.name);
    const [cust] = await tx.insert(customers).values({
      companyId: c.id, number: await nextCustomerNumber(tx, c.id), firstName, lastName, phone: body.phone, email: body.email ?? null, source: "Website", status: "lead",
      billingStreet: found.street, billingCity: found.city, billingState: state, billingZip: found.zip,
      delivery: (await delivery({ textConsent: body.textConsent, email: body.email ?? null, street: found.street })) as never,
    }).returning();
    const [m] = await tx.insert(measurements).values({ companyId: c.id, ...measurement }).returning({ id: measurements.id });
    const [prop] = await tx.insert(properties).values({
      companyId: c.id, street: found.street, city: found.city, state, zip: found.zip, lat: found.lat, lng: found.lng, measurementId: m.id, ...propertySizes,
    }).returning({ id: properties.id });
    await assignCustomer(tx, { companyId: c.id, propertyId: prop.id, customerId: cust.id, role: "bill_to", startDate: today });
    // They ticked the texts box: their agreement to texts about their service, for the number they typed.
    const texted = toE164(body.phone);
    if (body.textConsent && texted) {
      await tx.update(customers).set({ textServiceAt: new Date() }).where(eq(customers.id, cust.id));
      await recordConsent({ companyId: c.id, customerId: cust.id, kind: "text_service", granted: true, by: { source: "website" }, wording: body.consentWording ?? null, method: "Ticked the texts box on the instant estimate", phone: texted }, tx);
    }
    const [note] = await tx.insert(customerNotes).values({ companyId: c.id, customerId: cust.id, kind: "note", body: instantNote(r, sizes.lawnSqFt, program) }).returning({ id: customerNotes.id });
    const { nextEstimateNumber } = await import("../routes/estimates");
    const token = randomToken(24);
    const [e] = await tx.insert(estimates).values({
      companyId: c.id, number: await nextEstimateNumber(tx, c.id), customerId: cust.id, propertyId: prop.id, title: t.title ?? program ?? "Your lawn care estimate",
      status: "sent", issueDate: today, validUntil: t.validDays ? addDays(today, t.validDays) : null, terms: t.terms, customerNotes: t.customerNotes,
      depositMode: t.depositMode, depositKind: t.depositKind, depositValue: t.depositValue, layoutId: t.layoutId, textLayoutId: t.textLayoutId,
      token, sentAt: new Date(), sentVia: ["link"], requestedAt: new Date(), customerMeasured: true, shadedSqFt: sizes.lawnSqFt,
    }).returning();
    const saved = await tx.insert(estimateLines).values(lines.map((l, i) => ({ ...l, estimateId: e.id, sortOrder: i }))).returning();
    await updateTotals(tx, e.id, saved, {}, null);
    const matches = await lookalikes(tx, c.id, cust.id, body.phone, body.email ?? null);
    await tx.update(websiteRequests).set({ customerId: cust.id, propertyId: prop.id, noteId: note.id, estimateId: e.id, measurementId: m.id, ...matches }).where(eq(websiteRequests.id, r.id));
    const [fresh] = await tx.select({ totalCents: estimates.totalCents, number: estimates.number }).from(estimates).where(eq(estimates.id, e.id));
    return { token, propertyId: prop.id, customer: customerName(cust), estimateId: e.id, ...fresh };
  });
  // Its map code, after the visitor has their answer.
  void assignMapCode(c.id, made.propertyId).catch(() => null);
  notify(c.id, await staffWithRole(c.id, "manager", AREA), {
    kind: "customers.website_request", title: websiteKindWords("instant").notice,
    body: `${made.customer}, ${found.label}: shaded ${sizes.lawnSqFt.toLocaleString("en-US")} sq ft, estimate ${made.number}. Verify the measurement before any service is scheduled.`,
    link: { screen: "estimate", id: made.estimateId },
  });
  return { token: made.token, link: `${WEB_URL}/estimate/${made.token}`, again: false };
}

function addDays(day: string, n: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** An accepted instant estimate whose measurement isn't verified yet: nothing from it goes on the waiting list. */
export const waitsForVerifying = (e: { customerMeasured: boolean; verifiedAt: Date | null }) => e.customerMeasured && !e.verifiedAt;
export const VERIFY_FIRST = "The customer shaded this lawn themselves. Verify the measurement first (re-measure it, or look over their shading and sign it off); the work goes on the waiting list then";
