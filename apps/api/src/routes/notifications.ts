import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { and, count, desc, eq, inArray, isNull, like, or } from "drizzle-orm";
import {
  NOTIFICATION_KINDS,
  OFFICE_NOTICES,
  OFFICE_NOTICE_KINDS,
  ROLES,
  cardWaitSchema,
  deviceSchema,
  noticeAudienceSchema,
  hasRole,
  isInactive,
  notificationPreferencesSchema,
  toE164,
  type Role,
} from "@crewdesk/shared";
import { z } from "zod";
import { db } from "../db";
import { companies, employees, notificationAudiences, notificationPreferences, notifications, pushTokens, roleNotificationPreferences } from "../db/schema";
import { authenticate, requireRole, roleIn } from "../lib/auth";
import { emailTransport, smsTransport } from "../lib/channels";
import { sendTestPush, staffWithRole } from "../lib/notify";
import { rowsOf, settingsView } from "../lib/notificationPrefs";
import { HttpError, notFound, parse } from "../lib/errors";

/** Which area of the Permissions page controls access here. */
const AREA = "people" as const;

/** Everyone manages their own settings; admins can also set them for staff without a login. */
async function targetEmployee(req: FastifyRequest<{ Querystring: { employeeId?: string } }>) {
  const id = req.query.employeeId ?? req.user.sub;
  if (id !== req.user.sub && !hasRole(roleIn(req, AREA), "admin")) throw new HttpError(403, "You can only change your own notification settings");
  const [emp] = await db
    .select()
    .from(employees)
    .where(and(eq(employees.id, id), eq(employees.companyId, req.user.companyId)));
  if (!emp) notFound("Employee");
  return emp;
}

async function preferencesFor(emp: typeof employees.$inferSelect) {
  const [[company], rows, roleRows, devices] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, emp.companyId)),
    db.select().from(notificationPreferences).where(eq(notificationPreferences.employeeId, emp.id)),
    roleRowsOf(emp.companyId, emp.role as Role),
    db.select({ n: count() }).from(pushTokens).where(eq(pushTokens.employeeId, emp.id)),
  ]);
  return {
    employee: {
      id: emp.id,
      firstName: emp.firstName,
      lastName: emp.lastName,
      email: emp.email,
      phone: emp.phone,
      smsOptIn: !!emp.smsOptInAt,
      smsOptInAt: emp.smsOptInAt,
      phoneTextable: !!toE164(emp.phone),
      role: emp.role,
    },
    hasApp: devices[0].n > 0,
    channels: { email: !!emailTransport(), sms: !!smsTransport() && company.smsEnabled },
    // Each category and each notification: the person's own setting, else their role's, else the standard.
    ...settingsView(rowsOf(rows.map((r) => ({ ...r, key: r.category }))), roleRows),
  };
}

const roleRowsOf = async (companyId: string, role: Role) =>
  rowsOf(await db.select().from(roleNotificationPreferences).where(and(eq(roleNotificationPreferences.companyId, companyId), eq(roleNotificationPreferences.role, role))));

/** A role's page: what everyone with the role gets unless they change it, and how many have changed it. */
async function rolePreferencesFor(companyId: string, role: Role) {
  const [rows, staff, own] = await Promise.all([
    roleRowsOf(companyId, role),
    db.select({ id: employees.id, status: employees.status }).from(employees).where(and(eq(employees.companyId, companyId), eq(employees.role, role))),
    db.selectDistinct({ id: notificationPreferences.employeeId }).from(notificationPreferences)
      .innerJoin(employees, eq(employees.id, notificationPreferences.employeeId))
      .where(and(eq(employees.companyId, companyId), eq(employees.role, role))),
  ]);
  const active = staff.filter((e) => !isInactive(e.status));
  const changed = new Set(own.map((r) => r.id));
  return { role, people: active.length, ownSettings: active.filter((e) => changed.has(e.id)).length, ...settingsView(rows) };
}

const roleQuery = (q: unknown) => parse(z.object({ role: z.enum(ROLES) }), q).role;

/** Saves a settings page's changes to one store of rows (a person's, or a role's). */
async function saveChanges(
  body: z.infer<typeof notificationPreferencesSchema>,
  store: { upsert: (key: string, p: { app: boolean; email: string; sms: string }) => Promise<unknown>; remove: (keys: string[], prefixes: string[]) => Promise<unknown> },
) {
  // A category set as a whole: its notifications follow it again.
  for (const p of body.preferences ?? []) await store.upsert(p.category, p);
  if (body.resetCategories?.length) await store.remove([], body.resetCategories);
  // One notification set on its own, stored beside the categories under its own key.
  for (const k of body.kinds ?? []) await store.upsert(k.kind, k);
  if (body.clearKinds?.length) await store.remove(body.clearKinds, []);
  // Put back: the category and everything in it.
  if (body.clearCategories?.length) await store.remove(body.clearCategories, body.clearCategories);
}

const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  const unreadCount = async (employeeId: string) => {
    const [{ n }] = await db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.employeeId, employeeId), isNull(notifications.readAt)));
    return n;
  };

  app.get("/", async (req) => {
    const items = await db
      .select()
      .from(notifications)
      .where(eq(notifications.employeeId, req.user.sub))
      .orderBy(desc(notifications.createdAt))
      .limit(50);
    return { items, unread: await unreadCount(req.user.sub) };
  });

  app.get("/unread-count", async (req) => ({ unread: await unreadCount(req.user.sub) }));

  app.post<{ Params: { id: string } }>("/:id/read", async (req) => {
    const [row] = await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, req.params.id), eq(notifications.employeeId, req.user.sub)))
      .returning();
    if (!row) notFound("Notification");
    return row;
  });

  app.post("/read-all", async (req) => {
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.employeeId, req.user.sub), isNull(notifications.readAt)));
    return { ok: true };
  });

  app.get<{ Querystring: { employeeId?: string } }>("/preferences", async (req) => preferencesFor(await targetEmployee(req)));

  app.put<{ Querystring: { employeeId?: string } }>("/preferences", async (req) => {
    const body = parse(notificationPreferencesSchema, req.body);
    const emp = await targetEmployee(req);
    if (body.smsOptIn !== undefined && body.smsOptIn !== !!emp.smsOptInAt) {
      if (body.smsOptIn && !toE164(emp.phone)) throw new HttpError(400, "Add a mobile phone number before turning on texts");
      await db
        .update(employees)
        .set({ smsOptInAt: body.smsOptIn ? new Date() : null })
        .where(eq(employees.id, emp.id));
    }
    const mine = eq(notificationPreferences.employeeId, emp.id);
    await saveChanges(body, {
      upsert: (category, { app, email, sms }) => {
        const values = { companyId: emp.companyId, employeeId: emp.id, category, app, email, sms };
        return db.insert(notificationPreferences).values(values)
          .onConflictDoUpdate({ target: [notificationPreferences.employeeId, notificationPreferences.category], set: values });
      },
      remove: (keys, prefixes) => db.delete(notificationPreferences).where(and(mine, or(
        ...(keys.length ? [inArray(notificationPreferences.category, keys)] : []),
        ...prefixes.map((c) => like(notificationPreferences.category, `${c}.%`)),
      ))),
    });
    const [updated] = await db.select().from(employees).where(eq(employees.id, emp.id));
    return preferencesFor(updated);
  });

  /** A role's settings: what everyone with the role gets until they change their own. */
  app.get("/role-preferences", { preHandler: requireRole("admin", AREA) }, async (req) => rolePreferencesFor(req.user.companyId, roleQuery(req.query)));

  app.put("/role-preferences", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const role = roleQuery(req.query);
    const body = parse(notificationPreferencesSchema, req.body);
    const companyId = req.user.companyId;
    const theirs = and(eq(roleNotificationPreferences.companyId, companyId), eq(roleNotificationPreferences.role, role));
    await saveChanges(body, {
      upsert: (key, { app, email, sms }) => {
        const values = { companyId, role, key, app, email, sms };
        return db.insert(roleNotificationPreferences).values(values)
          .onConflictDoUpdate({ target: [roleNotificationPreferences.companyId, roleNotificationPreferences.role, roleNotificationPreferences.key], set: values });
      },
      remove: (keys, prefixes) => db.delete(roleNotificationPreferences).where(and(theirs, or(
        ...(keys.length ? [inArray(roleNotificationPreferences.key, keys)] : []),
        ...prefixes.map((c) => like(roleNotificationPreferences.key, `${c}.%`)),
      ))),
    });
    return rolePreferencesFor(companyId, role);
  });

  /** Everyone with the role goes back to the role's settings: their own changes are cleared. */
  app.post("/role-preferences/apply", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const role = roleQuery(req.query);
    const people = db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, req.user.companyId), eq(employees.role, role)));
    await db.delete(notificationPreferences).where(inArray(notificationPreferences.employeeId, people));
    return rolePreferencesFor(req.user.companyId, role);
  });

  /** Company-wide delivery settings and whether email/SMS providers are configured on the server. */
  app.get("/company-settings", { preHandler: requireRole("admin", AREA) }, async (req) => {
    const [c] = await db.select().from(companies).where(eq(companies.id, req.user.companyId));
    return { smsEnabled: c.smsEnabled, emailConfigured: !!emailTransport(), smsConfigured: !!smsTransport() };
  });

  app.put("/company-settings", { preHandler: requireRole("owner", "company") }, async (req) => {
    const { smsEnabled } = parse(z.object({ smsEnabled: z.boolean() }), req.body);
    const [c] = await db.update(companies).set({ smsEnabled }).where(eq(companies.id, req.user.companyId)).returning();
    return { smsEnabled: c.smsEnabled, emailConfigured: !!emailTransport(), smsConfigured: !!smsTransport() };
  });

  /* ── Who gets office notifications: everyone they normally go to, or only the people picked ── */

  const officeAdmin = { preHandler: requireRole("admin", "customers") };
  const audiences = async (companyId: string) => {
    const [rows, [c], staff, managers, admins] = await Promise.all([
      db.select().from(notificationAudiences).where(eq(notificationAudiences.companyId, companyId)),
      db.select({ cardWaitMinutes: companies.cardWaitMinutes }).from(companies).where(eq(companies.id, companyId)),
      db.select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName, title: employees.title, status: employees.status }).from(employees).where(eq(employees.companyId, companyId)),
      staffWithRole(companyId, "manager", "customers"),
      staffWithRole(companyId, "admin", "customers"),
    ]);
    const canGet = { manager: new Set(managers), admin: new Set(admins) };
    const name = (id: string) => { const e = staff.find((x) => x.id === id); return e ? `${e.firstName} ${e.lastName}`.trim() : "Someone no longer here"; };
    return {
      cardWaitMinutes: c?.cardWaitMinutes ?? 10,
      kinds: OFFICE_NOTICE_KINDS.map((kind) => {
        const row = rows.find((r) => r.kind === kind);
        const can = canGet[OFFICE_NOTICES[kind].min];
        return {
          kind, label: NOTIFICATION_KINDS[kind].label, description: NOTIFICATION_KINDS[kind].description, category: NOTIFICATION_KINDS[kind].category,
          normally: OFFICE_NOTICES[kind].normally, min: OFFICE_NOTICES[kind].min,
          mode: row ? ("chosen" as const) : ("normal" as const),
          // The people picked, and whether each can still get it (someone whose access was lowered is skipped).
          chosen: (row?.employeeIds ?? []).map((id) => ({ id, name: name(id), canGet: can.has(id) })),
          // Who it goes to as things stand.
          goesTo: (row ? row.employeeIds.filter((id) => can.has(id)) : [...can]).map(name).sort(),
        };
      }),
      // Who can be picked: active staff, with the highest office notice level each can get.
      people: staff.filter((e) => !isInactive(e.status) && canGet.manager.has(e.id))
        .map((e) => ({ id: e.id, name: `${e.firstName} ${e.lastName}`.trim(), title: e.title, admin: canGet.admin.has(e.id) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  };
  app.get("/audiences", officeAdmin, async (req) => audiences(req.user.companyId));
  app.put("/audiences", officeAdmin, async (req) => {
    const body = parse(noticeAudienceSchema, req.body);
    const { companyId, sub } = req.user;
    if (body.mode === "normal") {
      await db.delete(notificationAudiences).where(and(eq(notificationAudiences.companyId, companyId), eq(notificationAudiences.kind, body.kind)));
      return audiences(companyId);
    }
    const ids = [...new Set(body.employeeIds)];
    const can = new Set(await staffWithRole(companyId, OFFICE_NOTICES[body.kind].min, "customers"));
    const cant = ids.filter((id) => !can.has(id));
    if (cant.length) {
      const names = await db.select({ first: employees.firstName, last: employees.lastName }).from(employees).where(and(eq(employees.companyId, companyId), inArray(employees.id, cant)));
      const who = names.map((n) => `${n.first} ${n.last}`.trim()).join(", ") || "Someone picked";
      throw new HttpError(400, `${who} can't open Customers & billing as ${OFFICE_NOTICES[body.kind].min === "admin" ? "an admin" : "a manager"}, so they can't get this. Give them access on the Permissions page first.`);
    }
    await db.insert(notificationAudiences).values({ companyId, kind: body.kind, employeeIds: ids, updatedById: sub, updatedAt: new Date() })
      .onConflictDoUpdate({ target: [notificationAudiences.companyId, notificationAudiences.kind], set: { employeeIds: ids, updatedById: sub, updatedAt: new Date() } });
    return audiences(companyId);
  });
  /** How long an accepted estimate's notice waits for a card or bank account to go in it (0: it doesn't wait). */
  app.put("/card-wait", officeAdmin, async (req) => {
    const { minutes } = parse(cardWaitSchema, req.body);
    await db.update(companies).set({ cardWaitMinutes: minutes }).where(eq(companies.id, req.user.companyId));
    return audiences(req.user.companyId);
  });

  /** Registers this device for push. Re-registering moves the token to the current user. */
  app.post("/devices", async (req) => {
    const body = parse(deviceSchema, req.body);
    const values = { ...body, employeeId: req.user.sub, companyId: req.user.companyId, lastSeenAt: new Date() };
    const [row] = await db
      .insert(pushTokens)
      .values(values)
      .onConflictDoUpdate({ target: pushTokens.token, set: values })
      .returning();
    return { id: row.id };
  });

  /** Sends a test push to your own phones and says what happened (Settings → Notifications). */
  app.post("/test-push", async (req) => {
    try {
      return await sendTestPush(req.user.sub);
    } catch (e) {
      throw new HttpError(502, `The push service didn't accept it: ${(e as Error).message}`);
    }
  });

  /** Called on sign-out so the device stops receiving this user's alerts. */
  app.post("/devices/remove", async (req) => {
    const { token } = parse(z.object({ token: z.string() }), req.body);
    await db.delete(pushTokens).where(and(eq(pushTokens.token, token), eq(pushTokens.employeeId, req.user.sub)));
    return { ok: true };
  });
};

export default routes;
