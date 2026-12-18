import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  YARDS, YARD_LABELS, asTreatedArea, customerName, defaultDelivery, estimateSchema, estimateTotals, followsYard, formatAddress, formatPhone, hasLawnSize,
  lineTaxRate, measureShapeSchema, measureTotals, measurementSchema, packageToLines, taxRateFor, toE164, withAreaNote, type Yard,
} from "@crewdesk/shared";
import { db } from "../db";
import { customerNotes, customers, employees, estimateTemplates, measurements, packageLines, packages, properties, propertyAssignments, serviceTypes } from "../db/schema";
import { authenticate } from "../lib/auth";
import { emailTransport } from "../lib/channels";
import { recordConsent } from "../lib/consents";
import { assignCustomer, nextCustomerNumber } from "../lib/crm";
import { HttpError, notFound, parse } from "../lib/errors";
import { geocode } from "../lib/geocode";
import { imageryFor } from "../lib/imagery";
import { placeSuggestions } from "../lib/measurePlaces";
import { refreshEstimateCosts } from "../lib/estimateCosts";
import { addDays, billingSettings } from "../lib/invoices";
import { assignMapCode, placeProperty } from "../lib/mapCodes";
import { companyToday } from "../lib/payRates";
import { serviceTextsHeld, setTextService, textNumberFor, textingConfig } from "../lib/texting";
import { createEstimate, sendEstimateBy } from "./estimates";
import { fieldLevel } from "./field";

/**
 * Selling in the app: a new lead (name, phone or email, the address) and an estimate at a property from a template, a
 * package or services, priced from the lawn like the website's estimate form (front or back yard only too), then sent
 * by text or email. Manager in "Customers in the app" (and Customers & billing managers).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digits = (s: string) => s.replace(/\D/g, "");
type Customer = typeof customers.$inferSelect;
type Property = typeof properties.$inferSelect;

function maySell(req: FastifyRequest) {
  if (fieldLevel(req) === "employee") throw new HttpError(403, "Adding leads and estimates in the app takes Manager in Customers in the app (Settings → Permissions)");
}

/** The property and its bill-to, for an estimate. */
async function siteFor(req: FastifyRequest, propertyId: string) {
  maySell(req);
  if (!UUID.test(propertyId)) notFound("Property");
  const [p] = await db.select().from(properties).where(and(eq(properties.id, propertyId), eq(properties.companyId, req.user.companyId)));
  if (!p) notFound("Property");
  const [bt] = await db.select({ c: customers }).from(propertyAssignments).innerJoin(customers, eq(customers.id, propertyAssignments.customerId))
    .where(and(eq(propertyAssignments.propertyId, p.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
  if (!bt) throw new HttpError(400, "This property has no bill-to customer to send an estimate to");
  return { p, c: bt.c };
}

/**
 * Whether an estimate can go to this customer by text and by email now, and why not. A text also says whether the
 * customer agreed to texts about their service and whether the company holds those texts to customers who did: the
 * app asks before texting someone who hasn't, and can record that they said yes (`agreed` on the send).
 */
async function sendWays(companyId: string, c: Customer) {
  let text: string | null = null;
  if (!(await textingConfig(companyId))) text = "Texting isn't connected (Settings → Integrations)";
  else if (!textNumberFor(c)) text = `${customerName(c)} has no mobile number on file`;
  else if (c.textOptOutAt) text = `${customerName(c)} replied STOP to texts`;
  const email = !c.email?.trim() ? `${customerName(c)} has no email address on file` : !emailTransport() ? "Email isn't set up on this server yet" : null;
  return {
    text: { ok: !text, why: text, to: textNumberFor(c) ? formatPhone(textNumberFor(c)!) : null, agreed: !!c.textServiceAt, held: await serviceTextsHeld(companyId) },
    email: { ok: !email, why: email, to: c.email ?? null },
  };
}

const sizesSchema = z.object({
  lawnSqFt: z.number().int().positive().max(5_000_000).nullable().optional(),
  frontSqFt: z.number().int().positive().max(5_000_000).nullable().optional(),
  backSqFt: z.number().int().positive().max(5_000_000).nullable().optional(),
});

const estimateBody = z.object({
  templateId: z.string().uuid().nullable().optional(),
  packageIds: z.array(z.string().uuid()).max(10).default([]),
  serviceIds: z.array(z.string().uuid()).max(30).default([]),
  yard: z.enum(YARDS).default("whole"),
  /** The lawn's size, typed when the property has none yet (saved on it with the estimate). */
  sizes: sizesSchema.nullable().optional(),
  /** Only price it (nothing is saved). */
  preview: z.boolean().default(false),
  /** How it goes now; none: saved as a draft for the office to send. */
  send: z.array(z.enum(["text", "email"])).max(2).default([]),
  /** The customer told them they agree to texts about their service: recorded before the text goes. */
  agreed: z.boolean().optional(),
});

/** The sizes to price from: the property's, or the ones typed in the app when it has none. */
function sizesFor(p: Property, typed: z.infer<typeof sizesSchema> | null | undefined) {
  const own = { lawnSqFt: p.lawnSqFt, frontSqFt: p.frontSqFt, backSqFt: p.backSqFt, otherSqFt: p.otherSqFt, custom: p.custom };
  if (hasLawnSize(own) || !typed) return { sizes: own, typed: null };
  const front = typed.frontSqFt ?? null, back = typed.backSqFt ?? null;
  const total = typed.lawnSqFt ?? (front != null || back != null ? (front ?? 0) + (back ?? 0) : null);
  if (total == null) return { sizes: own, typed: null };
  if ((front ?? 0) + (back ?? 0) > total) throw new HttpError(400, "The front and back can't add up to more than the whole lawn");
  const t = { lawnSqFt: total, frontSqFt: front, backSqFt: back };
  return { sizes: { ...own, ...t }, typed: t };
}

/**
 * The lines: the template's package and add-ons, then the packages and services picked, each priced for the lawn (a
 * round's or a template line's own price stands). With a yard, every whole-lawn service goes on the front or back only.
 * An optional add-on this lawn has no size for (a back-yard service where there's no back yard) is left off; anything
 * else that can't be priced is named in `missing`.
 */
async function linesFor(companyId: string, o: { t: typeof estimateTemplates.$inferSelect | null; packageIds: string[]; serviceIds: string[]; yard: Yard; sizes: ReturnType<typeof sizesFor>["sizes"]; c: Customer; p: Property }) {
  const { t } = o;
  const pkgIds = [...new Set([t?.packageId, ...(t?.lines ?? []).map((l) => l.packageId), ...o.packageIds].filter((x): x is string => !!x))];
  const pkgs = pkgIds.length ? await db.select().from(packages).where(and(eq(packages.companyId, companyId), inArray(packages.id, pkgIds))) : [];
  if (o.packageIds.some((id) => !pkgs.find((p) => p.id === id && p.active))) throw new HttpError(400, "One of those packages isn't offered any more. Refresh and pick again");
  const rounds = pkgIds.length ? await db.select().from(packageLines).where(inArray(packageLines.packageId, pkgIds)).orderBy(asc(packageLines.sortOrder)) : [];
  const roundsOf = (id: string) => rounds.filter((r) => r.packageId === id);
  const ids = [...new Set([...rounds.map((r) => r.serviceTypeId), ...(t?.lines ?? []).map((l) => l.serviceTypeId), ...o.serviceIds].filter((x): x is string => !!x))];
  const services = ids.length ? await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, ids))) : [];
  if (o.serviceIds.some((id) => !services.find((s) => s.id === id && s.active))) throw new HttpError(400, "One of those services isn't offered any more. Refresh and pick again");
  const rate = taxRateFor({ settings: await billingSettings(companyId), customer: o.c, property: o.p });
  const svc = (id: string | null | undefined) => services.find((s) => s.id === id);
  // A whole-lawn service goes on the yard picked; one for its own part (flea & tick in the back) keeps it.
  const areaOf = (id: string | null | undefined) => (o.yard !== "whole" && followsYard(svc(id)) ? o.yard : null);
  const priced = (ls: { serviceTypeId: string | null; description: string; quantity: number; budgetedHours?: number | null; unitPriceCents: number | null }[]) =>
    packageToLines(ls.map((l) => ({ ...l, lawnArea: areaOf(l.serviceTypeId) })), services as never, o.sizes);
  type Flags = { visits: number; optional: boolean; selected: boolean; recommended: boolean; packageId: string | null; packageRoundId: string | null; packageName: string | null };
  const line = (l: ReturnType<typeof priced>[number], f: Flags) => {
    const s = svc(l.serviceTypeId);
    return {
      serviceTypeId: l.serviceTypeId, description: withAreaNote(l.description, { lawnArea: l.lawnArea }), quantity: l.quantity, unitPriceCents: l.unitPriceCents ?? 0, priced: l.unitPriceCents != null,
      visits: f.visits, taxRate: lineTaxRate(s?.taxable, rate), incomeAccountCode: s?.incomeAccountCode ?? "4000", lawnArea: l.lawnArea, treatedArea: asTreatedArea(s?.treatedArea),
      costAuto: !!l.serviceTypeId, budgetedHours: l.budgetedHours, optional: f.optional, selected: f.optional ? f.selected : true, recommended: f.recommended,
      packageId: f.packageId, packageRoundId: f.packageRoundId, packageName: f.packageName,
    };
  };
  const measured = hasLawnSize(o.sizes);
  const out: ReturnType<typeof line>[] = [];
  const missing: string[] = [], leftOff: string[] = [];
  const always = { visits: 1, optional: false, selected: true, recommended: false };
  const addPackage = (id: string, flags: Omit<Flags, "packageId" | "packageRoundId" | "packageName">, optionalAddOn: boolean) => {
    const p = pkgs.find((x) => x.id === id);
    const rs = p ? roundsOf(p.id) : [];
    if (!p || !rs.length || out.some((l) => l.packageId === p.id)) return;
    const ls = priced(rs.map((r) => ({ serviceTypeId: r.serviceTypeId, description: r.description, quantity: r.quantity, budgetedHours: r.budgetedHours, unitPriceCents: r.unitPriceCents })));
    if (ls.some((l) => l.unitPriceCents == null)) {
      if (optionalAddOn && measured) return void leftOff.push(p.name);
      missing.push(p.name);
    }
    ls.forEach((l, i) => out.push(line(l, { ...flags, packageId: p.id, packageRoundId: rs[i].id, packageName: p.name })));
  };
  const addService = (tl: { serviceTypeId: string | null; description: string; quantity: number; unitPriceCents: number | null }, flags: Omit<Flags, "packageId" | "packageRoundId" | "packageName">) => {
    if (tl.serviceTypeId && out.some((l) => l.serviceTypeId === tl.serviceTypeId && !l.packageId)) return;
    const [l] = priced([tl]);
    if (l.unitPriceCents == null) {
      if (flags.optional && measured) return void leftOff.push(tl.description);
      missing.push(tl.description);
    }
    out.push(line(l, { ...flags, packageId: null, packageRoundId: null, packageName: null }));
  };
  if (t?.packageId) addPackage(t.packageId, always, false);
  for (const tl of t?.lines ?? []) {
    const flags = { visits: tl.visits ?? 1, optional: !!tl.optional, selected: !!tl.selected, recommended: !!tl.recommended };
    if (tl.packageId) addPackage(tl.packageId, flags, !!tl.optional);
    else addService({ serviceTypeId: tl.serviceTypeId ?? null, description: tl.description, quantity: tl.quantity ?? 1, unitPriceCents: tl.unitPriceCents ?? null }, flags);
  }
  for (const id of o.packageIds) addPackage(id, always, false);
  for (const id of o.serviceIds) {
    const s = svc(id)!;
    addService({ serviceTypeId: s.id, description: s.name, quantity: 1, unitPriceCents: null }, always);
  }
  return { lines: out, missing, leftOff, measured };
}

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  /**
   * A new lead and their property (they're its bill-to). Someone already on file at that street, or with that phone
   * number, is offered first (`matches`); `anyway` adds them all the same.
   */
  app.post("/leads", async (req) => {
    maySell(req);
    const { companyId, sub } = req.user;
    const b = parse(z.object({
      firstName: z.string().trim().max(80).default(""),
      lastName: z.string().trim().max(80).default(""),
      phone: z.string().trim().max(30).default(""),
      email: z.string().trim().toLowerCase().max(254).default("").refine((v) => !v || z.string().email().safeParse(v).success, "Enter a valid email"),
      street: z.string().trim().min(1, "Enter the service address").max(200),
      city: z.string().trim().max(100).default(""),
      state: z.string().trim().max(2).default(""),
      zip: z.string().trim().max(10).default(""),
      source: z.string().trim().max(100).default(""),
      note: z.string().trim().max(2000).default(""),
      /** They said yes to texts about their service (asked in person). */
      textConsent: z.boolean().default(false),
      anyway: z.boolean().default(false),
    }), req.body);
    if (!b.firstName && !b.lastName) throw new HttpError(400, "Enter their name");
    if (!b.phone && !b.email) throw new HttpError(400, "Enter a phone number or an email, so the estimate can be sent");
    if (b.phone && digits(b.phone).length < 10) throw new HttpError(400, "Check the phone number");
    if (b.zip && !/^\d{5}(-\d{4})?$/.test(b.zip)) throw new HttpError(400, "Check the ZIP code");
    if (b.textConsent && !toE164(b.phone)) throw new HttpError(400, "Texts need a mobile number");

    if (!b.anyway) {
      const d = digits(b.phone).slice(-10);
      const street = b.street.toLowerCase().replace(/\s+/g, " ");
      const rows = await db.select({ propertyId: properties.id, street: properties.street, city: properties.city, state: properties.state, zip: properties.zip, c: customers })
        .from(properties)
        .leftJoin(propertyAssignments, and(eq(propertyAssignments.propertyId, properties.id), isNull(propertyAssignments.endDate), eq(propertyAssignments.role, "bill_to")))
        .leftJoin(customers, eq(customers.id, propertyAssignments.customerId))
        .where(and(eq(properties.companyId, companyId), sql`(lower(regexp_replace(trim(${properties.street}), '\\s+', ' ', 'g')) = ${street}
          ${d.length === 10 ? sql`or right(regexp_replace(coalesce(${customers.phone}, ''), '\\D', '', 'g'), 10) = ${d} or right(regexp_replace(coalesce(${customers.altPhone}, ''), '\\D', '', 'g'), 10) = ${d}` : sql``})`))
        .limit(5);
      if (rows.length) {
        return {
          matches: rows.map((r) => ({
            propertyId: r.propertyId, address: formatAddress(r), customerName: r.c ? customerName(r.c) : "No customer",
            why: r.street.toLowerCase().replace(/\s+/g, " ").trim() === street ? "Same street address" : "Same phone number",
          })),
        };
      }
    }

    const today = await companyToday(companyId);
    const state = (b.state || "OK").toUpperCase();
    const [me] = await db.select({ firstName: employees.firstName, lastName: employees.lastName }).from(employees).where(eq(employees.id, sub));
    const who = me ? `${me.firstName} ${me.lastName}`.trim() : "someone";
    const fields = { phone: b.phone || null, email: b.email || null, billingStreet: b.street };
    const made = await db.transaction(async (tx) => {
      const [c] = await tx.insert(customers).values({
        companyId, number: await nextCustomerNumber(tx, companyId), status: "lead", firstName: b.firstName || null, lastName: b.lastName || null, ...fields,
        billingCity: b.city || null, billingState: state, billingZip: b.zip || null, source: b.source || null,
        delivery: defaultDelivery(fields, (await billingSettings(companyId)).newCustomerDelivery) as never, createdById: sub,
        ...(b.textConsent ? { textServiceAt: new Date() } : {}),
      }).returning();
      const [p] = await tx.insert(properties).values({ companyId, street: b.street, city: b.city || null, state, zip: b.zip || null, createdById: sub }).returning({ id: properties.id });
      await assignCustomer(tx, { companyId, propertyId: p.id, customerId: c.id, role: "bill_to", startDate: today });
      if (b.textConsent) {
        await recordConsent({ companyId, customerId: c.id, kind: "text_service", granted: true, by: { source: "office", employeeId: sub }, method: `Said yes in person; ticked in the app by ${who}`, phone: toE164(b.phone) }, tx);
      }
      await tx.insert(customerNotes).values({ companyId, customerId: c.id, kind: "note", body: `Added as a lead in the app by ${who}.${b.note ? `\n${b.note}` : ""}`, byId: sub });
      return { customerId: c.id, propertyId: p.id, name: customerName(c) };
    });
    // Its pin on the map and its map code.
    await placeProperty(companyId, made.propertyId).catch((err) => req.log.error({ err }, "placing a lead's property"));
    return made;
  });

  /** What the estimate screen offers at a property: templates, packages, services, the lawn's sizes and how it can be sent. */
  app.get<{ Params: { id: string } }>("/properties/:id/estimate", async (req) => {
    const { p, c } = await siteFor(req, req.params.id);
    const companyId = req.user.companyId;
    const [ts, pk, sv] = await Promise.all([
      db.select({ id: estimateTemplates.id, name: estimateTemplates.name, packageId: estimateTemplates.packageId }).from(estimateTemplates)
        .where(and(eq(estimateTemplates.companyId, companyId), eq(estimateTemplates.active, true))).orderBy(asc(estimateTemplates.sortOrder), asc(estimateTemplates.name)),
      db.select({ id: packages.id, name: packages.name }).from(packages).where(and(eq(packages.companyId, companyId), eq(packages.active, true))).orderBy(asc(packages.name)),
      db.select({ id: serviceTypes.id, name: serviceTypes.name, defaultLawnArea: serviceTypes.defaultLawnArea }).from(serviceTypes)
        .where(and(eq(serviceTypes.companyId, companyId), eq(serviceTypes.active, true))).orderBy(asc(serviceTypes.name)),
    ]);
    const sizes = { lawnSqFt: p.lawnSqFt, frontSqFt: p.frontSqFt, backSqFt: p.backSqFt, otherSqFt: p.otherSqFt };
    return {
      customer: { id: c.id, name: customerName(c), lead: c.status === "lead" },
      address: formatAddress(p),
      sizes, measured: hasLawnSize({ ...sizes, custom: p.custom }),
      templates: ts, packages: pk,
      services: sv.map((s) => ({ id: s.id, name: s.name, followsYard: followsYard(s) })),
      yards: YARDS.map((y) => ({ key: y, label: YARD_LABELS[y] })),
      send: await sendWays(companyId, c),
    };
  });

  /**
   * Prices the estimate (`preview`), or saves it and sends it. Lines that can't be priced stop it saving: it would go
   * to the customer at $0.00.
   */
  app.post<{ Params: { id: string } }>("/properties/:id/estimate", async (req) => {
    const { p, c } = await siteFor(req, req.params.id);
    const { companyId, sub } = req.user;
    const b = parse(estimateBody, req.body);
    const [t] = b.templateId ? await db.select().from(estimateTemplates).where(and(eq(estimateTemplates.id, b.templateId), eq(estimateTemplates.companyId, companyId))) : [];
    if (b.templateId && (!t || !t.active)) throw new HttpError(400, "That template isn't offered any more. Refresh and pick again");
    if (!t && !b.packageIds.length && !b.serviceIds.length) throw new HttpError(400, "Pick a template, a package or a service");
    const { sizes, typed } = sizesFor(p, b.sizes);
    const { lines, missing, leftOff, measured } = await linesFor(companyId, { t: t ?? null, packageIds: b.packageIds, serviceIds: b.serviceIds, yard: b.yard, sizes, c, p });
    if (!lines.length) throw new HttpError(400, "Nothing to put on the estimate");
    const rule = (await billingSettings(companyId)).bundleDiscount ?? null;
    const totals = estimateTotals(lines, { percent: 0, bundle: rule });
    const why = missing.length ? (measured
      ? `The price list has no price for this lawn's size for: ${missing.join(", ")}. Finish this one on the website`
      : `This property has no lawn size yet, so ${missing.join(", ")} can't be priced. Type the lawn size`) : null;
    if (b.preview) {
      return {
        lines: lines.map((l) => ({ description: l.description, quantity: l.quantity, visits: l.visits, unitPriceCents: l.priced ? l.unitPriceCents : null, optional: l.optional, recommended: l.recommended, packageName: l.packageName })),
        missing, leftOff, why, measured,
        subtotalCents: totals.subtotalCents, discountCents: totals.discountCents, taxCents: totals.taxCents, totalCents: totals.totalCents, optionalCount: totals.optionalCount,
      };
    }
    if (why) throw new HttpError(400, why);
    // Checked before it's saved, so a send that can't go doesn't leave a half-done estimate.
    const ways = await sendWays(companyId, c);
    for (const via of b.send) if (!ways[via].ok) throw new HttpError(400, `Can't send it by ${via}: ${ways[via].why}`);
    if (b.send.includes("text") && !ways.text.agreed) {
      if (b.agreed) await setTextService(companyId, c.id, true, { source: "office", employeeId: sub }, { method: "Said yes; recorded in the app as an estimate was texted" });
      else if (ways.text.held) throw new HttpError(400, `Can't send it by text: ${customerName(c)} hasn't agreed to texts about their service`);
    }

    const today = await companyToday(companyId);
    const [me] = await db.select({ firstName: employees.firstName, lastName: employees.lastName }).from(employees).where(eq(employees.id, sub));
    const who = me ? `${me.firstName} ${me.lastName}`.trim() : "someone";
    const program = lines.find((l) => l.packageName && !l.optional)?.packageName ?? null;
    const body = parse(estimateSchema, {
      customerId: c.id, propertyId: p.id, title: t?.title ?? program ?? null, issueDate: today,
      validUntil: t?.validDays ? addDays(today, t.validDays) : null,
      terms: t?.terms ?? undefined, customerNotes: t?.customerNotes ?? undefined,
      internalNotes: `Made in the app by ${who}.${typed ? ` Lawn size typed in the app (not measured): ${typed.lawnSqFt.toLocaleString("en-US")} sq ft${typed.frontSqFt ? `, front ${typed.frontSqFt.toLocaleString("en-US")}` : ""}${typed.backSqFt ? `, back ${typed.backSqFt.toLocaleString("en-US")}` : ""}.` : ""}`,
      depositMode: t?.depositMode ?? "default", depositKind: t?.depositKind ?? null, depositValue: t?.depositValue ?? null,
      layoutId: t?.layoutId ?? null, textLayoutId: t?.textLayoutId ?? null,
      lines: lines.map(({ priced: _p, packageName: _n, ...l }) => l),
    });
    // The typed size goes on the property (it had none), so its work orders are priced and mixed from it too.
    if (typed) await db.update(properties).set({ ...typed, updatedAt: new Date() }).where(and(eq(properties.id, p.id), isNull(properties.lawnSqFt)));
    const e = await createEstimate(companyId, sub, body);
    await refreshEstimateCosts(companyId, [e.id]).catch((err) => req.log.error({ err }, "estimate costs"));
    let sent: string[] = [], sendError: string | null = null;
    if (b.send.length) {
      try {
        const r = await sendEstimateBy(e, { via: b.send, textTo: null }, sub);
        sent = b.send.filter((v) => v !== "text" || !r.textError);
        sendError = r.textError ?? null;
      } catch (err) {
        sendError = err instanceof Error ? err.message : "It wasn't sent";
      }
    }
    return { estimateId: e.id, number: e.number, totalCents: e.totalCents, sent, sendError, leftOff };
  });
};

/**
 * Measuring a lawn in the app (version 1.2.0 on, where the satellite map is): the drawing goes on the property the way
 * Property Info → Measurement does on the website, and its sizes become the property's. A property that already has a
 * drawing keeps it unless `replace` says to use the new one (the old drawing stays on the Measure page's list).
 */
export const fieldMeasureRoutes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  /**
   * The aerial photos to trace on: the same list as the website's Measure page (Oklahoma's leaf-off years, newest first
   * and the default; the company's own sources; the summer photo).
   */
  app.get("/measure/photos", async (req) => {
    maySell(req);
    const { sources } = await imageryFor(req.user.companyId);
    return { sources };
  });

  /** Address suggestions while typing in the app's search, nearest the shop first (as on the Measure page). */
  app.get<{ Querystring: { q?: string; lat?: string; lng?: string } }>("/measure/places", async (req) => {
    maySell(req);
    return placeSuggestions(req.user.companyId, req.query.q ?? "", Number(req.query.lat), Number(req.query.lng));
  });

  /** An address, a maps link or "latitude, longitude", as a spot to move the map to. */
  app.post("/measure/find", async (req) => {
    maySell(req);
    const { query } = parse(z.object({ query: z.string().trim().min(1, "Type an address").max(1000) }), req.body);
    const found = await geocode(query);
    if (!found) throw new HttpError(404, "Couldn't find that place. Check the address (street, city and state), or paste a Google Maps link or \"latitude, longitude\".");
    return found;
  });

  const listSizes = (shapes: Parameters<typeof measureTotals>[0]) => {
    if (!shapes.some((x) => x.kind === "turf")) throw new HttpError(400, "Draw at least one lawn area");
    const t = measureTotals(shapes);
    return { netSqFt: t.netSqFt, frontSqFt: t.frontSqFt, backSqFt: t.backSqFt };
  };

  /** Saves a measurement to the Measure page's list without putting it on a property (an address that isn't a customer yet). */
  app.post("/measure", async (req) => {
    maySell(req);
    const b = parse(measurementSchema, req.body);
    const { companyId, sub } = req.user;
    const [row] = await db.insert(measurements).values({ ...b, ...listSizes(b.shapes), companyId, createdById: sub, updatedById: sub })
      .returning({ id: measurements.id, name: measurements.name, netSqFt: measurements.netSqFt, frontSqFt: measurements.frontSqFt, backSqFt: measurements.backSqFt });
    return row;
  });

  /** Saves again over one you saved from the app (Save pressed a second time). */
  app.put<{ Params: { id: string } }>("/measure/:id", async (req) => {
    maySell(req);
    if (!UUID.test(req.params.id)) notFound("Measurement");
    const [m] = await db.select({ id: measurements.id, createdById: measurements.createdById }).from(measurements)
      .where(and(eq(measurements.id, req.params.id), eq(measurements.companyId, req.user.companyId)));
    if (!m) notFound("Measurement");
    if (m.createdById !== req.user.sub) throw new HttpError(403, "Only the person who saved this measurement can change it here. Save it as a new one instead.");
    const b = parse(measurementSchema, req.body);
    const [row] = await db.update(measurements).set({ ...b, ...listSizes(b.shapes), updatedById: req.user.sub, updatedAt: new Date() }).where(eq(measurements.id, m.id))
      .returning({ id: measurements.id, name: measurements.name, netSqFt: measurements.netSqFt, frontSqFt: measurements.frontSqFt, backSqFt: measurements.backSqFt });
    return row;
  });

  app.get<{ Params: { id: string } }>("/properties/:id/measurement", async (req) => {
    const { p, c } = await siteFor(req, req.params.id);
    const [m] = p.measurementId ? await db.select().from(measurements).where(and(eq(measurements.id, p.measurementId), eq(measurements.companyId, req.user.companyId))) : [];
    return {
      customer: customerName(c), address: formatAddress(p), center: p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null,
      sizes: { lawnSqFt: p.lawnSqFt, frontSqFt: p.frontSqFt, backSqFt: p.backSqFt, otherSqFt: p.otherSqFt },
      measurement: m ? { id: m.id, shapes: m.shapes, lat: m.lat, lng: m.lng, zoom: m.zoom, netSqFt: m.netSqFt, frontSqFt: m.frontSqFt, backSqFt: m.backSqFt, drawnBy: m.drawnBy, updatedAt: m.updatedAt } : null,
    };
  });

  app.post<{ Params: { id: string } }>("/properties/:id/measurement", async (req) => {
    const { p, c } = await siteFor(req, req.params.id);
    const { companyId, sub } = req.user;
    const b = parse(z.object({
      shapes: z.array(measureShapeSchema).min(1, "Draw the lawn first").max(200),
      lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), zoom: z.number().int().min(1).max(23).default(20),
      replace: z.boolean().default(false),
      // The name on the Measure page's list (the customer's name unless typed) and the aerial photo it was traced on.
      name: z.string().trim().max(120).optional().nullable(),
      imagery: z.string().trim().max(160).optional().nullable(),
    }), req.body);
    if (!b.shapes.some((x) => x.kind === "turf")) throw new HttpError(400, "Draw at least one lawn area");
    if (p.measurementId && !b.replace) throw new HttpError(409, "This property already has a measurement. Use the new one instead?", "has_measurement");
    const t = measureTotals(b.shapes);
    const whole = (n: number | null | undefined) => (n == null ? null : Math.round(n));
    const total = whole(t.netSqFt) ?? 0, front = whole(t.frontSqFt), back = whole(t.backSqFt);
    if (total < 1) throw new HttpError(400, "The lawn drawn has no area");
    const rest = front != null || back != null ? total - (front ?? 0) - (back ?? 0) : 0;
    const sizes = { lawnSqFt: total, frontSqFt: front, backSqFt: back, otherSqFt: rest > 0 ? rest : null };
    const out = await db.transaction(async (tx) => {
      const [m] = await tx.insert(measurements).values({
        companyId, name: b.name || customerName(c), address: formatAddress(p), lat: b.lat, lng: b.lng, zoom: b.zoom, imagery: b.imagery || "Satellite map in the app",
        pinLat: p.lat ?? null, pinLng: p.lng ?? null, shapes: b.shapes, netSqFt: t.netSqFt, frontSqFt: t.frontSqFt, backSqFt: t.backSqFt,
        drawnBy: "office", createdById: sub, updatedById: sub,
      }).returning({ id: measurements.id });
      await tx.update(properties).set({ measurementId: m.id, ...sizes, lat: p.lat ?? b.lat, lng: p.lng ?? b.lng, updatedAt: new Date() }).where(eq(properties.id, p.id));
      // The drawing can give a property its first pin, and with it a map code.
      if (p.lat == null) await assignMapCode(companyId, p.id, tx);
      return { measurementId: m.id };
    });
    return { ...out, sizes, replaced: !!p.measurementId };
  });
};

export default routes;
