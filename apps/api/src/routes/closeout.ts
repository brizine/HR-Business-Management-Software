import type { FastifyPluginAsync } from "fastify";
import { closeoutSchema } from "@crewdesk/shared";
import { authenticate, requireRole } from "../lib/auth";
import { closeDay, closeoutDay, daysToCloseOut, reopenDay } from "../lib/closeout";
import { HttpError, parse } from "../lib/errors";
import { companyToday } from "../lib/payRates";

const isDay = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Close Out Day (Schedule → Close Out Day), for managers in Customers & billing. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", "customers"));

  /** A day as it stands: not done, finished (with times and invoicing), skipped; and whether it's closed. */
  app.get<{ Querystring: { date?: string } }>("/", async (req) => {
    const date = isDay(req.query.date) ? req.query.date : await companyToday(req.user.companyId);
    return { ...(await closeoutDay(req.user.companyId, date)), waiting: await daysToCloseOut(req.user.companyId) };
  });

  /** Closes the day: refused while anything on it is still not done. */
  app.post("/", async (req) => {
    const b = parse(closeoutSchema, req.body);
    return closeDay(req.user.companyId, b.date, req.user.sub, b.note ?? null);
  });

  /** Opens a closed day again. */
  app.delete<{ Params: { date: string } }>("/:date", async (req) => {
    if (!isDay(req.params.date)) throw new HttpError(400, "Pick the day");
    return reopenDay(req.user.companyId, req.params.date);
  });
};

export default routes;
