import type Stripe from "stripe";
import { and, desc, eq, sql } from "drizzle-orm";
import { paymentMethodLabel } from "@crewdesk/shared";
import { db } from "../db";
import { customerPaymentMethods, invoices, paymentFailures } from "../db/schema";
import { recordAutomationEvent } from "./automationEvents";

/**
 * Payments that didn't go through. Each one is kept (the invoice, the card or bank account, why, and whether the
 * bank allows another try), which is what the "needs attention" list, the failed cards list and an automation's
 * "Retry the Payment" go by.
 */

type Method = typeof customerPaymentMethods.$inferSelect;
export type FailureSource = "autopay" | "office" | "retry" | "online";
export type FailureWhy = { reason: string; code: string | null; retryable: boolean };

/** Card declines the bank means for good: the same card must not be tried again. */
const NEVER_AGAIN = new Set([
  "lost_card", "stolen_card", "pickup_card", "restricted_card", "fraudulent", "merchant_blacklist", "invalid_account", "card_not_supported", "currency_not_supported",
  "revocation_of_authorization", "revocation_of_all_authorizations", "stop_payment_order", "security_violation", "not_permitted", "transaction_not_allowed", "service_not_allowed",
]);
const NEVER_AGAIN_WORDS: Record<string, string> = {
  lost_card: "the card was reported lost", stolen_card: "the card was reported stolen", pickup_card: "the bank has withdrawn the card", restricted_card: "the card is restricted",
  invalid_account: "the card's account is closed or not valid", revocation_of_authorization: "the customer told their bank to stop these payments",
  revocation_of_all_authorizations: "the customer told their bank to stop these payments", stop_payment_order: "the customer told their bank to stop this payment",
};

/** Plain words for why Stripe turned a card or bank charge down, and whether the same one may be tried again. */
export function chargeFailure(e: unknown): FailureWhy {
  const err = e as { code?: string; decline_code?: string; message?: string; advice_code?: string; raw?: { advice_code?: string } };
  const decline = err.decline_code ?? null;
  const advice = err.advice_code ?? err.raw?.advice_code ?? null;
  if (err.code === "authentication_required") return { reason: "The card's bank wants the customer to approve this payment. Send them the invoice so they can pay it themselves", code: err.code, retryable: false };
  if (err.code === "expired_card") return { reason: "The card has expired", code: err.code, retryable: true };
  if (decline && NEVER_AGAIN.has(decline)) return { reason: `Declined by the card's bank: ${NEVER_AGAIN_WORDS[decline] ?? decline.replace(/_/g, " ")}`, code: decline, retryable: false };
  if (decline === "insufficient_funds") return { reason: "Declined: not enough funds", code: decline, retryable: advice !== "do_not_try_again" };
  if (err.code === "card_declined") return { reason: `Declined by the card's bank${decline && decline !== "generic_decline" ? ` (${decline.replace(/_/g, " ")})` : ""}`, code: decline ?? err.code, retryable: advice !== "do_not_try_again" };
  return { reason: err.message ?? "The charge didn't go through", code: err.code ?? null, retryable: advice !== "do_not_try_again" };
}

const BANK_WORDS: Record<string, string> = {
  insufficient_funds: "not enough funds", account_closed: "the account is closed", no_account: "there is no such account", invalid_account_number: "the account number isn't valid",
  debit_not_authorized: "the customer told their bank the payment wasn't authorized", bank_account_restricted: "the account can't be debited", account_frozen: "the account is frozen",
};

/**
 * Why a bank payment came back. Only "not enough funds" may be tried again (the banks' own rule, and then at
 * most twice); anything else needs the customer.
 */
export function bankFailure(pi: Stripe.PaymentIntent): FailureWhy {
  const err = pi.last_payment_error as { code?: string; decline_code?: string; message?: string } | null;
  const charge = typeof pi.latest_charge === "object" && pi.latest_charge ? (pi.latest_charge as { failure_code?: string | null; failure_message?: string | null }) : null;
  const codes = [charge?.failure_code, err?.decline_code, err?.code].filter((x): x is string => !!x);
  const known = codes.find((c) => c in BANK_WORDS) ?? null;
  const code = known ?? codes[0] ?? null;
  const why = known ? BANK_WORDS[known] : charge?.failure_message ?? err?.message ?? null;
  return { reason: why ? `Returned by the bank: ${why.replace(/\.$/, "")}` : "The bank payment didn't go through", code, retryable: codes.includes("insufficient_funds") };
}

/** Keeps a failed payment, marks the saved card or bank account, and tells automations (a failed retry starts nothing). */
export async function recordPaymentFailure(o: {
  companyId: string; invoiceId: string; customerId: string; method: Method | null; methodType: "card" | "ach"; methodLabel?: string | null;
  source: FailureSource; amountCents: number; why: FailureWhy;
  /** false: tell automations nothing (the same charge was already told). "declined": tell them even for a retry (a bank retry that came back days later). */
  event?: false | "declined";
}) {
  const label = o.method ? paymentMethodLabel(o.method) : o.methodLabel ?? null;
  try {
    await db.insert(paymentFailures).values({
      companyId: o.companyId, invoiceId: o.invoiceId, customerId: o.customerId, paymentMethodId: o.method?.id ?? null, methodType: o.methodType, methodLabel: label,
      source: o.source, amountCents: o.amountCents, reason: o.why.reason.slice(0, 300), code: o.why.code, retryable: o.why.retryable,
    });
    if (o.method) await db.update(customerPaymentMethods).set({ lastFailedAt: new Date(), lastFailReason: o.why.reason.slice(0, 300) }).where(eq(customerPaymentMethods.id, o.method.id));
  } catch (e) {
    // A missed note mustn't hide the decline itself from whoever is charging.
    console.error("Recording a failed payment failed:", (e as Error).message);
  }
  if (o.event === false) return;
  // A retry declined on the spot belongs to the run that made it: it starts nothing new.
  const kind = o.source === "retry" && o.event !== "declined" ? "payment_retry_declined" : "payment_declined";
  await recordAutomationEvent(o.companyId, o.customerId, kind, { type: "invoice", id: o.invoiceId });
}

/** A charge on this saved card or bank account went through: it's no longer a failed one. */
export async function methodWorked(companyId: string, stripePaymentMethodId: string | null | undefined) {
  if (!stripePaymentMethodId) return;
  await db.update(customerPaymentMethods).set({ lastFailedAt: null, lastFailReason: null })
    .where(and(eq(customerPaymentMethods.companyId, companyId), eq(customerPaymentMethods.stripePaymentMethodId, stripePaymentMethodId), sql`${customerPaymentMethods.lastFailedAt} is not null`));
}

/** The office says a failed card or bank account is fine again (by its own id here): it counts as on file once more. */
export async function methodWorksAgain(companyId: string, methodId: string) {
  const [u] = await db.update(customerPaymentMethods).set({ lastFailedAt: null, lastFailReason: null })
    .where(and(eq(customerPaymentMethods.companyId, companyId), eq(customerPaymentMethods.id, methodId))).returning({ id: customerPaymentMethods.id });
  return !!u;
}

/** The newest failed payment on an invoice, if any. */
export async function latestFailure(invoiceId: string) {
  const [f] = await db.select().from(paymentFailures).where(eq(paymentFailures.invoiceId, invoiceId)).orderBy(desc(paymentFailures.createdAt)).limit(1);
  return f ?? null;
}

/** How many payments have failed on an invoice (each new try gets a fresh idempotency key at Stripe). */
export async function failureCount(invoiceId: string) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(paymentFailures).where(eq(paymentFailures.invoiceId, invoiceId));
  return n;
}

export const failureView = (f: typeof paymentFailures.$inferSelect) => ({
  id: f.id, at: f.createdAt, source: f.source, methodType: f.methodType, method: f.methodLabel, amountCents: f.amountCents, reason: f.reason, retryable: f.retryable,
});

/** The office dealt with it (or takes that back): off the "needs attention" list until another payment fails. */
export async function setFailureHandled(companyId: string, invoiceId: string, employeeId: string | null, handled: boolean) {
  const [u] = await db.update(invoices).set({ payFailHandledAt: handled ? new Date() : null, payFailHandledById: handled ? employeeId : null })
    .where(and(eq(invoices.id, invoiceId), eq(invoices.companyId, companyId))).returning({ id: invoices.id });
  return !!u;
}
