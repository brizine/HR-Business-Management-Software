import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  asTreatedArea,
  customerName, estimateLineAmount, estimateTotals, formatAddress, lineTaxRate, packageToLines, prepayDiscountCents, prepaySavingsText, seriesDates, splitIncome, taxRateFor, wholePackages,
  PREPAY_OFFER_TEMPLATE_KEYS, type PrepayOfferInput,
} from "@crewdesk/shared";
import { db } from "../db";
import {
  companies, crmTags, customers, estimateLines, estimateTemplates, estimates, packageLines, packages, prepayOffers, prepayments, properties, propertyAssignments,
  propertyPackageRounds, propertyPackages, serviceTypes, templates, visitSeries,
} from "../db/schema";
import { HttpError, notFound } from "./errors";
import { checkLayouts } from "./estimateLayouts";
import { ensureSystemTemplates } from "./templates";
import { billingSettings } from "./invoices";
import { companyToday } from "./payRates";
import { recordTagChanges, type Tx } from "./crm";
import { nextPrepaymentNumber } from "./prepayments";
import { startPrepaymentPayment, stripeConfig } from "./stripe";
import { textNumberFor, textingConfig } from "./texting";
import { emailTransport } from "./channels";

/**
 * Prepay offers (see packages/shared/src/estimates.ts): next season's program, priced for each property from an
 * estimate template, sent to many customers at once; Accept prepays with the discount (and tags them), Pay As We Go
 * accepts at full price.
 */
type Offer = typeof prepayOffers.$inferSelect;
type Estimate = typeof estimates.$inferSelect;

export async function findOffer(companyId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound("Prepay offer");
  const [o] = await db.select().from(prepayOffers).where(and(eq(prepayOffers.id, id), eq(prepayOffers.companyId, companyId)));
  if (!o) notFound("Prepay offer");
  return o;
}

export async function checkOffer(companyId: string, b: PrepayOfferInput) {
  const [t] = await db.select({ id: estimateTemplates.id }).from(estimateTemplates).where(and(eq(estimateTemplates.id, b.templateId), eq(estimateTemplates.companyId, companyId)));
  if (!t) throw new HttpError(400, "That estimate template doesn't exist");
  await checkLayouts(companyId, b.layoutId, b.textLayoutId);
  for (const [id, channel] of [[b.emailTemplateId, "email"], [b.textTemplateId, "text"]] as const) {
    if (!id) continue;
    const [tpl] = await db.select({ channel: templates.channel }).from(templates).where(and(eq(templates.id, id), eq(templates.companyId, companyId)));
    if (!tpl || tpl.channel !== channel) throw new HttpError(400, channel === "email" ? "Pick one of your email templates" : "Pick one of your text templates");
  }
}

/**
 * Each property's estimate for the offer. The top section is what the property is on now: each package it's on
 * (unless set to Do not renew) becomes next season's version of it (the package's Renews into), at the prices the
 * property pays now. A property on nothing gets the template's package, priced for its lawn. The template's add-ons
 * follow (services, and packages ticked whole), leaving off anything it already has: a service in the top section or
 * on a recurring work order that carries on into the season, or a package it's on.
 *
 * `missing` names any line that couldn't be priced (no lawn size); `problem` is anything else in the way.
 */
async function offerLines(companyId: string, o: Pick<Offer, "seasonYear">, t: typeof estimateTemplates.$inferSelect, property: typeof properties.$inferSelect, customer: typeof customers.$inferSelect) {
  const seasonStart = `${o.seasonYear}-01-01`, seasonEnd = `${o.seasonYear}-12-31`;
  // What it's on: running now, or last season's waiting on a call to renew (renewing the package moved its dates on).
  const current = await db.select().from(propertyPackages).where(and(eq(propertyPackages.propertyId, property.id), or(eq(propertyPackages.status, "active"), eq(propertyPackages.callToRenew, true))));
  const renewing = current.filter((pp) => pp.renewal !== "none" && pp.packageId);
  const srcIds = renewing.map((pp) => pp.packageId!);
  const srcRows = srcIds.length ? await db.select().from(packages).where(and(eq(packages.companyId, companyId), inArray(packages.id, srcIds))) : [];
  const pkgIds = [...new Set([...srcIds, ...srcRows.map((p) => p.renewsIntoId), t.packageId, ...t.lines.map((l) => l.packageId)].filter((x): x is string => !!x))];
  const pkgs = pkgIds.length ? await db.select().from(packages).where(and(eq(packages.companyId, companyId), inArray(packages.id, pkgIds))) : [];
  const rounds = pkgIds.length ? await db.select().from(packageLines).where(inArray(packageLines.packageId, pkgIds)).orderBy(asc(packageLines.sortOrder)) : [];
  const roundsOf = (id: string) => rounds.filter((r) => r.packageId === id);
  const ids = [...new Set([...rounds.map((r) => r.serviceTypeId), ...t.lines.map((l) => l.serviceTypeId)].filter((x): x is string => !!x))];
  const services = ids.length ? await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, ids))) : [];
  const rate = taxRateFor({ settings: await billingSettings(companyId), customer, property });
  const sizes = { lawnSqFt: property.lawnSqFt, frontSqFt: property.frontSqFt, backSqFt: property.backSqFt, otherSqFt: property.otherSqFt, custom: property.custom };
  const svc = (id: string | null) => services.find((s) => s.id === id);
  type Extra = { visits: number; optional: boolean; selected: boolean; recommended: boolean; packageId: string | null; packageRoundId: string | null };
  const line = (l: { serviceTypeId: string | null; description: string; quantity: number; unitPriceCents: number | null; budgetedHours: number | null; lawnArea: string }, extra: Extra) => {
    const s = svc(l.serviceTypeId);
    const row = {
      serviceTypeId: l.serviceTypeId, propertyId: null, description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents ?? 0, visits: extra.visits,
      taxRate: lineTaxRate(s?.taxable, rate), incomeAccountCode: s?.incomeAccountCode ?? "4000", lawnArea: l.lawnArea, lawnAreaSqFt: null, treatedArea: asTreatedArea(s?.treatedArea), costCents: null, costAuto: !!l.serviceTypeId,
      budgetedHours: l.budgetedHours, optional: extra.optional, selected: extra.optional ? extra.selected : true, recommended: extra.recommended,
      packageId: extra.packageId, packageRoundId: extra.packageRoundId,
    };
    return { ...row, amountCents: estimateLineAmount(row) };
  };
  /** A package's rounds priced for the lawn (or at a round's set price). */
  const lawnPriced = (rs: typeof rounds) => packageToLines(rs.map((r) => ({ serviceTypeId: r.serviceTypeId, description: r.description, quantity: r.quantity, budgetedHours: r.budgetedHours, unitPriceCents: r.unitPriceCents })), services as never, sizes);
  const missing: string[] = [];
  const top: ReturnType<typeof line>[] = [];
  const program: string[] = [];
  let problem: string | null = null;

  // What the property is on now, as next season's packages at the prices it pays now.
  if (renewing.length) {
    const settings = await db.select().from(propertyPackageRounds).where(inArray(propertyPackageRounds.propertyPackageId, renewing.map((pp) => pp.id)));
    const quoted = new Set<string>();
    for (const pp of renewing) {
      const src = pkgs.find((p) => p.id === pp.packageId);
      if (!src) continue;
      const target = src.renewsIntoId ? pkgs.find((p) => p.id === src.renewsIntoId) : src;
      const tr = target ? roundsOf(target.id) : [];
      if (!target || !target.active) { problem ??= `${src.name}'s next-season package is inactive`; continue; }
      // Renewing into itself: the same rounds next season, whether or not it's been renewed yet (accepting before it's
      // renewed puts next season's on, a year on). Another package must have rounds in the season.
      if (!tr.length) { problem ??= `${target.name} has no rounds`; continue; }
      if (target.id !== src.id && tr.every((r) => (r.endDate ?? r.startDate ?? "") < seasonStart)) { problem ??= `${target.name} (what ${src.name} renews into) has no ${o.seasonYear} dates`; continue; }
      if (quoted.has(target.id)) continue;
      quoted.add(target.id);
      const mine = settings.filter((s) => s.propertyPackageId === pp.id);
      const srcRounds = roundsOf(src.id);
      const used = new Set<string>();
      // Round by round: the same round (same package), else the one in the same place with the same service, else any with that service.
      const settingFor = (r: (typeof tr)[number], i: number) => {
        let from = target.id === src.id ? srcRounds.find((x) => x.id === r.id) : srcRounds[i]?.serviceTypeId === r.serviceTypeId && !used.has(srcRounds[i].id) ? srcRounds[i] : undefined;
        from ??= srcRounds.find((x) => x.serviceTypeId === r.serviceTypeId && !used.has(x.id));
        if (!from) return null;
        used.add(from.id);
        return mine.find((m) => m.roundId === from!.id) ?? null;
      };
      const priced = lawnPriced(tr);
      tr.forEach((r, i) => {
        const s = settingFor(r, i);
        if (s && !s.included) return;
        const price = s?.unitPriceCents ?? priced[i].unitPriceCents;
        if (price == null) missing.push(r.description);
        top.push(line({ ...priced[i], quantity: s?.quantity ?? priced[i].quantity, unitPriceCents: price }, { visits: 1, optional: false, selected: true, recommended: false, packageId: target.id, packageRoundId: r.id }));
      });
      program.push(target.id === src.id ? target.name : `${target.name} (renewing ${src.name})`);
    }
  } else if (current.length) {
    problem = "Set to Do not renew";
  } else if (t.packageId) {
    // On nothing yet: the template's package, priced for the lawn.
    const main = pkgs.find((p) => p.id === t.packageId);
    const tr = roundsOf(t.packageId);
    lawnPriced(tr).forEach((l, i) => {
      if (l.unitPriceCents == null) missing.push(l.description);
      top.push(line(l, { visits: 1, optional: false, selected: true, recommended: false, packageId: t.packageId, packageRoundId: tr[i].id }));
    });
    if (main) program.push(main.name);
  }

  // What it already has: the top section's services and packages, its packages now, and recurring work orders that carry on into the season.
  const haveServices = new Set(top.map((l) => l.serviceTypeId).filter((x): x is string => !!x));
  const series = await db.select().from(visitSeries).where(and(eq(visitSeries.companyId, companyId), eq(visitSeries.customerId, customer.id), isNull(visitSeries.stoppedAt), isNull(visitSeries.pausedAt)));
  for (const s of series) {
    if (s.template.fields.propertyId !== property.id) continue;
    if (!seriesDates(s.startDate, s.rule, s.offMonths, { after: `${o.seasonYear - 1}-12-31`, through: seasonEnd, max: 1 }).length) continue;
    for (const l of s.template.lines) if (l.serviceTypeId) haveServices.add(l.serviceTypeId);
  }
  const havePackages = new Set([...top.map((l) => l.packageId), ...current.map((pp) => pp.packageId), ...srcRows.map((p) => p.renewsIntoId)].filter((x): x is string => !!x));
  const leftOff: string[] = [];
  const addOns: ReturnType<typeof line>[] = [];
  for (const tl of t.lines) {
    if (tl.packageId) {
      const p = pkgs.find((x) => x.id === tl.packageId);
      const rs = p ? roundsOf(p.id) : [];
      if (!p || !rs.length) continue;
      if (havePackages.has(p.id) || rs.every((r) => !!r.serviceTypeId && haveServices.has(r.serviceTypeId))) { leftOff.push(p.name); continue; }
      lawnPriced(rs).forEach((l, i) => {
        if (l.unitPriceCents == null) missing.push(l.description);
        addOns.push(line(l, { visits: 1, optional: tl.optional, selected: tl.selected, recommended: tl.recommended, packageId: p.id, packageRoundId: rs[i].id }));
      });
      continue;
    }
    if (tl.serviceTypeId && haveServices.has(tl.serviceTypeId)) { leftOff.push(tl.description); continue; }
    const [l] = packageToLines([{ serviceTypeId: tl.serviceTypeId, description: tl.description, quantity: tl.quantity, unitPriceCents: tl.unitPriceCents }], services as never, sizes);
    if (l.unitPriceCents == null) missing.push(l.description);
    addOns.push(line(l, { visits: tl.visits, optional: tl.optional, selected: tl.selected, recommended: tl.recommended, packageId: null, packageRoundId: null }));
  }
  return { lines: [...top, ...addOns], missing, problem, program, leftOff };
}

/**
 * Who'd get it: each property of the customers with any of the tags (where they're the bill-to), and each property
 * on the package; with its price and anything in the way (no lawn size, nowhere to send it, already sent).
 */
export async function previewRecipients(companyId: string, o: Offer, f: { tagIds: string[]; packageId?: string | null }) {
  const [co] = await db.select({ testOf: companies.testOfCompanyId }).from(companies).where(eq(companies.id, companyId));
  const where = [eq(propertyAssignments.companyId, companyId), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate), eq(properties.status, "active"), ne(customers.status, "cancelled")];
  // Anyone with one of the tags, or on the package.
  const either = [
    ...(f.tagIds.length ? [sql`${customers.tagIds} && ${sql.raw(`ARRAY[${f.tagIds.map((t) => `'${t.replace(/[^0-9a-f-]/gi, "")}'`).join(",")}]::uuid[]`)}`] : []),
    ...(f.packageId ? [sql`exists (select 1 from property_packages pp where pp.property_id = ${properties.id} and pp.package_id = ${f.packageId} and pp.status <> 'cancelled')`] : []),
  ];
  if (!either.length) return [];
  where.push(or(...either)!);
  const rows = await db.select({ c: customers, p: properties }).from(propertyAssignments)
    .innerJoin(customers, eq(customers.id, propertyAssignments.customerId)).innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
    .where(and(...where)).orderBy(asc(customers.lastName), asc(customers.firstName)).limit(2000);
  const [t] = o.templateId ? await db.select().from(estimateTemplates).where(eq(estimateTemplates.id, o.templateId)) : [];
  if (!t) throw new HttpError(400, "The offer's estimate template was deleted. Pick another");
  const already = new Set((await db.select({ p: estimates.propertyId }).from(estimates).where(eq(estimates.prepayOfferId, o.id))).map((r) => r.p));
  const texting = !!(await textingConfig(companyId));
  const out = [];
  for (const { c, p } of rows) {
    if (c.sample && !co?.testOf) continue;
    const r = await offerLines(companyId, o, t, p, c);
    const tt = estimateTotals(r.lines.filter((l) => !l.optional || l.selected), 0);
    const canEmail = o.via.includes("email") && !!c.email && !c.emailOptOutAt;
    const canText = o.via.includes("text") && texting && !c.textOptOutAt && !!textNumberFor(c);
    // These can't go (they're skipped if picked); nowhere to send it can, and waits under Couldn't Send.
    const blocked = already.has(p.id) ? "Already sent this offer" : r.problem ?? (r.missing.length ? `No lawn size to price ${r.missing[0]}` : null);
    out.push({
      customerId: c.id, customer: customerName(c), propertyId: p.id, address: formatAddress(p), lawnSqFt: p.lawnSqFt, totalCents: tt.totalCents,
      prepayCents: tt.totalCents - prepayDiscountCents(o.discountKind, o.discountValue, tt.subtotalCents - tt.discountCents), via: [...(canEmail ? ["email"] : []), ...(canText ? ["text"] : [])],
      program: r.program, leftOff: r.leftOff, blocked: !!blocked,
      problem: blocked ?? (!canEmail && !canText ? (o.via.includes("email") && c.email && c.emailOptOutAt ? `Unsubscribed from email${o.via.includes("text") ? ", and no text to send it by" : ""}` : `No ${o.via.join(" or ")} to send it by`) : null),
    });
  }
  return out;
}

/** Makes each recipient's estimate (priced for their lawn, good until the deadline, no deposit rule), then sends them in the background. */
export async function createOfferEstimates(companyId: string, o: Offer, picks: { customerId: string; propertyId: string }[], by: string) {
  const [t] = o.templateId ? await db.select().from(estimateTemplates).where(eq(estimateTemplates.id, o.templateId)) : [];
  if (!t) throw new HttpError(400, "The offer's estimate template was deleted. Pick another");
  const today = await companyToday(companyId);
  if (o.deadline < today) throw new HttpError(400, "The offer's deadline has passed. Pick a later one");
  const { nextEstimateNumber } = await import("../routes/estimates");
  const { updateTotals } = await import("./estimateResponses");
  const made: string[] = [], skipped: string[] = [];
  for (const pick of picks) {
    const [row] = await db.select({ c: customers, p: properties }).from(propertyAssignments)
      .innerJoin(customers, eq(customers.id, propertyAssignments.customerId)).innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
      .where(and(eq(propertyAssignments.companyId, companyId), eq(propertyAssignments.customerId, pick.customerId), eq(propertyAssignments.propertyId, pick.propertyId), isNull(propertyAssignments.endDate)));
    if (!row) { skipped.push(pick.propertyId); continue; }
    const [dup] = await db.select({ id: estimates.id }).from(estimates).where(and(eq(estimates.prepayOfferId, o.id), eq(estimates.propertyId, pick.propertyId)));
    if (dup) { skipped.push(pick.propertyId); continue; }
    const { lines, missing, problem } = await offerLines(companyId, o, t, row.p, row.c);
    if (missing.length || problem || !lines.length) { skipped.push(pick.propertyId); continue; }
    await db.transaction(async (tx) => {
      const [e] = await tx.insert(estimates).values({
        companyId, number: await nextEstimateNumber(tx, companyId), customerId: row.c.id, propertyId: row.p.id, title: t.title ?? o.name, issueDate: today, validUntil: o.deadline,
        discountPercent: 0, terms: t.terms, customerNotes: t.customerNotes, createdById: by, depositMode: "none",
        prepayOfferId: o.id, prepayDiscountKind: o.discountKind, prepayDiscountValue: o.discountValue,
        // The offer's layouts, else the template's (else the company's default).
        layoutId: o.layoutId ?? t.layoutId, textLayoutId: o.textLayoutId ?? t.textLayoutId,
      }).returning();
      const saved = await tx.insert(estimateLines).values(lines.map((l, i) => ({ ...l, estimateId: e.id, sortOrder: i }))).returning();
      await updateTotals(tx, e.id, saved, 0, null);
      made.push(e.id);
    });
  }
  await db.update(prepayOffers).set({ sendingAt: new Date(), sentDoneAt: null, updatedAt: new Date() }).where(eq(prepayOffers.id, o.id));
  // Sent one by one in the background; the offer's page shows how it's going.
  setImmediate(() => { sendOfferEstimates(o.id, by).catch((err) => console.error("sending the prepay offer failed", err)); });
  return { made: made.length, skipped: skipped.length };
}

/** Tries again to send the ones that didn't go (no email or phone then, or sending failed), in the background. */
export async function resendOffer(companyId: string, o: Offer, by: string) {
  if (o.deadline < (await companyToday(companyId))) throw new HttpError(400, "The offer's deadline has passed. Pick a later one");
  await db.update(prepayOffers).set({ sendingAt: new Date(), sentDoneAt: null, updatedAt: new Date() }).where(eq(prepayOffers.id, o.id));
  setImmediate(() => { sendOfferEstimates(o.id, by).catch((err) => console.error("sending the prepay offer failed", err)); });
}

/**
 * The email and text an offer goes out with: the templates it picked (the offer form always picks them, Crewdesk's
 * prepay offer ones unless others are chosen). An offer with none picked (made before templates) uses its own words.
 */
async function offerWording(o: Offer) {
  await ensureSystemTemplates(o.companyId);
  const pick = async (id: string | null, key: string) => {
    const [t] = id ? await db.select().from(templates).where(and(eq(templates.id, id), eq(templates.companyId, o.companyId)))
      : await db.select().from(templates).where(and(eq(templates.companyId, o.companyId), eq(templates.systemKey, key)));
    return t ?? null;
  };
  const own = !o.emailTemplateId && !o.textTemplateId;
  const email = own ? null : await pick(o.emailTemplateId, PREPAY_OFFER_TEMPLATE_KEYS.email);
  const text = own ? null : await pick(o.textTemplateId, PREPAY_OFFER_TEMPLATE_KEYS.text);
  return {
    email: email ? { id: email.id, subject: email.subject ?? o.emailSubject, body: email.body } : { id: null, subject: o.emailSubject, body: plainToHtml(o.emailBody) },
    text: { body: text?.body ?? o.textBody },
  };
}
const plainToHtml = (t: string) => t.split(/\n{2,}/).map((p) => `<p>${p.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!).replace(/\n/g, "<br>")}</p>`).join("\n");

/** Sends the offer's estimates that haven't gone yet, each the ways it can go. */
export async function sendOfferEstimates(offerId: string, by: string | null) {
  const [o] = await db.select().from(prepayOffers).where(eq(prepayOffers.id, offerId));
  if (!o) return;
  const { sendEstimateBy } = await import("../routes/estimates");
  const texting = !!(await textingConfig(o.companyId));
  const wording = await offerWording(o);
  const waiting = await db.select({ e: estimates, c: customers }).from(estimates).innerJoin(customers, eq(customers.id, estimates.customerId))
    .where(and(eq(estimates.prepayOfferId, o.id), eq(estimates.status, "draft"))).orderBy(asc(estimates.number));
  // Each try replaces what went wrong last time for the ones it's trying again.
  const retrying = new Set(waiting.map((w) => w.e.id));
  const problems = o.problems.filter((p) => !retrying.has(p.estimateId));
  for (const { e, c } of waiting) {
    // An offer is the same message to many: by email, not to customers who unsubscribed from email.
    const via = o.via.filter((v) => (v === "email" ? !!c.email && !c.emailOptOutAt && !!emailTransport() : texting && !c.textOptOutAt && !!textNumberFor(c))) as ("email" | "text")[];
    if (!via.length) {
      const why = o.via.includes("email") && c.email && c.emailOptOutAt ? `Unsubscribed from email${o.via.includes("text") ? ", and no text to send it by" : ""}` : `No ${o.via.join(" or ")} to send it by`;
      problems.push({ estimateId: e.id, customer: customerName(c), error: why });
      continue;
    }
    try {
      // On the email service's bulk stream (Postmark's Broadcast stream), with the unsubscribe link.
      const r = await sendEstimateBy(e, { via }, by, wording, { bulk: true });
      if (r.textError) problems.push({ estimateId: e.id, customer: customerName(c), error: `Text: ${r.textError}` });
    } catch (err) {
      problems.push({ estimateId: e.id, customer: customerName(c), error: (err as Error).message });
    }
  }
  await db.update(prepayOffers).set({ problems: problems.slice(-200), sentDoneAt: new Date(), updatedAt: new Date() }).where(eq(prepayOffers.id, o.id));
}

/** What prepaying would come to for the lines they chose: the total, the discount, and what they pay. */
export async function prepayAmount(e: Estimate, chosenIds: string[]) {
  const lines = await db.select().from(estimateLines).where(eq(estimateLines.estimateId, e.id));
  const picked = wholePackages(lines, chosenIds);
  const ids = new Set(lines.filter((l) => l.optional).map((l) => l.id).filter((id) => picked.includes(id)));
  const t = estimateTotals(lines, e.discountPercent, ids);
  const discount = prepayDiscountCents(e.prepayDiscountKind, e.prepayDiscountValue, t.subtotalCents - t.discountCents);
  return { lines, chosen: [...ids], totalCents: t.totalCents, discountCents: discount, payCents: t.totalCents - discount };
}

/**
 * Accept on an offer: the customer pays the season now, less the discount (on the add-ons they chose too). It becomes
 * a prepayment covering what they chose, used on their invoices as the work is done; paying it accepts the estimate.
 */
export async function startPrepay(e: Estimate, r: { selectedLineIds: string[]; name: string; comment?: string | null }) {
  if (!e.prepayOfferId) throw new HttpError(400, "This estimate isn't a prepay offer");
  if (!(await stripeConfig(e.companyId))) throw new HttpError(400, "Online payments aren't set up. Choose Pay As We Go, or call us to prepay");
  const [o] = await db.select().from(prepayOffers).where(eq(prepayOffers.id, e.prepayOfferId));
  const a = await prepayAmount(e, r.selectedLineIds);
  const included = a.lines.filter((l) => !l.optional || a.chosen.includes(l.id));
  // It pays only for what they're prepaying: the program's services and the add-ons they chose, at this property. A line
  // that isn't a price-list service can't be matched to invoices, so with one of those it pays any service there.
  const services = included.every((l) => l.serviceTypeId) ? [...new Set(included.map((l) => l.serviceTypeId!))] : [];
  const values = {
    serviceTypeIds: services, packageIds: [...new Set(included.map((l) => l.packageId).filter((x): x is string => !!x))],
    propertyIds: e.propertyId ? [e.propertyId] : [],
    description: `${o?.name ?? "Prepay"}${e.title ? `: ${e.title}` : ""}`.slice(0, 200),
    lines: included.map((l) => ({ serviceTypeId: l.serviceTypeId, description: l.description, quantity: Math.round(l.quantity * l.visits * 100) / 100, unitPriceCents: l.unitPriceCents })),
    coversCents: a.totalCents, discountCents: a.discountCents, amountCents: a.payCents,
    income: splitIncome(a.payCents, included.map((l) => [l.incomeAccountCode, l.amountCents] as [string, number])),
  };
  const pp = await db.transaction(async (tx) => {
    await tx.update(estimates).set({ pendingResponse: { selectedLineIds: a.chosen, name: r.name, comment: r.comment ?? null }, updatedAt: new Date() }).where(eq(estimates.id, e.id));
    const [open] = await tx.select().from(prepayments).where(and(eq(prepayments.estimateId, e.id), eq(prepayments.status, "requested")));
    if (open) return (await tx.update(prepayments).set(values).where(eq(prepayments.id, open.id)).returning())[0];
    const [p] = await tx.insert(prepayments).values({
      ...values, companyId: e.companyId, number: await nextPrepaymentNumber(tx, e.companyId), customerId: e.customerId, propertyId: e.propertyId,
      status: "requested", useNow: false, estimateId: e.id,
    }).returning();
    return p;
  });
  return { payment: await startPrepaymentPayment(e.companyId, pp.id), prepaymentId: pp.id };
}

/** A customer who prepaid gets the offer's tag (made if the company doesn't have it yet). */
export async function tagPrepaid(tx: Tx, e: Estimate) {
  if (!e.prepayOfferId) return;
  const [o] = await tx.select().from(prepayOffers).where(eq(prepayOffers.id, e.prepayOfferId));
  if (!o) return;
  let [tag] = await tx.select().from(crmTags).where(and(eq(crmTags.companyId, e.companyId), sql`lower(${crmTags.name}) = lower(${o.tagName})`));
  if (!tag) [tag] = await tx.insert(crmTags).values({ companyId: e.companyId, name: o.tagName, color: "green" }).onConflictDoNothing().returning();
  if (!tag) [tag] = await tx.select().from(crmTags).where(and(eq(crmTags.companyId, e.companyId), sql`lower(${crmTags.name}) = lower(${o.tagName})`));
  const [c] = await tx.select({ tagIds: customers.tagIds }).from(customers).where(eq(customers.id, e.customerId));
  if (!c || c.tagIds.includes(tag.id)) return;
  const after = [...c.tagIds, tag.id];
  await tx.update(customers).set({ tagIds: after, updatedAt: new Date() }).where(eq(customers.id, e.customerId));
  await recordTagChanges(tx, { companyId: e.companyId, before: c.tagIds, after, customerId: e.customerId, source: "prepay offer", byId: null });
}

/** The offer's page: each estimate and where it stands (prepaid, pay as we go, waiting), with the totals. */
export async function offerView(companyId: string, o: Offer) {
  const rows = await db.select({ e: estimates, c: customers, p: properties }).from(estimates).innerJoin(customers, eq(customers.id, estimates.customerId))
    .leftJoin(properties, eq(properties.id, estimates.propertyId)).where(and(eq(estimates.companyId, companyId), eq(estimates.prepayOfferId, o.id))).orderBy(asc(estimates.number));
  const pps = rows.length ? await db.select().from(prepayments).where(and(inArray(prepayments.estimateId, rows.map((r) => r.e.id)), inArray(prepayments.status, ["open", "pending", "closed"]))) : [];
  const today = await companyToday(companyId);
  const list = rows.map(({ e, c, p }) => {
    const pp = pps.find((x) => x.estimateId === e.id);
    const state = e.status === "accepted" ? (pp ? "prepaid" : "pay_as_we_go") : e.status === "draft" ? "not_sent" : o.deadline < today ? "expired" : "waiting";
    return {
      id: e.id, number: e.number, customer: { id: c.id, name: customerName(c) }, address: p ? formatAddress(p) : null, state, viewed: !!e.viewedAt,
      totalCents: e.totalCents, prepaidCents: pp?.amountCents ?? 0, sentVia: e.sentVia ?? [],
    };
  });
  const sum = (k: string) => list.filter((x) => x.state === k);
  return {
    ...o, expired: o.deadline < today, today, savings: prepaySavingsText(o.discountKind, o.discountValue), sending: !!o.sendingAt && !o.sentDoneAt,
    estimates: list,
    counts: {
      sent: list.filter((x) => x.state !== "not_sent").length, viewed: list.filter((x) => x.viewed).length,
      prepaid: sum("prepaid").length, payAsWeGo: sum("pay_as_we_go").length, waiting: sum("waiting").length, notSent: sum("not_sent").length, expired: sum("expired").length,
    },
    money: { prepaidCents: sum("prepaid").reduce((s, x) => s + x.prepaidCents, 0), payAsWeGoCents: sum("pay_as_we_go").reduce((s, x) => s + x.totalCents, 0) },
  };
}

