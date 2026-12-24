import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { assetPasscodeSchema, assetSchema, fleetSettingsSchema, hasRole, isInactive, maintenanceScheduleSchema, maintenanceScheduleUpdateSchema, meterReadingSchema, partialOf } from "@crewdesk/shared";
import { db } from "../db";
import { newRecordCustom, updatedCustom } from "../lib/customFields";
import { assetPasscodes, assets, companies, employees, fuelEntries, inspections, maintenanceSchedules, meterReadings, newAssetCode, sensitiveAccessLog, workOrders, crews } from "../db/schema";
import { authenticate, isManager, requireRole } from "../lib/auth";
import { decrypt, encrypt } from "../lib/crypto";
import { HttpError, notFound, parse } from "../lib/errors";
import { linkCrewsToAssets } from "../lib/crewAssets";
import { fleetSettingsFor, recordMeter, withDue } from "../lib/fleet";
import { binBy, binOne } from "../lib/binItems";

/** Which area of the Permissions page controls access here. */
const AREA = "fleet" as const;

const STATUS_RANK = { ok: 0, due_soon: 1, overdue: 2 } as const;

async function loadAsset(companyId: string, id: string) {
  const [asset] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.id, id), eq(assets.companyId, companyId)));
  if (!asset) notFound("Asset");
  return asset;
}

/** Passcodes get their own encryption key, apart from every other secret kept here. */
const PASSCODE_KEY = "asset-passcode-v1";
/** Owners and admins by their own role: a manager's level in an area doesn't open passcodes. */
const ownerOrAdmin = async (req: FastifyRequest) => {
  if (!hasRole(req.user.role, "admin")) throw new HttpError(403, "Only owners and admins can see or change a passcode");
};
const logPasscode = (req: FastifyRequest, assetId: string, action: "passcode_set" | "passcode_shown" | "passcode_removed") =>
  db.insert(sensitiveAccessLog).values({ companyId: req.user.companyId, viewerId: req.user.sub, assetId, action, ip: req.ip });
/** Whether an asset has a passcode, who set it and who last looked. Never the passcode. */
async function passcodeInfo(assetId: string) {
  const setBy = alias(employees, "set_by");
  const [row] = await db.select({ at: assetPasscodes.updatedAt, first: setBy.firstName, last: setBy.lastName })
    .from(assetPasscodes).leftJoin(setBy, eq(setBy.id, assetPasscodes.updatedById)).where(eq(assetPasscodes.assetId, assetId));
  const [seen] = await db.select({ at: sensitiveAccessLog.createdAt, first: employees.firstName, last: employees.lastName })
    .from(sensitiveAccessLog).leftJoin(employees, eq(employees.id, sensitiveAccessLog.viewerId))
    .where(and(eq(sensitiveAccessLog.assetId, assetId), eq(sensitiveAccessLog.action, "passcode_shown")))
    .orderBy(desc(sensitiveAccessLog.createdAt)).limit(1);
  const name = (p?: { first: string | null; last: string | null }) => (p?.first ? `${p.first} ${p.last}` : null);
  return { has: !!row, setAt: row?.at ?? null, setBy: name(row), lastShownAt: row ? seen?.at ?? null : null, lastShownBy: row ? name(seen) : null };
}

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  /**
   * What's assigned to one person (their tablet, their truck…), for their own page. They can see it, and so can
   * people and fleet managers. Whether each has a passcode is told only to someone who could open it.
   */
  app.get<{ Params: { employeeId: string } }>("/assigned/:employeeId", async (req) => {
    if (req.params.employeeId !== req.user.sub && !isManager(req, "people") && !isManager(req, AREA)) throw new HttpError(403, "You do not have permission to do that");
    const rows = await db
      .select({
        id: assets.id, name: assets.name, type: assets.type, make: assets.make, model: assets.model, year: assets.year, serialNumber: assets.serialNumber, status: assets.status,
        hasPasscode: sql<boolean>`exists (select 1 from ${assetPasscodes} where ${assetPasscodes.assetId} = ${assets.id})`,
      })
      .from(assets)
      .where(and(eq(assets.companyId, req.user.companyId), eq(assets.assignedEmployeeId, req.params.employeeId)))
      .orderBy(sql`lower(${assets.name})`);
    const opens = hasRole(req.user.role, "admin");
    return rows.map(({ hasPasscode, ...r }) => (opens ? { ...r, hasPasscode } : r));
  });

  /* ── A device's passcode (what unlocks a tablet). Owners and admins only; every showing is recorded. ── */
  app.get<{ Params: { id: string } }>("/:id/passcode", { preHandler: ownerOrAdmin }, async (req) => {
    const asset = await loadAsset(req.user.companyId, req.params.id);
    return passcodeInfo(asset.id);
  });
  app.put<{ Params: { id: string } }>("/:id/passcode", { preHandler: ownerOrAdmin }, async (req) => {
    const asset = await loadAsset(req.user.companyId, req.params.id);
    const { passcode } = parse(assetPasscodeSchema, req.body);
    const values = { secret: encrypt(passcode, PASSCODE_KEY), updatedById: req.user.sub, updatedAt: new Date() };
    await db.insert(assetPasscodes).values({ assetId: asset.id, companyId: asset.companyId, ...values }).onConflictDoUpdate({ target: assetPasscodes.assetId, set: values });
    await logPasscode(req, asset.id, "passcode_set");
    return passcodeInfo(asset.id);
  });
  app.delete<{ Params: { id: string } }>("/:id/passcode", { preHandler: ownerOrAdmin }, async (req) => {
    const asset = await loadAsset(req.user.companyId, req.params.id);
    const gone = await db.delete(assetPasscodes).where(eq(assetPasscodes.assetId, asset.id)).returning({ id: assetPasscodes.assetId });
    if (gone.length) await logPasscode(req, asset.id, "passcode_removed");
    return passcodeInfo(asset.id);
  });
  /** Shows it. A POST, so it is never cached or prefetched, and it is written down who looked. */
  app.post<{ Params: { id: string } }>("/:id/passcode/show", { preHandler: ownerOrAdmin }, async (req, reply) => {
    const asset = await loadAsset(req.user.companyId, req.params.id);
    const [row] = await db.select({ secret: assetPasscodes.secret }).from(assetPasscodes).where(eq(assetPasscodes.assetId, asset.id));
    if (!row) notFound("Passcode");
    await logPasscode(req, asset.id, "passcode_shown");
    reply.header("Cache-Control", "no-store");
    return { passcode: decrypt(row.secret, PASSCODE_KEY) };
  });

  /** Company-wide maintenance reminder defaults. */
  app.get("/settings", async (req) => fleetSettingsFor(req.user.companyId));
  app.put("/settings", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const body = parse(fleetSettingsSchema, req.body);
    // Two forms save here: maintenance timing and renewal reminders. Each replaces its own group
    // (fields left out are cleared) and keeps the other.
    const renewalKeys = ["renewalRemindDays", "renewalRepeatDays", "renewalNotifyIds"] as const;
    const maintenanceKeys = ["remindMilesBefore", "remindHoursBefore", "remindDaysBefore", "repeatOverdueDays"] as const;
    const renewal = renewalKeys.some((k) => body[k] !== undefined);
    const given: Record<string, unknown> = renewal
      ? { renewalRemindDays: body.renewalRemindDays ?? [], renewalRepeatDays: body.renewalRepeatDays ?? null, renewalNotifyIds: body.renewalNotifyIds ?? [] }
      : Object.fromEntries(maintenanceKeys.map((k) => [k, body[k] ?? null]));
    if (given.renewalRemindDays) given.renewalRemindDays = [...new Set(given.renewalRemindDays as number[])].sort((a, b) => b - a);
    if ((given.renewalNotifyIds as string[] | undefined)?.length) {
      const ids = [...new Set(given.renewalNotifyIds as string[])];
      const found = await db.select({ id: employees.id, status: employees.status }).from(employees)
        .where(and(eq(employees.companyId, req.user.companyId), inArray(employees.id, ids)));
      if (found.length !== ids.length || found.some((e) => isInactive(e.status))) throw new HttpError(400, "Pick active people from your company");
      given.renewalNotifyIds = ids;
    }
    const settings = { ...(await fleetSettingsFor(req.user.companyId)), ...given };
    await db.update(companies).set({ fleetSettings: settings }).where(eq(companies.id, req.user.companyId));
    return settings;
  });

  /** All assets, each with its worst maintenance status. */
  app.get("/", async (req) => {
    const settings = await fleetSettingsFor(req.user.companyId);
    await linkCrewsToAssets(db, req.user.companyId);
    const list = await db
      .select()
      .from(assets)
      .where(eq(assets.companyId, req.user.companyId))
      .orderBy(asc(assets.name));
    const trucks = await db.select({ id: crews.id, name: crews.name, color: crews.color, assetId: crews.assetId }).from(crews).where(eq(crews.companyId, req.user.companyId));
    const schedules = await db
      .select()
      .from(maintenanceSchedules)
      .where(eq(maintenanceSchedules.companyId, req.user.companyId));
    return list.map((a) => {
      const due = schedules.filter((s) => s.assetId === a.id).map((s) => withDue(s, a, settings).due.status);
      const maintenanceStatus = due.reduce<"ok" | "due_soon" | "overdue">(
        (w, s) => (STATUS_RANK[s] > STATUS_RANK[w] ? s : w),
        "ok",
      );
      const t = trucks.find((c) => c.assetId === a.id);
      return { ...a, maintenanceStatus, crew: t ? { id: t.id, name: t.name, color: t.color } : null };
    });
  });

  /** Every schedule that is due soon or overdue across the fleet. */
  app.get("/maintenance/due", async (req) => {
    const settings = await fleetSettingsFor(req.user.companyId);
    const rows = await db
      .select({ schedule: maintenanceSchedules, asset: assets })
      .from(maintenanceSchedules)
      .innerJoin(assets, eq(assets.id, maintenanceSchedules.assetId))
      .where(eq(maintenanceSchedules.companyId, req.user.companyId));
    return rows
      .map(({ schedule, asset }) => ({ ...withDue(schedule, asset, settings), assetName: asset.name }))
      .filter((s) => s.due.status !== "ok")
      .sort((a, b) => STATUS_RANK[b.due.status] - STATUS_RANK[a.due.status]);
  });

  /**
   * Resolves a scanned QR label. Codes are case-insensitive and ignore stray
   * characters so a hand-typed code from a scuffed label still works.
   */
  app.get<{ Params: { code: string } }>("/by-code/:code", async (req) => {
    const code = req.params.code.toUpperCase().replace(/[^0-9A-Z]/g, "");
    const [asset] = await db
      .select({ id: assets.id, name: assets.name })
      .from(assets)
      .where(and(eq(assets.qrCode, code), eq(assets.companyId, req.user.companyId)));
    if (!asset) notFound("Equipment for this code");
    return asset;
  });

  /** Issues a new code, e.g. when a label is lost or stolen. Old labels stop working. */
  app.post<{ Params: { id: string } }>("/:id/regenerate-code", { preHandler: requireRole("manager", AREA) }, async (req) => {
    const [row] = await db
      .update(assets)
      .set({ qrCode: newAssetCode() })
      .where(and(eq(assets.id, req.params.id), eq(assets.companyId, req.user.companyId)))
      .returning();
    if (!row) notFound("Asset");
    return row;
  });

  /** Maintenance history: every completed repair order for the asset, newest first, with who did it. */
  app.get<{ Params: { id: string } }>("/:id/history", async (req) => {
    const asset = await loadAsset(req.user.companyId, req.params.id);
    const doneBy = alias(employees, "done_by");
    const rows = await db
      .select({ wo: workOrders, scheduleName: maintenanceSchedules.name, doneByFirst: doneBy.firstName, doneByLast: doneBy.lastName })
      .from(workOrders)
      .leftJoin(maintenanceSchedules, eq(maintenanceSchedules.id, workOrders.scheduleId))
      .leftJoin(doneBy, eq(doneBy.id, workOrders.assignedToId))
      .where(and(eq(workOrders.assetId, asset.id), eq(workOrders.status, "completed")))
      .orderBy(desc(workOrders.completedAt), desc(workOrders.number));
    return rows.map(({ wo, scheduleName, doneByFirst, doneByLast }) => ({
      id: wo.id,
      number: wo.number,
      title: wo.title,
      description: wo.description,
      completedAt: wo.completedAt,
      odometer: wo.completedOdometer,
      hours: wo.completedHours,
      vendor: wo.vendor,
      doneBy: doneByFirst ? `${doneByFirst} ${doneByLast}` : null,
      laborHours: wo.laborHours,
      partsCostCents: wo.partsCostCents,
      laborCostCents: wo.laborCostCents,
      notes: wo.resolutionNotes,
      kind: wo.scheduleId ? "scheduled" : wo.inspectionId ? "inspection" : "repair",
      scheduleName,
    }));
  });

  app.get<{ Params: { id: string } }>("/:id", async (req) => {
    const asset = await loadAsset(req.user.companyId, req.params.id);
    const settings = await fleetSettingsFor(req.user.companyId);
    const [schedules, orders, recentInspections, readings, fuel] = await Promise.all([
      db.select().from(maintenanceSchedules).where(eq(maintenanceSchedules.assetId, asset.id)),
      db.select().from(workOrders).where(eq(workOrders.assetId, asset.id)).orderBy(desc(workOrders.createdAt)),
      db
        .select()
        .from(inspections)
        .where(eq(inspections.assetId, asset.id))
        .orderBy(desc(inspections.createdAt))
        .limit(20),
      db
        .select()
        .from(meterReadings)
        .where(eq(meterReadings.assetId, asset.id))
        .orderBy(desc(meterReadings.createdAt))
        .limit(20),
      db.select({ total: sql<number>`coalesce(sum(${fuelEntries.totalCostCents}), 0)::int` }).from(fuelEntries).where(eq(fuelEntries.assetId, asset.id)),
    ]);
    const completed = orders.filter((o) => o.status === "completed");
    // The truck (People → Trucks & Crews) this vehicle goes out as, if any.
    const [truck] = await db.select({ id: crews.id, name: crews.name, color: crews.color, active: crews.active }).from(crews).where(and(eq(crews.companyId, req.user.companyId), eq(crews.assetId, asset.id)));
    return {
      ...asset,
      crew: truck ?? null,
      schedules: schedules.map((s) => withDue(s, asset, settings)),
      workOrders: orders,
      inspections: recentInspections,
      meterReadings: readings,
      totalMaintenanceCostCents: completed.reduce((s, o) => s + o.partsCostCents + o.laborCostCents, 0),
      totalFuelCostCents: fuel[0]?.total ?? 0,
    };
  });

  app.post("/", { preHandler: requireRole("manager", AREA) }, async (req) => {
    const body = parse(assetSchema, req.body);
    const custom = await newRecordCustom(req.user.companyId, "asset", (req.body as { custom?: unknown })?.custom);
    const [row] = await db
      .insert(assets)
      .values({ ...body, custom, companyId: req.user.companyId })
      .returning();
    // A truck with this name and no vehicle takes it.
    await linkCrewsToAssets(db, req.user.companyId);
    return row;
  });

  app.patch<{ Params: { id: string } }>("/:id", { preHandler: requireRole("manager", AREA) }, async (req) => {
    const body = parse(partialOf(assetSchema), req.body);
    const sent = (req.body as { custom?: unknown })?.custom;
    const [before] = sent !== undefined ? await db.select({ custom: assets.custom }).from(assets).where(and(eq(assets.id, req.params.id), eq(assets.companyId, req.user.companyId))) : [];
    const custom = before ? await updatedCustom(req.user.companyId, "asset", sent, before.custom) : undefined;
    const [row] = await db
      .update(assets)
      .set({ ...body, ...(custom ? { custom } : {}) })
      .where(and(eq(assets.id, req.params.id), eq(assets.companyId, req.user.companyId)))
      .returning();
    if (!row) notFound("Asset");
    // Renamed to match a truck with no vehicle: that truck takes it.
    if (body.name) await linkCrewsToAssets(db, req.user.companyId);
    return row;
  });

  /** Any employee can log a meter reading (e.g. from the mobile app at end of shift). */
  app.post<{ Params: { id: string } }>("/:id/meter", async (req) => {
    const body = parse(meterReadingSchema, req.body);
    const asset = await loadAsset(req.user.companyId, req.params.id);
    return recordMeter(db, asset, body, req.user.sub);
  });

  /** The person must work here (and not be inactive). */
  async function checkAssignee(companyId: string, id: string | null | undefined) {
    if (!id) return;
    const [e] = await db.select({ status: employees.status }).from(employees).where(and(eq(employees.id, id), eq(employees.companyId, companyId)));
    if (!e) notFound("Employee");
    if (isInactive(e.status)) throw new HttpError(400, "That person is no longer active");
  }

  app.post("/schedules", { preHandler: requireRole("manager", AREA) }, async (req) => {
    const body = parse(maintenanceScheduleSchema, req.body);
    const asset = await loadAsset(req.user.companyId, body.assetId);
    await checkAssignee(req.user.companyId, body.assignedToId);
    const [row] = await db
      .insert(maintenanceSchedules)
      .values({
        ...body,
        notes: body.notes || null,
        companyId: req.user.companyId,
        // Default "last service" to now so new schedules count from today's meters.
        lastServiceDate: body.lastServiceDate ?? new Date().toISOString().slice(0, 10),
        lastServiceOdometer: body.lastServiceOdometer ?? asset.odometer,
        lastServiceHours: body.lastServiceHours ?? asset.engineHours,
      })
      .returning();
    return withDue(row, asset, await fleetSettingsFor(req.user.companyId));
  });

  /** Change who a schedule is assigned to, its notes, or when its reminder goes out (null = company default). */
  app.patch<{ Params: { id: string } }>("/schedules/:id", { preHandler: requireRole("manager", AREA) }, async (req) => {
    const body = parse(maintenanceScheduleUpdateSchema, req.body);
    if (body.assignedToId !== undefined) await checkAssignee(req.user.companyId, body.assignedToId);
    const changes = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined).map(([k, v]) => [k, k === "notes" && v === "" ? null : v]));
    if (!Object.keys(changes).length) throw new HttpError(400, "Nothing to change");
    const [row] = await db
      .update(maintenanceSchedules)
      .set(changes)
      .where(and(eq(maintenanceSchedules.id, req.params.id), eq(maintenanceSchedules.companyId, req.user.companyId)))
      .returning();
    if (!row) notFound("Schedule");
    return withDue(row, await loadAsset(req.user.companyId, row.assetId), await fleetSettingsFor(req.user.companyId));
  });

  app.delete<{ Params: { id: string } }>("/schedules/:id", { preHandler: requireRole("manager", AREA) }, async (req) => {
    const [row] = await db.select({ id: maintenanceSchedules.id, name: maintenanceSchedules.name, asset: assets.name }).from(maintenanceSchedules).leftJoin(assets, eq(assets.id, maintenanceSchedules.assetId))
      .where(and(eq(maintenanceSchedules.id, req.params.id), eq(maintenanceSchedules.companyId, req.user.companyId)));
    if (!row) notFound("Schedule");
    await binOne(binBy(req), "setup", "maintenance_schedules", row.id, `Maintenance schedule: ${row.name}${row.asset ? ` (${row.asset})` : ""}`);
    return { ok: true };
  });
};

export default routes;
