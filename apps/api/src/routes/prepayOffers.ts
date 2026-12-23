import type { FastifyPluginAsync } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import { defaultPrepayWording, prepayOfferSchema, prepayRecipientsSchema, prepaySendSchema, type PrepayOfferInput } from "@crewdesk/shared";
import { db } from "../db";
import { estimates, prepayOffers } from "../db/schema";
import { authenticate, requireRole } from "../lib/auth";
import { HttpError, parse } from "../lib/errors";
import { bulkEmailSetup } from "../lib/channels";
import { checkOffer, createOfferEstimates, findOffer, offerView, previewRecipients, resendOffer } from "../lib/prepayOffers";
import { binBy, binOne } from "../lib/binItems";

const values = (b: PrepayOfferInput) => {
  // Its own words only matter for offers made before templates; new ones keep the standard words as a fallback.
  const words = defaultPrepayWording(b.seasonYear);
  return {
    name: b.name, seasonYear: b.seasonYear, templateId: b.templateId, discountKind: b.discountKind, discountValue: b.discountValue, deadline: b.deadline,
    via: b.via, tagName: b.tagName, emailSubject: b.emailSubject || words.emailSubject, emailBody: b.emailBody || words.emailBody, textBody: b.textBody || words.textBody,
    emailTemplateId: b.emailTemplateId ?? null, textTemplateId: b.textTemplateId ?? null, layoutId: b.layoutId ?? null, textLayoutId: b.textLayoutId ?? null,
  };
};

/** Billing → Prepay Offers: Customers & billing managers. */
/** An offer by email goes out the bulk way; refused up front when the server's email isn't set up for it. */
function bulkReady(o: { via: string[] }) {
  if (!o.via.includes("email")) return;
  const setup = bulkEmailSetup();
  if (!setup.ok) throw new HttpError(400, setup.why);
}

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", "customers"));

  app.get("/", async (req) => {
    const rows = await db.select({ o: prepayOffers, n: sql<number>`(select count(*)::int from estimates e where e.prepay_offer_id = prepay_offers.id)`,
      prepaid: sql<number>`(select count(*)::int from estimates e where e.prepay_offer_id = prepay_offers.id and e.status = 'accepted' and exists (select 1 from prepayments p where p.estimate_id = e.id and p.status in ('open','pending','closed')))` })
      .from(prepayOffers).where(eq(prepayOffers.companyId, req.user.companyId)).orderBy(desc(prepayOffers.createdAt));
    return rows.map(({ o, n, prepaid }) => ({ ...o, estimates: Number(n), prepaid: Number(prepaid) }));
  });
  app.get<{ Params: { id: string } }>("/:id", async (req) => offerView(req.user.companyId, await findOffer(req.user.companyId, req.params.id)));

  app.post("/", async (req) => {
    const b = parse(prepayOfferSchema, req.body);
    await checkOffer(req.user.companyId, b);
    const [o] = await db.insert(prepayOffers).values({ companyId: req.user.companyId, ...values(b), createdById: req.user.sub }).returning();
    return offerView(req.user.companyId, o);
  });
  /** Changes it. Estimates already made keep their prices and discount; the wording and deadline apply to what's sent from now on. */
  app.put<{ Params: { id: string } }>("/:id", async (req) => {
    const b = parse(prepayOfferSchema, req.body);
    const o = await findOffer(req.user.companyId, req.params.id);
    await checkOffer(req.user.companyId, b);
    const [u] = await db.update(prepayOffers).set({ ...values(b), updatedAt: new Date() }).where(eq(prepayOffers.id, o.id)).returning();
    // A new deadline moves the open estimates' good-until date with it.
    if (b.deadline !== o.deadline) await db.update(estimates).set({ validUntil: b.deadline, updatedAt: new Date() }).where(and(eq(estimates.prepayOfferId, o.id), sql`${estimates.status} in ('draft','sent','changes')`));
    return offerView(req.user.companyId, u);
  });
  app.delete<{ Params: { id: string } }>("/:id", async (req) => {
    const o = await findOffer(req.user.companyId, req.params.id);
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(estimates).where(eq(estimates.prepayOfferId, o.id));
    if (Number(n.n) > 0) throw new HttpError(400, "It's been sent, so it's kept with its estimates");
    await binOne(binBy(req), "website", "prepay_offers", o.id, `Prepay offer: ${o.name}`, "Never sent");
    return { ok: true };
  });

  /** Who'd get it (by tag and/or package), each with their price and anything in the way. */
  app.post<{ Params: { id: string } }>("/:id/preview", async (req) => {
    const f = parse(prepayRecipientsSchema, req.body);
    const o = await findOffer(req.user.companyId, req.params.id);
    return { rows: await previewRecipients(req.user.companyId, o, f) };
  });
  /** Makes each one's estimate and sends them (in the background). */
  app.post<{ Params: { id: string } }>("/:id/send", async (req) => {
    const b = parse(prepaySendSchema, req.body);
    const o = await findOffer(req.user.companyId, req.params.id);
    bulkReady(o);
    const filter = (req.body as { filter?: { tagIds?: string[]; packageId?: string | null } }).filter;
    if (filter) await db.update(prepayOffers).set({ recipients: { tagIds: filter.tagIds ?? [], packageId: filter.packageId ?? null } }).where(eq(prepayOffers.id, o.id));
    const r = await createOfferEstimates(req.user.companyId, o, b.recipients, req.user.sub);
    return { ...r, ...(await offerView(req.user.companyId, await findOffer(req.user.companyId, o.id))) };
  });
  /** Tries again to send the ones that didn't go. */
  app.post<{ Params: { id: string } }>("/:id/resend", async (req) => {
    const o = await findOffer(req.user.companyId, req.params.id);
    bulkReady(o);
    await resendOffer(req.user.companyId, o, req.user.sub);
    return offerView(req.user.companyId, await findOffer(req.user.companyId, o.id));
  });
};

export default routes;
