import { and, desc, eq, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { cardExpiry, customerName, formatAddress, isAutopayPreference, paymentMethodLabel } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerPaymentMethods, customers, estimates, heldNotices, invoices, properties, visits } from "../db/schema";
import { estimateCardStep } from "./estimateCard";
import { billingSettings } from "./invoices";
import { notify, staffWithRole } from "./notify";

/**
 * Office notices held for a moment, so one thing the customer did is told once.
 *
 * - An estimate accepted online that asks for a card waits (Settings → Notifications: the card wait, 10 minutes to
 *   start). A card or bank account they save in that time goes in the same notice: "accepted estimate 1042 and added
 *   Visa ·· 4242". If none comes, the notice goes when the wait is over, saying the work waits for one.
 * - A card or bank account a customer saves on its own (a card link, the portal, paying an invoice, or after the
 *   estimate's wait) is told in its own notice a minute later, once where it goes and their autopay answer are
 *   recorded. Each one is told about once. One the office adds isn't told.
 */

/** Where a customer saved a card or bank account. */
export type CardVia = "estimate" | "card_link" | "portal" | "payment" | "online";

/** How long a card waits before it's told: where it goes and their autopay answer are saved just after it. */
const CARD_SETTLE_MS = 45_000;
const soon = (now = new Date()) => new Date(now.getTime() + CARD_SETTLE_MS);

/**
 * A customer saved a new card or bank account. With an accepted estimate's notice still waiting, it goes in that
 * notice (sent in a moment); else it gets a notice of its own.
 */
export async function cardSaved(o: { companyId: string; customerId: string; methodId: string; via: CardVia; invoiceId?: string | null; estimateNumber?: number | null }) {
  const at = soon();
  const [waiting] = await db.select().from(heldNotices)
    .where(and(eq(heldNotices.customerId, o.customerId), isNull(heldNotices.sentAt), isNull(heldNotices.paymentMethodId), sql`${heldNotices.estimateId} is not null`))
    .orderBy(desc(heldNotices.createdAt)).limit(1);
  if (waiting) {
    const done = await db.update(heldNotices)
      .set({ paymentMethodId: o.methodId, via: o.via, invoiceId: o.invoiceId ?? null, dueAt: sql`least(${heldNotices.dueAt}, ${at})` })
      .where(and(eq(heldNotices.id, waiting.id), isNull(heldNotices.sentAt), isNull(heldNotices.paymentMethodId)))
      .returning({ id: heldNotices.id }).catch(() => []);
    if (done.length) return;
  }
  await db.insert(heldNotices).values({
    companyId: o.companyId, customerId: o.customerId, paymentMethodId: o.methodId, via: o.via, invoiceId: o.invoiceId ?? null,
    data: o.estimateNumber ? { estimateNumber: o.estimateNumber } : null, dueAt: at,
  }).onConflictDoNothing();
}

/**
 * An estimate a customer accepted online: holds its notice when a card saved moments ago hasn't been told yet (one
 * notice for both), or when the estimate asks for a card and the company waits for one. Gives false when it should
 * go now.
 */
export async function holdAccepted(e: { id: string; companyId: string; customerId: string; propertyId: string | null; createdById: string | null }, notice: { title: string; body: string }) {
  const data = { title: notice.title, body: notice.body, createdById: e.createdById };
  const [card] = await db.select({ id: heldNotices.id }).from(heldNotices)
    .where(and(eq(heldNotices.customerId, e.customerId), isNull(heldNotices.sentAt), isNull(heldNotices.estimateId), sql`${heldNotices.paymentMethodId} is not null`))
    .orderBy(desc(heldNotices.createdAt)).limit(1);
  if (card) {
    const done = await db.update(heldNotices).set({ estimateId: e.id, data, dueAt: sql`least(${heldNotices.dueAt}, ${soon()})` })
      .where(and(eq(heldNotices.id, card.id), isNull(heldNotices.sentAt))).returning({ id: heldNotices.id });
    if (done.length) return true;
  }
  const [co] = await db.select({ wait: companies.cardWaitMinutes }).from(companies).where(eq(companies.id, e.companyId));
  if (!co?.wait || !(await estimateCardStep(e)).needed) return false;
  await db.insert(heldNotices).values({ companyId: e.companyId, customerId: e.customerId, estimateId: e.id, data, dueAt: new Date(Date.now() + co.wait * 60_000) });
  return true;
}

const WHERE: Record<CardVia, string> = {
  estimate: "Saved on the estimate's page",
  card_link: "Saved from the link to add a card",
  portal: "Saved in their customer portal",
  payment: "Saved while paying online",
  online: "Saved online",
};

/** What the office is told about a card or bank account: what it is, where it was saved, what it pays for, autopay. */
async function cardWords(h: typeof heldNotices.$inferSelect, m: typeof customerPaymentMethods.$inferSelect, estimateNumber?: number | null) {
  const [c] = await db.select().from(customers).where(eq(customers.id, h.customerId));
  const label = `${paymentMethodLabel(m)}${cardExpiry(m) ? ` (expires ${cardExpiry(m)})` : ""}`;
  let where = WHERE[(h.via as CardVia) ?? "online"] ?? WHERE.online;
  const onEstimate = estimateNumber ?? h.data?.estimateNumber;
  if (h.via === "estimate" && onEstimate) where = `Saved on estimate ${onEstimate}'s page`;
  if (h.via === "payment" && h.invoiceId) {
    const [inv] = await db.select({ number: invoices.number }).from(invoices).where(eq(invoices.id, h.invoiceId));
    if (inv?.number) where = `Saved while paying invoice ${inv.number}`;
  }
  // What it pays for: a property's own (a tenant's, or one picked for it), else the customer's default.
  const own = await db.select().from(properties).where(and(eq(properties.companyId, h.companyId), eq(properties.paymentMethodId, m.id)));
  const pays = own.length ? `Pays for ${own.map((p) => formatAddress(p) || p.name || "a property").join("; ")}` : m.isDefault ? "Their default for everything" : "Kept on file (not their default)";
  const pref = own.find((p) => p.preferredPayment)?.preferredPayment ?? c?.preferredPayment ?? null;
  const autopay = `automatic payments ${pref && isAutopayPreference(pref as never) ? "on" : "off"}`;
  // Their first one, where a card is required: the work on the waiting list doesn't wait for one any more.
  let freed: string | null = null;
  const all = await db.select({ id: customerPaymentMethods.id }).from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, h.customerId));
  if (all.length === 1 && (await billingSettings(h.companyId)).requireCardOnFile) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(visits)
      .where(and(eq(visits.companyId, h.companyId), eq(visits.customerId, h.customerId), eq(visits.status, "open"), isNull(visits.date)));
    if (n) freed = `It's their first card or bank account on file: their ${n} work order${n === 1 ? "" : "s"} on the waiting list ${n === 1 ? "doesn't" : "don't"} wait for one any more.`;
  }
  return { who: c ? customerName(c) : "A customer", label, short: paymentMethodLabel(m), line: [`${label}.`, `${where}; ${pays.charAt(0).toLowerCase()}${pays.slice(1)}; ${autopay}.`, freed].filter(Boolean).join(" ") };
}

/** Sends the held notices that are due (every minute, from the scheduler). */
export async function releaseHeldNotices(now = new Date()) {
  const due = await db.select().from(heldNotices).where(and(isNull(heldNotices.sentAt), lte(heldNotices.dueAt, now))).orderBy(heldNotices.dueAt).limit(200);
  let sent = 0;
  for (const row of due) {
    // Taken by this run only (another one running at the same moment skips it).
    const [h] = await db.update(heldNotices).set({ sentAt: now }).where(and(eq(heldNotices.id, row.id), isNull(heldNotices.sentAt))).returning();
    if (!h) continue;
    try {
      if (await send(h)) sent++;
    } catch (err) {
      console.error("held notice failed", (err as Error).message);
    }
  }
  // Told long ago: not needed to keep a card from being told twice any more.
  await db.delete(heldNotices).where(lt(heldNotices.sentAt, new Date(now.getTime() - 30 * 86_400_000)));
  return sent;
}

async function send(h: typeof heldNotices.$inferSelect) {
  const [m] = h.paymentMethodId ? await db.select().from(customerPaymentMethods).where(eq(customerPaymentMethods.id, h.paymentMethodId)) : [];
  const managers = await staffWithRole(h.companyId, "manager", "customers");
  if (h.estimateId) {
    const [e] = await db.select().from(estimates).where(eq(estimates.id, h.estimateId));
    if (!e) return false;
    const base = { title: h.data?.title ?? `Estimate ${e.number} accepted`, body: h.data?.body ?? "" };
    let title = base.title, body = base.body;
    if (m) {
      const w = await cardWords(h, m, e.number);
      title = `${base.title} and added ${w.short}`;
      body = [w.line, base.body].filter(Boolean).join(" ");
    } else if ((await estimateCardStep(e)).needed) {
      body = [base.body, "No card or bank account on file yet: the work waits for one (they were asked for it on the estimate's page)."].filter(Boolean).join(" ");
    }
    notify(h.companyId, [...managers, h.data?.createdById ?? e.createdById], { kind: "estimates.response", title, body, link: { screen: "estimate", id: e.id } });
    return true;
  }
  // A card on its own: gone again before it was told, nothing to say.
  if (!m) return false;
  const w = await cardWords(h, m);
  notify(h.companyId, managers, { kind: "billing.card_added", title: `${w.who} added ${w.short}`, body: w.line, link: { screen: "customer", id: h.customerId } });
  return true;
}

/** The held notices for a customer that haven't gone yet (tests and the office's checks). */
export async function heldFor(customerIds: string[]) {
  if (!customerIds.length) return [];
  return db.select().from(heldNotices).where(and(inArray(heldNotices.customerId, customerIds), isNull(heldNotices.sentAt)));
}

