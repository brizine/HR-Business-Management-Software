import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import bcrypt from "bcryptjs";
import { and, desc, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { LUNCH_LIMIT_HOURS, isInactive, type Role } from "@crewdesk/shared";
import { z } from "zod";
import { db } from "../db";
import { companies, employees, timeEntries, truckTablets } from "../db/schema";
import { authenticate, issueToken, requireRole, twoFactorRequired } from "../lib/auth";
import { randomToken, sha256 } from "../lib/crypto";
import { HttpError, notFound, parse } from "../lib/errors";
import { LOCKOUT_MINUTES, MAX_FAILED_ATTEMPTS } from "./auth";

/** Which area of the Permissions page controls setting up truck tablets. */
const AREA = "time" as const;
/** A PIN sign-in on a truck tablet lasts a working day. */
export const TABLET_SESSION = "14h";
const limited = { config: { rateLimit: { max: Number(process.env.AUTH_RATE_LIMIT ?? 20), timeWindow: "15 minutes" } } };

/** 4 to 6 digits, and not one anyone would guess first (all one digit, or counting up or down). */
export const pinSchema = z.string().regex(/^\d{4,6}$/, "Use 4 to 6 digits").refine((p) => {
  const d = [...p].map(Number);
  const same = d.every((x) => x === d[0]);
  const up = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  const down = d.every((x, i) => i === 0 || x === d[i - 1] - 1);
  return !same && !up && !down;
}, "Pick a PIN that's harder to guess (not 1111 or 1234)");

/** The truck tablet a request comes from (its token in the x-tablet-token header or the body), or a refusal. */
async function tabletFrom(req: FastifyRequest, token?: string) {
  const raw = token ?? (req.headers["x-tablet-token"] as string | undefined);
  if (!raw) throw new HttpError(401, "This isn't set up as a truck tablet");
  const [t] = await db.select().from(truckTablets).where(and(eq(truckTablets.tokenHash, sha256(raw)), isNull(truckTablets.removedAt)));
  if (!t) throw new HttpError(401, "This tablet was removed. Ask the office to set it up again.", "tablet_removed");
  return t;
}

/** People of a company on the clock now (clocked in, on a break, or out at lunch a short while ago). */
async function onTheClock(companyId: string) {
  const since = new Date(Date.now() - LUNCH_LIMIT_HOURS * 3_600_000);
  const open = await db.select({ employeeId: timeEntries.employeeId }).from(timeEntries).where(and(eq(timeEntries.companyId, companyId), isNull(timeEntries.clockOut)));
  const lunch = await db.select({ employeeId: timeEntries.employeeId, clockIn: timeEntries.clockIn }).from(timeEntries)
    .where(and(eq(timeEntries.companyId, companyId), eq(timeEntries.clockOutReason, "lunch"), gte(timeEntries.clockOut, since)));
  // Out at lunch only if that lunch punch is still their latest.
  const later = lunch.length
    ? await db.select({ employeeId: timeEntries.employeeId, clockIn: timeEntries.clockIn }).from(timeEntries)
      .where(and(inArray(timeEntries.employeeId, [...new Set(lunch.map((l) => l.employeeId))]), gte(timeEntries.clockIn, since)))
    : [];
  const atLunch = lunch.filter((l) => !later.some((x) => x.employeeId === l.employeeId && x.clockIn > l.clockIn)).map((l) => l.employeeId);
  return new Set([...open.map((o) => o.employeeId), ...atLunch]);
}

/**
 * Truck tablets and PINs. Every truck has a tablet; whoever runs the truck that day (the crew leader when a crew rides
 * together) clocks in on their own phone, then signs in on the tablet with a short PIN. A Time clock admin sets a tablet
 * up once (signed in on it); removing it stops it at once.
 */
const routes: FastifyPluginAsync = async (app) => {
  // ---- Your PIN ----

  app.get("/my-pin", { preHandler: authenticate }, async (req) => {
    const [me] = await db.select({ pinHash: employees.pinHash }).from(employees).where(eq(employees.id, req.user.sub));
    return { hasPin: !!me?.pinHash };
  });

  app.put("/my-pin", { preHandler: authenticate }, async (req) => {
    const { pin } = parse(z.object({ pin: pinSchema }), req.body);
    await db.update(employees).set({ pinHash: await bcrypt.hash(pin, 10), pinFailures: 0, pinLockedUntil: null }).where(eq(employees.id, req.user.sub));
    return { hasPin: true };
  });

  app.delete("/my-pin", { preHandler: authenticate }, async (req) => {
    await db.update(employees).set({ pinHash: null, pinFailures: 0, pinLockedUntil: null }).where(eq(employees.id, req.user.sub));
    return { hasPin: false };
  });

  // ---- Setting tablets up (Time clock admins) ----

  /** Makes the device this is called from a truck tablet. The token comes back once; the tablet keeps it. */
  app.post("/", { preHandler: [authenticate, requireRole("admin", AREA)] }, async (req) => {
    const { name } = parse(z.object({ name: z.string().trim().min(1, "Name the tablet (the truck)").max(60) }), req.body);
    const token = randomToken(32);
    const [t] = await db.insert(truckTablets).values({ companyId: req.user.companyId, name, tokenHash: sha256(token), createdById: req.user.sub }).returning();
    return { id: t.id, name: t.name, token };
  });

  app.get("/", { preHandler: [authenticate, requireRole("admin", AREA)] }, async (req) => {
    const rows = await db.select({ id: truckTablets.id, name: truckTablets.name, lastUsedAt: truckTablets.lastUsedAt, createdAt: truckTablets.createdAt, by: employees.firstName, byLast: employees.lastName })
      .from(truckTablets).leftJoin(employees, eq(employees.id, truckTablets.createdById))
      .where(and(eq(truckTablets.companyId, req.user.companyId), isNull(truckTablets.removedAt))).orderBy(desc(truckTablets.createdAt));
    return rows.map(({ by, byLast, ...r }) => ({ ...r, setUpBy: by ? `${by} ${byLast}` : null }));
  });

  app.delete<{ Params: { id: string } }>("/:id", { preHandler: [authenticate, requireRole("admin", AREA)] }, async (req) => {
    const [t] = await db.update(truckTablets).set({ removedAt: new Date() })
      .where(and(eq(truckTablets.id, req.params.id), eq(truckTablets.companyId, req.user.companyId), isNull(truckTablets.removedAt))).returning();
    if (!t) notFound("Tablet");
    return { ok: true };
  });

  // ---- On the tablet ----

  /** The tablet's name and who can sign in on it now: people on the clock with a PIN. */
  app.get("/here", limited, async (req) => {
    const t = await tabletFrom(req);
    const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, t.companyId));
    const clocked = await onTheClock(t.companyId);
    const people = clocked.size
      ? await db.select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName, pinHash: employees.pinHash, status: employees.status })
        .from(employees).where(and(eq(employees.companyId, t.companyId), inArray(employees.id, [...clocked]), isNotNull(employees.pinHash)))
      : [];
    return {
      tablet: { name: t.name },
      company: { name: company?.name ?? "" },
      people: people.filter((p) => !isInactive(p.status)).map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}` })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  });

  /**
   * Signing in on a tablet with a PIN: only someone on the clock, with a PIN, whose role doesn't need two-factor. Five
   * wrong PINs lock PIN sign-in for them for 15 minutes (their password still works).
   */
  app.post("/sign-in", limited, async (req) => {
    const body = parse(z.object({ token: z.string().min(10), employeeId: z.string().uuid(), pin: z.string().max(12) }), req.body);
    const t = await tabletFrom(req, body.token);
    const [user] = await db.select().from(employees).where(and(eq(employees.id, body.employeeId), eq(employees.companyId, t.companyId)));
    const wrong = () => new HttpError(401, "That PIN didn't match");
    if (!user || isInactive(user.status) || !user.pinHash) throw wrong();
    if (user.pinLockedUntil && user.pinLockedUntil > new Date()) {
      const mins = Math.ceil((user.pinLockedUntil.getTime() - Date.now()) / 60_000);
      throw new HttpError(429, `Too many wrong PINs. Try again in ${mins} minute${mins === 1 ? "" : "s"}, or sign in with your email and password.`);
    }
    if (!(await onTheClock(t.companyId)).has(user.id)) throw new HttpError(403, "Clock in on your phone first, then sign in here with your PIN.", "not_clocked_in");
    const [company] = await db.select({ policy: companies.twoFactorRequiredFor }).from(companies).where(eq(companies.id, t.companyId));
    if (twoFactorRequired(company?.policy as never, user.role as Role)) throw new HttpError(403, "Your role signs in with your email, password and code, not a PIN.", "pin_not_allowed");
    if (!(await bcrypt.compare(body.pin, user.pinHash))) {
      const n = user.pinFailures + 1;
      const lock = n >= MAX_FAILED_ATTEMPTS;
      await db.update(employees).set({ pinFailures: lock ? 0 : n, pinLockedUntil: lock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : user.pinLockedUntil }).where(eq(employees.id, user.id));
      throw wrong();
    }
    await db.update(employees).set({ pinFailures: 0, pinLockedUntil: null }).where(eq(employees.id, user.id));
    await db.update(truckTablets).set({ lastUsedAt: new Date() }).where(eq(truckTablets.id, t.id));
    return { token: issueToken(app, user, "session", TABLET_SESSION) };
  });
};

export default routes;
