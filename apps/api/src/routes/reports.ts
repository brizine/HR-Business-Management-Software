import type { FastifyPluginAsync } from "fastify";
import { REPORTS, REPORT_DEFS, hasRole, isReport, reportQuerySchema } from "@crewdesk/shared";
import { authenticate, requireRole, roleIn } from "../lib/auth";
import { hasChemicalAccess } from "../lib/chemicalAccess";
import { HttpError, parse } from "../lib/errors";
import { companyToday } from "../lib/payRates";
import { runReport } from "../lib/reports";

/** Operations reports (Reports → Operations Reports), for managers in Customers & billing. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", "customers"));

  /** The reports this person can open, and the company's own today (for the date ranges). */
  app.get("/", async (req) => {
    const chemical = await hasChemicalAccess(req);
    return {
      today: await companyToday(req.user.companyId),
      seesPay: hasRole(roleIn(req, "payroll"), "admin"),
      reports: REPORTS.filter((r) => REPORT_DEFS[r].gate !== "chemical" || chemical).map((r) => ({ name: r, title: REPORT_DEFS[r].title, about: REPORT_DEFS[r].about })),
    };
  });

  app.get<{ Params: { name: string }; Querystring: Record<string, string> }>("/:name", async (req) => {
    const { name } = req.params;
    if (!isReport(name)) throw new HttpError(404, "There's no report by that name");
    if (REPORT_DEFS[name].gate === "chemical" && !(await hasChemicalAccess(req))) throw new HttpError(403, "Chemical Tracking is limited to admins and the people they add");
    const q = parse(reportQuerySchema, req.query);
    // Labor in job costing comes from pay rates: only payroll admins get it.
    return runReport(req.user.companyId, name, { from: q.from, to: q.to, by: q.by, seesPay: hasRole(roleIn(req, "payroll"), "admin") });
  });
};

export default routes;
