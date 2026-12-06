/**
 * Changing what properties pay for a package's rounds once it's on. One property at a time (Edit prices on its
 * package), or every property on a package at once (Resources → Packages → Change prices), by a percentage or an
 * amount, with a preview first and, when the office asks for it, a notice to each customer.
 *
 * Each round keeps a regular price (what it renews at) and, when it differs, this season's price. "permanent" changes
 * both from now on; "renewal" changes the regular price only (this season stays as it is); "temporary" changes this
 * season's only. A round already started, done or invoiced keeps what it was charged.
 */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  PRICE_STARTS_TEXT, TEXT_HOURS, TRIP_CHARGE_LABEL, changedPrice, contactWays, customerName, formatAddress, formatMoney, lineAmount, pickWays, roundMissed,
  type PackageBulkPricesInput, type PackagePriceChange, type PriceNotice,
} from "@crewdesk/shared";
import { db } from "../db";
import {
  companies, customers, employees, packageLines, packagePriceNotices, packagePriceRuns, packages, properties, propertyPackagePriceChanges, propertyPackageRounds, propertyPackages, visitLines, visits,
} from "../db/schema";
import { billToEmailFor } from "./billTo";
import { emailTransport } from "./channels";
import type { Tx } from "./crm";
import { HttpError } from "./errors";
import { companyToday } from "./payRates";
import { renderTemplateEmail, sendTemplateEmail, sendTemplateText, templateVars, fillTemplateText } from "./templates";
import { textNumberFor, textingConfig } from "./texting";
import { localParts } from "./tz";

type RoundSetting = typeof propertyPackageRounds.$inferSelect;
type Package = typeof packages.$inferSelect;
type Customer = typeof customers.$inferSelect;

/** What a round costs this season: its own price for the season while it has one, else its regular price. */
export const seasonPrice = (r: Pick<RoundSetting, "unitPriceCents" | "seasonPriceCents">) => r.seasonPriceCents ?? r.unitPriceCents;

/** A round can still take a new price this season: no work order yet, or one that's waiting, scheduled or on hold, and not invoiced. */
export const roundIsOpen = (v: { status: string; invoiceId: string | null } | undefined | null) => !v || ((v.status === "open" || v.status === "held") && !v.invoiceId);

/**
 * A round's two prices after a change to `want`. Null: a temporary price can't change a round that's already
 * started, done or invoiced.
 */
export function nextPrices(kind: PackagePriceChange, now: { regular: number | null; season: number | null; open: boolean }, want: number): { regular: number | null; season: number | null } | null {
  if (kind === "temporary" && !now.open) return want === now.season ? { regular: now.regular, season: now.season } : null;
  return { regular: kind === "temporary" ? now.regular : want, season: kind === "renewal" || !now.open ? now.season : want };
}

/**
 * The prices asked for, put on one property's package: the saved prices, a line in its history for each round that
 * changed, and the round's own line on its work order when it's still to come (a trip charge or a line added by hand
 * stays). Rounds whose prices wouldn't change are left alone.
 */
export async function changeRoundPrices(tx: Tx, o: { companyId: string; me: string | null; enrollmentId: string; kind: PackagePriceChange; wants: { roundId: string; unitPriceCents: number }[]; runId?: string | null }) {
  const rounds = await tx.select({ r: propertyPackageRounds, round: packageLines }).from(propertyPackageRounds).innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId))
    .where(eq(propertyPackageRounds.propertyPackageId, o.enrollmentId));
  const mine = await tx.select({ id: visits.id, roundId: visits.packageRoundId, status: visits.status, invoiceId: visits.invoiceId }).from(visits)
    .where(and(eq(visits.propertyPackageId, o.enrollmentId), ne(visits.status, "cancelled")));
  // `rounds`: whose price changed. `workOrders`: that took it. `leftAlone`: already done, so left as charged this season.
  const out = { rounds: 0, workOrders: 0, leftAlone: 0 };
  const now = new Date();
  for (const want of o.wants) {
    const x = rounds.find((y) => y.round.id === want.roundId);
    if (!x || !x.r.included) throw new HttpError(400, "One of those rounds isn't one this property gets");
    const v = mine.find((m) => m.roundId === x.round.id);
    const open = roundIsOpen(v);
    const regular = x.r.unitPriceCents, was = seasonPrice(x.r);
    const next = nextPrices(o.kind, { regular, season: was, open }, want.unitPriceCents);
    if (!next) throw new HttpError(400, `${x.round.description} is already started, done or invoiced this season, so a temporary price can't change it. Make it a permanent change to set what it renews at.`);
    if (next.regular === regular && next.season === was) continue;
    await tx.update(propertyPackageRounds).set({ unitPriceCents: next.regular, seasonPriceCents: next.season === next.regular ? null : next.season })
      .where(and(eq(propertyPackageRounds.propertyPackageId, o.enrollmentId), eq(propertyPackageRounds.roundId, x.round.id)));
    await tx.insert(propertyPackagePriceChanges).values({
      companyId: o.companyId, propertyPackageId: o.enrollmentId, roundId: x.round.id, roundName: x.round.description, kind: o.kind,
      fromCents: was, toCents: next.season, regularFromCents: regular, regularToCents: next.regular, runId: o.runId ?? null, byId: o.me,
    });
    out.rounds += 1;
    if (o.kind === "renewal") continue;
    if (!open) { out.leftAlone += 1; continue; }
    if (!v || next.season == null) continue;
    const lines = await tx.select().from(visitLines).where(eq(visitLines.visitId, v.id)).orderBy(asc(visitLines.sortOrder));
    const line = lines.find((l) => l.serviceTypeId === x.round.serviceTypeId && l.description !== TRIP_CHARGE_LABEL) ?? lines.find((l) => l.description !== TRIP_CHARGE_LABEL);
    if (!line || line.unitPriceCents === next.season) continue;
    const amountCents = lineAmount({ quantity: line.quantity, unitPriceCents: next.season });
    await tx.update(visitLines).set({ unitPriceCents: next.season, amountCents }).where(eq(visitLines.id, line.id));
    await tx.update(visits).set({ totalCents: lines.reduce((s, l) => s + (l.id === line.id ? amountCents : l.amountCents), 0), updatedAt: now }).where(eq(visits.id, v.id));
    out.workOrders += 1;
  }
  if (out.rounds) await tx.update(propertyPackages).set({ updatedAt: now }).where(eq(propertyPackages.id, o.enrollmentId));
  return out;
}

// ───── One change for every property on a package ─────

type Executor = Pick<Tx, "select" | "execute">;
export type BulkRound = {
  roundId: string; name: string; quantity: number; open: boolean;
  /** The price to ask for, and each of the round's two prices before and after. */
  wantCents: number; regularFromCents: number; regularToCents: number; seasonFromCents: number; seasonToCents: number;
  /**
   * The price before and after, as the customer is told it. Before: what the round costs them this season when the
   * change starts now (this season only, or from now on for a round still to come); else its regular price.
   */
  toldFromCents: number; toldToCents: number;
};
export type BulkRow = {
  enrollmentId: string; customer: { id: string; name: string }; property: { id: string; address: string };
  /** As asked; or "renewal" for a season that's over and waiting on a call (only what it renews at can change). */
  kind: PackagePriceChange;
  paused: boolean; toCall: boolean; levelBilling: boolean; prepaid: boolean;
  rounds: BulkRound[];
  /** This season's rounds still to come, and a whole season at the regular prices: before and after. */
  comingFromCents: number; comingToCents: number; renewsFromCents: number; renewsToCents: number;
  /** The total the customer is told, on the same footing as the rounds': the two differ by what the rounds listed differ by. */
  toldFromCents: number; toldToCents: number;
};
export type BulkPlan = { rows: BulkRow[]; skipped: { enrollmentId: string; customer: { id: string; name: string }; property: { id: string; address: string }; reason: string }[] };

/**
 * What a change would do to each property on the package, without doing it. Everyone whose package is running or
 * paused, and anyone whose season is over and who's waiting on a call about renewing (for those, only what it renews at).
 */
export async function planBulk(x: Executor, companyId: string, pkg: Package, body: Pick<PackageBulkPricesInput, "kind" | "by" | "value" | "roundTo" | "roundIds">): Promise<BulkPlan> {
  const today = await companyToday(companyId);
  const es = await x.select({ e: propertyPackages, p: properties, c: customers }).from(propertyPackages)
    .innerJoin(properties, eq(properties.id, propertyPackages.propertyId)).innerJoin(customers, eq(customers.id, propertyPackages.customerId))
    .where(and(eq(propertyPackages.companyId, companyId), eq(propertyPackages.packageId, pkg.id), inArray(propertyPackages.status, ["active", "paused", "pending", "ended"])))
    .orderBy(asc(customers.lastName), asc(customers.firstName), asc(properties.street));
  const ids = es.map((r) => r.e.id);
  if (!ids.length) return { rows: [], skipped: [] };
  const renewed = new Set((await x.select({ from: propertyPackages.renewedFromId }).from(propertyPackages).where(inArray(propertyPackages.renewedFromId, ids))).map((r) => r.from));
  const settings = await x.select({ r: propertyPackageRounds, l: packageLines }).from(propertyPackageRounds).innerJoin(packageLines, eq(packageLines.id, propertyPackageRounds.roundId))
    .where(inArray(propertyPackageRounds.propertyPackageId, ids)).orderBy(asc(packageLines.sortOrder));
  const made = await x.select({ propertyPackageId: visits.propertyPackageId, roundId: visits.packageRoundId, status: visits.status, invoiceId: visits.invoiceId }).from(visits)
    .where(and(inArray(visits.propertyPackageId, ids), ne(visits.status, "cancelled")));
  // Paid ahead for this package (a prepayment with money still on it): flagged, for the office to decide.
  const paid = (await x.execute<{ customer_id: string; property_id: string | null; property_ids: string[] | null }>(sql`
    select customer_id, property_id, property_ids from prepayments
    where company_id = ${companyId} and status = 'open' and ${pkg.id}::uuid = any(package_ids) and amount_cents - applied_cents - refunded_cents > 0`)).rows;
  const prepaid = (customerId: string, propertyId: string) => paid.some((r) => r.customer_id === customerId && (r.property_id === propertyId || (r.property_ids ?? []).includes(propertyId) || (!r.property_id && !(r.property_ids ?? []).length)));
  const only = body.roundIds?.length ? new Set(body.roundIds) : null;
  const plan: BulkPlan = { rows: [], skipped: [] };
  for (const { e, p, c } of es) {
    // A season that's over only counts while it's waiting on a call (not renewed yet): its regular prices are what it renews at.
    const over = e.status === "ended";
    if (over && (!e.callToRenew || renewed.has(e.id))) continue;
    const who = { enrollmentId: e.id, customer: { id: c.id, name: customerName(c) }, property: { id: p.id, address: formatAddress(p) } };
    if (e.status === "pending") { plan.skipped.push({ ...who, reason: "Starts at renewal, at the prices the customer accepted" }); continue; }
    if (over && body.kind === "temporary") { plan.skipped.push({ ...who, reason: "Its season is over (waiting on a call about renewing)" }); continue; }
    const kind: PackagePriceChange = over ? "renewal" : body.kind;
    const mine = settings.filter((s) => s.r.propertyPackageId === e.id && s.r.included && s.r.unitPriceCents != null);
    const row: BulkRow = { ...who, kind, paused: e.status === "paused", toCall: over, levelBilling: !!e.levelAgreementId, prepaid: prepaid(c.id, p.id), rounds: [], comingFromCents: 0, comingToCents: 0, renewsFromCents: 0, renewsToCents: 0, toldFromCents: 0, toldToCents: 0 };
    let done = 0, shift = 0;
    for (const { r, l } of mine) {
      const v = made.find((m) => m.propertyPackageId === e.id && m.roundId === l.id);
      const open = !over && roundIsOpen(v);
      const regular = r.unitPriceCents!, season = seasonPrice(r)!;
      const want = changedPrice(regular, body, body.roundTo);
      const chosen = (!only || only.has(l.id)) && regular > 0;
      const next = chosen ? nextPrices(kind, { regular, season, open }, want) : null;
      if (chosen && !next) done += 1;
      const to = next ?? { regular, season };
      const changes = to.regular !== regular || to.season !== season;
      const amount = (unit: number) => lineAmount({ quantity: r.quantity, unitPriceCents: unit });
      if (changes) {
        const toldFrom = kind === "temporary" || (kind === "permanent" && open) ? season : regular;
        row.rounds.push({ roundId: l.id, name: l.description, quantity: r.quantity, open, wantCents: want, regularFromCents: regular, regularToCents: to.regular!, seasonFromCents: season, seasonToCents: to.season!, toldFromCents: toldFrom, toldToCents: kind === "temporary" ? to.season! : to.regular! });
        shift += amount(toldFrom) - amount(regular);
      }
      // Still to come this season: not a round whose months went by with no work order.
      if (open && !(!v && roundMissed({ endDate: r.endDate ?? l.endDate }, today))) { row.comingFromCents += amount(season); row.comingToCents += amount(to.season!); }
      row.renewsFromCents += amount(regular); row.renewsToCents += amount(to.regular!);
    }
    if (kind === "temporary") Object.assign(row, { toldFromCents: row.comingFromCents, toldToCents: row.comingToCents });
    else Object.assign(row, { toldFromCents: row.renewsFromCents + shift, toldToCents: row.renewsToCents });
    if (row.rounds.length) plan.rows.push(row);
    else plan.skipped.push({ ...who, reason: !mine.length ? "No priced rounds" : done ? "Its rounds are already started, done or invoiced this season" : "Nothing to change (rounds priced at $0.00 are left alone)" });
  }
  return plan;
}

const noticeChanges = (rows: BulkRow[]) => rows.map((r) => {
  const amount = (q: number, unit: number) => lineAmount({ quantity: q, unitPriceCents: unit });
  return {
    propertyId: r.property.id, address: r.property.address,
    rounds: r.rounds.map((x) => ({ name: x.name, fromCents: amount(x.quantity, x.toldFromCents), toCents: amount(x.quantity, x.toldToCents) })),
    fromCents: r.toldFromCents, toCents: r.toldToCents,
  };
});

/**
 * Makes the change for the properties ticked (everyone it can change, when none are named): all of them or none.
 * With `notify`, a notice is lined up for each customer and sent afterwards (see sendPriceNotices).
 */
export async function applyBulk(companyId: string, me: string, pkg: Package, body: PackageBulkPricesInput) {
  const run = await db.transaction(async (tx) => {
    const plan = await planBulk(tx, companyId, pkg, body);
    const rows = body.enrollmentIds ? plan.rows.filter((r) => body.enrollmentIds!.includes(r.enrollmentId)) : plan.rows;
    if (!rows.length) throw new HttpError(400, "There's nothing to change: no property on this package would get a different price");
    const names = body.roundIds?.length ? (await tx.select({ name: packageLines.description }).from(packageLines).where(and(eq(packageLines.packageId, pkg.id), inArray(packageLines.id, body.roundIds))).orderBy(asc(packageLines.sortOrder))).map((r) => r.name) : null;
    const [made] = await tx.insert(packagePriceRuns).values({
      companyId, packageId: pkg.id, packageName: pkg.name, kind: body.kind, changeBy: body.by, value: body.value, roundTo: body.roundTo, roundNames: names,
      notice: body.notify ? { subject: body.notify.subject, intro: body.notify.intro, outro: body.notify.outro, text: body.notify.text } : null, byId: me,
    }).returning();
    const total = { properties: 0, rounds: 0, workOrders: 0 };
    for (const r of rows) {
      const did = await changeRoundPrices(tx, { companyId, me, enrollmentId: r.enrollmentId, kind: r.kind, wants: r.rounds.map((x) => ({ roundId: x.roundId, unitPriceCents: x.wantCents })), runId: made.id });
      if (did.rounds) total.properties += 1;
      total.rounds += did.rounds; total.workOrders += did.workOrders;
    }
    await tx.update(packagePriceRuns).set(total).where(eq(packagePriceRuns.id, made.id));
    if (body.notify) {
      // One notice for each customer, with every property of theirs that changed.
      const by = new Map<string, BulkRow[]>();
      for (const r of rows) by.set(r.customer.id, [...(by.get(r.customer.id) ?? []), r]);
      const values = [...by].map(([customerId, theirs]) => ({ companyId, runId: made.id, customerId, changes: noticeChanges(theirs) }));
      for (let i = 0; i < values.length; i += 500) await tx.insert(packagePriceNotices).values(values.slice(i, i + 500));
    }
    return { ...made, ...total };
  });
  if (run.notice) startPriceNotices(run.id);
  return run;
}

// ───── The notice to the customers ─────

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const paragraphs = (t: string) => t.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("\n");
type NoticeChanges = (typeof packagePriceNotices.$inferSelect)["changes"];

/** The email's body and the text, for one customer: the office's wording around what changes for them. */
export function noticeBodies(notice: PriceNotice, kind: PackagePriceChange, changes: NoticeChanges) {
  const what = kind === "temporary" ? "This season's rounds still to come" : "A season";
  const table = changes.map((c) => `<p style="margin:16px 0 4px"><strong>${esc(c.address)}</strong></p>
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:460px">
${c.rounds.map((r) => `<tr><td style="padding:3px 12px 3px 0">${esc(r.name)}</td> <td style="padding:3px 0;text-align:right;white-space:nowrap">${formatMoney(r.fromCents)} → <strong>${formatMoney(r.toCents)}</strong></td></tr>`).join("\n")}
<tr><td style="padding:6px 12px 3px 0;border-top:1px solid #d0d5dd">${what}</td> <td style="padding:6px 0 3px;text-align:right;white-space:nowrap;border-top:1px solid #d0d5dd">${formatMoney(c.fromCents)} → <strong>${formatMoney(c.toCents)}</strong></td></tr>
</table>`).join("\n");
  const lines = changes.map((c) => `${c.address}: ${formatMoney(c.fromCents)} → ${formatMoney(c.toCents)} ${kind === "temporary" ? "for this season's rounds still to come" : "a season"}`);
  return { html: [paragraphs(notice.intro), table, paragraphs(notice.outro)].filter(Boolean).join("\n"), text: `${notice.text}\n${lines.join("\n")}` };
}

/** How a customer would be told, and why not when they can't be: their preferred contact, as other messages follow it. */
async function reach(companyId: string, cust: Customer, propertyId: string | null, can: { texting: boolean; email: boolean }) {
  const ways = contactWays(cust);
  if (ways.call && !ways.text && !ways.email) return { text: false, email: false, emailTo: null as string | null, why: "prefers a phone call, so nothing is sent" };
  const noText = !can.texting ? "texting isn't connected" : cust.textOptOutAt ? "replied STOP to texts" : !textNumberFor(cust) ? "no mobile number on file" : null;
  const address = await billToEmailFor(cust, propertyId);
  const noEmail = !address ? "no email address" : cust.emailOptOutAt ? "unsubscribed from emails" : !can.email ? "email isn't set up on this server" : null;
  const { text, email } = pickWays(ways, { text: !noText, email: !noEmail });
  return { text, email, emailTo: noEmail ? null : address, why: text || email ? null : [noText && `not by text: ${noText}`, noEmail && `not by email: ${noEmail}`].filter(Boolean).join("; ") };
}

/**
 * For the preview: how each customer in the plan would be told (by email, by text, or not at all and why), and the
 * notice as the first of them would get it.
 */
export async function noticePreview(companyId: string, pkg: Package, kind: PackagePriceChange, notice: PriceNotice | null, rows: BulkRow[]) {
  const can = { texting: !!(await textingConfig(companyId)), email: !!emailTransport() };
  const by = new Map<string, BulkRow[]>();
  for (const r of rows) by.set(r.customer.id, [...(by.get(r.customer.id) ?? []), r]);
  const custs = by.size ? await db.select().from(customers).where(and(eq(customers.companyId, companyId), inArray(customers.id, [...by.keys()]))) : [];
  const how: Record<string, { how: "email" | "text" | "both" | "none"; why: string | null }> = {};
  const counts = { email: 0, text: 0, none: 0 };
  let first: { cust: Customer; rows: BulkRow[] } | null = null;
  // In the list's order, so the sample is of the first customer on it.
  for (const [customerId, theirs] of by) {
    const cust = custs.find((c) => c.id === customerId);
    if (!cust) continue;
    const r = await reach(companyId, cust, theirs.length === 1 ? theirs[0].property.id : null, can);
    how[cust.id] = { how: r.text && r.email ? "both" : r.text ? "text" : r.email ? "email" : "none", why: r.why };
    if (r.email) counts.email += 1;
    if (r.text) counts.text += 1;
    if (!r.email && !r.text) counts.none += 1;
    first ??= { cust, rows: theirs };
  }
  let sample: { name: string; subject: string; email: string; text: string } | null = null;
  if (notice && first) {
    const bodies = noticeBodies(notice, kind, noticeChanges(first.rows));
    const vars = { ...(await templateVars(companyId, { customerId: first.cust.id })), PACKAGE_NAME: pkg.name, PRICE_STARTS: PRICE_STARTS_TEXT[kind] };
    const m = await renderTemplateEmail(companyId, { subject: notice.subject, body: bodies.html }, vars);
    sample = { name: customerName(first.cust), subject: m.subject, email: m.text, text: fillTemplateText(bodies.text, vars) };
  }
  return { ...can, counts, how, sample };
}

/** Texts go between 9 AM and 6 PM in the company's time zone, as the automations' texts do. */
const inTextHours = (now: Date, tz: string) => { const m = localParts(now, tz).minutes; return m >= TEXT_HOURS.start * 60 && m < TEXT_HOURS.end * 60; };
/** The clock the notices go by (tests set it). */
export const PRICE_NOTICE_CLOCK = { now: () => new Date() };

const sending = new Map<string, Promise<void>>();
/** Sends a change's notices in the background, one customer at a time. */
export function startPriceNotices(runId: string): Promise<void> {
  let p = sending.get(runId);
  if (!p) {
    p = sendRunNotices(runId).catch((err) => console.error("price change notices failed", err)).finally(() => sending.delete(runId));
    sending.set(runId, p);
  }
  return p;
}
/** For tests: wait for the notices being sent. */
export async function flushPriceNotices() { while (sending.size) await Promise.all([...sending.values()]); }
export const PRICE_NOTICE_GAP = { ms: Number(process.env.PRICE_NOTICE_GAP_MS ?? 250) };

async function sendRunNotices(runId: string) {
  const [run] = await db.select().from(packagePriceRuns).where(eq(packagePriceRuns.id, runId));
  if (!run?.notice) return;
  const kind = run.kind as PackagePriceChange;
  const [co] = await db.select({ tz: companies.timezone }).from(companies).where(eq(companies.id, run.companyId));
  for (;;) {
    // One at a time, claimed first, so a second server (or a restart) never sends the same notice twice.
    const claimed = await db.execute<{ id: string }>(sql`
      update package_price_notices set status = 'sending', claimed_at = now()
      where id = (select id from package_price_notices where run_id = ${runId} and status = 'queued' order by created_at, id limit 1 for update skip locked)
      returning id`);
    const id = claimed.rows[0]?.id;
    if (!id) break;
    const [n] = await db.select().from(packagePriceNotices).where(eq(packagePriceNotices.id, id));
    const [cust] = await db.select().from(customers).where(eq(customers.id, n.customerId));
    let status = "skipped", detail = "";
    try {
      const r = await reach(run.companyId, cust, n.changes.length === 1 ? n.changes[0].propertyId : null, { texting: !!(await textingConfig(run.companyId)), email: !!emailTransport() });
      // A text at night waits for the morning (the scheduled checks send it then).
      if (r.text && !inTextHours(PRICE_NOTICE_CLOCK.now(), co?.tz ?? "America/Chicago")) {
        await db.update(packagePriceNotices).set({ status: "waiting", detail: "By text, so it waits for 9 AM to 6 PM" }).where(eq(packagePriceNotices.id, id));
        continue;
      }
      const bodies = noticeBodies(run.notice, kind, n.changes);
      const vars = { PACKAGE_NAME: run.packageName, PRICE_STARTS: PRICE_STARTS_TEXT[kind] };
      const went: string[] = [], notes: string[] = r.why ? [r.why] : [];
      let broke = false;
      if (r.text) {
        const t = await sendTemplateText({ companyId: run.companyId, template: { body: bodies.text }, ctx: { customerId: cust.id }, by: run.byId, source: "office", vars });
        if (t.sent) went.push(`by text${t.phone ? ` at ${t.phone}` : ""}`);
        else { notes.push(`not by text: ${t.skipped ?? `it didn't go: ${t.error ?? ""}`}`); broke ||= !t.skipped; }
      }
      // An email they prefer; or, when their text didn't go, an email in its place.
      if (r.emailTo && (r.email || (r.text && !went.length))) {
        try {
          await sendTemplateEmail({ companyId: run.companyId, template: { subject: run.notice.subject, body: bodies.html }, to: r.emailTo, ctx: { customerId: cust.id }, vars, keep: { kind: "price-change", byId: run.byId, label: `Price change: ${run.packageName}` } });
          went.push(`by email at ${r.emailTo}`);
        } catch (e) { notes.push(`not by email: ${(e as Error).message.slice(0, 200)}`); broke = true; }
      }
      status = went.length ? "sent" : broke ? "failed" : "skipped";
      detail = went.length ? `Sent ${went.join(" and ")}${notes.length ? ` (${notes.join("; ")})` : ""}` : `Nothing was sent (${notes.join("; ") || "no way to reach them"})`;
    } catch (e) { status = "failed"; detail = `It didn't go: ${(e as Error).message.slice(0, 300)}`; }
    await db.update(packagePriceNotices).set({ status, detail, sentAt: status === "sent" ? new Date() : null }).where(eq(packagePriceNotices.id, id));
    if (PRICE_NOTICE_GAP.ms) await new Promise((r) => setTimeout(r, PRICE_NOTICE_GAP.ms));
  }
}

/** After a restart: notices left waiting go out; one caught mid-send is marked, not sent twice. */
export async function resumePriceNotices() {
  await db.update(packagePriceNotices).set({ status: "failed", detail: "Interrupted while sending (the server restarted); it may not have gone" })
    .where(and(eq(packagePriceNotices.status, "sending"), sql`${packagePriceNotices.claimedAt} < now() - interval '15 minutes'`));
  // Texts that were waiting for the morning: back in line once it's 9 AM to 6 PM where the company is.
  const waiting = await db.selectDistinct({ companyId: packagePriceNotices.companyId, tz: companies.timezone }).from(packagePriceNotices).innerJoin(companies, eq(companies.id, packagePriceNotices.companyId))
    .where(eq(packagePriceNotices.status, "waiting"));
  for (const w of waiting) {
    if (!inTextHours(PRICE_NOTICE_CLOCK.now(), w.tz)) continue;
    await db.update(packagePriceNotices).set({ status: "queued", detail: null, createdAt: sql`now() - interval '11 minutes'` }).where(and(eq(packagePriceNotices.companyId, w.companyId), eq(packagePriceNotices.status, "waiting")));
  }
  const left = await db.selectDistinct({ runId: packagePriceNotices.runId }).from(packagePriceNotices)
    .where(and(eq(packagePriceNotices.status, "queued"), sql`${packagePriceNotices.createdAt} < now() - interval '10 minutes'`));
  for (const r of left) if (!sending.has(r.runId)) void startPriceNotices(r.runId);
}

/** The changes made across a package, newest first, with how each one's notices went. */
export async function priceRuns(companyId: string, packageId: string) {
  const rows = await db.select({ x: packagePriceRuns, first: employees.firstName, last: employees.lastName }).from(packagePriceRuns).leftJoin(employees, eq(employees.id, packagePriceRuns.byId))
    .where(and(eq(packagePriceRuns.companyId, companyId), eq(packagePriceRuns.packageId, packageId))).orderBy(desc(packagePriceRuns.createdAt)).limit(50);
  const ids = rows.map((r) => r.x.id);
  const notices = ids.length ? await db.select({ n: packagePriceNotices, c: customers }).from(packagePriceNotices).innerJoin(customers, eq(customers.id, packagePriceNotices.customerId))
    .where(inArray(packagePriceNotices.runId, ids)).orderBy(asc(customers.lastName), asc(customers.firstName)) : [];
  return rows.map(({ x, first, last }) => {
    const mine = notices.filter((n) => n.n.runId === x.id);
    const count = (s: string) => mine.filter((n) => n.n.status === s).length;
    return {
      id: x.id, at: x.createdAt, by: first ? `${first} ${last ?? ""}`.trim() : null, kind: x.kind, changeBy: x.changeBy, value: x.value, roundTo: x.roundTo, roundNames: x.roundNames,
      properties: x.properties, rounds: x.rounds, workOrders: x.workOrders,
      notice: x.notice ? {
        subject: x.notice.subject, waiting: count("queued") + count("sending") + count("waiting"), held: count("waiting"), sent: count("sent"), skipped: count("skipped"), failed: count("failed"),
        // The ones that didn't go, for the office to call.
        notSent: mine.filter((n) => n.n.status === "skipped" || n.n.status === "failed").map((n) => ({ customer: { id: n.c.id, name: customerName(n.c) }, detail: n.n.detail })),
      } : null,
    };
  });
}
