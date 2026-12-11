import { and, asc, desc, eq, inArray, isNotNull, lte, ne, or, sql } from "drizzle-orm";
import {
  customerName, formatAddress, formatMoney, invoiceBalance, invoiceTotals, levelBillDate, levelDay, levelInvoicePlan, levelNetCents, levelNumber, levelSettleSuggestion,
  levelStanding, levelWorkValue, LEVEL_ENDING_DAYS, lineAmount, lineTaxRate, nextLevelInvoice, taxRateFor, visitNumber,
  type LevelAgreementInput, type LevelAgreementUpdate, type LevelBilled, type LevelSettleInput, type LevelStage, type LevelTerms,
} from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerCredits, customers, invoiceLines, invoices, levelBillingAgreements, properties, propertyAssignments, propertyPackages, serviceTypes, visitLines, visitSeries, visits } from "../db/schema";
import { customerInCompany, type Tx } from "./crm";
import { HttpError, notFound } from "./errors";
import { addDays, billingSettings } from "./invoices";
import { companyToday } from "./payRates";
import { newRecordCustom } from "./customFields";
import { nextCreditNumber } from "./credits";
import { queueBillingSync, syncCredit } from "./billingSync";
import { notify, staffWithRole } from "./notify";
import { localParts } from "./tz";
import { ensureSeries } from "./visitSeries";

/**
 * Level billing agreements (see packages/shared/src/levelBilling.ts): the monthly invoices, the work orders that
 * do the covered services, keeping score of billed against done, and settling up at the end.
 */

export type Agreement = typeof levelBillingAgreements.$inferSelect;
type Db = Tx | typeof db;

export const terms = (a: Pick<Agreement, "services" | "discountCents" | "invoiceCount">): LevelTerms => ({ services: a.services, discountCents: a.discountCents, invoiceCount: a.invoiceCount });

/* ───────────── Which work order lines it covers ───────────── */

/**
 * SQL: a work order line (alias `l`) is one its level billing agreement covers: the work order is billed "level"
 * and the line's service is one of the agreement's. Matched by the service itself, never by its name.
 */
export const lineCoveredSql = sql`(${visits.billing} = 'level' and ${visits.levelAgreementId} is not null and l.service_type_id is not null and exists (
  select 1 from level_billing_agreements la, jsonb_array_elements(la.services) ls where la.id = ${visits.levelAgreementId} and ls->>'serviceTypeId' = l.service_type_id::text))`;
/** SQL: what a work order invoices itself (its lines a level billing agreement doesn't cover). */
export const billableValueSql = sql<number>`(select coalesce(sum(l.amount_cents), 0) from visit_lines l where l.visit_id = ${visits.id} and not ${lineCoveredSql})`;
/** SQL: a work order has something to invoice itself: billed "invoice" with lines, or "level" with a line its agreement doesn't cover. */
export const hasBillableSql = sql`(${visits.billing} = 'invoice' or (${visits.billing} = 'level' and exists (select 1 from visit_lines l where l.visit_id = ${visits.id} and not ${lineCoveredSql})))`;

/** The services each agreement covers, with its number and name (for showing work orders). */
export async function agreementsById(ids: (string | null | undefined)[], tx: Db = db) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = want.length ? await tx.select({ id: levelBillingAgreements.id, number: levelBillingAgreements.number, name: levelBillingAgreements.name, status: levelBillingAgreements.status, services: levelBillingAgreements.services })
    .from(levelBillingAgreements).where(inArray(levelBillingAgreements.id, want)) : [];
  return new Map(rows.map((a) => [a.id, { id: a.id, number: a.number, name: a.name, status: a.status, covers: new Set(a.services.map((s) => s.serviceTypeId)) }]));
}
export type AgreementInfo = NonNullable<ReturnType<Awaited<ReturnType<typeof agreementsById>>["get"]>>;
/** Whether a work order's line is covered by its agreement. */
export const isCovered = (v: { billing: string; levelAgreementId: string | null }, l: { serviceTypeId: string | null }, map: Map<string, AgreementInfo>) =>
  v.billing === "level" && !!v.levelAgreementId && !!l.serviceTypeId && !!map.get(v.levelAgreementId)?.covers.has(l.serviceTypeId);

/**
 * Checks a work order can be billed by this agreement: the same customer (and property, when the agreement has
 * one), and not ended or cancelled (unless the work order is on it already).
 */
export async function checkLevelLink(companyId: string, o: { customerId: string; propertyId: string | null; agreementId: string; current?: string | null }, tx: Db = db) {
  const [a] = await tx.select().from(levelBillingAgreements).where(and(eq(levelBillingAgreements.id, o.agreementId), eq(levelBillingAgreements.companyId, companyId)));
  if (!a) throw new HttpError(400, "That level billing agreement isn't there any more");
  if (a.customerId !== o.customerId) throw new HttpError(400, `${levelNumber(a.number)} is another customer's level billing agreement`);
  if (a.propertyId && o.propertyId && a.propertyId !== o.propertyId) throw new HttpError(400, `${levelNumber(a.number)} is for another property`);
  if ((a.status === "ended" || a.status === "cancelled") && o.current !== a.id) throw new HttpError(400, `${levelNumber(a.number)} has ${a.status === "ended" ? "ended" : "been cancelled"}`);
  return a;
}

/* ───────────── Billed and done ───────────── */

/** What's been billed on its monthly invoices (not void): each service's lines, the discount, the total before tax. */
export async function billedSoFar(tx: Db, a: Agreement): Promise<LevelBilled & { netCents: number }> {
  const invs = await tx.select({ id: invoices.id, subtotal: invoices.subtotalCents, discount: invoices.discountCents }).from(invoices)
    .where(and(eq(invoices.levelAgreementId, a.id), isNotNull(invoices.levelIndex), ne(invoices.status, "void")));
  const lines = invs.length ? await tx.select({ serviceTypeId: invoiceLines.serviceTypeId, cents: sql<number>`coalesce(sum(${invoiceLines.amountCents}), 0)::int` }).from(invoiceLines)
    .where(inArray(invoiceLines.invoiceId, invs.map((i) => i.id))).groupBy(invoiceLines.serviceTypeId) : [];
  const byService: Record<string, number> = {};
  for (const l of lines) if (l.serviceTypeId) byService[l.serviceTypeId] = Number(l.cents);
  return {
    byService, count: a.billedCount,
    discountCents: invs.reduce((s, i) => s + i.discount, 0),
    netCents: invs.reduce((s, i) => s + i.subtotal - i.discount, 0),
  };
}

/** Its finished work orders, and how many of each covered service they did (one per work order). */
export async function workDone(tx: Db, a: Agreement) {
  const rows = await tx.select({ id: visits.id, number: visits.number, title: visits.title, date: visits.date, completedAt: visits.completedAt, serviceTypeId: visitLines.serviceTypeId })
    .from(visits).leftJoin(visitLines, eq(visitLines.visitId, visits.id))
    .where(and(eq(visits.levelAgreementId, a.id), eq(visits.billing, "level"), eq(visits.status, "completed")))
    .orderBy(asc(visits.date), asc(visits.number));
  const covers = new Set(a.services.map((s) => s.serviceTypeId));
  const per = new Map<string, Set<string>>();
  const list = new Map<string, { id: string; number: number; title: string; on: string | null; completedAt: Date | null; services: string[] }>();
  for (const r of rows) {
    if (!list.has(r.id)) list.set(r.id, { id: r.id, number: r.number, title: r.title, on: r.date ?? (r.completedAt ? r.completedAt.toISOString().slice(0, 10) : null), completedAt: r.completedAt, services: [] });
    if (r.serviceTypeId && covers.has(r.serviceTypeId)) {
      per.set(r.serviceTypeId, (per.get(r.serviceTypeId) ?? new Set()).add(r.id));
      const s = a.services.find((x) => x.serviceTypeId === r.serviceTypeId);
      if (s) list.get(r.id)!.services.push(s.description);
    }
  }
  const done: Record<string, number> = {};
  for (const [k, ids] of per) done[k] = ids.size;
  return { done, visits: [...list.values()].filter((v) => v.services.length) };
}

/** The last monthly invoice's date (planned, or made). */
export const lastBillDate = (a: Pick<Agreement, "billedCount" | "invoiceCount" | "nextBillDate" | "billingDay">) =>
  levelBillDate(a.nextBillDate, a.invoiceCount - a.billedCount - 1, a.billingDay);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function levelStage(a: Agreement, today: string): LevelStage {
  if (a.status === "cancelled") return "cancelled";
  if (a.status === "ended") return "ended";
  if (a.status === "paused") return "paused";
  if (a.billedCount >= a.invoiceCount) return "billed";
  return daysBetween(today, lastBillDate(a)) <= LEVEL_ENDING_DAYS ? "ending_soon" : "active";
}
/** Ready to settle up: every invoice made (or cancelled), and not settled yet. */
export const needsSettle = (a: Agreement) => !a.settledAt && (a.status === "cancelled" || (a.status !== "ended" && a.billedCount >= a.invoiceCount));

/* ───────────── The monthly invoices ───────────── */

/**
 * Makes its next monthly invoice (a draft, sent on the customer's auto-send schedule or by the office): one line
 * per covered service for its share, the discount's share, and the services done since the last one in the notes.
 */
export async function makeLevelInvoice(tx: Tx, a: Agreement, issueDate: string, by: string | null) {
  const billed = await billedSoFar(tx, a);
  const next = nextLevelInvoice(terms(a), billed);
  if (!next) throw new HttpError(400, `All ${a.invoiceCount} invoices of ${levelNumber(a.number)} are made`);
  const [customer] = await tx.select().from(customers).where(eq(customers.id, a.customerId));
  const [property] = a.propertyId ? await tx.select().from(properties).where(eq(properties.id, a.propertyId)) : [];
  const settings = await billingSettings(a.companyId, tx);
  const rate = taxRateFor({ settings, customer, property });
  const svc = await tx.select().from(serviceTypes).where(inArray(serviceTypes.id, a.services.map((s) => s.serviceTypeId)));
  const priced = next.lines.filter((l) => l.cents > 0);
  const items = (priced.length ? priced : next.lines).map((l) => {
    const s = a.services.find((x) => x.serviceTypeId === l.serviceTypeId)!;
    const t = svc.find((x) => x.id === l.serviceTypeId);
    return {
      serviceTypeId: l.serviceTypeId, description: `${s.description}: ${a.name} (${next.index} of ${a.invoiceCount})`, quantity: 1, unitPriceCents: l.cents, serviceDate: issueDate,
      incomeAccountCode: t?.incomeAccountCode ?? "4000", taxRate: lineTaxRate(t?.taxable, rate),
    };
  });
  const totals = invoiceTotals(items, next.discountCents > 0 ? "amount" : "none", next.discountCents);
  // The work finished since its last monthly invoice was made (shown by the work order's date).
  const [prev] = await tx.select({ on: invoices.issueDate, at: invoices.createdAt }).from(invoices)
    .where(and(eq(invoices.levelAgreementId, a.id), isNotNull(invoices.levelIndex), ne(invoices.status, "void"))).orderBy(desc(invoices.createdAt)).limit(1);
  const work = (await workDone(tx, a)).visits.filter((v) => v.on && (!prev || (v.completedAt ? v.completedAt > prev.at : v.on > prev.on)));
  const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const notes = [
    `Level billing ${levelNumber(a.number)}${a.reference ? ` (${a.reference})` : ""}: invoice ${next.index} of ${a.invoiceCount}.`,
    ...(work.length ? ["Services since the last invoice:", ...work.slice(0, 40).map((v) => `• ${fmt(v.on!)}: ${v.title}`)] : []),
    ...(customer?.invoiceNotes ? [customer.invoiceNotes] : []),
  ].join("\n").slice(0, 2000);
  const custom = await newRecordCustom(a.companyId, "invoice", undefined, [{ target: "customer", values: customer?.custom }]);
  const [inv] = await tx.insert(invoices).values({
    custom, companyId: a.companyId, customerId: a.customerId, propertyId: a.propertyId, issueDate, dueDate: addDays(issueDate, customer?.termsDays ?? settings.termsDays),
    notes, discountKind: next.discountCents > 0 ? "amount" : "none", discountValue: next.discountCents, ...totals,
    levelAgreementId: a.id, levelIndex: next.index, createdById: by,
  }).returning();
  await tx.insert(invoiceLines).values(items.map((l, i) => ({ ...l, invoiceId: inv.id, amountCents: lineAmount(l), sortOrder: i })));
  const [after] = await tx.update(levelBillingAgreements).set({ billedCount: a.billedCount + 1, nextBillDate: levelBillDate(a.nextBillDate, 1, a.billingDay), updatedAt: new Date() })
    .where(eq(levelBillingAgreements.id, a.id)).returning();
  return { invoice: inv, agreement: after };
}

/**
 * Once a day (with the other scheduled checks): each active agreement makes the invoices that have come due,
 * dated today. The office hears how many; auto-send sends them on each customer's schedule.
 */
export async function runLevelBilling(now = new Date()) {
  const due = await db.select({ id: levelBillingAgreements.id, companyId: levelBillingAgreements.companyId, tz: companies.timezone })
    .from(levelBillingAgreements).innerJoin(companies, eq(companies.id, levelBillingAgreements.companyId))
    .where(and(eq(levelBillingAgreements.status, "active"), eq(levelBillingAgreements.autoCreate, true), sql`${levelBillingAgreements.billedCount} < ${levelBillingAgreements.invoiceCount}`,
      lte(levelBillingAgreements.nextBillDate, sql`(${now.toISOString()}::timestamptz at time zone 'UTC')::date + 1`)));
  const made = new Map<string, { n: number; cents: number }>();
  for (const row of due) {
    const today = localParts(now, row.tz ?? "America/Chicago").date;
    try {
      await db.transaction(async (tx) => {
        let [a] = await tx.select().from(levelBillingAgreements).where(eq(levelBillingAgreements.id, row.id)).for("update");
        // A run missed (the server was down): each invoice that came due is made, dated today.
        for (let i = 0; i < 24 && a.status === "active" && a.autoCreate && a.billedCount < a.invoiceCount && a.nextBillDate <= today; i++) {
          const r = await makeLevelInvoice(tx, a, today, null);
          a = r.agreement;
          const m = made.get(row.companyId) ?? { n: 0, cents: 0 };
          made.set(row.companyId, { n: m.n + 1, cents: m.cents + r.invoice.totalCents });
        }
      });
    } catch (e) {
      console.error("level billing invoice failed", row.id, e);
    }
  }
  for (const [companyId, m] of made) {
    notify(companyId, await staffWithRole(companyId, "manager", "customers"), {
      kind: "billing.level_billing",
      title: `Made ${m.n} level billing invoice${m.n === 1 ? "" : "s"} (${formatMoney(m.cents)})`,
      body: "They go out on each customer's auto-send schedule. Customers without one wait as drafts on Invoices.",
      link: { screen: "invoices" },
    });
  }
  return [...made.values()].reduce((s, m) => s + m.n, 0);
}

/* ───────────── Links: packages, recurring work orders, work orders ───────────── */

/** Open work orders not on a live invoice yet (the ones a link or unlink changes). */
const stillToDo = and(inArray(visits.status, ["open", "on_site"]), sql`not exists (select 1 from invoices i where i.id = ${visits.invoiceId} and i.status <> 'void')`);

async function linkPackage(tx: Tx, a: Agreement, propertyPackageId: string) {
  const [e] = await tx.select().from(propertyPackages).where(and(eq(propertyPackages.id, propertyPackageId), eq(propertyPackages.companyId, a.companyId)));
  if (!e) notFound("Package");
  if (e.customerId !== a.customerId) throw new HttpError(400, "That package is on another customer's property");
  if (a.propertyId && e.propertyId !== a.propertyId) throw new HttpError(400, "That package is on another property");
  await tx.update(propertyPackages).set({ levelAgreementId: a.id, updatedAt: new Date() }).where(eq(propertyPackages.id, e.id));
  const rows = await tx.update(visits).set({ billing: "level", levelAgreementId: a.id, updatedAt: new Date() })
    .where(and(eq(visits.propertyPackageId, e.id), ne(visits.billing, "none"), stillToDo)).returning({ id: visits.id });
  return rows.length;
}

async function linkSeries(tx: Tx, a: Agreement, seriesId: string) {
  const s = await ensureSeries(tx, a.companyId, seriesId);
  if (s.template.fields.customerId !== a.customerId) throw new HttpError(400, "That recurring work order is another customer's");
  if (a.propertyId && s.template.fields.propertyId && s.template.fields.propertyId !== a.propertyId) throw new HttpError(400, "That recurring work order is at another property");
  await tx.update(visitSeries).set({ template: { ...s.template, fields: { ...s.template.fields, billing: "level", levelAgreementId: a.id } } }).where(eq(visitSeries.id, s.id));
  const rows = await tx.update(visits).set({ billing: "level", levelAgreementId: a.id, updatedAt: new Date() })
    .where(and(eq(visits.seriesId, s.id), eq(visits.companyId, a.companyId), ne(visits.billing, "none"), stillToDo)).returning({ id: visits.id });
  return rows.length;
}

/** Packages and recurring work orders that bill by it. */
async function linksOf(tx: Db, agreementId: string) {
  const pk = await tx.select({ id: propertyPackages.id, name: propertyPackages.packageName, status: propertyPackages.status, propertyId: propertyPackages.propertyId })
    .from(propertyPackages).where(eq(propertyPackages.levelAgreementId, agreementId));
  const sr = await tx.select({ id: visitSeries.id, label: visitSeries.label, template: visitSeries.template, stoppedAt: visitSeries.stoppedAt }).from(visitSeries)
    .where(sql`${visitSeries.template}->'fields'->>'levelAgreementId' = ${agreementId}`);
  return {
    packages: pk.map((p) => ({ id: p.id, name: p.name, status: p.status, propertyId: p.propertyId })),
    series: sr.map((s) => ({ id: s.id, label: s.label, title: s.template.fields.title, stopped: !!s.stoppedAt })),
  };
}

/** Moves (or ends) its links: packages, recurring work orders and the open work orders (dated `from` on, when given). */
async function moveLinks(tx: Tx, a: Agreement, to: string | null, o: { from?: string; allWorkOrders?: boolean } = {}) {
  await tx.update(propertyPackages).set({ levelAgreementId: to, updatedAt: new Date() }).where(eq(propertyPackages.levelAgreementId, a.id));
  const fields = to ? sql`jsonb_build_object('billing', 'level', 'levelAgreementId', ${to}::text)` : sql`jsonb_build_object('billing', 'invoice', 'levelAgreementId', null)`;
  await tx.update(visitSeries).set({ template: sql`jsonb_set(${visitSeries.template}, '{fields}', (${visitSeries.template}->'fields') || ${fields})` })
    .where(sql`${visitSeries.template}->'fields'->>'levelAgreementId' = ${a.id}`);
  const which = o.allWorkOrders ? eq(visits.levelAgreementId, a.id)
    : and(eq(visits.levelAgreementId, a.id), stillToDo, o.from ? sql`${visits.date} >= ${o.from}::date` : undefined);
  const rows = await tx.update(visits).set(to ? { levelAgreementId: to, updatedAt: new Date() } : { billing: "invoice", levelAgreementId: null, updatedAt: new Date() })
    .where(which).returning({ id: visits.id });
  return rows.length;
}

/* ───────────── Saving ───────────── */

async function checkTermsInput(tx: Db, companyId: string, customerId: string, body: LevelAgreementUpdate) {
  if (body.propertyId) {
    const [link] = await tx.select({ id: propertyAssignments.id }).from(propertyAssignments)
      .where(and(eq(propertyAssignments.propertyId, body.propertyId), eq(propertyAssignments.customerId, customerId), eq(propertyAssignments.companyId, companyId)));
    if (!link) throw new HttpError(400, "That property isn't one of this customer's");
  }
  const ids = body.services.map((s) => s.serviceTypeId);
  const found = await tx.select({ id: serviceTypes.id }).from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), inArray(serviceTypes.id, ids)));
  if (found.length !== new Set(ids).size) throw new HttpError(400, "One of those services isn't on the price list");
}

const termValues = (b: LevelAgreementUpdate) => ({
  propertyId: b.propertyId ?? null, reference: b.reference ?? null, name: b.name,
  services: b.services.map((s) => ({ serviceTypeId: s.serviceTypeId, description: s.description, visits: s.visits, totalCents: s.totalCents })),
  discountCents: b.discountCents, invoiceCount: b.invoiceCount, autoCreate: b.autoCreate, notes: b.notes ?? null,
});

async function nextNumber(tx: Tx, companyId: string) {
  const [{ n }] = await tx.select({ n: sql<number>`coalesce(max(${levelBillingAgreements.number}), 0)::int` }).from(levelBillingAgreements).where(eq(levelBillingAgreements.companyId, companyId));
  return Number(n) + 1;
}

export async function createAgreement(companyId: string, body: LevelAgreementInput, by: string) {
  await customerInCompany(db, companyId, body.customerId);
  await checkTermsInput(db, companyId, body.customerId, body);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`level:${companyId}`}))`);
    const [a] = await tx.insert(levelBillingAgreements).values({
      companyId, number: await nextNumber(tx, companyId), customerId: body.customerId, ...termValues(body),
      firstBillDate: body.firstBillDate, billingDay: levelDay(body.firstBillDate), nextBillDate: body.firstBillDate, createdById: by,
    }).returning();
    let linked = 0;
    if (body.propertyPackageId) linked += await linkPackage(tx, a, body.propertyPackageId);
    if (body.seriesId) linked += await linkSeries(tx, a, body.seriesId);
    return { id: a.id, linked };
  });
}

async function lockAgreement(tx: Tx, companyId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound("Level billing agreement");
  const [a] = await tx.select().from(levelBillingAgreements).where(and(eq(levelBillingAgreements.id, id), eq(levelBillingAgreements.companyId, companyId))).for("update");
  if (!a) notFound("Level billing agreement");
  return a;
}
const settledText = (a: Agreement) => (a.status === "cancelled" ? "It's cancelled" : "It's ended");

/**
 * Edits or extends it. Once invoices are made the first date stays, there can't be fewer invoices than made, and
 * the total can't be less than billed so far; the invoices still to come take up the change.
 */
export async function updateAgreement(companyId: string, id: string, body: LevelAgreementUpdate) {
  return db.transaction(async (tx) => {
    const a = await lockAgreement(tx, companyId, id);
    if (a.settledAt || a.status === "ended") throw new HttpError(400, "It's settled up and ended; renew it for a new term");
    if (a.status === "cancelled") throw new HttpError(400, "It's cancelled");
    await checkTermsInput(tx, companyId, a.customerId, body);
    const started = a.billedCount > 0;
    if (started) {
      if (body.firstBillDate !== a.firstBillDate) throw new HttpError(400, "Its first invoice is made, so its first date stays. Change the number of invoices to make it longer or shorter");
      if (body.invoiceCount < a.billedCount) throw new HttpError(400, `${a.billedCount} of its invoices are made already, so it needs at least ${a.billedCount}`);
      const billed = await billedSoFar(tx, a);
      if (levelNetCents(body) < billed.netCents) throw new HttpError(400, `${formatMoney(billed.netCents)} is billed already, so the total can't be less`);
    }
    await tx.update(levelBillingAgreements).set({
      ...termValues(body),
      ...(started ? {} : { firstBillDate: body.firstBillDate, billingDay: levelDay(body.firstBillDate), nextBillDate: body.firstBillDate }),
      updatedAt: new Date(),
    }).where(eq(levelBillingAgreements.id, a.id));
    return { id: a.id };
  });
}

export async function pauseAgreement(companyId: string, id: string) {
  return db.transaction(async (tx) => {
    const a = await lockAgreement(tx, companyId, id);
    if (a.status !== "active") throw new HttpError(400, a.status === "paused" ? "It's paused already" : settledText(a));
    await tx.update(levelBillingAgreements).set({ status: "paused", pausedAt: new Date(), updatedAt: new Date() }).where(eq(levelBillingAgreements.id, a.id));
    return { id: a.id };
  });
}

/** Back on: invoices carry on from the next billing day (the months it was paused are added on at the end, not caught up). */
export async function resumeAgreement(companyId: string, id: string) {
  const today = await companyToday(companyId);
  return db.transaction(async (tx) => {
    const a = await lockAgreement(tx, companyId, id);
    if (a.status !== "paused") throw new HttpError(400, "It isn't paused");
    let next = a.nextBillDate;
    for (let i = 0; next < today && i < 1200; i++) next = levelBillDate(next, 1, a.billingDay);
    await tx.update(levelBillingAgreements).set({ status: "active", pausedAt: null, nextBillDate: next, updatedAt: new Date() }).where(eq(levelBillingAgreements.id, a.id));
    return { id: a.id, nextBillDate: next };
  });
}

/** Makes the next invoice now, ahead of its date (the one after keeps its own date). */
export async function billNow(companyId: string, id: string, by: string) {
  const today = await companyToday(companyId);
  return db.transaction(async (tx) => {
    const a = await lockAgreement(tx, companyId, id);
    if (a.status === "ended" || a.status === "cancelled") throw new HttpError(400, settledText(a));
    if (a.billedCount >= a.invoiceCount) throw new HttpError(400, `All ${a.invoiceCount} of its invoices are made. Extend it to bill more`);
    const r = await makeLevelInvoice(tx, a, today, by);
    return { invoiceId: r.invoice.id };
  });
}

/** Its draft invoices go (never sent, so never billed); a sent one stays (void it on the invoice if it was wrong). */
async function dropDrafts(tx: Tx, a: Agreement) {
  const drafts = await tx.delete(invoices).where(and(eq(invoices.levelAgreementId, a.id), eq(invoices.status, "draft"))).returning({ levelIndex: invoices.levelIndex });
  return drafts.filter((d) => d.levelIndex != null).length;
}

/** Stops it: no more invoices, unsent drafts deleted, its open work orders invoiced as usual. Then it's settled up. */
export async function cancelAgreement(companyId: string, id: string) {
  return db.transaction((tx) => cancelAgreementIn(tx, companyId, id));
}

/** The same, inside a transaction that's already open (its customer or property being made inactive). */
export async function cancelAgreementIn(tx: Tx, companyId: string, id: string) {
  const a = await lockAgreement(tx, companyId, id);
  if (a.status === "cancelled" || a.status === "ended") throw new HttpError(400, settledText(a));
  const dropped = await dropDrafts(tx, a);
  const moved = await moveLinks(tx, a, null);
  // Billed and done come out even (nothing billed, nothing done): nothing to settle, so it's settled now.
  const billed = await billedSoFar(tx, a);
  const work = levelWorkValue(terms(a), (await workDone(tx, a)).done);
  const even = billed.netCents === work.totalCents;
  await tx.update(levelBillingAgreements).set({
    status: "cancelled", cancelledAt: new Date(), billedCount: a.billedCount - dropped, updatedAt: new Date(),
    ...(even ? { settledAt: new Date(), settlement: { kind: "none" as const, amountCents: 0, diffCents: 0, note: "Nothing to settle: billed and done came out even.", by: null } } : {}),
  }).where(eq(levelBillingAgreements.id, a.id));
  return { id: a.id, draftsDeleted: dropped, workOrdersBackToInvoicing: moved, settled: even };
}

/** Deletes it, only while none of its invoices has been sent; its work orders go back to being invoiced. */
export async function deleteAgreement(companyId: string, id: string) {
  return db.transaction(async (tx) => {
    const a = await lockAgreement(tx, companyId, id);
    const [sent] = await tx.select({ n: sql<number>`count(*)::int` }).from(invoices).where(and(eq(invoices.levelAgreementId, a.id), ne(invoices.status, "draft")));
    if (Number(sent.n) > 0) throw new HttpError(400, "Its invoices have been sent, so it can't be deleted. Cancel it instead (its history stays)");
    await dropDrafts(tx, a);
    await moveLinks(tx, a, null, { allWorkOrders: true });
    await tx.update(levelBillingAgreements).set({ renewedFromId: null }).where(eq(levelBillingAgreements.renewedFromId, a.id));
    await tx.delete(levelBillingAgreements).where(eq(levelBillingAgreements.id, a.id));
    return { ok: true };
  });
}

/**
 * The next term: a copy starting the month after its last invoice (a year in its name moves on too). Its package,
 * recurring work orders, and open work orders dated from then on move to the new one.
 */
export async function renewAgreement(companyId: string, id: string, by: string) {
  return db.transaction(async (tx) => {
    const a = await lockAgreement(tx, companyId, id);
    if (a.status === "cancelled") throw new HttpError(400, "It's cancelled, so it can't be renewed. Add a new agreement instead");
    const [already] = await tx.select({ id: levelBillingAgreements.id, number: levelBillingAgreements.number }).from(levelBillingAgreements).where(eq(levelBillingAgreements.renewedFromId, a.id));
    if (already) throw new HttpError(400, `It's renewed already, as ${levelNumber(already.number)}`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`level:${companyId}`}))`);
    const first = levelBillDate(a.nextBillDate, Math.max(0, a.invoiceCount - a.billedCount), a.billingDay);
    const oldYear = a.firstBillDate.slice(0, 4), newYear = String(Number(oldYear) + Math.max(1, Number(first.slice(0, 4)) - Number(oldYear)));
    const name = a.name.includes(oldYear) ? a.name.replaceAll(oldYear, newYear) : a.name;
    const [n] = await tx.insert(levelBillingAgreements).values({
      companyId, number: await nextNumber(tx, companyId), customerId: a.customerId, propertyId: a.propertyId, reference: a.reference, name, services: a.services,
      discountCents: a.discountCents, invoiceCount: a.invoiceCount, autoCreate: a.autoCreate, notes: a.notes,
      firstBillDate: first, billingDay: a.billingDay, nextBillDate: first, renewedFromId: a.id, createdById: by,
    }).returning();
    const moved = await moveLinks(tx, a, n.id, { from: first });
    return { id: n.id, number: n.number, workOrdersMoved: moved };
  });
}

/**
 * Settles up once its last invoice is made (or it's cancelled): a final invoice for work done beyond what was
 * billed, a credit for what was billed beyond the work done, or let go. The office picks; Crewdesk suggests.
 */
export async function settleAgreement(companyId: string, id: string, body: LevelSettleInput, by: string) {
  const today = await companyToday(companyId);
  const out = await db.transaction(async (tx) => {
    const a = await lockAgreement(tx, companyId, id);
    if (a.settledAt) throw new HttpError(400, "It's settled up already");
    if (!needsSettle(a)) throw new HttpError(400, "Settle up once its last invoice is made, or it's cancelled");
    const billed = await billedSoFar(tx, a);
    const work = levelWorkValue(terms(a), (await workDone(tx, a)).done);
    const diffCents = billed.netCents - work.totalCents;
    let invoiceId: string | undefined, creditId: string | undefined;
    if (body.kind === "invoice") {
      // On the service furthest behind (its income account and tax), else the first.
      const gap = work.byService.map((w, i) => ({ i, cents: w.valueCents - (billed.byService[w.serviceTypeId] ?? 0) })).sort((x, y) => y.cents - x.cents)[0];
      const s = a.services[gap?.i ?? 0];
      const [t] = await tx.select().from(serviceTypes).where(eq(serviceTypes.id, s.serviceTypeId));
      const [customer] = await tx.select().from(customers).where(eq(customers.id, a.customerId));
      const [property] = a.propertyId ? await tx.select().from(properties).where(eq(properties.id, a.propertyId)) : [];
      const settings = await billingSettings(companyId, tx);
      const line = {
        serviceTypeId: s.serviceTypeId, description: `Settle-up for ${a.name} (${levelNumber(a.number)}): work done beyond what was billed`, quantity: 1, unitPriceCents: body.amountCents, serviceDate: today,
        incomeAccountCode: t?.incomeAccountCode ?? "4000", taxRate: lineTaxRate(t?.taxable, taxRateFor({ settings, customer, property })),
      };
      const totals = invoiceTotals([line], "none", 0);
      const custom = await newRecordCustom(companyId, "invoice", undefined, [{ target: "customer", values: customer?.custom }]);
      const [inv] = await tx.insert(invoices).values({
        custom, companyId, customerId: a.customerId, propertyId: a.propertyId, issueDate: today, dueDate: addDays(today, customer?.termsDays ?? settings.termsDays),
        notes: `Settle-up for level billing ${levelNumber(a.number)}.`, ...totals, levelAgreementId: a.id, levelIndex: null, createdById: by,
      }).returning();
      await tx.insert(invoiceLines).values({ ...line, invoiceId: inv.id, amountCents: lineAmount(line), sortOrder: 0 });
      invoiceId = inv.id;
    } else if (body.kind === "credit") {
      const [c] = await tx.insert(customerCredits).values({
        companyId, number: await nextCreditNumber(tx, companyId), customerId: a.customerId, propertyId: a.propertyId, amountCents: body.amountCents,
        reason: "billing_correction", description: `Level billing settle-up: ${a.name} (${levelNumber(a.number)})`, note: body.note ?? null, issuedOn: today, createdById: by,
      }).returning();
      creditId = c.id;
    }
    // Its open work orders (not moved to a renewal) are invoiced as usual from now on.
    await moveLinks(tx, a, null);
    await tx.update(levelBillingAgreements).set({
      status: a.status === "cancelled" ? "cancelled" : "ended", settledAt: new Date(), updatedAt: new Date(),
      settlement: { kind: body.kind, amountCents: body.kind === "none" ? 0 : body.amountCents, diffCents, invoiceId, creditId, note: body.note ?? null, by },
    }).where(eq(levelBillingAgreements.id, a.id));
    return { id: a.id, invoiceId, creditId };
  });
  if (out.creditId) queueBillingSync(() => syncCredit(companyId, out.creditId!, by));
  return out;
}

/** Links a package on a property, or a recurring work order, to it (and their open work orders). */
export async function linkAgreement(companyId: string, id: string, o: { propertyPackageId?: string; seriesId?: string }) {
  return db.transaction(async (tx) => {
    const a = await lockAgreement(tx, companyId, id);
    if (a.status === "ended" || a.status === "cancelled") throw new HttpError(400, settledText(a));
    const linked = o.propertyPackageId ? await linkPackage(tx, a, o.propertyPackageId) : await linkSeries(tx, a, o.seriesId!);
    return { linked };
  });
}

/** Takes a package or recurring work order off it: their open work orders are invoiced as usual. */
export async function unlinkAgreement(companyId: string, id: string, o: { propertyPackageId?: string; seriesId?: string }) {
  return db.transaction(async (tx) => {
    const a = await lockAgreement(tx, companyId, id);
    if (o.propertyPackageId) {
      await tx.update(propertyPackages).set({ levelAgreementId: null, updatedAt: new Date() }).where(and(eq(propertyPackages.id, o.propertyPackageId), eq(propertyPackages.levelAgreementId, a.id)));
      const rows = await tx.update(visits).set({ billing: "invoice", levelAgreementId: null, updatedAt: new Date() })
        .where(and(eq(visits.propertyPackageId, o.propertyPackageId), eq(visits.levelAgreementId, a.id), stillToDo)).returning({ id: visits.id });
      return { unlinked: rows.length };
    }
    await tx.update(visitSeries).set({ template: sql`jsonb_set(${visitSeries.template}, '{fields}', (${visitSeries.template}->'fields') || jsonb_build_object('billing', 'invoice', 'levelAgreementId', null))` })
      .where(and(eq(visitSeries.id, o.seriesId!), sql`${visitSeries.template}->'fields'->>'levelAgreementId' = ${a.id}`));
    const rows = await tx.update(visits).set({ billing: "invoice", levelAgreementId: null, updatedAt: new Date() })
      .where(and(eq(visits.seriesId, o.seriesId!), eq(visits.levelAgreementId, a.id), stillToDo)).returning({ id: visits.id });
    return { unlinked: rows.length };
  });
}

/** Whether a package's new rounds (or a series' new work orders) go on this agreement: only while it's running. */
export async function liveAgreement(tx: Db, id: string | null | undefined) {
  if (!id) return null;
  const [a] = await tx.select({ id: levelBillingAgreements.id, status: levelBillingAgreements.status }).from(levelBillingAgreements).where(eq(levelBillingAgreements.id, id));
  return a && (a.status === "active" || a.status === "paused") ? a.id : null;
}

/* ───────────── What the pages show ───────────── */

/** Several agreements' billed and done (for the list), in a few queries. */
async function standings(rows: Agreement[]) {
  const ids = rows.map((a) => a.id);
  const out = new Map<string, { billedCents: number; workCents: number; invoicesMade: number }>();
  if (!ids.length) return out;
  const inv = await db.select({ id: invoices.levelAgreementId, net: sql<number>`coalesce(sum(${invoices.subtotalCents} - ${invoices.discountCents}), 0)::int`, n: sql<number>`count(*)::int` })
    .from(invoices).where(and(inArray(invoices.levelAgreementId, ids), isNotNull(invoices.levelIndex), ne(invoices.status, "void"))).groupBy(invoices.levelAgreementId);
  const work = await db.select({ agreementId: visits.levelAgreementId, visitId: visits.id, serviceTypeId: visitLines.serviceTypeId }).from(visits)
    .innerJoin(visitLines, eq(visitLines.visitId, visits.id))
    .where(and(inArray(visits.levelAgreementId, ids), eq(visits.billing, "level"), eq(visits.status, "completed")));
  for (const a of rows) {
    const per = new Map<string, Set<string>>();
    for (const w of work) if (w.agreementId === a.id && w.serviceTypeId) per.set(w.serviceTypeId, (per.get(w.serviceTypeId) ?? new Set()).add(w.visitId));
    const done: Record<string, number> = {};
    for (const [k, v] of per) done[k] = v.size;
    const i = inv.find((x) => x.id === a.id);
    out.set(a.id, { billedCents: Number(i?.net ?? 0), workCents: levelWorkValue(terms(a), done).totalCents, invoicesMade: Number(i?.n ?? 0) });
  }
  return out;
}

async function names(rows: Agreement[]) {
  const cs = rows.length ? await db.select().from(customers).where(inArray(customers.id, [...new Set(rows.map((a) => a.customerId))])) : [];
  const pIds = [...new Set(rows.map((a) => a.propertyId).filter((x): x is string => !!x))];
  const ps = pIds.length ? await db.select().from(properties).where(inArray(properties.id, pIds)) : [];
  return {
    customer: (a: Agreement) => { const c = cs.find((x) => x.id === a.customerId); return c ? { id: c.id, name: customerName(c) } : { id: a.customerId, name: "" }; },
    property: (a: Agreement) => { const p = ps.find((x) => x.id === a.propertyId); return p ? { id: p.id, address: formatAddress(p) } : null; },
  };
}

const summary = (a: Agreement, today: string) => {
  const plan = levelInvoicePlan(terms(a), { byService: {}, discountCents: 0, count: 0 });
  return {
    id: a.id, number: a.number, label: levelNumber(a.number), reference: a.reference, name: a.name, status: a.status, stage: levelStage(a, today),
    eachCents: plan[0] ?? 0, totalCents: levelNetCents(a), invoiceCount: a.invoiceCount, billedCount: a.billedCount,
    nextBillDate: a.status === "active" || a.status === "paused" ? (a.billedCount < a.invoiceCount ? a.nextBillDate : null) : null,
    lastBillDate: lastBillDate(a), firstBillDate: a.firstBillDate, autoCreate: a.autoCreate, needsSettle: needsSettle(a), settled: !!a.settledAt,
  };
};

/** The Level Billing page: every agreement, with where it stands. */
export async function agreementList(companyId: string, o: { customerId?: string } = {}) {
  const today = await companyToday(companyId);
  const rows = await db.select().from(levelBillingAgreements)
    .where(and(eq(levelBillingAgreements.companyId, companyId), o.customerId ? eq(levelBillingAgreements.customerId, o.customerId) : undefined))
    .orderBy(desc(levelBillingAgreements.number));
  const st = await standings(rows);
  const nm = await names(rows);
  return {
    today,
    agreements: rows.map((a) => {
      const s = st.get(a.id)!;
      return { ...summary(a, today), customer: nm.customer(a), property: nm.property(a), billedCents: s.billedCents, workCents: s.workCents, diffCents: s.billedCents - s.workCents };
    }),
  };
}

/** A customer's agreements a work order can go on (running ones), for the work order form. */
export async function agreementsFor(companyId: string, customerId: string) {
  const rows = await db.select().from(levelBillingAgreements)
    .where(and(eq(levelBillingAgreements.companyId, companyId), eq(levelBillingAgreements.customerId, customerId), inArray(levelBillingAgreements.status, ["active", "paused"])))
    .orderBy(desc(levelBillingAgreements.number));
  return rows.map((a) => ({ id: a.id, number: a.number, label: levelNumber(a.number), name: a.name, propertyId: a.propertyId, status: a.status, serviceTypeIds: a.services.map((s) => s.serviceTypeId) }));
}

/** One agreement's page: its terms, invoices, the work done, billed against done, what's to come, and its links. */
export async function agreementView(companyId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound("Level billing agreement");
  const [a] = await db.select().from(levelBillingAgreements).where(and(eq(levelBillingAgreements.id, id), eq(levelBillingAgreements.companyId, companyId)));
  if (!a) notFound("Level billing agreement");
  const today = await companyToday(companyId);
  const billed = await billedSoFar(db, a);
  const done = await workDone(db, a);
  const value = levelWorkValue(terms(a), done.done);
  const standing = levelStanding(billed.netCents, value.totalCents);
  const plan = levelInvoicePlan(terms(a), billed);
  const nm = await names([a]);
  const invs = await db.select().from(invoices).where(eq(invoices.levelAgreementId, a.id)).orderBy(asc(invoices.issueDate), asc(invoices.createdAt));
  const open = await db.select({ id: visits.id, number: visits.number, title: visits.title, date: visits.date, status: visits.status }).from(visits)
    .where(and(eq(visits.levelAgreementId, a.id), inArray(visits.status, ["open", "on_site"]))).orderBy(sql`${visits.date} nulls last`, asc(visits.number)).limit(100);
  const renewedTo = (await db.select({ id: levelBillingAgreements.id, number: levelBillingAgreements.number }).from(levelBillingAgreements).where(eq(levelBillingAgreements.renewedFromId, a.id)))[0] ?? null;
  const renewedFrom = a.renewedFromId ? (await db.select({ id: levelBillingAgreements.id, number: levelBillingAgreements.number }).from(levelBillingAgreements).where(eq(levelBillingAgreements.id, a.renewedFromId)))[0] ?? null : null;
  const running = a.status === "active" || a.status === "paused";
  const upcoming = running ? plan.map((cents, i) => ({ index: a.billedCount + i + 1, on: levelBillDate(a.nextBillDate, i, a.billingDay), cents })) : [];
  const settleUp = needsSettle(a) ? levelSettleSuggestion(standing.diffCents) : null;
  return {
    ...summary(a, today), today, notes: a.notes, propertyId: a.propertyId, customer: nm.customer(a), property: nm.property(a),
    discountCents: a.discountCents, billingDay: a.billingDay,
    services: a.services.map((s) => {
      const w = value.byService.find((x) => x.serviceTypeId === s.serviceTypeId)!;
      return { ...s, done: w.done, extra: w.extra, workCents: w.valueCents, billedCents: billed.byService[s.serviceTypeId] ?? 0 };
    }),
    billedCents: billed.netCents, workCents: value.totalCents, diffCents: standing.diffCents, standing: standing.state,
    invoices: invs.map((i) => ({ id: i.id, number: i.number, status: i.status, issueDate: i.issueDate, dueDate: i.dueDate, totalCents: i.totalCents, balanceCents: invoiceBalance(i), levelIndex: i.levelIndex })),
    upcoming,
    workDone: done.visits.map(({ completedAt: _c, ...v }) => ({ ...v, label: visitNumber(v.number) })),
    openWorkOrders: open.map((v) => ({ ...v, label: visitNumber(v.number), overdue: !!v.date && v.date < today })),
    links: await linksOf(db, a.id),
    renewedTo: renewedTo ? { id: renewedTo.id, label: levelNumber(renewedTo.number) } : null,
    renewedFrom: renewedFrom ? { id: renewedFrom.id, label: levelNumber(renewedFrom.number) } : null,
    settleUp, settlement: a.settlement, settledAt: a.settledAt, cancelledAt: a.cancelledAt, pausedAt: a.pausedAt,
    canDelete: invs.every((i) => i.status === "draft"),
  };
}

/**
 * What the customer portal shows of their agreements: the plan, the monthly amount, invoices so far, the next
 * invoice's date and the services done. Never the running balance (it swings during the year by design).
 */
export async function portalAgreements(customerIds: string[]) {
  if (!customerIds.length) return [];
  const rows = await db.select().from(levelBillingAgreements)
    .where(and(inArray(levelBillingAgreements.customerId, customerIds), or(inArray(levelBillingAgreements.status, ["active", "paused"]), and(eq(levelBillingAgreements.status, "ended"), sql`${levelBillingAgreements.settledAt} > now() - interval '120 days'`))))
    .orderBy(desc(levelBillingAgreements.number)).limit(20);
  const nm = await names(rows);
  const out = [];
  for (const a of rows) {
    const [sent] = await db.select({ n: sql<number>`count(*)::int` }).from(invoices)
      .where(and(eq(invoices.levelAgreementId, a.id), isNotNull(invoices.levelIndex), inArray(invoices.status, ["sent", "partial", "paid"])));
    const done = await workDone(db, a);
    const plan = levelInvoicePlan(terms(a));
    out.push({
      id: a.id, customerId: a.customerId, label: levelNumber(a.number), name: a.name, status: a.status === "paused" ? "paused" : a.status === "ended" ? "ended" : "active",
      monthlyCents: plan[0] ?? 0, invoiceCount: a.invoiceCount, invoicesSent: Number(sent.n),
      nextBillDate: a.status === "active" && a.billedCount < a.invoiceCount ? a.nextBillDate : null,
      property: nm.property(a)?.address ?? null,
      services: a.services.map((s) => ({ description: s.description, visits: s.visits })),
      workDone: done.visits.slice(-60).map((v) => ({ on: v.on, title: v.title })),
    });
  }
  return out;
}

/** The customer page: their agreements in short. */
export async function customerAgreements(companyId: string, customerId: string) {
  return (await agreementList(companyId, { customerId })).agreements;
}

