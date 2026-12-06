import type Stripe from "stripe";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { autopayWording, isAutopayPreference, methodKindFor, pickMethod, PREFERRED_PAYMENTS, PREFERRED_PAYMENT_LABELS, cardExpired, customerName, invoiceBalance, paymentMethodLabel, type PreferredPayment } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerPaymentMethods, customers, invoicePayments, invoices, properties, propertyAssignments } from "../db/schema";
import { recordConsent, type ConsentBy } from "./consents";
import { HttpError } from "./errors";
import { companyToday } from "./payRates";
import { applyPaymentIntent, stripeConfig, stripeCustomerId, stripeFor } from "./stripe";
import { recordAutomationEvent } from "./automationEvents";

/**
 * Cards and bank accounts on file. Customers save them in the portal (a card or bank account, or
 * "save for next time" when paying); the office can add a card while on the phone. The details
 * stay at Stripe; Crewdesk keeps Stripe's id and what to show. They're used to charge an invoice
 * from the office, and for autopay (charging the default one when an invoice is sent).
 */

type Row = typeof customerPaymentMethods.$inferSelect;

/** What a Stripe payment method shows as (type, brand, last 4, expiry, bank). */
function details(pm: Stripe.PaymentMethod) {
  if (pm.type === "us_bank_account" && pm.us_bank_account) {
    return { type: "ach", brand: null, last4: pm.us_bank_account.last4 ?? null, expMonth: null, expYear: null, bankName: pm.us_bank_account.bank_name ?? null, accountType: pm.us_bank_account.account_type ?? null };
  }
  if (pm.type === "card" && pm.card) {
    return { type: "card", brand: pm.card.brand, last4: pm.card.last4, expMonth: pm.card.exp_month, expYear: pm.card.exp_year, bankName: null, accountType: null };
  }
  return null;
}

/** For API responses: the saved method with its label. */
export const methodView = (r: Row, today?: string) => ({
  id: r.id, type: r.type, brand: r.brand, last4: r.last4, expMonth: r.expMonth, expYear: r.expYear, bankName: r.bankName, accountType: r.accountType,
  isDefault: r.isDefault, addedBy: r.addedBy, createdAt: r.createdAt, label: paymentMethodLabel(r), expired: today ? cardExpired(r, today) : false,
});

export async function methodsFor(customerId: string) {
  return db.select().from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, customerId))
    .orderBy(desc(customerPaymentMethods.isDefault), asc(customerPaymentMethods.createdAt));
}

/** Saves (or refreshes) a method Stripe has attached to the customer; the first one becomes the default. */
export async function saveMethod(companyId: string, customerId: string, pm: Stripe.PaymentMethod, addedBy: "customer" | "office") {
  const d = details(pm);
  if (!d) return null;
  return db.transaction(async (tx) => {
    const others = await tx.select({ id: customerPaymentMethods.id }).from(customerPaymentMethods)
      .where(and(eq(customerPaymentMethods.customerId, customerId), eq(customerPaymentMethods.isDefault, true), ne(customerPaymentMethods.stripePaymentMethodId, pm.id)));
    const [row] = await tx.insert(customerPaymentMethods)
      .values({ ...d, companyId, customerId, stripePaymentMethodId: pm.id, addedBy, isDefault: others.length === 0 })
      .onConflictDoUpdate({ target: customerPaymentMethods.stripePaymentMethodId, set: d })
      .returning();
    return row;
  });
}

/**
 * Reads a saved method back from Stripe and keeps what it shows now. When a card's bank sends a replacement,
 * Stripe keeps the saved card working and gives it the new date (and last 4): the copy here is what goes stale.
 * If Stripe can't be asked, what's on file stands.
 */
export async function refreshMethod(companyId: string, m: Row): Promise<Row> {
  try {
    const { stripe } = await stripeFor(companyId);
    const d = details(await stripe.paymentMethods.retrieve(m.stripePaymentMethodId));
    if (!d) return m;
    const [u] = await db.update(customerPaymentMethods).set(d).where(eq(customerPaymentMethods.id, m.id)).returning();
    return u ?? m;
  } catch {
    return m;
  }
}

/** Stripe says a saved card changed (its bank sent a replacement, or the date was corrected): keep the new details. */
export async function methodUpdated(companyId: string, pm: Stripe.PaymentMethod) {
  const d = details(pm);
  if (!d || !pm.id) return;
  await db.update(customerPaymentMethods).set(d).where(and(eq(customerPaymentMethods.companyId, companyId), eq(customerPaymentMethods.stripePaymentMethodId, pm.id)));
}

/**
 * Before a card is charged: one whose date on file has passed is looked up at Stripe first, since its bank may
 * have replaced it. Only a card Stripe also shows as expired is refused. Gives back the method as it now stands.
 */
export async function usableMethod(companyId: string, m: Row, today: string): Promise<Row> {
  if (!cardExpired(m, today)) return m;
  const fresh = await refreshMethod(companyId, m);
  if (cardExpired(fresh, today)) throw new HttpError(400, `${paymentMethodLabel(fresh)} has expired`);
  return fresh;
}

/**
 * Nightly: cards whose date on file ran out in the last few months are read back from Stripe, so one its bank
 * replaced stops showing as expired (on the customer's page, in the portal and on the waiting list's card check)
 * even if Stripe's notice about it never arrived.
 */
export async function refreshExpiredCards(today: string, limit = 300) {
  const [y, mo] = today.split("-").map(Number);
  const now = y * 12 + mo;
  const rows = await db.select().from(customerPaymentMethods)
    .where(and(eq(customerPaymentMethods.type, "card"), sql`${customerPaymentMethods.expYear} * 12 + ${customerPaymentMethods.expMonth} between ${now - 4} and ${now - 1}`))
    .orderBy(asc(customerPaymentMethods.createdAt)).limit(limit);
  let renewed = 0;
  for (const m of rows) {
    if (!(await stripeConfig(m.companyId))) continue;
    const fresh = await refreshMethod(m.companyId, m);
    if (!cardExpired(fresh, today)) renewed++;
  }
  return { checked: rows.length, renewed };
}

/**
 * "Save for next time" while paying an invoice: keeps the card or bank account, and, the first time it's saved,
 * turns automatic payments on or off as the customer chose beside it (put on record with their device).
 */
export async function saveFromPayment(companyId: string, customerId: string, pi: Stripe.PaymentIntent) {
  const pm = pi.payment_method as Stripe.PaymentMethod;
  const [had] = await db.select({ id: customerPaymentMethods.id }).from(customerPaymentMethods).where(eq(customerPaymentMethods.stripePaymentMethodId, pm.id));
  const row = await saveMethod(companyId, customerId, pm, "customer");
  const choice = pi.metadata?.crewdeskAutopay;
  if (!row || had || (choice !== "1" && choice !== "0")) return row;
  await setAutopay(companyId, customerId, choice === "1", { source: pi.metadata.crewdeskVia === "portal" ? "portal" : "pay_link", ip: pi.metadata.crewdeskIp || null, userAgent: pi.metadata.crewdeskAgent || null });
  return row;
}

/** Starts saving a card (office) or a card or bank account (portal): Stripe's form, in "save" mode. */
export async function startSetup(companyId: string, customerId: string, who: "customer" | "office") {
  const { cfg, stripe } = await stripeFor(companyId);
  const [c] = await db.select().from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!c) throw new HttpError(404, "Customer not found");
  const si = await stripe.setupIntents.create({
    customer: await stripeCustomerId(stripe, c), usage: "off_session",
    // Bank accounts need the customer's own authorization, so only they can add one (in the portal).
    allowed_payment_method_types: who === "office" ? ["card"] : ["card", "us_bank_account"],
    description: `Saved for payments to ${cfg.companyName}`,
    metadata: { crewdeskCompanyId: companyId, crewdeskCustomerId: c.id, addedBy: who },
  });
  return { clientSecret: si.client_secret, publishableKey: cfg.publishableKey, setupIntentId: si.id };
}

/** After Stripe's form (or from the webhook): saves the method if the setup went through. */
export async function finishSetup(companyId: string, setupIntentId: string, customerId?: string) {
  const { stripe } = await stripeFor(companyId);
  const si = await stripe.setupIntents.retrieve(setupIntentId, { expand: ["payment_method"] });
  if (si.metadata?.crewdeskCompanyId !== companyId || (customerId && si.metadata?.crewdeskCustomerId !== customerId)) throw new HttpError(404, "Not found");
  if (si.status !== "succeeded") return { status: si.status, method: null };
  const pm = si.payment_method as Stripe.PaymentMethod | null;
  if (!pm || typeof pm === "string") return { status: si.status, method: null };
  const row = await saveMethod(companyId, si.metadata.crewdeskCustomerId, pm, si.metadata.addedBy === "office" ? "office" : "customer");
  return { status: si.status, method: row ? methodView(row) : null };
}

async function methodInCompany(companyId: string, customerId: string, id: string) {
  const [m] = await db.select().from(customerPaymentMethods)
    .where(and(eq(customerPaymentMethods.id, id), eq(customerPaymentMethods.customerId, customerId), eq(customerPaymentMethods.companyId, companyId)));
  if (!m) throw new HttpError(404, "Payment method not found");
  return m;
}

/** Removes a saved method (and from Stripe); another one becomes the default. Autopay stops when none are left. */
export async function removeMethod(companyId: string, customerId: string, id: string) {
  const m = await methodInCompany(companyId, customerId, id);
  const { stripe } = await stripeFor(companyId);
  try { await stripe.paymentMethods.detach(m.stripePaymentMethodId); } catch (e) {
    if ((e as { code?: string }).code !== "resource_missing" && !/not attached|No such/i.test((e as Error).message)) throw new HttpError(400, `Stripe couldn't remove it (${(e as Error).message})`);
  }
  await forgetMethod(m);
  return { ok: true };
}

/** Takes a method off the customer here (it's gone from Stripe already). */
export async function forgetMethod(m: Row) {
  await recordAutomationEvent(m.companyId, m.customerId, m.type === "ach" ? "bank_removed" : "card_removed");
  const stopped = await db.transaction(async (tx) => {
    await tx.delete(customerPaymentMethods).where(eq(customerPaymentMethods.id, m.id));
    const rest = await tx.select().from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, m.customerId)).orderBy(asc(customerPaymentMethods.createdAt));
    // No card (or no bank account) left on file: that kind of autopay is off (it becomes card, or ACH, on file) until it's chosen again.
    const cards = rest.some((r) => r.type === "card"), banks = rest.some((r) => r.type === "ach");
    const offCard = cards ? [] : await tx.update(customers).set({ autopay: false, preferredPayment: "card" }).where(and(eq(customers.id, m.customerId), eq(customers.preferredPayment, "autopay"))).returning({ id: customers.id });
    const offBank = banks ? [] : await tx.update(customers).set({ autopay: false, preferredPayment: "ach" }).where(and(eq(customers.id, m.customerId), eq(customers.preferredPayment, "autopay_ach"))).returning({ id: customers.id });
    if (rest.length && m.isDefault) await tx.update(customerPaymentMethods).set({ isDefault: true }).where(eq(customerPaymentMethods.id, rest[0].id));
    return offCard.length + offBank.length > 0;
  });
  if (stopped) {
    await recordConsent({
      companyId: m.companyId, customerId: m.customerId, kind: "autopay", granted: false, by: { source: "crewdesk" }, method: paymentMethodLabel(m),
      wording: `Automatic payments stopped: ${paymentMethodLabel(m)} was removed and no ${m.type === "ach" ? "bank account" : "card"} was left on file.`,
    });
  }
}

/** The method was detached in Stripe (dashboard, or the customer's bank): forget it here too. */
export async function methodDetached(companyId: string, stripePaymentMethodId: string) {
  const [m] = await db.select().from(customerPaymentMethods)
    .where(and(eq(customerPaymentMethods.companyId, companyId), eq(customerPaymentMethods.stripePaymentMethodId, stripePaymentMethodId)));
  if (m) await forgetMethod(m);
}

export async function makeDefault(companyId: string, customerId: string, id: string) {
  const m = await methodInCompany(companyId, customerId, id);
  await db.transaction(async (tx) => {
    await tx.update(customerPaymentMethods).set({ isDefault: false }).where(eq(customerPaymentMethods.customerId, customerId));
    await tx.update(customerPaymentMethods).set({ isDefault: true }).where(eq(customerPaymentMethods.id, m.id));
  });
  return { ok: true };
}

/**
 * Turns autopay on (needs a method on file) or off; the preferred payment follows. On: autopay by card, or by ACH
 * when the default method is a bank account. Off: the same kind, on file (charged by the office).
 */
export async function setAutopay(companyId: string, customerId: string, on: boolean, by: ConsentBy) {
  const methods = await methodsFor(customerId);
  if (on && !methods.length) throw new HttpError(400, "Save a card or bank account first");
  const [c] = await db.select({ pref: customers.preferredPayment }).from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  const pref = (c?.pref ?? "card") as PreferredPayment;
  const kind = methodKindFor(pref) ?? ((methods.find((m) => m.isDefault) ?? methods[0])?.type === "ach" ? "ach" : "card");
  const preferredPayment: PreferredPayment = on
    ? (isAutopayPreference(pref) ? pref : kind === "ach" ? "autopay_ach" : "autopay")
    : isAutopayPreference(pref) ? (pref === "autopay_ach" ? "ach" : "card") : pref;
  await db.update(customers).set({ autopay: on, preferredPayment, updatedAt: new Date() }).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  // Kept as proof: when, how, and (when the customer did it themselves) their device and the words they agreed to.
  const charged = pickMethod(methods, { kind: methodKindFor(preferredPayment) }) ?? methods.find((m) => m.isDefault) ?? methods[0];
  await recordConsent({ companyId, customerId, kind: "autopay", granted: on, by, method: charged ? paymentMethodLabel(charged) : null, wording: on && by.source !== "office" ? await autopayAgreement(companyId) : null });
  return { ok: true, autopay: on };
}

/** The words a customer agrees to for automatic payments, with the company's name in them. */
export async function autopayAgreement(companyId: string) {
  const [c] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId));
  return autopayWording(c?.name ?? "us");
}

/**
 * A card the office saved for a customer whose automatic payments are on: from now on it's charged by itself, so
 * that goes on the record too (who saved it, and when). The customer agreed by phone; there's no device to keep.
 */
export async function officeSavedMethod(companyId: string, customerId: string, method: string | null, employeeId: string | null) {
  const [c] = await db.select({ autopay: customers.autopay, pref: customers.preferredPayment }).from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!c?.autopay || !isAutopayPreference(c.pref as PreferredPayment)) return;
  await recordConsent({ companyId, customerId, kind: "autopay", granted: true, by: { source: "office", employeeId }, method, wording: "Saved by the office while automatic payments were on." });
}

/** Customer Info → Preferred Payment. Autopay keeps the autopay switch on; anything else turns it off. */
export async function setPreferredPayment(companyId: string, customerId: string, pref: PreferredPayment, by: ConsentBy) {
  if (!PREFERRED_PAYMENTS.includes(pref)) throw new HttpError(400, "Pick how they pay");
  const [was] = await db.select({ pref: customers.preferredPayment }).from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  if (!was) throw new HttpError(404, "Customer not found");
  await db.update(customers).set({ preferredPayment: pref, autopay: isAutopayPreference(pref), updatedAt: new Date() }).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  // On the record when it starts or stops automatic payments, or changes what they charge (a card, or a bank account).
  if (was.pref !== pref && (isAutopayPreference(pref) || isAutopayPreference(was.pref as PreferredPayment))) {
    const charged = pickMethod(await methodsFor(customerId), { kind: methodKindFor(pref) });
    await recordConsent({ companyId, customerId, kind: "autopay", granted: isAutopayPreference(pref), by, method: charged ? paymentMethodLabel(charged) : null, wording: `Preferred payment set to ${PREFERRED_PAYMENT_LABELS[pref]}.` });
  }
  return { preferredPayment: pref, autopay: isAutopayPreference(pref) };
}

/** The customer a property bills to now. */
export async function billToOf(companyId: string, propertyId: string) {
  const [a] = await db.select({ customerId: propertyAssignments.customerId }).from(propertyAssignments)
    .where(and(eq(propertyAssignments.companyId, companyId), eq(propertyAssignments.propertyId, propertyId), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
  return a?.customerId ?? null;
}

/**
 * Property Info → Preferred Payment, the card it pays with and its bill to email (blank: the customer's). The card
 * has to be one of the bill-to customer's.
 */
export async function setPropertyPayment(companyId: string, propertyId: string, o: { preferredPayment?: PreferredPayment | null; paymentMethodId?: string | null; billingEmail?: string | null }, by: ConsentBy) {
  const [p] = await db.select({ id: properties.id, pref: properties.preferredPayment }).from(properties).where(and(eq(properties.id, propertyId), eq(properties.companyId, companyId)));
  if (!p) throw new HttpError(404, "Property not found");
  if (o.preferredPayment && !PREFERRED_PAYMENTS.includes(o.preferredPayment)) throw new HttpError(400, "Pick how it pays");
  if (o.paymentMethodId) {
    const owner = await billToOf(companyId, propertyId);
    const [m] = await db.select({ id: customerPaymentMethods.id }).from(customerPaymentMethods)
      .where(and(eq(customerPaymentMethods.id, o.paymentMethodId), eq(customerPaymentMethods.companyId, companyId), ...(owner ? [eq(customerPaymentMethods.customerId, owner)] : [])));
    if (!m) throw new HttpError(400, "That card isn't one of this property's customer's");
  }
  await db.update(properties).set({
    ...(o.preferredPayment !== undefined ? { preferredPayment: o.preferredPayment } : {}),
    ...(o.paymentMethodId !== undefined ? { paymentMethodId: o.paymentMethodId } : {}),
    ...(o.billingEmail !== undefined ? { billingEmail: o.billingEmail || null } : {}),
    updatedAt: new Date(),
  }).where(eq(properties.id, propertyId));
  // This property's own way of paying starts or stops automatic payments for it: on its bill-to customer's record.
  if (o.preferredPayment !== undefined && (o.preferredPayment ?? null) !== (p.pref ?? null)) {
    const owner = await billToOf(companyId, propertyId);
    const [c] = owner ? await db.select({ pref: customers.preferredPayment }).from(customers).where(eq(customers.id, owner)) : [];
    const before = isAutopayPreference((p.pref ?? c?.pref ?? "autopay") as PreferredPayment), after = isAutopayPreference((o.preferredPayment ?? c?.pref ?? "autopay") as PreferredPayment);
    if (owner && before !== after) {
      await recordConsent({ companyId, customerId: owner, propertyId, kind: "autopay", granted: after, by, wording: `This property's preferred payment set to ${o.preferredPayment ? PREFERRED_PAYMENT_LABELS[o.preferredPayment] : "the same as the customer"}.` });
    }
  }
  return { ok: true };
}

/** Saved cards to properties: these properties pay with this card from now on. */
export async function assignMethodToProperties(companyId: string, customerId: string, methodId: string, propertyIds: string[]) {
  if (!propertyIds.length) return;
  const mine = await db.select({ id: propertyAssignments.propertyId }).from(propertyAssignments)
    .where(and(eq(propertyAssignments.companyId, companyId), eq(propertyAssignments.customerId, customerId), inArray(propertyAssignments.propertyId, propertyIds)));
  if (mine.length !== new Set(propertyIds).size) throw new HttpError(400, "One of those properties isn't this customer's");
  await db.update(properties).set({ paymentMethodId: methodId, updatedAt: new Date() }).where(and(eq(properties.companyId, companyId), inArray(properties.id, propertyIds)));
}

/**
 * How an invoice's property pays (its own choice, else its customer's), and the saved method for it: of the kind the
 * choice pays with (a card, or a bank account by ACH), the property's own, else the default of that kind, else the first.
 */
export async function payingFor(companyId: string, inv: { customerId: string; propertyId: string | null }) {
  const [c] = await db.select({ pref: customers.preferredPayment }).from(customers).where(eq(customers.id, inv.customerId));
  const [p] = inv.propertyId ? await db.select({ pref: properties.preferredPayment, methodId: properties.paymentMethodId }).from(properties).where(and(eq(properties.id, inv.propertyId), eq(properties.companyId, companyId))) : [];
  const preferred = (p?.pref ?? c?.pref ?? "autopay") as PreferredPayment;
  const method = pickMethod(await methodsFor(inv.customerId), { kind: methodKindFor(preferred), propertyMethodId: p?.methodId });
  return { preferred, method };
}

/** Plain words for why Stripe turned a charge down. */
function chargeError(e: unknown): string {
  const err = e as { code?: string; decline_code?: string; message?: string };
  if (err.code === "authentication_required") return "The card's bank wants the customer to approve this payment. Send them the invoice so they can pay it themselves";
  if (err.code === "expired_card") return "The card has expired";
  if (err.decline_code === "insufficient_funds") return "Declined: not enough funds";
  if (err.code === "card_declined") return `Declined by the card's bank${err.decline_code && err.decline_code !== "generic_decline" ? ` (${err.decline_code.replace(/_/g, " ")})` : ""}`;
  return err.message ?? "The charge didn't go through";
}

/**
 * Charges what's still owed on an invoice to a saved card or bank account (the default one unless
 * another is picked). Cards are paid at once; bank payments take about 4 business days to clear.
 */
export async function chargeInvoice(companyId: string, invoiceId: string, o: { methodId?: string; autopay?: boolean } = {}) {
  const { cfg, stripe } = await stripeFor(companyId);
  const [row] = await db.select({ inv: invoices, cust: customers }).from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId))
    .where(and(eq(invoices.id, invoiceId), eq(invoices.companyId, companyId)));
  if (!row) throw new HttpError(404, "Invoice not found");
  const { inv, cust } = row;
  if (inv.status === "void") throw new HttpError(400, "That invoice is void");
  if (inv.status === "draft" || inv.number == null) throw new HttpError(400, "Send the invoice before charging it");
  const pending = await db.select().from(invoicePayments).where(and(eq(invoicePayments.invoiceId, inv.id), eq(invoicePayments.status, "pending")));
  const due = invoiceBalance(inv) - pending.reduce((s, p) => s + p.amountCents, 0);
  if (due <= 0) throw new HttpError(400, pending.length ? "A bank payment for this invoice is already on its way" : "Nothing is owed on this invoice");
  if (due < 50) throw new HttpError(400, "Stripe can't charge less than $0.50");
  const methods = await methodsFor(cust.id);
  const onFile = o.methodId ? methods.find((x) => x.id === o.methodId) : methods.find((x) => x.isDefault) ?? methods[0];
  if (!onFile) throw new HttpError(400, "There's no card or bank account on file for this customer");
  // A card past the date on file may have been replaced by its bank: Stripe is asked before it's refused.
  const m = await usableMethod(companyId, onFile, await companyToday(companyId));
  try {
    const pi = await stripe.paymentIntents.create({
      amount: due, currency: "usd", customer: await stripeCustomerId(stripe, cust), payment_method: m.stripePaymentMethodId,
      allowed_payment_method_types: [m.type === "ach" ? "us_bank_account" : "card"], off_session: true, confirm: true,
      description: `Invoice ${inv.number} from ${cfg.companyName}${o.autopay ? " (autopay)" : ""}`,
      metadata: { crewdeskCompanyId: companyId, crewdeskInvoiceId: inv.id, invoiceNumber: String(inv.number), onFile: "1", ...(o.autopay ? { autopay: "1" } : {}) },
      expand: ["payment_method", "latest_charge.balance_transaction"],
    }, { idempotencyKey: `onfile-${inv.id}-${due}-${m.id}-${inv.updatedAt.getTime()}-${pending.length}` });
    const result = await applyPaymentIntent(companyId, pi);
    if (o.autopay) await db.update(invoices).set({ autopayError: null, autopayFailedAt: null }).where(eq(invoices.id, inv.id));
    return { ...result, amountCents: due, method: paymentMethodLabel(m), customer: customerName(cust) };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const why = chargeError(e);
    if (o.autopay) await db.update(invoices).set({ autopayError: `${paymentMethodLabel(m)}: ${why}`.slice(0, 300), autopayFailedAt: new Date() }).where(eq(invoices.id, inv.id));
    await recordAutomationEvent(companyId, inv.customerId, "payment_declined", { type: "invoice", id: inv.id });
    throw new HttpError(400, `${paymentMethodLabel(m)}: ${why}`);
  }
}

/**
 * Autopay, right after an invoice is sent: charges the customer's default method if they're on
 * autopay and something is owed. A failure is noted on the invoice (the invoice itself still went).
 */
export async function autopayInvoice(companyId: string, invoiceId: string) {
  const [inv] = await db.select().from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.companyId, companyId)));
  if (!inv || invoiceBalance(inv) <= 0 || inv.status === "void") return null;
  // The property's own preferred payment (else the customer's), charged to the property's card (else the default).
  const { preferred, method } = await payingFor(companyId, inv);
  // Autopay with nothing of its kind on file (no card for card autopay, no bank account for ACH), or online payments not set up, charges nothing.
  if (!isAutopayPreference(preferred) || !method || !(await stripeConfig(companyId))) return null;
  try {
    return { ok: true as const, ...(await chargeInvoice(companyId, invoiceId, { autopay: true, methodId: method.id })) };
  } catch (e) {
    return { ok: false as const, error: (e as Error).message };
  }
}
