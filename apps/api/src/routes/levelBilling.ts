import type { FastifyPluginAsync } from "fastify";
import { levelAgreementSchema, levelAgreementUpdateSchema, levelLinkSchema, levelSettleSchema } from "@crewdesk/shared";
import { authenticate, requireRole } from "../lib/auth";
import { HttpError, parse } from "../lib/errors";
import {
  agreementList, agreementView, agreementsFor, billNow, cancelAgreement, createAgreement, deleteAgreement, linkAgreement, pauseAgreement, renewAgreement,
  resumeAgreement, settleAgreement, unlinkAgreement, updateAgreement,
} from "../lib/levelBilling";

/** Level billing agreements (Billing → Level Billing): Customers & billing managers. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", "customers"));

  /** Every agreement; or a customer's (`customerId`), or the ones a work order can go on (`customerId` and `live=1`). */
  app.get<{ Querystring: { customerId?: string; live?: string } }>("/", async (req) => {
    const { customerId, live } = req.query;
    if (customerId && !/^[0-9a-f-]{36}$/i.test(customerId)) throw new HttpError(400, "Pick the customer");
    if (customerId && live === "1") return { agreements: await agreementsFor(req.user.companyId, customerId) };
    return agreementList(req.user.companyId, { customerId });
  });
  app.get<{ Params: { id: string } }>("/:id", async (req) => agreementView(req.user.companyId, req.params.id));

  app.post("/", async (req) => {
    const r = await createAgreement(req.user.companyId, parse(levelAgreementSchema, req.body), req.user.sub);
    return { ...(await agreementView(req.user.companyId, r.id)), linked: r.linked };
  });
  app.put<{ Params: { id: string } }>("/:id", async (req) => {
    await updateAgreement(req.user.companyId, req.params.id, parse(levelAgreementUpdateSchema, req.body));
    return agreementView(req.user.companyId, req.params.id);
  });
  app.post<{ Params: { id: string } }>("/:id/pause", async (req) => {
    await pauseAgreement(req.user.companyId, req.params.id);
    return agreementView(req.user.companyId, req.params.id);
  });
  app.post<{ Params: { id: string } }>("/:id/resume", async (req) => {
    await resumeAgreement(req.user.companyId, req.params.id);
    return agreementView(req.user.companyId, req.params.id);
  });
  /** Makes the next invoice now (a draft). */
  app.post<{ Params: { id: string } }>("/:id/bill-now", async (req) => billNow(req.user.companyId, req.params.id, req.user.sub));
  app.post<{ Params: { id: string } }>("/:id/cancel", async (req) => {
    const r = await cancelAgreement(req.user.companyId, req.params.id);
    return { ...(await agreementView(req.user.companyId, req.params.id)), ...r };
  });
  app.post<{ Params: { id: string } }>("/:id/renew", async (req) => renewAgreement(req.user.companyId, req.params.id, req.user.sub));
  app.post<{ Params: { id: string } }>("/:id/settle", async (req) => {
    const r = await settleAgreement(req.user.companyId, req.params.id, parse(levelSettleSchema, req.body), req.user.sub);
    return { ...(await agreementView(req.user.companyId, req.params.id)), made: r };
  });
  app.post<{ Params: { id: string } }>("/:id/links", async (req) => {
    const r = await linkAgreement(req.user.companyId, req.params.id, parse(levelLinkSchema, req.body));
    return { ...(await agreementView(req.user.companyId, req.params.id)), ...r };
  });
  app.post<{ Params: { id: string } }>("/:id/unlink", async (req) => {
    const r = await unlinkAgreement(req.user.companyId, req.params.id, parse(levelLinkSchema, req.body));
    return { ...(await agreementView(req.user.companyId, req.params.id)), ...r };
  });
  app.delete<{ Params: { id: string } }>("/:id", async (req) => deleteAgreement(req.user.companyId, req.params.id));
};

export default routes;
