import type { FastifyPluginAsync } from "fastify";
import bcrypt from "bcryptjs";
import { and, desc, eq, isNull } from "drizzle-orm";
import { clockState, type Role } from "@crewdesk/shared";
import { z } from "zod";
import { db } from "../db";
import { employees, timeBreaks, timeEntries } from "../db/schema";
import { authenticate, companyPolicy, issueToken, twoFactorRequired } from "../lib/auth";
import { CONFIRMED_MINUTES, CONFIRMED_SESSION, PIN_SESSION, pinSchema } from "../lib/appLock";
import { attendanceRulesFor } from "../lib/attendance";
import { HttpError, parse } from "../lib/errors";
import { LOCKOUT_MINUTES, MAX_FAILED_ATTEMPTS, assertNotLocked, checkSecondFactor, clearFailures, maskEmail, recordFailure, sendLoginCode } from "./auth";

const limited = { config: { rateLimit: { max: Number(process.env.AUTH_RATE_LIMIT ?? 20), timeWindow: "15 minutes" } } };

type EmployeeRow = typeof employees.$inferSelect;

/** Whether someone is on the clock now: clocked in, on a paid break, or out at lunch (coming back). */
export async function onTheClock(employeeId: string) {
  const punches = await db.select().from(timeEntries).where(eq(timeEntries.employeeId, employeeId)).orderBy(desc(timeEntries.clockIn)).limit(8);
  const open = punches.find((p) => !p.clockOut);
  const [openBreak] = open ? await db.select().from(timeBreaks).where(and(eq(timeBreaks.timeEntryId, open.id), isNull(timeBreaks.endedAt))).limit(1) : [];
  return clockState(punches, openBreak ?? null).kind !== "out";
}

/** How someone confirms it's them: their authenticator app, a code emailed to them (when their role needs two-factor), or their password. */
async function confirmWith(user: EmployeeRow): Promise<"app" | "email" | "password"> {
  if (user.totpSecret) return "app";
  return twoFactorRequired(await companyPolicy(user.companyId), user.role as Role) ? "email" : "password";
}

const me = async (id: string) => {
  const [row] = await db.select().from(employees).where(eq(employees.id, id));
  return row;
};

/**
 * Truck tablets (see lib/appLock): the app locks itself while you're on the clock and opens again with your PIN; once
 * you've clocked out it asks you to sign in the usual way. A session reopened with a PIN reaches field work only;
 * confirming it's you (two-factor code or password) opens the rest for a few minutes.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  /** What the lock screen needs: do you have a PIN, are you on the clock, how you'd confirm it's you, and the lock time. */
  app.get("/status", async (req) => {
    const user = await me(req.user.sub);
    const rules = await attendanceRulesFor(user.companyId);
    return {
      hasPin: !!user.pinHash,
      onTheClock: await onTheClock(user.id),
      confirmWith: await confirmWith(user),
      emailHint: maskEmail(user.email),
      lockMinutes: rules.tabletLockMinutes,
      reopenedWithPin: req.user.via === "pin",
    };
  });

  // ---- Your PIN (changing it needs a full session, so after a PIN reopen the app asks you to confirm first) ----

  app.put("/pin", async (req) => {
    const { pin } = parse(z.object({ pin: pinSchema }), req.body);
    await db.update(employees).set({ pinHash: await bcrypt.hash(pin, 10), pinFailures: 0, pinLockedUntil: null }).where(eq(employees.id, req.user.sub));
    return { hasPin: true };
  });

  app.delete("/pin", async (req) => {
    await db.update(employees).set({ pinHash: null, pinFailures: 0, pinLockedUntil: null }).where(eq(employees.id, req.user.sub));
    return { hasPin: false };
  });

  /**
   * Opening the locked app: your PIN (or, with no PIN, your password), only while you're on the clock. Five wrong PINs
   * lock the PIN for 15 minutes and the app goes back to the usual sign-in. The session that comes back reaches field
   * work only, except after a password from someone whose role doesn't use two-factor (that's their full sign-in).
   */
  app.post("/unlock", limited, async (req) => {
    const body = parse(z.object({ pin: z.string().max(12).optional(), password: z.string().max(200).optional() }).refine((b) => !!b.pin || !!b.password, "Enter your PIN"), req.body);
    const user = await me(req.user.sub);
    if (!(await onTheClock(user.id))) throw new HttpError(409, "You're clocked out, so sign in the usual way.", "clocked_out");
    if (body.pin) {
      if (!user.pinHash) throw new HttpError(409, "You haven't set a PIN. Use your password.", "no_pin");
      if (user.pinLockedUntil && user.pinLockedUntil > new Date()) throw new HttpError(429, "Too many wrong PINs. Sign in with your email and password.", "pin_locked");
      if (!(await bcrypt.compare(body.pin, user.pinHash))) {
        const n = user.pinFailures + 1;
        if (n >= MAX_FAILED_ATTEMPTS) {
          await db.update(employees).set({ pinFailures: 0, pinLockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60_000) }).where(eq(employees.id, user.id));
          throw new HttpError(429, "Too many wrong PINs. Sign in with your email and password.", "pin_locked");
        }
        await db.update(employees).set({ pinFailures: n }).where(eq(employees.id, user.id));
        const left = MAX_FAILED_ATTEMPTS - n;
        throw new HttpError(403, `That PIN didn't match. ${left} ${left === 1 ? "try" : "tries"} left.`, "wrong_pin");
      }
      await db.update(employees).set({ pinFailures: 0, pinLockedUntil: null }).where(eq(employees.id, user.id));
      return { token: issueToken(app, user, "session", { via: "pin", expiresIn: PIN_SESSION }), reopenedWithPin: true };
    }
    assertNotLocked(user);
    if (!user.passwordHash || !(await bcrypt.compare(body.password!, user.passwordHash))) {
      await recordFailure(user);
      throw new HttpError(403, "That password didn't match.", "wrong_password");
    }
    await clearFailures(user);
    const full = (await confirmWith(user)) === "password";
    return { token: full ? issueToken(app, user) : issueToken(app, user, "session", { via: "pin", expiresIn: PIN_SESSION }), reopenedWithPin: !full };
  });

  /** Emails a code for confirming it's you (people whose role needs two-factor and who have no authenticator app). */
  app.post("/email-code", limited, async (req) => {
    const user = await me(req.user.sub);
    assertNotLocked(user);
    if (!(await sendLoginCode(user))) throw new HttpError(503, "Email isn't working right now. Use your authenticator app or a backup code.");
    return { ok: true, emailHint: maskEmail(user.email) };
  });

  /**
   * Confirming it's you, to open something beyond field work after a PIN reopen: the two-factor code (authenticator,
   * emailed or backup) for people who use two-factor, otherwise the password. Wrong answers count toward the account's
   * sign-in lockout. Returns a full session for a few minutes, which the app keeps in memory only.
   */
  app.post("/confirm", limited, async (req) => {
    const body = parse(z.object({ code: z.string().max(20).optional(), password: z.string().max(200).optional() }), req.body);
    const user = await me(req.user.sub);
    assertNotLocked(user);
    const how = await confirmWith(user);
    const ok = how === "password"
      ? !!body.password && !!user.passwordHash && (await bcrypt.compare(body.password, user.passwordHash))
      : !!body.code && (await checkSecondFactor(user, body.code));
    if (!ok) {
      await recordFailure(user);
      throw new HttpError(403, how === "password" ? "That password didn't match." : "That code didn't work. Emailed codes work for 10 minutes and only the newest one counts.", "wrong_code");
    }
    await clearFailures(user);
    return { token: issueToken(app, await me(user.id), "session", { expiresIn: CONFIRMED_SESSION }), minutes: CONFIRMED_MINUTES };
  });
};

export default routes;
