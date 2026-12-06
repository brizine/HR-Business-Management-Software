import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { billToEmail, contactText, contactWays, formatAddress } from "@crewdesk/shared";
import { db } from "../db";
import { properties, propertyAssignments } from "../db/schema";
import { authenticate, requireRole } from "../lib/auth";
import { autopayFromLink, cardLinkView, finishCardLink, sendCardLink, startCardLink } from "../lib/cardLinks";
import { emailTransport } from "../lib/channels";
import { deviceOf } from "../lib/consents";
import { customerInCompany } from "../lib/crm";
import { parse } from "../lib/errors";
import { stripeConfig } from "../lib/stripe";
import { textNumberFor, textingConfig } from "../lib/texting";

const AREA = "customers" as const;

/**
 * From a customer's page (managers in Customers & billing): "Set up autopay" makes the customer's own link, to
 * email, text or copy. Nothing changes on their account until they open it and save a card themselves.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));

  /** What the box needs: where it can be sent, and which properties it could be for. */
  app.get<{ Params: { id: string } }>("/:id/card-link", async (req) => {
    const { companyId } = req.user;
    const c = await customerInCompany(db, companyId, req.params.id);
    const props = await db.select({ p: properties }).from(propertyAssignments).innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
      .where(and(eq(propertyAssignments.companyId, companyId), eq(propertyAssignments.customerId, c.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
    return {
      stripe: !!(await stripeConfig(companyId)), emailReady: !!emailTransport(), texting: !!(await textingConfig(companyId)),
      email: billToEmail(c), mobile: textNumberFor(c), textOptOut: !!c.textOptOutAt, autopay: c.autopay,
      // Their preferred contact (or how their invoices go): what the box starts ticked on.
      prefers: { ...contactWays(c), label: contactText(c) },
      // A property with its own card, or its own bill to email, can be sent a link of its own: the card saved is for it alone.
      properties: props.filter(({ p }) => !!p.paymentMethodId || !!p.billingEmail).map(({ p }) => ({ id: p.id, address: formatAddress(p) || p.name || "Property", email: billToEmail(c, p) })),
    };
  });

  app.post<{ Params: { id: string } }>("/:id/card-link", async (req) => {
    const body = parse(z.object({
      purpose: z.enum(["autopay", "card"]).default("autopay"), propertyId: z.string().uuid().nullable().optional(),
      via: z.array(z.enum(["email", "text"])).max(2).default([]),
      emailTo: z.string().trim().email("That isn't an email address").max(200).nullable().optional(), textTo: z.string().trim().max(30).nullable().optional(),
      message: z.string().trim().max(2000).nullable().optional(),
    }), req.body);
    return sendCardLink(req.user.companyId, req.params.id, body, req.user.sub);
  });
};

/**
 * The page the link opens (no sign-in; the link is the key). It can add a card or bank account for that customer and,
 * where it asks, turn automatic payments on. It can't stop automatic payments that are running, and shows no more
 * than the label of what's on file. Saving "without automatic payments" does take an account that was set to
 * autopay, with nothing on file yet, off it: that's the customer's answer.
 */
export const publicCardLinkRoutes: FastifyPluginAsync = async (app) => {
  const limited = { config: { rateLimit: { max: 60, timeWindow: "15 minutes" } } };
  // Saving is rarer than looking: fewer tries, so the page can't be used to test stolen cards.
  const saving = { config: { rateLimit: { max: 12, timeWindow: "15 minutes" } } };
  type T = { Params: { token: string } };

  app.get<T>("/:token", limited, async (req) => cardLinkView(req.params.token));
  app.post<T>("/:token/setup", saving, async (req) => startCardLink(req.params.token));
  app.post<T>("/:token/finish", saving, async (req) => {
    const { setupIntentId, autopay } = parse(z.object({ setupIntentId: z.string().regex(/^seti_[A-Za-z0-9]+$/), autopay: z.boolean().optional() }), req.body);
    return finishCardLink(req.params.token, setupIntentId, autopay === true, deviceOf(req));
  });
  /** "Pay automatically" with the card or bank account that's on file already. */
  app.post<T>("/:token/autopay", saving, async (req) => autopayFromLink(req.params.token, deviceOf(req)));
};

export default routes;
