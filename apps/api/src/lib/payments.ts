import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { methodKindFor, pickMethod,
  cardExpired, customerName, formatAddress, invoiceBalance, paymentMethodLabel, prepayDiscountFor, priceFor, splitIncome,
  type PreferredPayment, type PricedService, type TakePaymentInput,
} from "@crewdesk/shared";
import { db } from "../db";
import {
  customerPaymentMethods, customers, employees, invoicePayments, invoices, packageLines, packages, paymentRefunds, prepayments, properties, propertyAssignments,
  propertyPackageRounds, propertyPackages, serviceTypes, visitLines, visits,
} from "../db/schema";
import { HttpError } from "./errors";
import { companyToday } from "./payRates";
import { refreshInvoice } from "./invoices";
import { applyPrepayments, cashLeft, nextPrepaymentNumber, prepaymentProperties } from "./prepayments";
import { lockCustomerCredit, roomOn } from "./credits";
import { billableValueSql, hasBillableSql } from "./levelBilling";
import { applyPaymentIntent, stripeConfig, stripeCustomerId, stripeFor } from "./stripe";
import { assignMethodToProperties, finishSetup, makeDefault, methodsFor, officeSavedMethod, usableMethod } from "./paymentMethods";
import { queueBillingSync, syncCredit, syncPayment, syncPrepayment, REVERSED_REASON } from "./billingSync";
import { creditsFor } from "../routes/credits";
import { prepaymentsFor } from "../routes/prepayments";

/**
 * Taking payments: the Add Payment box (Billing → Payments, and the customer, property and invoice pages) and the
 * Payments list. A payment is cash, a check, "other", or a charge to a card or bank account (on file, or a new card
 * typed in). It pays the invoices picked, and what's left stays on the account as a prepayment for any service,
 * used on the next invoices. Ticked as a prepayment, it's for some services or packages only, at the properties
 * picked, with an optional discount.
 *
 * One payment's parts (each invoice it paid, and what was left) share a batch id, so the list shows them as one.
 */

const addressOf = (p: { street: string | null; city: string | null }) => [p.street, p.city].filter(Boolean).join(", ");

/** The customer's current bill-to properties. */
async function billToProperties(companyId: string, customerId: string) {
  return db.select({ id: properties.id, street: properties.street, city: properties.city, state: properties.state, zip: properties.zip, lawnSqFt: properties.lawnSqFt, preferredPayment: properties.preferredPayment, paymentMethodId: properties.paymentMethodId })
    .from(propertyAssignments).innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
    .where(and(eq(propertyAssignments.companyId, companyId), eq(propertyAssignments.customerId, customerId), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)))
    .orderBy(asc(properties.street));
}

/* ───────────── Search ───────────── */

/** The box's search: customers by name, email or phone; properties by address; invoices by number. */
export async function searchPayers(companyId: string, q: string) {
  const t = q.trim();
  if (t.length < 2 && !/^\d+$/.test(t)) return [];
  const like = `%${t.replace(/[%_]/g, "")}%`;
  const digits = t.replace(/\D/g, "");
  const out: { kind: "customer" | "property" | "invoice"; customerId: string; propertyId?: string | null; invoiceId?: string; label: string; sub: string }[] = [];
  const num = /^(inv(oice)?[-\s#]*)?(\d{1,9})$/i.exec(t);
  if (num) {
    const rows = await db.select({ inv: invoices, c: customers, street: properties.street, city: properties.city }).from(invoices)
      .innerJoin(customers, eq(customers.id, invoices.customerId)).leftJoin(properties, eq(properties.id, invoices.propertyId))
      .where(and(eq(invoices.companyId, companyId), eq(invoices.number, Number(num[3])), ne(invoices.status, "draft"))).limit(5);
    for (const r of rows) out.push({ kind: "invoice", customerId: r.c.id, propertyId: r.inv.propertyId, invoiceId: r.inv.id, label: `Invoice ${r.inv.number}`, sub: [customerName(r.c), r.street ? addressOf(r) : null, r.inv.status === "paid" ? "paid" : `${(invoiceBalance(r.inv) / 100).toFixed(2)} owed`].filter(Boolean).join(" · ") });
  }
  const cs = await db.select().from(customers).where(and(eq(customers.companyId, companyId), ne(customers.status, "cancelled"), or(
    ilike(customers.firstName, like), ilike(customers.lastName, like), ilike(customers.companyName, like), ilike(customers.email, like),
    sql`(${customers.firstName} || ' ' || ${customers.lastName}) ilike ${like}`,
    ...(digits.length >= 4 ? [sql`regexp_replace(coalesce(${customers.phone}, ''), '\\D', '', 'g') like ${`%${digits}%`}`] : []),
  ))).orderBy(asc(customers.lastName), asc(customers.firstName)).limit(8);
  for (const c of cs) out.push({ kind: "customer", customerId: c.id, label: customerName(c), sub: [c.email, c.phone].filter(Boolean).join(" · ") || `Customer #${c.number}` });
  const ps = await db.select({ p: properties, customerId: propertyAssignments.customerId, c: customers }).from(properties)
    .innerJoin(propertyAssignments, and(eq(propertyAssignments.propertyId, properties.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)))
    .innerJoin(customers, eq(customers.id, propertyAssignments.customerId))
    .where(and(eq(properties.companyId, companyId), or(ilike(properties.street, like), ilike(properties.name, like), sql`(${properties.street} || ', ' || coalesce(${properties.city}, '')) ilike ${like}`)))
    .orderBy(asc(properties.street)).limit(8);
  for (const r of ps) out.push({ kind: "property", customerId: r.customerId, propertyId: r.p.id, label: formatAddress(r.p), sub: customerName(r.c) });
  return out;
}

/* ───────────── What the box needs ───────────── */

/**
 * Everything the Add Payment box shows once a customer (property, invoice) is picked: their properties and how
 * each pays, their cards and bank accounts, their open invoices (oldest first), and what a prepayment could be for
 * at each property (its packages, its other scheduled services, and the price list).
 */
export async function payerContext(companyId: string, o: { customerId: string; propertyId?: string | null; invoiceId?: string | null }) {
  const [c] = await db.select().from(customers).where(and(eq(customers.id, o.customerId), eq(customers.companyId, companyId)));
  if (!c) throw new HttpError(404, "Customer not found");
  const today = await companyToday(companyId);
  const props = await billToProperties(companyId, c.id);
  const methods = (await methodsFor(c.id)).map((m) => ({
    id: m.id, label: paymentMethodLabel(m), type: m.type, isDefault: m.isDefault, expired: cardExpired(m, today),
    propertyIds: props.filter((p) => p.paymentMethodId === m.id).map((p) => p.id),
  }));
  const open = await db.select({ inv: invoices, street: properties.street, city: properties.city }).from(invoices).leftJoin(properties, eq(properties.id, invoices.propertyId))
    .where(and(eq(invoices.companyId, companyId), eq(invoices.customerId, c.id), inArray(invoices.status, ["sent", "partial"])))
    .orderBy(asc(invoices.dueDate), asc(invoices.number));
  const pending = open.length ? await db.select({ invoiceId: invoicePayments.invoiceId, cents: invoicePayments.amountCents }).from(invoicePayments)
    .where(and(inArray(invoicePayments.invoiceId, open.map((r) => r.inv.id)), eq(invoicePayments.status, "pending"))) : [];
  const openInvoices = open.map(({ inv, street, city }) => ({
    id: inv.id, number: inv.number, propertyId: inv.propertyId, address: street ? addressOf({ street, city }) : null, issueDate: inv.issueDate, dueDate: inv.dueDate,
    totalCents: inv.totalCents, balanceCents: invoiceBalance(inv) - pending.filter((p) => p.invoiceId === inv.id).reduce((s, p) => s + p.cents, 0), pastDue: inv.dueDate < today,
  })).filter((i) => i.balanceCents > 0);
  const cfg = await stripeConfig(companyId);
  return {
    customer: { id: c.id, name: customerName(c), preferredPayment: c.preferredPayment as PreferredPayment, autopay: c.autopay },
    properties: props.map((p) => ({
      id: p.id, address: addressOf(p), preferredPayment: (p.preferredPayment ?? null) as PreferredPayment | null,
      effectivePreferred: (p.preferredPayment ?? c.preferredPayment) as PreferredPayment, paymentMethodId: p.paymentMethodId,
    })),
    methods,
    openInvoices,
    prepay: await prepayOptions(companyId, c.id, props),
    online: cfg ? { mode: cfg.mode, publishableKey: cfg.publishableKey } : null,
    picked: { propertyId: o.propertyId ?? (o.invoiceId ? openInvoices.find((i) => i.id === o.invoiceId)?.propertyId ?? null : null), invoiceId: o.invoiceId ?? null },
    today,
  };
}

type PrepayPackage = { propertyId: string; propertyPackageId: string; packageId: string | null; name: string; valueCents: number; serviceTypeIds: string[] };
type PrepayService = { propertyId: string | null; serviceTypeId: string; name: string; valueCents: number; scheduled: boolean };

/**
 * What a prepayment could be for, at each property: its active packages (valued at what's still to do on them), its
 * other scheduled services, and every active service on the price list (priced for the property's lawn).
 */
async function prepayOptions(companyId: string, customerId: string, props: Awaited<ReturnType<typeof billToProperties>>) {
  const ids = props.map((p) => p.id);
  const pkgs = ids.length ? await db.select().from(propertyPackages).where(and(eq(propertyPackages.companyId, companyId), inArray(propertyPackages.propertyId, ids), inArray(propertyPackages.status, ["active", "paused"]))) : [];
  const pkgIds = [...new Set(pkgs.map((p) => p.packageId).filter((x): x is string => !!x))];
  const rounds = pkgIds.length ? await db.select({ packageId: packageLines.packageId, serviceTypeId: packageLines.serviceTypeId }).from(packageLines).where(inArray(packageLines.packageId, pkgIds)) : [];
  // Work still to do (not done, skipped or invoiced): what a prepayment would pay for.
  const openLines = ids.length ? await db.select({ propertyId: visits.propertyId, propertyPackageId: visits.propertyPackageId, serviceTypeId: visitLines.serviceTypeId, amountCents: visitLines.amountCents })
    .from(visitLines).innerJoin(visits, eq(visits.id, visitLines.visitId))
    .where(and(eq(visits.companyId, companyId), inArray(visits.propertyId, ids), inArray(visits.status, ["open", "on_site"]), isNull(visits.invoiceId), ne(visits.billing, "none"))) : [];
  const types = await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), eq(serviceTypes.active, true))).orderBy(asc(serviceTypes.name));
  // With no open work orders yet (a package not released), a package is worth its included rounds at this property's prices.
  const ppIds = pkgs.map((p) => p.id);
  const picks = ppIds.length ? await db.select({ ppId: propertyPackageRounds.propertyPackageId, quantity: propertyPackageRounds.quantity, price: sql<number | null>`coalesce(${propertyPackageRounds.seasonPriceCents}, ${propertyPackageRounds.unitPriceCents})`, linePrice: packageLines.unitPriceCents, serviceTypeId: packageLines.serviceTypeId })
    .from(propertyPackageRounds).innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId))
    .where(and(inArray(propertyPackageRounds.propertyPackageId, ppIds), eq(propertyPackageRounds.included, true))) : [];
  const roundsValue = (pp: typeof pkgs[number]) => {
    const lawn = props.find((p) => p.id === pp.propertyId)?.lawnSqFt ?? null;
    return picks.filter((r) => r.ppId === pp.id).reduce((s, r) => {
      const t = r.serviceTypeId ? types.find((x) => x.id === r.serviceTypeId) : undefined;
      const each = r.price ?? r.linePrice ?? (t ? priceFor(t as unknown as PricedService, lawn) : null) ?? 0;
      return s + Math.round(each * (r.quantity ?? 1));
    }, 0);
  };
  const packagesOut: PrepayPackage[] = pkgs.map((pp) => {
    const open = openLines.filter((l) => l.propertyPackageId === pp.id).reduce((s, l) => s + l.amountCents, 0);
    return {
      propertyId: pp.propertyId, propertyPackageId: pp.id, packageId: pp.packageId, name: pp.packageName,
      valueCents: open || roundsValue(pp),
      serviceTypeIds: [...new Set(rounds.filter((r) => r.packageId === pp.packageId).map((r) => r.serviceTypeId).filter((x): x is string => !!x))],
    };
  });
  const services: PrepayService[] = [];
  for (const p of props) {
    const scheduled = new Map<string, number>();
    for (const l of openLines.filter((x) => x.propertyId === p.id && !x.propertyPackageId && x.serviceTypeId)) scheduled.set(l.serviceTypeId!, (scheduled.get(l.serviceTypeId!) ?? 0) + l.amountCents);
    for (const t of types) {
      const sched = scheduled.get(t.id);
      services.push({ propertyId: p.id, serviceTypeId: t.id, name: t.name, scheduled: sched != null, valueCents: sched ?? priceFor(t as unknown as PricedService, p.lawnSqFt) ?? 0 });
    }
  }
  if (!props.length) for (const t of types) services.push({ propertyId: null, serviceTypeId: t.id, name: t.name, scheduled: false, valueCents: t.pricing === "flat" ? t.priceCents : 0 });
  return { packages: packagesOut, services };
}

/* ───────────── Taking a payment ───────────── */

type Made = { paymentIds: string[]; creditIds: string[]; prepaymentId: string | null };

/** A prepayment's details from the box: what it's for, its value, discount, income split and description. */
async function prepaymentPlan(companyId: string, customerId: string, input: TakePaymentInput, amountCents: number) {
  const spec = input.prepayment;
  const props = await billToProperties(companyId, customerId);
  const at = input.propertyIds.length ? props.filter((p) => input.propertyIds.includes(p.id)) : props;
  const options = await prepayOptions(companyId, customerId, at);
  if (!spec) {
    // What was left over: for any service, at the properties picked.
    return { serviceTypeIds: [] as string[], packageIds: [] as string[], discountCents: 0, coversCents: amountCents, lines: [], income: [{ code: "4000", cents: amountCents }], description: "Left on the account" };
  }
  const pk = options.packages.filter((p) => p.packageId && spec.packageIds.includes(p.packageId));
  const sv = options.services.filter((s) => spec.serviceTypeIds.includes(s.serviceTypeId));
  const serviceTypeIds = [...new Set([...spec.serviceTypeIds, ...pk.flatMap((p) => p.serviceTypeIds)])];
  if (!serviceTypeIds.length) throw new HttpError(400, "The packages ticked have no services on them");
  // Each service once (across the properties picked), each package once per property.
  const svOnce = new Map<string, { name: string; cents: number }>();
  for (const s of sv) svOnce.set(s.serviceTypeId, { name: s.name, cents: (svOnce.get(s.serviceTypeId)?.cents ?? 0) + s.valueCents });
  const lines = [
    ...pk.map((p) => ({ serviceTypeId: null, description: `${p.name}${at.length > 1 ? ` (${addressOf(props.find((x) => x.id === p.propertyId)!)})` : ""}`, quantity: 1, unitPriceCents: p.valueCents })),
    ...[...svOnce].map(([id, v]) => ({ serviceTypeId: id, description: v.name, quantity: 1, unitPriceCents: v.cents })),
  ];
  const valueCents = lines.reduce((s, l) => s + l.unitPriceCents, 0);
  const discountCents = prepayDiscountFor(spec.discountKind, spec.discountValue, valueCents);
  if (spec.discountKind === "percent" && spec.discountValue > 0 && valueCents <= 0) throw new HttpError(400, "A percent discount needs a value for what's ticked. Enter the discount as an amount instead");
  const accounts = new Map((await db.select({ id: serviceTypes.id, code: serviceTypes.incomeAccountCode }).from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, serviceTypeIds)))).map((x) => [x.id, x.code]));
  const weights: [string, number][] = lines.map((l) => [(l.serviceTypeId && accounts.get(l.serviceTypeId)) || accounts.get(serviceTypeIds[0]) || "4000", Math.max(1, l.unitPriceCents)]);
  return {
    serviceTypeIds, packageIds: [...new Set(pk.map((p) => p.packageId!))], discountCents, coversCents: amountCents + discountCents, lines,
    income: splitIncome(amountCents, weights.length ? weights : [["4000", amountCents]]),
    description: `Prepayment: ${lines.map((l) => l.description).join(", ")}`.slice(0, 200),
  };
}

/** The invoices picked must be the customer's, open, and not paid past what's owed. */
async function checkAllocations(companyId: string, customerId: string, allocations: TakePaymentInput["allocations"]) {
  const picked = allocations.filter((a) => a.amountCents > 0);
  if (!picked.length) return [];
  const rows = await db.select().from(invoices).where(and(eq(invoices.companyId, companyId), inArray(invoices.id, picked.map((a) => a.invoiceId))));
  for (const a of picked) {
    const inv = rows.find((r) => r.id === a.invoiceId);
    if (!inv || inv.customerId !== customerId) throw new HttpError(400, "One of the invoices isn't this customer's");
    if (inv.status !== "sent" && inv.status !== "partial") throw new HttpError(400, `Invoice ${inv.number ?? ""} isn't open`.replace("  ", " "));
    const room = await roomOn(db as never, inv);
    if (a.amountCents > room) throw new HttpError(400, `That's more than the $${(room / 100).toFixed(2)} still owed on invoice ${inv.number}`);
  }
  return picked;
}

/** Takes a payment from the Add Payment box. */
export async function takePayment(companyId: string, by: string, input: TakePaymentInput) {
  const [c] = await db.select().from(customers).where(and(eq(customers.id, input.customerId), eq(customers.companyId, companyId)));
  if (!c) throw new HttpError(404, "Customer not found");
  if (input.propertyIds.length) {
    const mine = new Set((await billToProperties(companyId, c.id)).map((p) => p.id));
    if (input.propertyIds.some((id) => !mine.has(id))) throw new HttpError(400, "One of those properties isn't this customer's");
  }
  const allocations = await checkAllocations(companyId, c.id, input.allocations);
  const leftCents = input.amountCents - allocations.reduce((s, a) => s + a.amountCents, 0);
  const plan = input.prepayment || leftCents > 0 ? await prepaymentPlan(companyId, c.id, input, input.prepayment ? input.amountCents : leftCents) : null;
  const batchId = randomUUID();
  const today = await companyToday(companyId);
  const receivedOn = input.receivedOn ?? today;
  if (input.method === "cash" || input.method === "check" || input.method === "other") {
    return recordByHand(companyId, by, c.id, input, { allocations, plan, batchId, receivedOn, leftCents });
  }
  return chargeCard(companyId, by, c, input, { allocations, plan, batchId, leftCents });
}

/** Cash, a check or "other": recorded now on each invoice, and what's left (or the prepayment) kept on the account. */
async function recordByHand(companyId: string, by: string, customerId: string, input: TakePaymentInput, o: {
  allocations: { invoiceId: string; amountCents: number }[]; plan: Awaited<ReturnType<typeof prepaymentPlan>> | null; batchId: string; receivedOn: string; leftCents: number;
}) {
  const method = input.method as "cash" | "check" | "other";
  const made: Made = await db.transaction(async (tx) => {
    await lockCustomerCredit(tx, customerId);
    const out: Made = { paymentIds: [], creditIds: [], prepaymentId: null };
    for (const a of o.allocations) {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, a.invoiceId)).for("update");
      if (a.amountCents > await roomOn(tx, inv)) throw new HttpError(400, `Invoice ${inv.number} changed while you were entering this. Check it and try again`);
      const [p] = await tx.insert(invoicePayments).values({
        companyId, invoiceId: inv.id, customerId, amountCents: a.amountCents, method, receivedOn: o.receivedOn, reference: input.reference ?? null, note: input.memo ?? null,
        status: "completed", recordedById: by, batchId: o.batchId,
      }).returning();
      out.paymentIds.push(p.id);
      await refreshInvoice(tx, inv.id);
    }
    if (o.plan) {
      const amount = input.prepayment ? input.amountCents : o.leftCents;
      const [p] = await tx.insert(prepayments).values({
        companyId, number: await nextPrepaymentNumber(tx, companyId), customerId, propertyId: input.propertyIds.length === 1 ? input.propertyIds[0] : null, propertyIds: input.propertyIds,
        description: o.plan.description, lines: o.plan.lines, coversCents: o.plan.coversCents, discountCents: o.plan.discountCents, amountCents: amount, income: o.plan.income,
        serviceTypeIds: o.plan.serviceTypeIds, packageIds: o.plan.packageIds,
        status: "open", method, reference: input.reference ?? null, receivedOn: o.receivedOn, note: input.memo ?? null,
        // A prepayment pays open invoices for its services now; what was left over waits for the next invoices.
        useNow: !!input.prepayment, createdById: by, batchId: o.batchId,
      }).returning();
      out.prepaymentId = p.id;
      if (input.prepayment) {
        const applied = await applyPrepayments(tx, companyId, customerId, { prepaymentIds: [p.id], by });
        out.paymentIds.push(...applied.paymentIds);
        out.creditIds.push(...applied.creditIds);
      }
    }
    return out;
  });
  for (const id of made.paymentIds) queueBillingSync(() => syncPayment(companyId, id, by));
  if (made.prepaymentId) queueBillingSync(() => syncPrepayment(companyId, made.prepaymentId!, by));
  for (const id of made.creditIds) queueBillingSync(() => syncCredit(companyId, id, by));
  return { batchId: o.batchId, status: "completed" as const, invoices: o.allocations.length, prepaymentId: made.prepaymentId, warning: null as string | null };
}

/**
 * A card or bank account: one on file (the one picked, else the property's, else the default), or a new card saved
 * by Stripe's form (kept on file, or used once and removed). The invoices are one charge; what's left over (or the
 * prepayment) is another, so each goes through Stripe the way it always has.
 */
async function chargeCard(companyId: string, by: string, c: typeof customers.$inferSelect, input: TakePaymentInput, o: {
  allocations: { invoiceId: string; amountCents: number }[]; plan: Awaited<ReturnType<typeof prepaymentPlan>> | null; batchId: string; leftCents: number;
}) {
  if (!(await stripeConfig(companyId))) throw new HttpError(400, "Online payments aren't set up (Settings → Integrations → Stripe). Record it as a check, cash or other");
  const today = await companyToday(companyId);
  let methodId = input.paymentMethodId ?? null;
  let oneTime: string | null = null;
  if (input.method === "newcard") {
    const saved = await finishSetup(companyId, input.newCard!.setupIntentId, c.id);
    if (!saved.method) throw new HttpError(400, "The new card wasn't saved by Stripe. Enter it again");
    methodId = saved.method.id;
    if (input.newCard!.save) {
      if (input.newCard!.makeDefault) await makeDefault(companyId, c.id, methodId);
      await assignMethodToProperties(companyId, c.id, methodId, input.newCard!.propertyIds);
      await officeSavedMethod(companyId, c.id, saved.method.label, by);
    } else oneTime = methodId;
  }
  const methods = await methodsFor(c.id);
  if (!methodId) {
    // Of the kind the property (else the customer) pays with: the property's own when the payment is for one property, else the default.
    const props = input.propertyIds.length === 1 ? await db.select({ m: properties.paymentMethodId, pref: properties.preferredPayment }).from(properties).where(eq(properties.id, input.propertyIds[0])) : [];
    const kind = methodKindFor(props[0]?.pref ?? c.preferredPayment);
    methodId = (pickMethod(methods, { kind, propertyMethodId: props[0]?.m }) ?? pickMethod(methods, { kind: null, propertyMethodId: props[0]?.m }))?.id ?? null;
  }
  const onFile = methods.find((x) => x.id === methodId);
  if (!onFile) throw new HttpError(400, "There's no card or bank account on file for this customer");
  let m = onFile;
  try {
    // A card past the date on file may have been replaced by its bank: Stripe is asked before it's refused.
    m = await usableMethod(companyId, onFile, today);
    const { cfg, stripe } = await stripeFor(companyId);
    const customer = await stripeCustomerId(stripe, c);
    const base = { crewdeskCompanyId: companyId, crewdeskBatch: o.batchId, crewdeskBy: by, onFile: "1", ...(input.memo ? { crewdeskNote: input.memo.slice(0, 450) } : {}) };
    const charge = async (amount: number, metadata: Record<string, string>, description: string, key: string) => {
      if (amount < 50) throw new HttpError(400, "Stripe can't charge less than $0.50");
      return stripe.paymentIntents.create({
        amount, currency: "usd", customer, payment_method: m.stripePaymentMethodId, allowed_payment_method_types: [m.type === "ach" ? "us_bank_account" : "card"],
        off_session: true, confirm: true, description: description.slice(0, 500), metadata: { ...base, ...metadata },
        expand: ["payment_method", "latest_charge.balance_transaction"],
      }, { idempotencyKey: `take-${o.batchId}-${key}` });
    };
    let status: "completed" | "pending" = "completed";
    if (o.allocations.length) {
      const rows = await db.select({ id: invoices.id, number: invoices.number }).from(invoices).where(inArray(invoices.id, o.allocations.map((a) => a.invoiceId)));
      const total = o.allocations.reduce((s, a) => s + a.amountCents, 0);
      const numbers = o.allocations.map((a) => rows.find((r) => r.id === a.invoiceId)?.number ?? "?");
      const meta: Record<string, string> = o.allocations.length === 1
        ? { crewdeskInvoiceId: o.allocations[0].invoiceId, invoiceNumber: String(numbers[0]) }
        : { crewdeskInvoiceId: o.allocations[0].invoiceId, crewdeskSplit: o.allocations.map((a) => `${a.invoiceId}:${a.amountCents}`).join(","), invoiceNumber: numbers.join(",") };
      // One invoice part covering less than its balance is fine: the single-invoice path records what was charged.
      const pi = await chargeOrExplain(() => charge(total, meta, `Invoice${numbers.length > 1 ? "s" : ""} ${numbers.join(", ")} from ${cfg.companyName}`, "inv"));
      const r = await applyPaymentIntent(companyId, pi) as { status?: string };
      if (r.status === "pending") status = "pending";
    }
    let prepaymentId: string | null = null;
    let warning: string | null = null;
    if (o.plan) {
      const amount = input.prepayment ? input.amountCents : o.leftCents;
      const [p] = await db.transaction(async (tx) => tx.insert(prepayments).values({
        companyId, number: await nextPrepaymentNumber(tx, companyId), customerId: c.id, propertyId: input.propertyIds.length === 1 ? input.propertyIds[0] : null, propertyIds: input.propertyIds,
        description: o.plan!.description, lines: o.plan!.lines, coversCents: o.plan!.coversCents, discountCents: o.plan!.discountCents, amountCents: amount, income: o.plan!.income,
        serviceTypeIds: o.plan!.serviceTypeIds, packageIds: o.plan!.packageIds,
        status: "requested", note: input.memo ?? null, useNow: !!input.prepayment, createdById: by, batchId: o.batchId,
      }).returning());
      prepaymentId = p.id;
      try {
        const pi = await chargeOrExplain(() => charge(amount, { crewdeskPrepaymentId: p.id, prepaymentNumber: String(p.number) }, `Prepayment PP-${p.number} to ${cfg.companyName}: ${p.description}`, "pp"));
        const r = await applyPaymentIntent(companyId, pi) as { status?: string };
        if (r.status === "pending") status = "pending";
      } catch (e) {
        // The invoices went through; the rest didn't. Nothing is kept for the part that failed.
        await db.update(prepayments).set({ status: "void", voidedAt: new Date(), voidReason: "The charge didn't go through" }).where(eq(prepayments.id, p.id));
        prepaymentId = null;
        if (!o.allocations.length) throw e;
        warning = `The invoices were paid, but the $${(amount / 100).toFixed(2)} left over wasn't charged: ${(e as Error).message}`;
      }
    }
    return { batchId: o.batchId, status, invoices: o.allocations.length, prepaymentId, warning, method: paymentMethodLabel(m) };
  } finally {
    // A new card used once: off the customer, and off Stripe.
    if (oneTime) await forgetQuietly(companyId, oneTime);
  }
}

/** Stripe's words for a declined card, as an error the box shows. */
async function chargeOrExplain<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof HttpError) throw e;
    const err = e as { code?: string; decline_code?: string; message?: string };
    const why = err.code === "expired_card" ? "The card has expired" : err.decline_code === "insufficient_funds" ? "Declined: not enough funds"
      : err.code === "card_declined" ? `Declined by the card's bank${err.decline_code && err.decline_code !== "generic_decline" ? ` (${err.decline_code.replace(/_/g, " ")})` : ""}` : err.message ?? "The charge didn't go through";
    throw new HttpError(400, why);
  }
}

/** A one-time card: removed from Stripe and from the customer, leaving their autopay and preferences alone. */
async function forgetQuietly(companyId: string, methodId: string) {
  const [m] = await db.select().from(customerPaymentMethods).where(and(eq(customerPaymentMethods.id, methodId), eq(customerPaymentMethods.companyId, companyId)));
  if (!m) return;
  try { const { stripe } = await stripeFor(companyId); await stripe.paymentMethods.detach(m.stripePaymentMethodId); } catch { /* already gone */ }
  await db.transaction(async (tx) => {
    await tx.delete(customerPaymentMethods).where(eq(customerPaymentMethods.id, m.id));
    if (m.isDefault) {
      const [next] = await tx.select().from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, m.customerId)).orderBy(asc(customerPaymentMethods.createdAt)).limit(1);
      if (next) await tx.update(customerPaymentMethods).set({ isDefault: true }).where(eq(customerPaymentMethods.id, next.id));
    }
  });
}

/** Stripe's card form for a new card typed in from the box (saved by a SetupIntent; kept or used once). */
export { startSetup as startNewCard } from "./paymentMethods";

/* ───────────── The account box ───────────── */

/**
 * The account box next to Main Info (and on a property, for that property only): past due, outstanding, paid this
 * year, credit, prepaid and uninvoiced (finished work not on an invoice yet).
 */
export async function accountSummary(companyId: string, o: { customerId?: string | null; propertyId?: string | null }) {
  if (!o.customerId && !o.propertyId) throw new HttpError(400, "Pick a customer or a property");
  const today = await companyToday(companyId);
  const balance = sql`(${invoices.totalCents} - ${invoices.paidCents} - ${invoices.creditedCents})`;
  const scope = o.propertyId ? eq(invoices.propertyId, o.propertyId) : eq(invoices.customerId, o.customerId!);
  const [s] = await db.select({
    outstanding: sql<number>`coalesce(sum(case when ${invoices.status} in ('sent','partial') then ${balance} else 0 end), 0)::int`,
    pastDue: sql<number>`coalesce(sum(case when ${invoices.status} in ('sent','partial') and ${invoices.dueDate} < ${today} then ${balance} else 0 end), 0)::int`,
  }).from(invoices).where(and(eq(invoices.companyId, companyId), scope));
  const [p] = await db.select({ paid: sql<number>`coalesce(sum(${invoicePayments.amountCents} - ${invoicePayments.refundedCents}), 0)::int` }).from(invoicePayments)
    .innerJoin(invoices, eq(invoices.id, invoicePayments.invoiceId))
    .where(and(eq(invoicePayments.companyId, companyId), o.propertyId ? eq(invoices.propertyId, o.propertyId) : eq(invoicePayments.customerId, o.customerId!), eq(invoicePayments.status, "completed"), sql`${invoicePayments.receivedOn} >= ${`${today.slice(0, 4)}-01-01`}`));
  const [u] = await db.select({ cents: sql<number>`coalesce(sum(${billableValueSql}), 0)::int` }).from(visits)
    .where(and(eq(visits.companyId, companyId), o.propertyId ? eq(visits.propertyId, o.propertyId) : eq(visits.customerId, o.customerId!), eq(visits.status, "completed"), hasBillableSql,
      or(isNull(visits.invoiceId), sql`exists (select 1 from invoices i where i.id = ${visits.invoiceId} and i.status = 'void')`)));
  // Credit and prepaid: the customer's; on a property, those for that property only.
  const customerId = o.customerId ?? (await db.select({ c: propertyAssignments.customerId }).from(propertyAssignments)
    .where(and(eq(propertyAssignments.propertyId, o.propertyId!), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate))))[0]?.c ?? null;
  let creditCents = 0, prepaidCents = 0;
  if (customerId) {
    const cr = await creditsFor(companyId, customerId);
    creditCents = o.propertyId ? cr.credits.filter((x) => x.status === "open" && x.propertyId === o.propertyId).reduce((t, x) => t + x.leftCents, 0) : cr.availableCents;
    const pp = await prepaymentsFor(companyId, customerId);
    prepaidCents = o.propertyId ? pp.prepayments.filter((x) => prepaymentProperties(x).includes(o.propertyId!)).reduce((t, x) => t + x.cashLeftCents, 0) : pp.prepaidCents;
  }
  return { pastDueCents: s.pastDue, outstandingCents: s.outstanding, paidThisYearCents: p.paid, creditCents, prepaidCents, uninvoicedCents: u.cents, customerId };
}

/* ───────────── Billing → Payments ───────────── */

export type PaymentFilters = {
  q?: string; invoice?: string; customer?: string; address?: string; customerId?: string; propertyId?: string;
  from?: string; to?: string; method?: string; status?: string; kind?: string; limit?: number; offset?: number;
};

/**
 * Every payment, one row each (a payment's parts on several invoices and what was left on the account together):
 * payments on invoices (not those made from a prepayment) and prepayments that were paid. Newest first.
 */
export async function listPayments(companyId: string, f: PaymentFilters) {
  const iso = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
  const where: ReturnType<typeof sql>[] = [];
  if (f.customerId && /^[0-9a-f-]{36}$/i.test(f.customerId)) where.push(sql`g.customer_id = ${f.customerId}::uuid`);
  // A property's payments: on its invoices, and prepayments that are for it (one for several properties is each one's).
  if (f.propertyId && /^[0-9a-f-]{36}$/i.test(f.propertyId)) where.push(sql`(${f.propertyId}::uuid = any(g.property_ids) or exists (select 1 from prepayments pp2
    where pp2.company_id = ${companyId} and coalesce(pp2.batch_id::text, pp2.stripe_payment_id, pp2.id::text) = g.key and ${f.propertyId}::uuid = any(pp2.property_ids)))`);
  if (iso(f.from)) where.push(sql`g.received_on >= ${iso(f.from)}::date`);
  if (iso(f.to)) where.push(sql`g.received_on <= ${iso(f.to)}::date`);
  if (f.method && /^(card|ach|check|cash|other)$/.test(f.method)) where.push(sql`${f.method} = any(g.methods)`);
  if (f.status && /^(completed|pending|refunded|partly_refunded|void)$/.test(f.status)) where.push(sql`g.status = ${f.status}`);
  if (f.kind === "prepayment") where.push(sql`g.has_prepay and not g.has_invoice`);
  if (f.kind === "payment") where.push(sql`g.has_invoice`);
  const num = (f.invoice ?? "").replace(/\D/g, "");
  if (num) where.push(sql`${Number(num)}::int = any(g.invoice_numbers)`);
  const name = (s?: string) => `%${(s ?? "").trim().replace(/[%_]/g, "")}%`;
  if (f.customer?.trim()) where.push(sql`exists (select 1 from customers c where c.id = g.customer_id and (c.first_name || ' ' || c.last_name || ' ' || coalesce(c.company_name, '')) ilike ${name(f.customer)})`);
  if (f.address?.trim()) where.push(sql`exists (select 1 from properties pr where pr.id = any(g.property_ids) and (pr.street || ' ' || coalesce(pr.city, '')) ilike ${name(f.address)})`);
  if (f.q?.trim()) {
    const qn = f.q.replace(/\D/g, "");
    where.push(sql`(exists (select 1 from customers c where c.id = g.customer_id and (c.first_name || ' ' || c.last_name || ' ' || coalesce(c.company_name, '')) ilike ${name(f.q)})
      or exists (select 1 from properties pr where pr.id = any(g.property_ids) and (pr.street || ' ' || coalesce(pr.city, '')) ilike ${name(f.q)})
      or coalesce(g.reference, '') ilike ${name(f.q)} or coalesce(g.memo, '') ilike ${name(f.q)}
      ${qn ? sql`or ${Number(qn.slice(0, 9))}::int = any(g.invoice_numbers)` : sql``})`);
  }
  const cond = where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``;
  const limit = Math.min(Math.max(Number(f.limit) || 100, 1), 500);
  const offset = Math.max(Number(f.offset) || 0, 0);
  const grouped = sql`
    with parts as (
      select coalesce(p.batch_id::text, p.stripe_payment_id, p.id::text) as key, 'invoice' as kind, p.customer_id, i.property_id, p.received_on, p.amount_cents, p.refunded_cents,
        p.method, p.method_detail, p.reference, p.note, p.status, i.number as invoice_number, p.recorded_by_id as by_id, p.created_at, 0 as left_cents,
        case when p.status = 'completed' then greatest(0, p.amount_cents - p.refunded_cents) else 0 end as refundable_cents, null::int as prepayment_number, null::text as label
      from invoice_payments p join invoices i on i.id = p.invoice_id
      where p.company_id = ${companyId} and p.method <> 'prepaid' and p.status <> 'failed'
      union all
      select coalesce(pp.batch_id::text, pp.stripe_payment_id, pp.id::text), 'prepayment', pp.customer_id, coalesce(pp.property_ids[1], pp.property_id), pp.received_on, pp.amount_cents, pp.refunded_cents,
        coalesce(pp.method, 'other'), pp.method_detail, pp.reference, pp.note, case when pp.status in ('open', 'closed') then 'completed' else pp.status end, null, pp.created_by_id, pp.created_at,
        case when pp.status = 'open' then greatest(0, pp.amount_cents - pp.applied_cents - pp.refunded_cents) else 0 end,
        case when pp.status = 'open' then greatest(0, pp.amount_cents - pp.applied_cents - pp.refunded_cents) else 0 end, pp.number, pp.description
      from prepayments pp where pp.company_id = ${companyId} and pp.received_on is not null and pp.status in ('open', 'pending', 'closed', 'void')
    ), g as (
      select key, (array_agg(customer_id))[1] as customer_id, min(received_on) as received_on, sum(amount_cents)::int as amount_cents, sum(refunded_cents)::int as refunded_cents,
        array_agg(distinct method) as methods, max(method_detail) as method_detail, max(reference) as reference, max(note) as memo,
        coalesce(array_agg(distinct invoice_number) filter (where invoice_number is not null), '{}') as invoice_numbers,
        coalesce(array_agg(distinct property_id) filter (where property_id is not null), '{}') as property_ids,
        bool_or(kind = 'prepayment') as has_prepay, bool_or(kind = 'invoice') as has_invoice, sum(left_cents)::int as left_cents, sum(refundable_cents)::int as refundable_cents,
        coalesce(array_agg(distinct prepayment_number) filter (where prepayment_number is not null), '{}') as prepayment_numbers, max(label) as label,
        case when bool_and(status = 'void') then 'void' when bool_or(status = 'pending') then 'pending'
          when sum(refunded_cents) > 0 and sum(refunded_cents) >= sum(amount_cents) then 'refunded' when sum(refunded_cents) > 0 then 'partly_refunded' else 'completed' end as status,
        (array_agg(by_id) filter (where by_id is not null))[1] as by_id, max(created_at) as created_at
      from parts group by key
    )`;
  const rows = (await db.execute<{
    key: string; customer_id: string; received_on: string; amount_cents: number; refunded_cents: number; methods: string[]; method_detail: string | null; reference: string | null; memo: string | null;
    invoice_numbers: number[]; property_ids: string[]; has_prepay: boolean; has_invoice: boolean; left_cents: number; status: string; by_id: string | null; created_at: string;
    refundable_cents: number; prepayment_numbers: number[]; label: string | null;
  }>(sql`${grouped} select * from g ${cond} order by g.received_on desc, g.created_at desc limit ${limit + 1} offset ${offset}`)).rows;
  const [tot] = (await db.execute<{ n: number; cents: number }>(sql`${grouped} select count(*)::int as n, coalesce(sum(case when g.status <> 'void' then g.amount_cents - g.refunded_cents else 0 end), 0)::int as cents from g ${cond}`)).rows;
  const page = rows.slice(0, limit);
  const custIds = [...new Set(page.map((r) => r.customer_id))];
  const propIds = [...new Set(page.flatMap((r) => r.property_ids ?? []))];
  const byIds = [...new Set(page.map((r) => r.by_id).filter((x): x is string => !!x))];
  const cs = custIds.length ? await db.select().from(customers).where(inArray(customers.id, custIds)) : [];
  const ps = propIds.length ? await db.select({ id: properties.id, street: properties.street, city: properties.city }).from(properties).where(inArray(properties.id, propIds)) : [];
  const es = byIds.length ? await db.select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName }).from(employees).where(inArray(employees.id, byIds)) : [];
  return {
    rows: page.map((r) => {
      const cust = cs.find((x) => x.id === r.customer_id);
      const e = es.find((x) => x.id === r.by_id);
      return {
        key: r.key, receivedOn: typeof r.received_on === "string" ? r.received_on.slice(0, 10) : new Date(r.received_on).toISOString().slice(0, 10),
        customer: cust ? { id: cust.id, name: customerName(cust) } : null,
        addresses: (r.property_ids ?? []).map((id) => ps.find((p) => p.id === id)).filter(Boolean).map((p) => ({ id: p!.id, address: addressOf(p!) })),
        invoiceNumbers: (r.invoice_numbers ?? []).map(Number).sort((a, b) => a - b), methods: r.methods ?? [], methodDetail: r.method_detail, reference: r.reference, memo: r.memo,
        amountCents: Number(r.amount_cents), refundedCents: Number(r.refunded_cents), leftCents: Number(r.left_cents), status: r.status,
        // What could still go back to the customer: what's left of a completed payment, and what a prepayment hasn't used.
        refundableCents: Number(r.refundable_cents), prepaymentNumbers: (r.prepayment_numbers ?? []).map(Number).sort((a, b) => a - b), prepaymentLabel: r.label,
        kind: r.has_prepay && r.has_invoice ? "both" : r.has_prepay ? "prepayment" : "payment", recordedBy: e ? `${e.firstName} ${e.lastName}`.trim() : null,
      };
    }),
    more: rows.length > limit,
    total: { count: Number(tot?.n ?? 0), amountCents: Number(tot?.cents ?? 0) },
  };
}

/** One payment's parts, for its row's details: each invoice it paid and what was left (a prepayment), with what can be done to each. */
export async function paymentDetail(companyId: string, key: string) {
  const isUuid = /^[0-9a-f-]{36}$/i.test(key);
  const pays = await db.select({ p: invoicePayments, number: invoices.number, propertyId: invoices.propertyId }).from(invoicePayments).innerJoin(invoices, eq(invoices.id, invoicePayments.invoiceId))
    .where(and(eq(invoicePayments.companyId, companyId), ne(invoicePayments.method, "prepaid"), ne(invoicePayments.status, "failed"),
      isUuid ? or(eq(invoicePayments.batchId, key), eq(invoicePayments.id, key)) : eq(invoicePayments.stripePaymentId, key)));
  const pps = await db.select().from(prepayments).where(and(eq(prepayments.companyId, companyId), isUuid ? or(eq(prepayments.batchId, key), eq(prepayments.id, key)) : eq(prepayments.stripePaymentId, key)));
  if (!pays.length && !pps.length) throw new HttpError(404, "Payment not found");
  const typeIds = [...new Set(pps.flatMap((p) => p.serviceTypeIds))];
  const names = new Map((typeIds.length ? await db.select({ id: serviceTypes.id, name: serviceTypes.name }).from(serviceTypes).where(inArray(serviceTypes.id, typeIds)) : []).map((x) => [x.id, x.name]));
  const pkgIds = [...new Set(pps.flatMap((p) => p.packageIds))];
  const pkgNames = new Map((pkgIds.length ? await db.select({ id: packages.id, name: packages.name }).from(packages).where(inArray(packages.id, pkgIds)) : []).map((x) => [x.id, x.name]));
  const propIds = [...new Set(pps.flatMap((p) => prepaymentProperties(p)))];
  const addr = new Map((propIds.length ? await db.select({ id: properties.id, street: properties.street, city: properties.city }).from(properties).where(inArray(properties.id, propIds)) : []).map((x) => [x.id, addressOf(x)]));
  const payIds = pays.map((x) => x.p.id);
  const refunds = payIds.length ? await db.select().from(paymentRefunds).where(and(inArray(paymentRefunds.paymentId, payIds), sql`${paymentRefunds.reason} is distinct from ${REVERSED_REASON}`)).orderBy(asc(paymentRefunds.createdAt)) : [];
  // The invoices each prepayment has paid: taking one back puts that money on the prepayment again, to refund with the rest.
  const ppIds = pps.map((p) => p.id);
  const paidFrom = ppIds.length ? await db.select({ p: invoicePayments, number: invoices.number }).from(invoicePayments).innerJoin(invoices, eq(invoices.id, invoicePayments.invoiceId))
    .where(and(eq(invoicePayments.companyId, companyId), inArray(invoicePayments.prepaymentId, ppIds), eq(invoicePayments.method, "prepaid"), eq(invoicePayments.status, "completed")))
    .orderBy(asc(invoicePayments.receivedOn), asc(invoicePayments.createdAt)) : [];
  return {
    customerId: pays[0]?.p.customerId ?? pps[0].customerId,
    invoices: pays.map(({ p, number }) => {
      const left = p.status === "completed" ? Math.max(0, p.amountCents - p.refundedCents) : 0;
      return {
        id: p.id, invoiceId: p.invoiceId, invoiceNumber: number, amountCents: p.amountCents, refundedCents: p.refundedCents, method: p.method, methodDetail: p.methodDetail,
        status: p.status, receivedOn: p.receivedOn, reference: p.reference, note: p.note,
        // Paid online (a card or bank account through Stripe): a refund goes back the same way. Cash, a check or
        // "other": the office pays it back itself and records it.
        online: !!p.stripePaymentId, leftCents: left,
        canVoid: p.status === "completed" && p.method !== "card" && p.method !== "ach" && p.refundedCents === 0, canRefund: left > 0,
        refunds: refunds.filter((r) => r.paymentId === p.id).map((r) => ({
          id: r.id, amountCents: r.amountCents, refundedOn: r.refundedOn, status: r.status, reason: r.reason, note: r.note,
          how: r.stripeRefundId ? (r.createdById ? "crewdesk" : "stripe") : "recorded",
        })),
      };
    }),
    prepayments: pps.filter((p) => p.receivedOn).map((p) => ({
      id: p.id, number: p.number, description: p.description, amountCents: p.amountCents, discountCents: p.discountCents, coversCents: p.coversCents, appliedCents: p.appliedCents,
      appliedDiscountCents: p.appliedDiscountCents, refundedCents: p.refundedCents, leftCents: cashLeft(p), status: p.status, method: p.method, methodDetail: p.methodDetail,
      discountReversed: p.discountReversed, receivedOn: p.receivedOn,
      online: (p.method === "card" || p.method === "ach") && !!p.stripePaymentId, canRefund: p.status === "open" && cashLeft(p) > 0,
      paid: paidFrom.filter((x) => x.p.prepaymentId === p.id).map(({ p: x, number }) => ({ paymentId: x.id, invoiceId: x.invoiceId, invoiceNumber: number, amountCents: x.amountCents, receivedOn: x.receivedOn })),
      services: p.serviceTypeIds.map((id) => names.get(id) ?? "A service"), packages: p.packageIds.map((id) => pkgNames.get(id) ?? "A package"),
      properties: prepaymentProperties(p).map((id) => addr.get(id) ?? "A property"),
    })),
  };
}

