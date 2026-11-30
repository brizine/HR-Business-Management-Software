import type { FastifyPluginAsync } from "fastify";
import { bookedOutUntilSchema } from "@crewdesk/shared";
import { authenticate, requireRole } from "../lib/auth";
import { kpiCockpit, setBookedOutUntil } from "../lib/kpi";

/** The KPI Cockpit: for the office people who see customers and billing. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/", { preHandler: requireRole("manager", "customers") }, async (req) => kpiCockpit(req.user.companyId));

  /** The date the office says it's booked out until (the cockpit's Booked Out Until box). */
  app.put("/booked-out-until", { preHandler: requireRole("manager", "customers") }, async (req) => {
    const b = bookedOutUntilSchema.parse(req.body);
    return setBookedOutUntil(req.user.companyId, b.until || null);
  });
};

export default routes;
