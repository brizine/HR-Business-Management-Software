import type { FastifyPluginAsync } from "fastify";
import { assignTruckSchema, truckDayBackSchema, truckDaySchema } from "@crewdesk/shared";
import { db } from "../db";
import { authenticate, requireRole } from "../lib/auth";
import { assignTruck } from "../lib/assignedTruck";
import { dispatchSettings, retimeRoutes } from "../lib/dispatch";
import { HttpError, parse } from "../lib/errors";
import { companyToday } from "../lib/payRates";
import { changeTruckDays, rostersOn, truckDaysBetween, truckPeopleOn, truckSetup } from "../lib/truckDays";

const AREA = "customers" as const;
const isDay = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * Trucks (crews): a truck's change for a day (vehicle, who rides), and the assigned truck of properties. For
 * Customers & billing managers, who schedule the work.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireRole("manager", AREA));

  /** Each truck's day from `from` to `to` where it isn't the usual (or has a warning). */
  app.get<{ Querystring: { from?: string; to?: string } }>("/days", async (req) => {
    const today = await companyToday(req.user.companyId);
    const from = isDay(req.query.from) ? req.query.from! : today;
    const to = isDay(req.query.to) && req.query.to! >= from ? req.query.to! : from;
    return { days: await truckDaysBetween(req.user.companyId, from, to) };
  });

  /**
   * What the "Change for this day" pop-up needs for a day: every truck with its usual and that day's people and
   * vehicle, the vehicles in Fleet with their status, and everyone on the team.
   */
  app.get<{ Querystring: { date?: string } }>("/day-setup", async (req) => {
    const { companyId } = req.user;
    const date = isDay(req.query.date) ? req.query.date! : await companyToday(companyId);
    const setup = await truckSetup(db, companyId);
    const day = (await rostersOn(db, companyId, [date], setup)).get(date)!;
    const days = await truckDaysBetween(companyId, date, date);
    return {
      date,
      trucks: setup.trucks.filter((t) => t.active).map((t) => {
        const r = day.get(t.id)!;
        const v = days.find((d) => d.crewId === t.id);
        return { id: t.id, name: t.name, color: t.color, dailyHours: t.dailyHours, usualPeople: t.people, usualVehicleId: t.assetId, people: r.people, vehicleId: r.vehicleId, note: r.note, peopleChanged: r.peopleChanged, vehicleChanged: r.vehicleChanged, off: v?.off ?? [] };
      }),
      vehicles: [...setup.vehicles.entries()].filter(([, v]) => v.status !== "retired").map(([id, v]) => ({ id, name: v.name, status: v.status })).sort((a, b) => a.name.localeCompare(b.name)),
      people: [...setup.people.entries()].map(([id, p]) => ({ id, name: p.name, first: p.first })),
    };
  });

  /** A truck's people for a day (no day: its usual people), for the work order form. */
  app.get<{ Querystring: { crewId?: string; date?: string } }>("/people", async (req) => {
    if (!req.query.crewId || !/^[0-9a-f-]{36}$/i.test(req.query.crewId)) throw new HttpError(400, "Pick the truck");
    return { people: await truckPeopleOn(db, req.user.companyId, req.query.crewId, isDay(req.query.date) ? req.query.date! : null) };
  });

  /** What a truck's change would do on its days (nothing is saved). */
  app.post("/days/preview", async (req) => changeTruckDays(req.user.companyId, req.user.sub, parse(truckDaySchema, req.body), { apply: false }));

  /** Saves a truck's change for its days; the days' work orders follow it. */
  app.put("/days", async (req) => {
    const { companyId } = req.user;
    const r = await changeTruckDays(companyId, req.user.sub, parse(truckDaySchema, req.body), { apply: true });
    await retimeChanged(companyId, r.retime);
    return r;
  });

  /** Puts a truck back to its usual vehicle and people on these days. */
  app.post("/days/back", async (req) => {
    const { companyId } = req.user;
    const b = parse(truckDayBackSchema, req.body);
    const r = await changeTruckDays(companyId, req.user.sub, { crewId: b.crewId, dates: b.dates, vehicle: { set: false, assetId: null }, people: { set: false, employeeIds: [] }, note: null, alsoVisitIds: [] }, { apply: true });
    await retimeChanged(companyId, r.retime);
    return r;
  });

  /** The assigned truck on properties (and what goes with it): what it would do, then doing it. */
  app.post("/assign-properties/preview", async (req) => assignTruck(req.user.companyId, parse(assignTruckSchema, req.body), { apply: false }));
  app.post("/assign-properties", async (req) => assignTruck(req.user.companyId, parse(assignTruckSchema, req.body), { apply: true }));
};

/** With traffic timing on, a day whose stops now take a different time has its drives timed again for their new hours. */
async function retimeChanged(companyId: string, days: { crewId: string; date: string }[]) {
  if (!days.length || (await dispatchSettings(companyId)).routing !== "traffic") return;
  for (const d of days) await retimeRoutes(companyId, { from: d.date, to: d.date, crewId: d.crewId, onlyTraffic: true }).catch(() => {});
}

export default routes;
