import type { FastifyPluginAsync } from "fastify";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  ESTIMATE_STATUSES, ESTIMATE_STATUS_LABELS, customerName, estimateDiscountOf, estimateLineAmount, estimateResponseSchema, estimateSchema, estimateTotals, formatAddress,
  type BundleDiscount,
  formatMoney, isAutopayPreference, lineAreaValues, lineIncluded, sendEstimateSchema, type EstimateInput, type EstimateResponse, type SendEstimateInput,
  systemTemplate, toE164, prepayDiscountCents, prepaySavingsText, packageGroupFlags, roundTiming, yardNoteFor,
} from "@crewdesk/shared";
import { db } from "../db";
import { companies, customers, employees, estimateLines, estimates, invoiceLines, invoices, packageLines, packages, prepayOffers, properties, visits } from "../db/schema";
import { withTreatedAreas } from "../lib/treatedAreas";
import { startFromEstimate, startedText } from "../lib/estimateStart";
import { startPrepay } from "../lib/prepayOffers";
import { autopayAgreement, cardOnFileCheck, finishSetup, setAutopay, startSetup } from "../lib/paymentMethods";
import { deviceOf } from "../lib/consents";
import { binOne } from "../lib/binItems";
import { mustBeDeleting } from "../lib/deleting";
import { authenticate, requireRole } from "../lib/auth";
import { WEB_URL, emailTransport } from "../lib/channels";
import { messageTemplates, sendTemplateEmail, sendTemplateText } from "../lib/templates";
import { serviceTextBlock, textNumberFor, textingConfig } from "../lib/texting";
import { customerInCompany, type Tx } from "../lib/crm";
import { randomToken } from "../lib/crypto";
import { HttpError, parse } from "../lib/errors";
import { estimatePdf } from "../lib/estimatePdf";
import { checkLayouts, designFor, estimateVars, imageLoader, pdfDesign, shownDesign } from "../lib/estimateLayouts";
import { billToLines } from "../lib/invoicePdf";
import { addDays, billingSettings } from "../lib/invoices";
import { notify, staffWithRole } from "../lib/notify";
import { companyToday } from "../lib/payRates";
import { companyForPdf, sendPdf, tagAndMapCodeFilters } from "./invoices";
import { refreshEstimateCosts } from "../lib/estimateCosts";
import { acceptAfterDeposit, chosenSet, depositNeeded, depositView, recordResponse, startDeposit, startDepositLink, updateTotals } from "../lib/estimateResponses";
import { recordPaymentIntent, stripeConfig } from "../lib/stripe";
import { estimateCardStep } from "../lib/estimateCard";
import { measurementCheck, remeasure, verifyMeasurement } from "../lib/instantCheck";
import { sendPrepayLink, PREPAY_LINK_DAYS } from "./prepayments";

const AREA = "customers" as const;

/** How the customer opened the link: from a text (?v=t, made for a phone) or not. */
const viaOf = (req: { query: unknown }) => ((req.query as { v?: string } | undefined)?.v === "t" ? "text" as const : "email" as const);
type Estimate = typeof estimates.$inferSelect;
type Line = typeof estimateLines.$inferSelect;

/** Numbered per company from 1000 (like Homeworks). */
export async function nextEstimateNumber(tx: Tx, companyId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`estimates:${companyId}`}))`);
  const [r] = await tx.select({ n: sql<number | null>`max(${estimates.number})` }).from(estimates).where(eq(estimates.companyId, companyId));
  return Math.max(999, r?.n ?? 999) + 1;
}

/** The properties (estimate's and lines') must be in this company. */
async function checkProperties(companyId: string, body: EstimateInput) {
  const ids = [...new Set([body.propertyId, ...body.lines.map((l) => l.propertyId)].filter((x): x is string => !!x))];
  if (!ids.length) return;
  const found = await db.select({ id: properties.id }).from(properties).where(and(eq(properties.companyId, companyId), inArray(properties.id, ids)));
  if (found.length !== ids.length) throw new HttpError(400, "Pick a service address from the list");
}

/**
 * Package rounds on the estimate must be this company's, and each round its package's. A package goes on once for
 * an address: the same round twice for the same address (a template picked twice, say) would start the package twice.
 */
async function checkPackages(companyId: string, body: EstimateInput) {
  const roundIds = [...new Set(body.lines.map((l) => l.packageRoundId).filter((x): x is string => !!x))];
  if (!roundIds.length) return;
  const rounds = await db.select({ id: packageLines.id, packageId: packageLines.packageId, name: packages.name }).from(packageLines).innerJoin(packages, eq(packages.id, packageLines.packageId))
    .where(and(eq(packages.companyId, companyId), inArray(packageLines.id, roundIds)));
  const seen = new Set<string>();
  for (const l of body.lines) {
    if (!l.packageRoundId) continue;
    const r = rounds.find((x) => x.id === l.packageRoundId);
    if (!r || (l.packageId && r.packageId !== l.packageId)) throw new HttpError(400, "A package on this estimate has changed. Take it off and add it again");
    l.packageId = r.packageId;
    const key = `${r.id}|${l.propertyId ?? body.propertyId ?? ""}`;
    if (seen.has(key)) throw new HttpError(400, `${r.name} is on this estimate twice. Take one of them off (all of its rounds), then save.`);
    seen.add(key);
  }
}

/**
 * Saves the lines (keeping their ids, so a customer's choices stay with the right line) and the totals. A package is
 * one choice: always included, or an optional add-on the customer ticks whole (they can't untick single rounds).
 */
async function saveLines(tx: Tx, e: Estimate, body: EstimateInput) {
  const old = await tx.select({ id: estimateLines.id, unitPriceCents: estimateLines.unitPriceCents, onlinePriced: estimateLines.onlinePriced }).from(estimateLines).where(eq(estimateLines.estimateId, e.id));
  const keep = new Set(old.map((l) => l.id));
  // A price from the online (customer-measured) price list stays marked so until someone changes it.
  const online = new Map(old.filter((l) => l.onlinePriced).map((l) => [l.id, l.unitPriceCents]));
  await tx.delete(estimateLines).where(eq(estimateLines.estimateId, e.id));
  // Each line treats what was picked on it, else what its service treats.
  const lines = await withTreatedAreas(e.companyId, packageGroupFlags(body.lines), tx);
  const rows = lines.map((l, i) => ({
    ...(l.id && keep.has(l.id) ? { id: l.id } : {}), estimateId: e.id, serviceTypeId: l.serviceTypeId ?? null, propertyId: l.propertyId ?? null, description: l.description,
    quantity: l.quantity, unitPriceCents: l.unitPriceCents, visits: l.visits, taxRate: l.taxRate, incomeAccountCode: l.incomeAccountCode, ...lineAreaValues(l), treatedArea: l.treatedArea,
    costCents: l.costCents ?? null, costAuto: !!l.costAuto && !!l.serviceTypeId, budgetedHours: l.budgetedHours ?? null,
    optional: l.optional, selected: l.optional ? l.selected : true, recommended: l.recommended,
    packageId: l.packageRoundId ? l.packageId ?? null : null, packageRoundId: l.packageRoundId ?? null,
    amountCents: estimateLineAmount(l), sortOrder: i, onlinePriced: !!l.id && online.has(l.id) && online.get(l.id) === l.unitPriceCents,
  }));
  const saved = rows.length ? await tx.insert(estimateLines).values(rows).returning() : [];
  await updateTotals(tx, e.id, saved, estimateDiscountOf(e), chosenSet(e));
  return saved;
}

/** One estimate with its lines, customer, address and (for the office) costs and margin. */
async function estimateView(e: Estimate, opts: { office: boolean }) {
  const lines = await db.select().from(estimateLines).where(eq(estimateLines.estimateId, e.id)).orderBy(asc(estimateLines.sortOrder));
  const [cust] = await db.select().from(customers).where(eq(customers.id, e.customerId));
  const propIds = [...new Set([e.propertyId, ...lines.map((l) => l.propertyId)].filter((x): x is string => !!x))];
  const props = propIds.length ? await db.select().from(properties).where(inArray(properties.id, propIds)) : [];
  const addr = new Map(props.map((p) => [p.id, formatAddress(p)]));
  const pkgIds = [...new Set(lines.map((l) => l.packageId).filter((x): x is string => !!x))];
  const pkgs = pkgIds.length ? await db.select({ id: packages.id, name: packages.name }).from(packages).where(inArray(packages.id, pkgIds)) : [];
  // Roughly when each package round is done ("Feb to Mar"), from the round's window: months only, never a promised day.
  const roundIds = [...new Set(lines.map((l) => l.packageRoundId).filter((x): x is string => !!x))];
  const windows = roundIds.length ? await db.select({ id: packageLines.id, startDate: packageLines.startDate, endDate: packageLines.endDate }).from(packageLines).where(inArray(packageLines.id, roundIds)) : [];
  const timing = new Map(windows.map((w) => [w.id, roundTiming(w.startDate, w.endDate)]));
  const chosen = chosenSet(e);
  const totals = estimateTotals(lines, estimateDiscountOf(e), chosen);
  const today = await companyToday(e.companyId);
  const expired = !!e.validUntil && e.validUntil < today && (e.status === "sent" || e.status === "changes");
  const [offer] = e.prepayOfferId ? await db.select({ id: prepayOffers.id, name: prepayOffers.name }).from(prepayOffers).where(eq(prepayOffers.id, e.prepayOfferId)) : [];
  const base = {
    id: e.id, number: e.number, title: e.title, status: e.status, statusLabel: ESTIMATE_STATUS_LABELS[e.status as keyof typeof ESTIMATE_STATUS_LABELS] ?? e.status,
    issueDate: e.issueDate, validUntil: e.validUntil, poNumber: e.poNumber, discountPercent: e.discountPercent, discountAmountCents: e.discountAmountCents, expired,
    /** The two parts of the discount, and how the bundle rule on it stands (how many services are in, how many more would earn it). */
    ownDiscountCents: totals.ownDiscountCents, bundleCents: totals.bundleCents, bundle: totals.bundle,
    customer: { id: cust.id, name: customerName(cust), number: cust.number, email: cust.email },
    propertyId: e.propertyId, serviceAddress: e.propertyId ? addr.get(e.propertyId) ?? null : null,
    terms: e.terms, customerNotes: e.customerNotes, sentAt: e.sentAt, respondedAt: e.respondedAt, responseName: e.responseName, responseComment: e.responseComment,
    respondedBy: e.respondedBy, chosenLineIds: e.chosenLineIds ?? null,
    subtotalCents: totals.subtotalCents, discountCents: totals.discountCents, taxCents: totals.taxCents, totalCents: totals.totalCents,
    deposit: await depositView(e, totals.totalCents),
    /** A prepay offer: Accept prepays with this discount (also on add-ons), or Pay As We Go; no Decline. */
    prepay: e.prepayOfferId ? {
      kind: e.prepayDiscountKind, value: e.prepayDiscountValue, savings: prepaySavingsText(e.prepayDiscountKind, e.prepayDiscountValue),
      discountCents: prepayDiscountCents(e.prepayDiscountKind, e.prepayDiscountValue, totals.subtotalCents - totals.discountCents),
      deadline: e.validUntil, offerId: e.prepayOfferId, offerName: offer?.name ?? null,
    } : null,
    /** The package(s) on it: their rounds are always included. */
    packages: pkgs.map((p) => ({ ...p, rounds: lines.filter((l) => l.packageId === p.id).length, totalCents: lines.filter((l) => l.packageId === p.id).reduce((sum, l) => sum + l.amountCents, 0) })),
    lines: lines.map((l) => ({
      id: l.id, serviceTypeId: l.serviceTypeId, propertyId: l.propertyId, address: l.propertyId ? addr.get(l.propertyId) ?? null : null, description: l.description,
      quantity: l.quantity, unitPriceCents: l.unitPriceCents, visits: l.visits, taxRate: l.taxRate, amountCents: l.amountCents,
      optional: l.optional, selected: l.selected, recommended: l.recommended, included: lineIncluded(l, chosen),
      packageId: l.packageId, packageRoundId: l.packageRoundId, packageName: pkgs.find((p) => p.id === l.packageId)?.name ?? null,
      timing: l.packageRoundId ? timing.get(l.packageRoundId) ?? null : null,
      // "back yard only" / "front yard only" for a line priced from that part of the yard.
      yard: yardNoteFor(l),
      ...(opts.office ? { incomeAccountCode: l.incomeAccountCode, costCents: l.costCents, costAuto: l.costAuto, budgetedHours: l.budgetedHours, lawnArea: l.lawnArea, lawnAreaSqFt: l.lawnAreaSqFt, treatedArea: l.treatedArea, onlinePriced: l.onlinePriced } : {}),
    })),
  };
  if (!opts.office) return base;
  const [by] = e.respondedById ? await db.select({ n: sql<string>`${employees.firstName} || ' ' || ${employees.lastName}` }).from(employees).where(eq(employees.id, e.respondedById)) : [];
  return {
    ...base, requestedAt: e.requestedAt, internalNotes: e.internalNotes, emailedTo: e.emailedTo, viewedAt: e.viewedAt, respondedByName: by?.n ?? null,
    // Where an online answer came from, kept with the name they typed (an answer the office recorded has none).
    answeredFrom: e.respondedBy === "customer" && e.responseIp ? { ip: e.responseIp, userAgent: e.responseUserAgent } : null,
    needsMailing: e.needsMailing && (e.status === "sent" || e.status === "changes"), mailedAt: e.mailedAt,
    textedTo: e.textedTo, textedAt: e.textedAt, sentVia: e.sentVia ?? [], remindersSent: e.remindersSent, lastRemindedOn: e.lastRemindedOn,
    // What the Send screen offers: the customer's mobile and how they like to get things, and whether texting is connected.
    sendTo: { email: cust.email, mobile: textNumberFor(cust), delivery: cust.delivery ?? [], textOptOut: !!cust.textOptOutAt, texting: !!(await textingConfig(e.companyId)),
      textPicks: await (await import("../lib/contactTexting")).textPicks(e.companyId, cust.id, e.propertyId) },
    visitId: e.visitId, invoiceId: e.invoiceId, custom: e.custom,
    startedAt: e.startedAt, propertyPackageId: e.propertyPackageId, layoutId: e.layoutId, textLayoutId: e.textLayoutId,
    customerMeasured: e.customerMeasured, verifiedAt: e.verifiedAt, shadedSqFt: e.shadedSqFt, verifiedSqFt: e.verifiedSqFt,
    madeWorkOrders: (await db.select({ id: visits.id, number: visits.number, title: visits.title, status: visits.status, date: visits.date }).from(visits).where(eq(visits.estimateId, e.id)).orderBy(asc(visits.number))), depositMode: e.depositMode, depositKind: e.depositKind, depositValue: e.depositValue, link: e.token ? `${WEB_URL}/estimate/${e.token}` : null,
    internal: { costCents: totals.costCents, profitCents: totals.profitCents, marginPercent: totals.marginPercent, hours: totals.hours, visitsRevenueCents: totals.visitsRevenueCents },
  };
}

/** The PDF, as the customer gets it (`mail`: with the addresses where an envelope's windows show them). */
async function pdfFor(e: Estimate, o: { mail?: boolean } = {}) {
  const view = await estimateView(e, { office: false });
  const [cust] = await db.select().from(customers).where(eq(customers.id, e.customerId));
  const [prop] = e.propertyId ? await db.select().from(properties).where(eq(properties.id, e.propertyId)) : [];
  const settings = await billingSettings(e.companyId);
  const paid = view.deposit && (view.deposit.status === "paid" || view.deposit.status === "clearing") ? view.deposit.cents : null;
  return estimatePdf(await companyForPdf(e.companyId), {
    design: pdfDesign(await designFor(e, "email"), await estimateVars(e)), loadImage: imageLoader(e.companyId),
    prepay: view.prepay ? { savings: view.prepay.savings, discountCents: view.prepay.discountCents, prepaidCents: e.status === "accepted" ? paid : null } : null,
    number: e.number, status: e.status, issueDate: e.issueDate, validUntil: e.validUntil, poNumber: e.poNumber, title: e.title,
    customerName: view.customer.name, customerNumber: cust.number, billTo: billToLines(cust, prop ?? null), serviceAddress: view.serviceAddress,
    lines: view.lines, subtotalCents: view.subtotalCents, discountCents: view.discountCents, discountPercent: e.discountPercent, ownDiscountCents: view.ownDiscountCents, bundleCents: view.bundleCents, bundle: view.bundle, taxCents: view.taxCents,
    totalCents: view.totalCents, taxName: settings.taxName, customerNotes: e.customerNotes, terms: e.terms,
    acceptUrl: e.token && (e.status === "sent" || e.status === "changes") ? `${WEB_URL}/estimate/${e.token}` : null,
    accepted: e.status === "accepted" && e.respondedAt ? { name: e.responseName, at: e.respondedAt.toISOString() } : null,
  }, o);
}

/**
 * The bundle rule kept on an estimate: the one it already has, else the company's as it is now; none when it's turned
 * off for this estimate or the company has no rule.
 */
const bundleFields = (on: boolean, e: { bundleMin: number | null; bundlePercent: number | null } | null, rule: BundleDiscount | null) => {
  if (!on) return { bundleMin: null, bundlePercent: null };
  if (e?.bundleMin && e.bundlePercent) return { bundleMin: e.bundleMin, bundlePercent: e.bundlePercent };
  return { bundleMin: rule?.minServices ?? null, bundlePercent: rule?.percent ?? null };
};

/** The estimate's own deposit choice, as stored (kind and value only when it has its own). */
const depositFields = (b: EstimateInput) => ({
  depositMode: b.depositMode, depositKind: b.depositMode === "custom" ? b.depositKind ?? null : null, depositValue: b.depositMode === "custom" ? b.depositValue ?? null : null,
});

const listQuery = z.object({
  status: z.enum([...ESTIMATE_STATUSES, "all", "open", "mail"]).default("all"),
  q: z.string().trim().max(100).optional(),
  customerId: z.string().uuid().optional(),
  /** The estimates for one property (the property page's Estimates box), whoever they were for. */
  propertyId: z.string().uuid().optional(),
  /** A tag on the customer or the property; the property's Map Code ("none": no code). */
  tag: z.string().uuid().optional(),
  mapCode: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** Estimates (Billing → Estimates), for managers in Customers & billing. */
/**
 * Sends an estimate by email (the PDF and the link), by text (the link and each service's price per application), or
 * both. Everything is checked before anything goes, so a half-sent estimate is rare; a text the texting service
 * refuses is reported back. A prepay offer sends its own wording (`wording`).
 */
export async function sendEstimateBy(e: Estimate, body: SendEstimateInput, by: string | null, wording?: { email: { id: string | null; subject: string; body: string }; text: { body: string } }, o: { bulk?: boolean } = {}) {
  const companyId = e.companyId;
  if (e.status === "accepted" || e.status === "declined") throw new HttpError(400, `It's already ${e.status}`);
  const [cust] = await db.select().from(customers).where(eq(customers.id, e.customerId));
  const byEmail = body.via.includes("email"), byText = body.via.includes("text"), byPaper = body.via.includes("paper");
  const to = byEmail ? body.emailTo ?? cust.email : null;
  if (byEmail && !to) throw new HttpError(400, "This customer has no email address. Add one, enter where to send it, or send it by text or on paper");
  const transport = byEmail ? emailTransport() : null;
  if (byEmail && !transport) throw new HttpError(400, "Email isn't set up on this server yet");
  const phone = byText ? (body.textTo ? toE164(body.textTo) : textNumberFor(cust)) : null;
  if (byText) {
    if (!(await textingConfig(companyId))) throw new HttpError(400, "Texting isn't connected (Settings → Integrations)");
    if (!phone) throw new HttpError(400, body.textTo ? `${body.textTo} isn't a phone number that can get texts` : "This customer has no mobile number. Add one, enter where to text it, or send it by email");
    // Their STOP is for their own number (another number's is checked as it's texted).
    if (cust.textOptOutAt && phone === textNumberFor(cust)) throw new HttpError(400, `${customerName(cust)} replied STOP to texts, so they can't be texted until they reply START. Send it by email`);
    const held = await serviceTextBlock(companyId, cust.id, body.textTo, { asked: body.textAsked });
    if (held) throw new HttpError(400, `Not texted: ${held}. Send it by email`);
  }
  const [u] = await db.update(estimates).set({
    status: "sent", token: e.token ?? randomToken(24), sentAt: new Date(), sentVia: body.via,
    ...(byEmail ? { emailedTo: to } : {}), ...(byText ? { textedTo: phone, textedAt: new Date() } : {}),
    // On paper: it waits in the To mail pile (Billing → Estimates) until it's printed and marked mailed.
    ...(byPaper ? { needsMailing: true } : {}), updatedAt: new Date(),
  }).where(eq(estimates.id, e.id)).returning();
  // The estimate templates chosen in Resources → Templates (Crewdesk's own unless others were picked), or the offer's wording.
  const chosen = await messageTemplates(companyId, "estimate");
  if (byEmail) {
    const pdf = await pdfFor(u);
    const tpl = wording ? wording.email
      : chosen.email ?? { id: null, subject: systemTemplate("estimate_email")!.subject!, body: systemTemplate("estimate_email")!.body };
    await sendTemplateEmail({
      companyId, template: tpl, to: to!, ctx: { estimateId: u.id, message: body.message }, transactional: true, bulk: o.bulk, keep: { kind: "estimate", byId: by },
      attachments: chosen.attachPdf || !chosen.email ? [{ filename: `Estimate-${u.number}.pdf`, content: Buffer.from(pdf), contentType: "application/pdf" }] : [],
    });
  }
  let textError: string | null = null;
  if (byText) {
    const tpl = wording ? wording.text : chosen.text ?? { body: systemTemplate("estimate_text")!.body };
    const { askedFor } = await import("./invoices");
    const asked = !!body.textAsked && !!phone && (await askedFor(companyId, cust, phone, `estimate ${u.number}`, by));
    const r = await sendTemplateText({ companyId, template: tpl, ctx: { estimateId: u.id }, by, to: phone, service: true, asked }).catch((err) => ({ sent: false, error: (err as Error).message, skipped: undefined }));
    if (!r.sent) textError = ("error" in r && r.error) || r.skipped || "The text didn't go";
  }
  return { ...(await estimateView(u, { office: true })), textError };
}

/** Plain words with blank lines between paragraphs, as an email body. */

/** A new estimate (a draft until it's sent), from the website's form or the app's. */
export async function createEstimate(companyId: string, by: string, body: EstimateInput): Promise<Estimate> {
  await customerInCompany(db, companyId, body.customerId);
  await checkProperties(companyId, body);
  await checkPackages(companyId, body);
  await checkLayouts(companyId, body.layoutId, body.textLayoutId);
  const today = await companyToday(companyId);
  const rule = (await billingSettings(companyId)).bundleDiscount ?? null;
  const e = await db.transaction(async (tx) => {
    const number = await nextEstimateNumber(tx, companyId);
    const [row] = await tx.insert(estimates).values({
      companyId, number, customerId: body.customerId, propertyId: body.propertyId ?? null, title: body.title ?? null, issueDate: body.issueDate ?? today,
      validUntil: body.validUntil ?? null, requestedAt: body.requestedAt ? new Date(body.requestedAt) : null, poNumber: body.poNumber ?? null,
      discountPercent: body.discountPercent, discountAmountCents: body.discountAmountCents, terms: body.terms ?? null, customerNotes: body.customerNotes ?? null, internalNotes: body.internalNotes ?? null, createdById: by,
      layoutId: body.layoutId ?? null, textLayoutId: body.textLayoutId ?? null, ...depositFields(body), ...bundleFields(body.bundle ?? true, null, rule),
    }).returning();
    await saveLines(tx, row, body);
    return row;
  });
  return (await db.select().from(estimates).where(eq(estimates.id, e.id)))[0];
}

/** A status as the recycle bin says it. */
const ESTIMATE_STATUS_WORDS: Record<string, string> = { draft: "draft", sent: "sent", accepted: "accepted", declined: "declined", changes: "changes asked for" };

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));

  /** The list with counts by status (like Homeworks' Total, Pending, Accepted, Declined, Changes requested). */
  app.get("/", async (req) => {
    const qy = parse(listQuery, req.query);
    const { companyId } = req.user;
    const where: SQL[] = [eq(estimates.companyId, companyId)];
    if (qy.customerId) where.push(eq(estimates.customerId, qy.customerId));
    if (qy.propertyId) where.push(eq(estimates.propertyId, qy.propertyId));
    if (qy.q) {
      const like = `%${qy.q}%`;
      const m: SQL[] = [ilike(estimates.title, like), ilike(customers.firstName, like), ilike(customers.lastName, like), ilike(customers.companyName, like),
        sql`(coalesce(${customers.firstName}, '') || ' ' || coalesce(${customers.lastName}, '')) ilike ${like}`];
      if (/^\d+$/.test(qy.q)) m.push(eq(estimates.number, Number(qy.q)));
      where.push(or(...m)!);
    }
    where.push(...tagAndMapCodeFilters(qy));
    const counts = await db.select({ status: estimates.status, n: sql<number>`count(*)::int` }).from(estimates).innerJoin(customers, eq(customers.id, estimates.customerId))
      .leftJoin(properties, eq(properties.id, estimates.propertyId)).where(and(...where)).groupBy(estimates.status);
    const toMail = and(eq(estimates.needsMailing, true), inArray(estimates.status, ["sent", "changes"]))!;
    const [{ mail }] = await db.select({ mail: sql<number>`count(*)::int` }).from(estimates).innerJoin(customers, eq(customers.id, estimates.customerId))
      .leftJoin(properties, eq(properties.id, estimates.propertyId)).where(and(...where, toMail));
    if (qy.status === "open") where.push(inArray(estimates.status, ["sent", "changes"]));
    else if (qy.status === "mail") where.push(toMail);
    else if (qy.status !== "all") where.push(eq(estimates.status, qy.status));
    const rows = await db.select({ e: estimates, c: customers, mapCode: properties.mapCode }).from(estimates).innerJoin(customers, eq(customers.id, estimates.customerId))
      .leftJoin(properties, eq(properties.id, estimates.propertyId)).where(and(...where)).orderBy(desc(estimates.number)).limit(qy.limit).offset(qy.offset);
    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(estimates).innerJoin(customers, eq(customers.id, estimates.customerId))
      .leftJoin(properties, eq(properties.id, estimates.propertyId)).where(and(...where));
    const today = await companyToday(companyId);
    const by = Object.fromEntries(counts.map((c) => [c.status, c.n]));
    return {
      total,
      counts: { ...Object.fromEntries(ESTIMATE_STATUSES.map((s) => [s, by[s] ?? 0])), all: counts.reduce((s, c) => s + c.n, 0), mail },
      rows: rows.map(({ e, c, mapCode }) => ({
        mapCode,
        id: e.id, number: e.number, title: e.title, status: e.status, issueDate: e.issueDate, validUntil: e.validUntil, totalCents: e.totalCents,
        sentAt: e.sentAt, viewedAt: e.viewedAt, respondedAt: e.respondedAt, visitId: e.visitId, invoiceId: e.invoiceId,
        needsMailing: e.needsMailing && (e.status === "sent" || e.status === "changes"), mailedAt: e.mailedAt, zip: c.billingZip,
        expired: !!e.validUntil && e.validUntil < today && (e.status === "sent" || e.status === "changes"),
        customer: { id: c.id, name: customerName(c) },
      })),
    };
  });

  app.post("/", async (req) => {
    const body = parse(estimateSchema, req.body);
    const e = await createEstimate(req.user.companyId, req.user.sub, body);
    return estimateView(e, { office: true });
  });

  const find = async (companyId: string, id: string) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "Estimate not found");
    const [e] = await db.select().from(estimates).where(and(eq(estimates.id, id), eq(estimates.companyId, companyId)));
    if (!e) throw new HttpError(404, "Estimate not found");
    return e;
  };

  app.get<{ Params: { id: string } }>("/:id", async (req) => {
    const e = await find(req.user.companyId, req.params.id);
    // Open estimates: costs from the services' products follow product, rate and mix changes.
    await refreshEstimateCosts(req.user.companyId, [e.id]);
    // Accepted, and a card still has to go on file before its work can be scheduled: the page says so, with the card link.
    const cardNeeded = e.status === "accepted" && (await estimateCardStep(e)).needed;
    return { ...(await estimateView(e, { office: true })), cardNeeded };
  });

  /** Changes it (not once it's been accepted or declined: copy it instead). A sent estimate's link shows the new version. */
  app.put<{ Params: { id: string } }>("/:id", async (req) => {
    const body = parse(estimateSchema, req.body);
    const { companyId } = req.user;
    const e = await find(companyId, req.params.id);
    if (e.status === "accepted" || e.status === "declined") throw new HttpError(400, `It's ${e.status}; make a copy to change it`);
    await customerInCompany(db, companyId, body.customerId);
    await checkProperties(companyId, body);
    await checkPackages(companyId, body);
    await checkLayouts(companyId, body.layoutId, body.textLayoutId);
    const rule = (await billingSettings(companyId)).bundleDiscount ?? null;
    await db.transaction(async (tx) => {
      const [u] = await tx.update(estimates).set({
        customerId: body.customerId, propertyId: body.propertyId ?? null, title: body.title ?? null, issueDate: body.issueDate ?? e.issueDate, validUntil: body.validUntil ?? null,
        requestedAt: body.requestedAt ? new Date(body.requestedAt) : null, poNumber: body.poNumber ?? null, discountPercent: body.discountPercent, discountAmountCents: body.discountAmountCents,
        terms: body.terms ?? null, customerNotes: body.customerNotes ?? null, internalNotes: body.internalNotes ?? null, updatedAt: new Date(),
        layoutId: body.layoutId ?? null, textLayoutId: body.textLayoutId ?? null, ...depositFields(body), ...(body.bundle == null ? {} : bundleFields(body.bundle, e, rule)),
      }).where(eq(estimates.id, e.id)).returning();
      await saveLines(tx, u, body);
    });
    return estimateView(await find(companyId, e.id), { office: true });
  });

  /**
   * Deletes it, to the recycle bin, unless it's become a work order or an invoice. A draft is anyone's who manages
   * estimates; one that has gone to the customer is the owner's alone, with deleting switched on.
   */
  app.delete<{ Params: { id: string } }>("/:id", async (req) => {
    const e = await find(req.user.companyId, req.params.id);
    if (e.visitId || e.invoiceId) throw new HttpError(400, "It's been made into a work order or invoice, so it's kept");
    if (e.status !== "draft") {
      if (req.user.role !== "owner") throw new HttpError(403, "Only a draft can be deleted. One that has gone to the customer is the owner's to delete.");
      await mustBeDeleting(req.user.companyId);
    }
    const [c] = e.customerId ? await db.select().from(customers).where(eq(customers.id, e.customerId)) : [];
    await binOne({ companyId: req.user.companyId, byId: req.user.sub }, "estimate", "estimates", e.id, `Estimate #${e.number}: ${c ? customerName(c) : "no customer"}`,
      [e.title, ESTIMATE_STATUS_WORDS[e.status] ?? e.status, formatMoney(e.totalCents)].filter(Boolean).join(" · "));
    return { ok: true };
  });

  /** A new draft with the same lines and notes (e.g. to change an accepted one, or quote another customer). */
  app.post<{ Params: { id: string } }>("/:id/copy", async (req) => {
    const { companyId, sub } = req.user;
    const e = await find(companyId, req.params.id);
    const lines = await db.select().from(estimateLines).where(eq(estimateLines.estimateId, e.id)).orderBy(asc(estimateLines.sortOrder));
    const today = await companyToday(companyId);
    const made = await db.transaction(async (tx) => {
      const number = await nextEstimateNumber(tx, companyId);
      const [row] = await tx.insert(estimates).values({
        companyId, number, customerId: e.customerId, propertyId: e.propertyId, title: e.title, issueDate: today, poNumber: e.poNumber, discountPercent: e.discountPercent,
        discountAmountCents: e.discountAmountCents, bundleMin: e.bundleMin, bundlePercent: e.bundlePercent, terms: e.terms, customerNotes: e.customerNotes, internalNotes: e.internalNotes, createdById: sub, custom: e.custom,
        depositMode: e.depositMode, depositKind: e.depositKind, depositValue: e.depositValue,
      }).returning();
      if (lines.length) await tx.insert(estimateLines).values(lines.map(({ id: _id, estimateId: _e, ...l }) => ({ ...l, estimateId: row.id })));
      await updateTotals(tx, row.id, lines, estimateDiscountOf(e), null);
      return row;
    });
    return { id: made.id, number: made.number };
  });

  app.get<{ Params: { id: string }; Querystring: { mail?: string } }>("/:id/pdf", async (req, reply) => {
    const e = await find(req.user.companyId, req.params.id);
    return sendPdf(reply, await pdfFor(e, { mail: req.query.mail === "1" }), `Estimate-${e.number}.pdf`);
  });

  /**
   * One PDF of estimates to put in the post, in ZIP order after a cover sheet: each starts on its own page with the
   * addresses where a #10 double-window envelope shows them, and carries the QR code that opens it online.
   */
  app.get<{ Querystring: { ids?: string } }>("/print", async (req, reply) => {
    const ids = (req.query.ids ?? "").split(",").filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 200);
    if (!ids.length) throw new HttpError(400, "Choose the estimates to print");
    const rows = await db.select({ e: estimates, c: customers }).from(estimates).innerJoin(customers, eq(customers.id, estimates.customerId))
      .where(and(eq(estimates.companyId, req.user.companyId), inArray(estimates.id, ids)));
    if (rows.length !== ids.length) throw new HttpError(404, "Estimate not found");
    rows.sort((a, b) => (a.c.billingZip || "99999").localeCompare(b.c.billingZip || "99999") || a.e.number - b.e.number);
    const out = await PDFDocument.create();
    out.setTitle("Estimates to mail");
    const reg = await out.embedFont(StandardFonts.Helvetica), bold = await out.embedFont(StandardFonts.HelveticaBold);
    const cover = out.addPage([612, 792]);
    const put = (s: string, x: number, y: number, size: number, f = reg) => cover.drawText(s.replace(/[^\x20-\x7e]/g, " "), { x, y: 792 - y - size, size, font: f });
    put("Estimates to mail", 54, 65, 20, bold);
    put(`${rows.length} estimate${rows.length === 1 ? "" : "s"}, sorted by ZIP code · total ${formatMoney(rows.reduce((s, x) => s + x.e.totalCents, 0))}`.replace("·", "-"), 54, 92, 10.5);
    let y = 125;
    for (const { e, c } of rows) {
      if (y > 792 - 58) break;
      put(`EST-${e.number}`, 54, y, 9.5); put(customerName(c), 120, y, 9.5); put([c.billingCity, c.billingState, c.billingZip].filter(Boolean).join(" "), 330, y, 9.5);
      const money = formatMoney(e.totalCents);
      put(money, 612 - 54 - reg.widthOfTextAtSize(money, 9.5), y, 9.5);
      y += 13;
    }
    for (const { e } of rows) {
      const one = await PDFDocument.load(await pdfFor(e, { mail: true }));
      for (const p of await out.copyPages(one, one.getPageIndices())) out.addPage(p);
    }
    return sendPdf(reply, await out.save(), "estimates-to-mail.pdf");
  });

  /** After printing: these went in the post today (or on the given date), and leave the To mail pile. */
  app.post("/mark-mailed", async (req) => {
    const { ids, mailedOn } = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(200), mailedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), req.body);
    const at = mailedOn ? new Date(`${mailedOn}T12:00:00Z`) : new Date();
    const done = await db.update(estimates).set({ needsMailing: false, mailedAt: at, updatedAt: new Date() })
      .where(and(eq(estimates.companyId, req.user.companyId), inArray(estimates.id, ids))).returning({ id: estimates.id });
    return { marked: done.length };
  });

  /** Emails it (with the PDF and a link to accept online). Sending again resends the same link. */
  /**
   * Sends it by email (the PDF and the link), by text (the link and each service's price per application), or
   * both. Everything is checked before anything goes, so a half-sent estimate is rare; a text the texting service
   * refuses is reported back.
   */
  app.post<{ Params: { id: string } }>("/:id/send", async (req) => {
    const body = parse(sendEstimateSchema, req.body ?? {});
    const e = await find(req.user.companyId, req.params.id);
    return sendEstimateBy(e, body, req.user.sub);
  });

  /**
   * The customer's link, to paste into a message of your own (Homeworks' "Copy Link"). A draft counts as sent once
   * its link is copied.
   */
  app.post<{ Params: { id: string } }>("/:id/link", async (req) => {
    const e = await find(req.user.companyId, req.params.id);
    const [u] = await db.update(estimates).set({
      token: e.token ?? randomToken(24), ...(e.status === "draft" ? { status: "sent", sentAt: new Date(), sentVia: ["link"] } : {}), updatedAt: new Date(),
    }).where(eq(estimates.id, e.id)).returning();
    return { link: `${WEB_URL}/estimate/${u.token}`, markedSent: e.status === "draft" };
  });

  /**
   * Starts an accepted estimate with a package: the property goes on the package at the quoted prices, and each
   * add-on the customer took becomes a one-time work order on the waiting list.
   */
  app.post<{ Params: { id: string } }>("/:id/start", async (req) => {
    const e = await find(req.user.companyId, req.params.id);
    const r = await startFromEstimate(req.user.companyId, e.id, req.user.sub);
    return { ...(await estimateView(await find(req.user.companyId, e.id), { office: true })), started: r, startedText: startedText(r) };
  });

  /**
   * An instant estimate from the website (the customer shaded their lawn): the office's check. What it shows, a copy of
   * the shading to correct in Property Measure (Re-measure), and Verify (with their shading, or with the office's own
   * measurement), which releases the work.
   */
  app.get<{ Params: { id: string } }>("/:id/measurement-check", async (req) => measurementCheck(req.user.companyId, req.params.id));
  app.post<{ Params: { id: string } }>("/:id/remeasure", async (req) => remeasure(req.user.companyId, req.params.id, req.user.sub));
  app.post<{ Params: { id: string } }>("/:id/verify", async (req) => {
    const { use } = parse(z.object({ use: z.enum(["shading", "office"]) }), req.body ?? {});
    return verifyMeasurement(req.user.companyId, req.params.id, req.user.sub, use);
  });

  /** The office records the customer's answer (taken by phone or in person). */
  app.post<{ Params: { id: string } }>("/:id/respond", async (req) => {
    const r = parse(estimateResponseSchema, req.body);
    const e = await find(req.user.companyId, req.params.id);
    if (e.visitId || e.invoiceId) throw new HttpError(400, "It's already been made into a work order or invoice");
    const u = await recordResponse(e, r, { employeeId: req.user.sub });
    return { ...(await estimateView(await find(req.user.companyId, u.id), { office: true })), becameCustomer: u.becameCustomer };
  });

  /**
   * Accepted by phone and a deposit applies: a prepay link for it (emailed), like a prepayment the
   * office asks for. Paying it doesn't change the estimate.
   */
  app.post<{ Params: { id: string } }>("/:id/deposit-link", async (req) => {
    const { emailTo } = parse(z.object({ emailTo: z.string().trim().toLowerCase().email().max(254).optional().or(z.literal("").transform(() => undefined)) }), req.body ?? {});
    const { companyId, sub } = req.user;
    const e = await find(companyId, req.params.id);
    if (e.status !== "accepted") throw new HttpError(400, "Record the customer's acceptance first (or send the estimate, and they pay it as they accept)");
    if (!(await stripeConfig(companyId))) throw new HttpError(400, "Online payments aren't set up (Settings → Integrations → Stripe). Take the deposit as a check or cash prepayment instead");
    const need = await depositNeeded(e, e.chosenLineIds ?? []);
    if (need.paid) throw new HttpError(400, "The deposit is already paid");
    if (need.cents <= 0) throw new HttpError(400, "No deposit applies to this estimate");
    const [cust] = await db.select().from(customers).where(eq(customers.id, e.customerId));
    const to = emailTo ?? cust.email;
    if (!to) throw new HttpError(400, "This customer has no email address. Add one, or take the deposit as a check or cash prepayment");
    const pp = await startDepositLink(e, need.cents, sub, PREPAY_LINK_DAYS);
    await sendPrepayLink(companyId, pp, to, sub);
    return { ok: true, emailedTo: to, prepaymentId: pp.id };
  });

  /** Undoes an answer recorded by mistake: back to pending (or draft if it was never sent). */
  app.post<{ Params: { id: string } }>("/:id/reopen", async (req) => {
    const e = await find(req.user.companyId, req.params.id);
    if (e.visitId || e.invoiceId) throw new HttpError(400, "It's already been made into a work order or invoice");
    const lines = await db.select().from(estimateLines).where(eq(estimateLines.estimateId, e.id));
    await db.update(estimates).set({ status: e.sentAt ? "sent" : "draft", respondedAt: null, responseName: null, responseComment: null, respondedBy: null, respondedById: null, chosenLineIds: null, updatedAt: new Date() })
      .where(eq(estimates.id, e.id));
    await updateTotals(db, e.id, lines, estimateDiscountOf(e), null);
    return estimateView(await find(req.user.companyId, e.id), { office: true });
  });

  /** An accepted estimate becomes a draft invoice (the lines the customer chose; multi-visit lines with the visits as the quantity). */
  app.post<{ Params: { id: string } }>("/:id/invoice", async (req) => {
    const { companyId, sub } = req.user;
    const e = await find(companyId, req.params.id);
    if (e.status !== "accepted") throw new HttpError(400, "Only an accepted estimate can be invoiced");
    if (e.invoiceId) throw new HttpError(400, "It's already been invoiced");
    const lines = (await db.select().from(estimateLines).where(eq(estimateLines.estimateId, e.id)).orderBy(asc(estimateLines.sortOrder))).filter((l) => lineIncluded(l, chosenSet(e)));
    if (!lines.length) throw new HttpError(400, "No lines were accepted");
    const settings = await billingSettings(companyId);
    const today = await companyToday(companyId);
    const inv = await db.transaction(async (tx) => {
      const invLines = lines.map((l, i) => {
        const quantity = Math.round(l.quantity * l.visits * 100) / 100;
        return { serviceTypeId: l.serviceTypeId, description: l.description, quantity, unitPriceCents: l.unitPriceCents, incomeAccountCode: l.incomeAccountCode, taxRate: l.taxRate, lawnArea: l.lawnArea, lawnAreaSqFt: l.lawnAreaSqFt, amountCents: Math.round(quantity * l.unitPriceCents), sortOrder: i };
      });
      const t = estimateTotals(lines.map((l) => ({ ...l, optional: false })), estimateDiscountOf(e));
      const asPercent = e.discountPercent > 0 && !t.bundleCents;
      const [row] = await tx.insert(invoices).values({
        companyId, customerId: e.customerId, propertyId: e.propertyId, issueDate: today, dueDate: addDays(today, (await db.select({ t: customers.termsDays }).from(customers).where(eq(customers.id, e.customerId)))[0]?.t ?? settings.termsDays), poNumber: e.poNumber,
        notes: e.customerNotes ? e.customerNotes.slice(0, 2000) : null, discountKind: asPercent ? "percent" : t.discountCents > 0 ? "amount" : "none", discountValue: asPercent ? e.discountPercent : t.discountCents,
        subtotalCents: t.subtotalCents, discountCents: t.discountCents, taxCents: t.taxCents, totalCents: t.totalCents, createdById: sub,
      }).returning();
      await tx.insert(invoiceLines).values(invLines.map((l) => ({ ...l, invoiceId: row.id })));
      await tx.update(estimates).set({ invoiceId: row.id, updatedAt: new Date() }).where(eq(estimates.id, e.id));
      return row;
    });
    return { invoiceId: inv.id };
  });
};

/** The customer's link (/estimate/<token>): see it, choose options, accept, decline or ask for changes. No sign-in. */
export const publicEstimateRoutes: FastifyPluginAsync = async (app) => {
  const limited = { config: { rateLimit: { max: 60, timeWindow: "15 minutes" } } };
  const byToken = async (token: string) => {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new HttpError(404, "This link isn't right. Check the link in your email");
    const [e] = await db.select().from(estimates).where(eq(estimates.token, token));
    if (!e || e.status === "draft") throw new HttpError(404, "This link isn't right. Check the link in your email");
    return e;
  };
  const company = async (companyId: string) => {
    const [c] = await db.select().from(companies).where(eq(companies.id, companyId));
    return { id: c.id, name: c.name, phone: c.phone, email: c.email, website: c.website, hasLogo: !!c.logoKey, isTest: !!c.testOfCompanyId, canText: !!c.texting };
  };
  /** Whether the customer should put a card on file before service starts (see estimateCardStep). */
  const cardStep = (e: Estimate, requireCard: boolean, payments: boolean) => estimateCardStep(e, { requireCard, payments });
  /** The automatic payments box beside the card step: where it starts (on for new customers), and the words they agree to. */
  const autopayStep = async (e: Estimate) => {
    const [cust] = await db.select({ autopay: customers.autopay, pref: customers.preferredPayment }).from(customers).where(eq(customers.id, e.customerId));
    return { on: !!cust?.autopay && isAutopayPreference(cust.pref), wording: await autopayAgreement(e.companyId) };
  };
  /** The customer's view of it, in its layout for how they opened it (?v=t: from a text). */
  const out = async (e: Estimate, via: "email" | "text" = "email") => {
    const view = await estimateView(e, { office: false });
    const settings = await billingSettings(e.companyId);
    const s = await stripeConfig(e.companyId);
    return {
      design: shownDesign(await designFor(e, via), await estimateVars(e)),
      company: await company(e.companyId), taxName: settings.taxName, estimate: view, canRespond: (e.status === "sent" || e.status === "changes") && !view.expired,
      payments: s ? { enabled: true, publishableKey: s.publishableKey, testMode: s.mode === "test" } : { enabled: false as const },
      card: { ...(await cardStep(e, !!settings.requireCardOnFile, !!s)), autopay: s ? await autopayStep(e) : null },
      // The website's instant estimate: priced from their own shading, and a copy by email if they'd like one.
      instant: e.customerMeasured ? {
        verified: !!e.verifiedAt,
        canEmail: !!emailTransport() && !!view.customer.email && (e.status === "sent" || e.status === "changes"),
        emailed: (e.sentVia ?? []).includes("email"),
      } : null,
    };
  };

  /** Puts a card (or bank account) on file from the estimate's page, after accepting: service can start once one's there. */
  app.post<{ Params: { token: string } }>("/:token/card/setup", limited, async (req) => {
    const e = await byToken(req.params.token);
    if (e.status !== "accepted" && e.status !== "sent" && e.status !== "changes") throw new HttpError(400, "This estimate isn't open any more");
    // Where it was saved, for the office's notice.
    return startSetup(e.companyId, e.customerId, "customer", { crewdeskVia: "estimate", crewdeskEstimateNumber: String(e.number) });
  });
  app.post<{ Params: { token: string } }>("/:token/card/finish", limited, async (req) => {
    const e = await byToken(req.params.token);
    const { setupIntentId, autopay } = parse(z.object({ setupIntentId: z.string().regex(/^seti_[A-Za-z0-9]+$/), autopay: z.boolean().optional() }), req.body);
    const done = await finishSetup(e.companyId, setupIntentId, e.customerId);
    // A property that needs a card of its own (its invoices go to someone else, or its own card stopped working)
    // gets this one: it was added for the work on this estimate.
    if (done.method && e.propertyId && (await cardOnFileCheck(e.companyId, [{ customerId: e.customerId, propertyId: e.propertyId }]))(e.customerId, e.propertyId)) {
      await db.update(properties).set({ paymentMethodId: done.method.id, updatedAt: new Date() }).where(and(eq(properties.id, e.propertyId), eq(properties.companyId, e.companyId)));
    }
    // The box beside Save: automatic payments on or off, as they left it, with their device on record.
    if (done.method && typeof autopay === "boolean") await setAutopay(e.companyId, e.customerId, autopay, { source: "estimate", ...deviceOf(req) });
    return out(e, viaOf(req));
  });

  /**
   * The website's instant estimate: "Email me this estimate", to the email they gave (the office's estimate email,
   * with the PDF and this link). Once is enough: a second ask within ten minutes sends nothing more.
   */
  app.post<{ Params: { token: string } }>("/:token/email-me", limited, async (req) => {
    const e = await byToken(req.params.token);
    if (!e.customerMeasured) throw new HttpError(400, "This estimate can't be emailed from here");
    if (e.status !== "sent" && e.status !== "changes") throw new HttpError(400, "This estimate isn't open any more");
    const recently = (e.sentVia ?? []).includes("email") && !!e.sentAt && Date.now() - e.sentAt.getTime() < 10 * 60 * 1000;
    if (!recently) await sendEstimateBy(e, parse(sendEstimateSchema, { via: ["email"] }), null);
    return out(await byToken(req.params.token), viaOf(req));
  });

  app.get<{ Params: { token: string } }>("/:token", limited, async (req) => {
    const e = await byToken(req.params.token);
    if (!e.viewedAt) await db.update(estimates).set({ viewedAt: new Date() }).where(eq(estimates.id, e.id));
    return out(e, viaOf(req));
  });

  app.get<{ Params: { token: string } }>("/:token/pdf", limited, async (req, reply) => {
    const e = await byToken(req.params.token);
    return sendPdf(reply, await pdfFor(e), `Estimate-${e.number}.pdf`);
  });

  app.post<{ Params: { token: string } }>("/:token/respond", limited, async (req) => {
    const r = parse(estimateResponseSchema, req.body);
    const e = await byToken(req.params.token);
    if (e.status === "accepted" || e.status === "declined") throw new HttpError(400, `This estimate was already ${e.status}. Questions? Call or email us`);
    if (e.validUntil && e.validUntil < (await companyToday(e.companyId))) throw new HttpError(400, "This estimate has expired. Call or email us for an updated one");
    if (r.action === "accept" && !r.name) throw new HttpError(400, "Type your name to accept");
    // A prepay offer renews their service: no declining or changes online (they call or email the office).
    if (e.prepayOfferId && r.action !== "accept") throw new HttpError(400, "To make changes or cancel, please call or email us");
    let depositDue = 0;
    if (r.action === "accept") {
      const need = await depositNeeded(e, r.selectedLineIds);
      if (need.cents > 0 && (await stripeConfig(e.companyId))) throw new HttpError(400, `A ${formatMoney(need.cents)} deposit is needed to accept. Pay it below`);
      depositDue = need.cents;
    }
    const u = await recordResponse(e, r, { customer: true, ...deviceOf(req) }, { depositDue });
    return out((await db.select().from(estimates).where(eq(estimates.id, u.id)))[0], viaOf(req));
  });

  /** Accept and pay the deposit: starts the card or bank payment (paying it accepts the estimate). */
  app.post<{ Params: { token: string } }>("/:token/deposit", limited, async (req) => {
    const r = parse(estimateResponseSchema, { ...(req.body as object), action: "accept" });
    const e = await byToken(req.params.token);
    if (e.status === "accepted" || e.status === "declined") throw new HttpError(400, `This estimate was already ${e.status}. Questions? Call or email us`);
    if (e.validUntil && e.validUntil < (await companyToday(e.companyId))) throw new HttpError(400, "This estimate has expired. Call or email us for an updated one");
    if (!r.name) throw new HttpError(400, "Type your name to accept");
    const started = await startDeposit(e, { selectedLineIds: r.selectedLineIds, name: r.name, comment: r.comment ?? null, ...deviceOf(req) });
    if ("accepted" in started) return { accepted: true, ...(await out((await db.select().from(estimates).where(eq(estimates.id, e.id)))[0], viaOf(req))) };
    return { ...started.payment, prepaymentId: started.prepaymentId };
  });

  /**
   * Accept on a prepay offer: pay the season now, less the prepay discount (on the add-ons they chose too). Paying it
   * accepts the estimate and tags them; confirmed like a deposit (below).
   */
  app.post<{ Params: { token: string } }>("/:token/prepay", limited, async (req) => {
    const r = parse(estimateResponseSchema, { ...(req.body as object), action: "accept" });
    const e = await byToken(req.params.token);
    if (e.status === "accepted" || e.status === "declined") throw new HttpError(400, `This estimate was already ${e.status}. Questions? Call or email us`);
    if (e.validUntil && e.validUntil < (await companyToday(e.companyId))) throw new HttpError(400, "This offer has ended. Call or email us");
    if (!r.name) throw new HttpError(400, "Type your name to accept");
    const started = await startPrepay(e, { selectedLineIds: r.selectedLineIds, name: r.name, comment: r.comment ?? null, ...deviceOf(req) });
    return { ...started.payment, prepaymentId: started.prepaymentId };
  });

  /** After paying: how it went (the webhook records it too). */
  app.post<{ Params: { token: string } }>("/:token/deposit/confirm", limited, async (req) => {
    const { paymentIntentId } = parse(z.object({ paymentIntentId: z.string().regex(/^pi_[A-Za-z0-9]+$/) }), req.body);
    const e = await byToken(req.params.token);
    const result = await recordPaymentIntent(e.companyId, paymentIntentId) as { status?: string; prepaymentId?: string };
    if (result.prepaymentId) await acceptAfterDeposit(result.prepaymentId);
    return { status: result.status ?? "unknown", ...(await out((await db.select().from(estimates).where(eq(estimates.id, e.id)))[0], viaOf(req))) };
  });
};

export default routes;
