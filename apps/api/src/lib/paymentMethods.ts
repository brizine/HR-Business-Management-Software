import type Stripe from "stripe";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { isAutopayPreference, methodKindFor, pickMethod, PREFERRED_PAYMENTS, cardExpired, customerName, invoiceBalance, paymentMethodLabel, type PreferredPayment } from "@crewdesk/shared";
import { db } from "../db";
import { customerPaymentMethods, customers, invoicePayments, invoices, properties, propertyAssignments } from "../db/schema";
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
  await db.transaction(async (tx) => {
    await tx.delete(customerPaymentMethods).where(eq(customerPaymentMethods.id, m.id));
    const rest = await tx.select().from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, m.customerId)).orderBy(asc(customerPaymentMethods.createdAt));
    // No card (or no bank account) left on file: that kind of autopay is off (it becomes card, or ACH, on file) until it's chosen again.
    const cards = rest.some((r) => r.type === "card"), banks = rest.some((r) => r.type === "ach");
    if (!cards) await tx.update(customers).set({ autopay: false, preferredPayment: "card" }).where(and(eq(customers.id, m.customerId), eq(customers.preferredPayment, "autopay")));
    if (!banks) await tx.update(customers).set({ autopay: false, preferredPayment: "ach" }).where(and(eq(customers.id, m.customerId), eq(customers.preferredPayment, "autopay_ach")));
    if (rest.length && m.isDefault) await tx.update(customerPaymentMethods).set({ isDefault: true }).where(eq(customerPaymentMethods.id, rest[0].id));
  });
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
export async function setAutopay(companyId: string, customerId: string, on: boolean) {
  const methods = await methodsFor(customerId);
  if (on && !methods.length) throw new HttpError(400, "Save a card or bank account first");
  const [c] = await db.select({ pref: customers.preferredPayment }).from(customers).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  const pref = (c?.pref ?? "card") as PreferredPayment;
  const kind = methodKindFor(pref) ?? ((methods.find((m) => m.isDefault) ?? methods[0])?.type === "ach" ? "ach" : "card");
  const preferredPayment: PreferredPayment = on
    ? (isAutopayPreference(pref) ? pref : kind === "ach" ? "autopay_ach" : "autopay")
    : isAutopayPreference(pref) ? (pref === "autopay_ach" ? "ach" : "card") : pref;
  await db.update(customers).set({ autopay: on, preferredPayment, updatedAt: new Date() }).where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
  return { ok: true, autopay: on };
}

/** Customer Info → Preferred Payment. Autopay keeps the autopay switch on; anything else turns it off. */
export async function setPreferredPayment(companyId: string, customerId: string, pref: PreferredPayment) {
  if (!PREFERRED_PAYMENTS.includes(pref)) throw new HttpError(400, "Pick how they pay");
  const [u] = await db.update(customers).set({ preferredPayment: pref, autopay: isAutopayPreference(pref), updatedAt: new Date() })
    .where(and(eq(customers.id, customerId), eq(customers.companyId, companyId))).returning({ id: customers.id });
  if (!u) throw new HttpError(404, "Customer not found");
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
export async function setPropertyPayment(companyId: string, propertyId: string, o: { preferredPayment?: PreferredPayment | null; paymentMethodId?: string | null; billingEmail?: string | null }) {
  const [p] = await db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, propertyId), eq(properties.companyId, companyId)));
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
  const m = o.methodId ? methods.find((x) => x.id === o.methodId) : methods.find((x) => x.isDefault) ?? methods[0];
  if (!m) throw new HttpError(400, "There's no card or bank account on file for this customer");
  if (cardExpired(m, await companyToday(companyId))) throw new HttpError(400, `${paymentMethodLabel(m)} has expired`);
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
