import type { FastifyPluginAsync } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { hasRole, previsitHoldSchema, previsitSendSchema, previsitSettingsSchema } from "@crewdesk/shared";
import { db } from "../db";
import { companies } from "../db/schema";
import { authenticate, requireRole, roleIn } from "../lib/auth";
import { parse } from "../lib/errors";
import { holdDay, previsitDay, previsitSettings, sendNow } from "../lib/previsit";

const AREA = "customers";

/**
 * Pre visit notifications: the settings (when the daily send and sweep run, quiet hours), a day's panel for the
 * dispatch board, Send now, and holding a day.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));
  const admin = { preHandler: requireRole("admin", AREA) };

  app.get("/settings", async (req) => previsitSettings(req.user.companyId));
  app.put("/settings", admin, async (req) => {
    const body = parse(previsitSettingsSchema, req.body);
    await db.update(companies).set({ previsit: body }).where(eq(companies.id, req.user.companyId));
    return previsitSettings(req.user.companyId);
  });

  /** A day on the board: who's told, who isn't, who to call, when the automatic sends ran, and whether it's held. */
  app.get<{ Querystring: { date: string } }>("/day", async (req) => previsitDay(req.user.companyId, parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }), req.query).date));

  /** Send the day's notices now (everyone not yet told). Inside quiet hours only an admin may, with override. */
  app.post("/send", async (req) => {
    const b = parse(previsitSendSchema, req.body);
    return sendNow(req.user.companyId, req.user.sub, { ...b, admin: hasRole(roleIn(req, AREA), "admin") });
  });

  /** Hold a day's automatic sends while the office is still working on it (ends by itself at quiet hours). */
  app.post("/hold", async (req) => {
    const b = parse(previsitHoldSchema, req.body);
    return holdDay(req.user.companyId, req.user.sub, b.date, b.held);
  });
};

export default routes;
