import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { PREFERRED_PAYMENTS, customerName, takePaymentSchema } from "@crewdesk/shared";
import { db } from "../db";
import { authenticate, requireRole } from "../lib/auth";
import { cancelledWithMoney, setCancelMoneyHandled } from "../lib/cancelling";
import { customerInCompany } from "../lib/crm";
import { HttpError, parse } from "../lib/errors";
import { accountSummary, listPayments, payerContext, paymentDetail, searchPayers, startNewCard, takePayment } from "../lib/payments";
import { setPropertyPayment } from "../lib/paymentMethods";
import { methodWorksAgain, setFailureHandled } from "../lib/paymentFailures";
import { retryAutomation } from "../lib/systemAutomations";
import { failedPayments, methodsToWatch } from "../lib/paymentRetry";

const AREA = "customers" as const;
const id = z.string().uuid();

/** Inactive customers with money still on their account, by name, for the "needs attention" list. */
async function cancelledMoney(companyId: string) {
  return (await cancelledWithMoney(companyId, db)).map((r) => ({
    customerId: r.customerId, number: r.number, name: customerName(r), reason: r.reason, effectiveDate: r.effectiveDate, prepaidCents: Number(r.prepaidCents), creditCents: Number(r.creditCents),
  }));
}

/**
 * Billing → Payments and the Add Payment box (managers in Customers & billing): find who's paying, see what they
 * owe and how they pay, take the payment, and list every payment with filters.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));

  app.get<{ Querystring: Record<string, string | undefined> }>("/", async (req) => listPayments(req.user.companyId, {
    ...req.query, limit: Number(req.query.limit) || undefined, offset: Number(req.query.offset) || undefined,
  }));

  /** The box's search: customers, property addresses and invoice numbers. */
  app.get<{ Querystring: { q?: string } }>("/search", async (req) => searchPayers(req.user.companyId, req.query.q ?? ""));

  /** What the box shows for a customer (and the property or invoice it was opened from). */
  app.get<{ Querystring: { customerId?: string; propertyId?: string; invoiceId?: string } }>("/context", async (req) => {
    const q = parse(z.object({ customerId: id, propertyId: id.optional(), invoiceId: id.optional() }), req.query);
    return payerContext(req.user.companyId, q);
  });

  /** The account box: a customer's, or one property's. */
  app.get<{ Querystring: { customerId?: string; propertyId?: string } }>("/summary", async (req) => {
    const q = parse(z.object({ customerId: id.optional(), propertyId: id.optional() }), req.query);
    return accountSummary(req.user.companyId, q);
  });

  /**
   * "Needs attention": unpaid invoices whose last payment failed (why, and when an automation will try again),
   * cards that run out within 30 days or already have, and cards and bank accounts whose last charge failed.
   */
  app.get<{ Querystring: { limit?: string } }>("/attention", async (req) => {
    const { companyId } = req.user;
    const [failed, methods, retry, cancelled] = await Promise.all([
      failedPayments(companyId, { limit: Math.min(500, Number(req.query.limit) || 200) }), methodsToWatch(companyId), retryAutomation(companyId), cancelledMoney(companyId),
    ]);
    return { failed, methods, retry, cancelled };
  });

  /** How many of each (the badge on the tab). */
  app.get("/attention/count", async (req) => {
    const { companyId } = req.user;
    const [failed, methods, cancelled] = await Promise.all([failedPayments(companyId, { limit: 1 }), methodsToWatch(companyId), cancelledMoney(companyId)]);
    return { failed: failed.total, expiring: methods.expiring.length, expired: methods.expired.length, failedMethods: methods.failed.filter((m) => !m.expired).length, cancelled: cancelled.length };
  });

  /**
   * An inactive customer's money left on the account (prepaid or credit): the office decided (refunded it, or it
   * stays for when they come back), so it's off the list. `handled: false` puts it back.
   */
  app.post<{ Params: { id: string } }>("/attention/cancelled/:id/handled", async (req) => {
    const { handled } = parse(z.object({ handled: z.boolean().default(true) }), req.body ?? {});
    if (!z.string().uuid().safeParse(req.params.id).success || !(await setCancelMoneyHandled(db, req.user.companyId, req.params.id, req.user.sub, handled))) throw new HttpError(404, "Customer not found");
    return { ok: true };
  });

  /** Dealt with (called the customer, say): off the list until another payment on that invoice fails. `handled: false` puts it back. */
  app.post<{ Params: { id: string } }>("/attention/:id/handled", async (req) => {
    const { handled } = parse(z.object({ handled: z.boolean().default(true) }), req.body ?? {});
    if (!z.string().uuid().safeParse(req.params.id).success || !(await setFailureHandled(req.user.companyId, req.params.id, req.user.sub, handled))) throw new HttpError(404, "Invoice not found");
    return { ok: true };
  });

  /**
   * A saved card or bank account whose last charge failed works again (the customer sorted it out with their bank):
   * off the "last charge failed" list, and it counts as a card on file again.
   */
  app.post<{ Params: { id: string } }>("/attention/methods/:id/works", async (req) => {
    if (!z.string().uuid().safeParse(req.params.id).success || !(await methodWorksAgain(req.user.companyId, req.params.id))) throw new HttpError(404, "Payment method not found");
    return { ok: true };
  });

  /** One payment's parts. */
  app.get<{ Params: { key: string } }>("/detail/:key", async (req) => paymentDetail(req.user.companyId, req.params.key.slice(0, 200)));

  /** Stripe's card form for a new card typed in from the box. */
  app.post("/new-card", async (req) => {
    const { customerId } = parse(z.object({ customerId: id }), req.body);
    const c = await customerInCompany(db, req.user.companyId, customerId);
    return startNewCard(req.user.companyId, c.id, "office");
  });

  /** Takes the payment. */
  app.post("/", async (req) => takePayment(req.user.companyId, req.user.sub, parse(takePaymentSchema, req.body)));

  /** Property Info → Preferred Payment, the card the property pays with, and its bill to email (blank: the customer's). */
  app.put<{ Params: { id: string } }>("/property/:id", async (req) => {
    const billingEmail = z.string().trim().toLowerCase().max(254).email("Enter a valid bill to email").or(z.literal("")).nullable().optional();
    const b = parse(z.object({ preferredPayment: z.enum(PREFERRED_PAYMENTS).nullable().optional(), paymentMethodId: id.nullable().optional(), billingEmail }), req.body);
    return setPropertyPayment(req.user.companyId, req.params.id, b, { source: "office", employeeId: req.user.sub });
  });
};

export default routes;
