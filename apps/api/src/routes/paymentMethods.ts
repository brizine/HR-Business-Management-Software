import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { PREFERRED_PAYMENTS } from "@crewdesk/shared";
import { db } from "../db";
import { properties, propertyAssignments } from "../db/schema";
import { authenticate, requireRole } from "../lib/auth";
import { customerInCompany } from "../lib/crm";
import { parse } from "../lib/errors";
import { companyToday } from "../lib/payRates";
import { assignMethodToProperties, finishSetup, makeDefault, methodView, methodsFor, officeSavedMethod, removeMethod, setAutopay, setPreferredPayment, startSetup } from "../lib/paymentMethods";
import { consentsFor } from "../lib/consents";
import { stripeConfig } from "../lib/stripe";

const AREA = "customers" as const;
const setupId = z.object({ setupIntentId: z.string().regex(/^seti_[A-Za-z0-9]+$/) });

/**
 * A customer's cards and bank accounts on file, from the office (managers in Customers & billing):
 * see them, add a card while on the phone, pick the default, remove one, and turn autopay on or off.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));

  app.get<{ Params: { id: string } }>("/:id/payment-methods", async (req) => {
    const { companyId } = req.user;
    const c = await customerInCompany(db, companyId, req.params.id);
    const today = await companyToday(companyId);
    const cfg = await stripeConfig(companyId);
    // Each card's properties (the ones that pay with it rather than the default).
    const props = await db.select({ id: properties.id, street: properties.street, city: properties.city, methodId: properties.paymentMethodId }).from(propertyAssignments)
      .innerJoin(properties, eq(properties.id, propertyAssignments.propertyId))
      .where(and(eq(propertyAssignments.companyId, companyId), eq(propertyAssignments.customerId, c.id), eq(propertyAssignments.role, "bill_to"), isNull(propertyAssignments.endDate)));
    return {
      autopay: c.autopay, preferredPayment: c.preferredPayment, stripe: cfg ? { mode: cfg.mode } : null,
      methods: (await methodsFor(c.id)).map((m) => ({ ...methodView(m, today), properties: props.filter((p) => p.methodId === m.id).map((p) => ({ id: p.id, address: [p.street, p.city].filter(Boolean).join(", ") })) })),
      properties: props.map((p) => ({ id: p.id, address: [p.street, p.city].filter(Boolean).join(", "), paymentMethodId: p.methodId })),
      // Each time automatic payments were turned on or off: when, how, by whom, and what the customer agreed to.
      consents: await consentsFor(companyId, c.id, "autopay", 30),
    };
  });

  /** Main Info → Preferred Payment. */
  app.put<{ Params: { id: string } }>("/:id/preferred-payment", async (req) => {
    const c = await customerInCompany(db, req.user.companyId, req.params.id);
    return setPreferredPayment(req.user.companyId, c.id, parse(z.object({ preferredPayment: z.enum(PREFERRED_PAYMENTS) }), req.body).preferredPayment, { source: "office", employeeId: req.user.sub });
  });

  /** A card for some properties: they pay with it from now on; the others named here go back to the default. */
  app.put<{ Params: { id: string; pm: string } }>("/:id/payment-methods/:pm/properties", async (req) => {
    const { companyId } = req.user;
    const c = await customerInCompany(db, companyId, req.params.id);
    const { propertyIds } = parse(z.object({ propertyIds: z.array(z.string().uuid()).max(200) }), req.body);
    const m = (await methodsFor(c.id)).find((x) => x.id === req.params.pm);
    if (!m) return { error: "Card not found" };
    // Properties that used this card and aren't picked any more go back to the customer's default.
    const had = await db.select({ id: properties.id }).from(properties).where(and(eq(properties.companyId, companyId), eq(properties.paymentMethodId, m.id)));
    const drop = had.map((h) => h.id).filter((id) => !propertyIds.includes(id));
    if (drop.length) await db.update(properties).set({ paymentMethodId: null, updatedAt: new Date() }).where(and(eq(properties.companyId, companyId), inArray(properties.id, drop)));
    await assignMethodToProperties(companyId, c.id, m.id, propertyIds);
    return { ok: true };
  });

  /** Stripe's card form, to save a card the customer reads out (bank accounts need the customer, in the portal). */
  app.post<{ Params: { id: string } }>("/:id/payment-methods/setup", async (req) => {
    const c = await customerInCompany(db, req.user.companyId, req.params.id);
    return startSetup(req.user.companyId, c.id, "office");
  });

  app.post<{ Params: { id: string } }>("/:id/payment-methods/finish", async (req) => {
    const c = await customerInCompany(db, req.user.companyId, req.params.id);
    const done = await finishSetup(req.user.companyId, parse(setupId, req.body).setupIntentId, c.id);
    if (done.method) await officeSavedMethod(req.user.companyId, c.id, done.method.label, req.user.sub);
    return done;
  });

  app.post<{ Params: { id: string; pm: string } }>("/:id/payment-methods/:pm/default", async (req) => {
    const c = await customerInCompany(db, req.user.companyId, req.params.id);
    return makeDefault(req.user.companyId, c.id, req.params.pm);
  });

  app.delete<{ Params: { id: string; pm: string } }>("/:id/payment-methods/:pm", async (req) => {
    const c = await customerInCompany(db, req.user.companyId, req.params.id);
    return removeMethod(req.user.companyId, c.id, req.params.pm);
  });

  app.put<{ Params: { id: string } }>("/:id/autopay", async (req) => {
    const c = await customerInCompany(db, req.user.companyId, req.params.id);
    return setAutopay(req.user.companyId, c.id, parse(z.object({ on: z.boolean() }), req.body).on, { source: "office", employeeId: req.user.sub });
  });
};

export default routes;
