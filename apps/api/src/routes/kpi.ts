import type { FastifyPluginAsync } from "fastify";
import { bookedOutUntilSchema, kpiDetailSchema, kpiFiltersSchema } from "@crewdesk/shared";
import { authenticate, requireRole } from "../lib/auth";
import { kpiCockpit, kpiDetail, kpiOptions, setBookedOutUntil } from "../lib/kpi";

/** The KPI Cockpit: for the office people who see customers and billing. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  const office = { preHandler: requireRole("manager", "customers") };

  /** Every number, narrowed by the filters in the link (dates, tag, service, Map Code, tech). */
  app.get("/", office, async (req) => kpiCockpit(req.user.companyId, kpiFiltersSchema.parse(req.query)));

  /** The list behind one number (the same filters, plus which month, week, slice or period was clicked). */
  app.get("/detail", office, async (req) => kpiDetail(req.user.companyId, kpiFiltersSchema.parse(req.query), kpiDetailSchema.parse(req.query)));

  /** What the filters can be set to. */
  app.get("/options", office, async (req) => kpiOptions(req.user.companyId));

  /** The date the office says it's booked out until (the cockpit's Booked Out Until box). */
  app.put("/booked-out-until", office, async (req) => {
    const b = bookedOutUntilSchema.parse(req.body);
    return setBookedOutUntil(req.user.companyId, b.until || null);
  });
};

export default routes;
