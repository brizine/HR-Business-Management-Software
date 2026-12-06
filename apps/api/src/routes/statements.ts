import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { authenticate, requireRole } from "../lib/auth";
import { emailTransport } from "../lib/channels";
import { HttpError, parse } from "../lib/errors";
import { sendStatement, statementFile, statementFor } from "../lib/statements";
import { sendPdf } from "./invoices";

const AREA = "customers" as const;
const uuid = /^[0-9a-f-]{36}$/i;

/**
 * A customer's statement (managers in Customers & billing): what they still owe, invoice by invoice, to look at,
 * open as a PDF, or email to them.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));
  const customerId = (id: string) => { if (!uuid.test(id)) throw new HttpError(404, "Customer not found"); return id; };

  app.get<{ Params: { customerId: string } }>("/:customerId", async (req) => ({
    ...(await statementFor(req.user.companyId, customerId(req.params.customerId))), emailReady: !!emailTransport(),
  }));

  app.get<{ Params: { customerId: string } }>("/:customerId/pdf", async (req, reply) => {
    const f = await statementFile(req.user.companyId, customerId(req.params.customerId));
    return sendPdf(reply, f.bytes, f.filename);
  });

  app.post<{ Params: { customerId: string } }>("/:customerId/send", async (req) => {
    const body = parse(z.object({
      emailTo: z.string().trim().email("That isn't an email address").max(200).nullable().optional(),
      message: z.string().trim().max(2000).nullable().optional(),
    }), req.body ?? {});
    return sendStatement(req.user.companyId, customerId(req.params.customerId), body, req.user.sub);
  });
};
export default routes;
