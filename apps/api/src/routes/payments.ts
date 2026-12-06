import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { PREFERRED_PAYMENTS, takePaymentSchema } from "@crewdesk/shared";
import { db } from "../db";
import { authenticate, requireRole } from "../lib/auth";
import { customerInCompany } from "../lib/crm";
import { parse } from "../lib/errors";
import { accountSummary, listPayments, payerContext, paymentDetail, searchPayers, startNewCard, takePayment } from "../lib/payments";
import { setPropertyPayment } from "../lib/paymentMethods";

const AREA = "customers" as const;
const id = z.string().uuid();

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
