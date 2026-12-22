import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import bcrypt from "bcryptjs";
import { randomInt } from "node:crypto";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import { hasRole, loginSchema, signupSchema, isInactive, type Role } from "@crewdesk/shared";
import { z } from "zod";
import { db } from "../db";
import { companies, employees, passwordResets, recoveryCodes } from "../db/schema";
import { hasChemicalAccess } from "../lib/chemicalAccess";
import { hasTextingAccess } from "../lib/texting";
import {
  TWO_FACTOR_POLICIES,
  clearSessionCookie,
  deliverSession,
  signOutEverywhere,
  authenticate,
  companyPolicy,
  issueToken,
  requireRole,
  roleIn,
  twoFactorRequired,
  verifyToken,
} from "../lib/auth";
import { WEB_URL, emailTransport, sendSystemEmail } from "../lib/channels";
import { decrypt, encrypt, randomToken, sha256 } from "../lib/crypto";
import { HttpError, parse } from "../lib/errors";
import { newTotpSecret, otpauthUri, verifyTotp } from "../lib/totp";
import { publicEmployee } from "./employees";
import { addSamples } from "../lib/sampleCustomers";
import { clearSampleRoute, fillSampleRoute } from "../lib/sampleRoute";
import { copyPriceList } from "../lib/copyFromTest";
import { companyToday } from "../lib/payRates";

/** Which area of the Permissions page controls access here. */
const AREA = "company" as const;

type EmployeeRow = typeof employees.$inferSelect;

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MINUTES = 15;
const RESET_TTL_MINUTES = 60;
const RECOVERY_CODE_COUNT = 10;
/** How long an emailed sign-in code works. */
export const EMAIL_CODE_MINUTES = 10;

const passwordSchema = z.string().min(8, "Use at least 8 characters").max(200);

// Compared against when the email doesn't exist, so response time doesn't reveal which emails do.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

/** Per-IP limit on sign-in endpoints (on top of per-account lockout). */
const limited = { config: { rateLimit: { max: Number(process.env.AUTH_RATE_LIMIT ?? 20), timeWindow: "15 minutes" } } };

export function assertNotLocked(user: EmployeeRow) {
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new HttpError(429, `Too many failed attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}, or reset your password.`);
  }
}

/** Counts a wrong password or code; the fifth in a row locks the account for a while. */
export async function recordFailure(user: EmployeeRow) {
  const n = user.failedLoginCount + 1;
  const lock = n >= MAX_FAILED_ATTEMPTS;
  await db
    .update(employees)
    .set({ failedLoginCount: lock ? 0 : n, lockedUntil: lock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : user.lockedUntil })
    .where(eq(employees.id, user.id));
}

export async function clearFailures(user: EmployeeRow) {
  if (user.failedLoginCount || user.lockedUntil) {
    await db.update(employees).set({ failedLoginCount: 0, lockedUntil: null }).where(eq(employees.id, user.id));
  }
}

const loginCodeHash = (employeeId: string, code: string) => sha256(`login-code:${employeeId}:${code}`);

/** "brian@prospraylawns.com" → "br•••@prospraylawns.com", so the page can say where the code went. */
export function maskEmail(address: string) {
  const [name, domain] = address.split("@");
  return `${name.slice(0, Math.min(2, Math.max(1, name.length - 1)))}•••@${domain}`;
}

/**
 * Emails a new 6-digit sign-in code (any earlier one stops working). False if email isn't set up
 * or sending failed, so the caller can offer another way in.
 */
export async function sendLoginCode(user: EmployeeRow) {
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  await db.delete(passwordResets).where(and(eq(passwordResets.employeeId, user.id), eq(passwordResets.purpose, "login-code")));
  const [row] = await db.insert(passwordResets).values({
    purpose: "login-code", employeeId: user.id, tokenHash: loginCodeHash(user.id, code), expiresAt: new Date(Date.now() + EMAIL_CODE_MINUTES * 60_000),
  }).returning();
  const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, user.companyId));
  const from = company?.name ?? "Crewdesk";
  try {
    const sent = await sendSystemEmail(
      user.email,
      `${code} is your ${from} sign-in code`,
      `Hi ${user.firstName},\n\nYour sign-in code is ${code}\n\nIt works for ${EMAIL_CODE_MINUTES} minutes. If you didn't just try to sign in, change your password: someone may know it.\n`,
      `<p>Hi ${escapeHtml(user.firstName)},</p><p>Your sign-in code is</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>It works for ${EMAIL_CODE_MINUTES} minutes. If you didn't just try to sign in, change your password: someone may know it.</p>`,
    );
    if (sent) return true;
  } catch (e) {
    console.error(`Couldn't email a sign-in code to ${user.email}: ${(e as Error).message}`);
  }
  await db.delete(passwordResets).where(eq(passwordResets.id, row.id));
  return false;
}

const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Uses up an emailed sign-in code if it's right and still current. */
async function useLoginCode(employeeId: string, code: string) {
  const [used] = await db
    .update(passwordResets)
    .set({ usedAt: new Date() })
    .where(and(
      eq(passwordResets.tokenHash, loginCodeHash(employeeId, code)),
      eq(passwordResets.purpose, "login-code"),
      isNull(passwordResets.usedAt),
      gt(passwordResets.expiresAt, new Date()),
    ))
    .returning();
  return !!used;
}

/** Accepts an emailed code, an authenticator code, or an unused backup code (which is then used up). */
export async function checkSecondFactor(user: EmployeeRow, code: string) {
  const digits = code.replace(/\s/g, "");
  if (/^\d{6}$/.test(digits) && (await useLoginCode(user.id, digits))) return true;
  if (!user.totpSecret) return false;
  const step = verifyTotp(decrypt(user.totpSecret), code);
  if (step !== null) {
    if (user.totpLastStep !== null && step <= user.totpLastStep) return false; // replayed code
    await db.update(employees).set({ totpLastStep: step }).where(eq(employees.id, user.id));
    return true;
  }
  const normalized = code.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (normalized.length !== 10) return false;
  const [used] = await db
    .update(recoveryCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(recoveryCodes.employeeId, user.id), eq(recoveryCodes.codeHash, sha256(normalized)), isNull(recoveryCodes.usedAt)))
    .returning();
  return !!used;
}

async function newRecoveryCodes(employeeId: string) {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join("");
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
  await db.delete(recoveryCodes).where(eq(recoveryCodes.employeeId, employeeId));
  await db.insert(recoveryCodes).values(codes.map((c) => ({ employeeId, codeHash: sha256(c.replace("-", "")) })));
  return codes;
}

/**
 * The company as every signed-in person may see it: not the storage key for the logo, the
 * accounting connection (or its encrypted key), or the edited manual (the Help page loads that).
 */
function publicCompany(company: typeof companies.$inferSelect) {
  // Connections and their keys stay on the server (each has its own settings route for the people allowed to see it).
  const { logoKey, accountingKey, accounting, helpGuide, helpGuideBase, reviewProgram, stripe, stripeSecret, stripeWebhookSecret, billing,
    texting, textingKey, textingHookSecret, textingHookToken, textingNotifyIds, textingOptions, dispatchSettings, trafficKey, ...companyInfo } = company;
  return { ...companyInfo, hasLogo: !!logoKey, isTest: !!company.testOfCompanyId };
}

/** Test-company sign-ins get an address that can never receive mail (RFC 2606 ".invalid"). */
const testEmail = (realEmployeeId: string) => `${realEmployeeId}@test.crewdesk.invalid`;

const routes: FastifyPluginAsync = async (app) => {
  const session = async (req: FastifyRequest, reply: FastifyReply, user: EmployeeRow) => {
    const [company] = await db.select().from(companies).where(eq(companies.id, user.companyId));
    return { ...deliverSession(req, reply, issueToken(app, user)), user: publicEmployee(user), company: publicCompany(company) };
  };

  /**
   * Creates a company and its owner account. A self-hosted install serves one
   * business, so after the first company exists sign-up closes unless
   * ALLOW_SIGNUP=true (e.g. if you run Crewdesk for several companies).
   */
  app.post("/signup", limited, async (req, reply) => {
    const body = parse(signupSchema, req.body);
    if (process.env.ALLOW_SIGNUP !== "true") {
      const [{ n }] = await db.select({ n: count() }).from(companies);
      if (n > 0) throw new HttpError(403, "Sign-ups are closed. Ask your company's Crewdesk admin to add you.");
    }
    const passwordHash = await bcrypt.hash(body.password, 10);
    const owner = await db.transaction(async (tx) => {
      const [company] = await tx.insert(companies).values({ name: body.companyName }).returning();
      const [owner] = await tx
        .insert(employees)
        .values({
          companyId: company.id,
          firstName: body.firstName,
          lastName: body.lastName,
          email: body.email.toLowerCase(),
          passwordHash,
          role: "owner",
          payType: "salary",
        })
        .returning();
      return owner;
    });
    // The owner is asked to set up two-factor from the Security page; requiring it
    // here would make the very first sign-in a two-step setup.
    return session(req, reply, owner);
  });

  /**
   * Step 1: email + password. Returns a session, or (if two-factor is on) a
   * short-lived token to submit the code with, or (if it's required but not
   * set up yet) a token that can only be used to set it up.
   */
  app.post("/login", limited, async (req, reply) => {
    const body = parse(loginSchema, req.body);
    const [user] = await db.select().from(employees).where(eq(employees.email, body.email.toLowerCase()));
    if (!user?.passwordHash || isInactive(user.status)) {
      await bcrypt.compare(body.password, DUMMY_HASH);
      throw new HttpError(401, "Invalid email or password");
    }
    assertNotLocked(user);
    if (!(await bcrypt.compare(body.password, user.passwordHash))) {
      await recordFailure(user);
      throw new HttpError(401, "Invalid email or password");
    }

    return afterPassword(req, reply, user);
  });

  /**
   * Once the password checks out: ask for the second factor, or start the session.
   * People with an authenticator app use it (or can ask for an emailed code). Otherwise, when the
   * company requires two-factor for their role, a code is emailed to them. Only if email isn't
   * working do they have to set up an authenticator app. Coming from an invite link already proves
   * they can read their email, so no code is sent then.
   */
  const afterPassword = async (req: FastifyRequest, reply: FastifyReply, user: EmployeeRow, opts: { viaInvite?: boolean } = {}) => {
    const mfa = () => ({ mfaRequired: true, mfaToken: issueToken(app, user, "mfa"), emailHint: maskEmail(user.email) });
    if (user.totpSecret) return { ...mfa(), method: "app" as const };
    if (!opts.viaInvite && twoFactorRequired(await companyPolicy(user.companyId), user.role as Role)) {
      if (await sendLoginCode(user)) return { ...mfa(), method: "email" as const };
      return { mfaSetupRequired: true, setupToken: issueToken(app, user, "mfa-setup") };
    }
    await clearFailures(user);
    return session(req, reply, user);
  };

  async function findInvite(token: string) {
    const [row] = await db
      .select({ invite: passwordResets, employee: employees, company: companies })
      .from(passwordResets)
      .innerJoin(employees, eq(employees.id, passwordResets.employeeId))
      .innerJoin(companies, eq(companies.id, employees.companyId))
      .where(
        and(
          eq(passwordResets.tokenHash, sha256(token)),
          eq(passwordResets.purpose, "invite"),
          isNull(passwordResets.usedAt),
          gt(passwordResets.expiresAt, new Date()),
        ),
      );
    if (!row || isInactive(row.employee.status)) {
      throw new HttpError(400, "This invite has expired or was already used. Ask your manager to send a new one.");
    }
    return row;
  }

  /** What the welcome page shows before the new hire picks a password. */
  app.get<{ Querystring: { token?: string } }>("/invite", limited, async (req) => {
    const { employee, company } = await findInvite(req.query.token ?? "");
    return { firstName: employee.firstName, email: employee.email, company: company.name, startDate: employee.startDate };
  });

  /** New hire chooses a password from their invite, then continues like a normal sign-in. */
  app.post("/accept-invite", limited, async (req, reply) => {
    const body = parse(z.object({ token: z.string().min(10), password: passwordSchema }), req.body);
    const { invite, employee } = await findInvite(body.token);
    const [used] = await db
      .update(passwordResets)
      .set({ usedAt: new Date() })
      .where(and(eq(passwordResets.id, invite.id), isNull(passwordResets.usedAt)))
      .returning();
    if (!used) throw new HttpError(400, "This invite was already used");
    const [user] = await db
      .update(employees)
      .set({ passwordHash: await bcrypt.hash(body.password, 10), failedLoginCount: 0, lockedUntil: null })
      .where(eq(employees.id, employee.id))
      .returning();
    return afterPassword(req, reply, user, { viaInvite: true });
  });

  /** Emails a (new) sign-in code, e.g. for someone who uses an authenticator app but doesn't have their phone. */
  app.post("/login/mfa/email", limited, async (req) => {
    const user = await verifyToken(req, ["mfa"]);
    assertNotLocked(user);
    if (!(await sendLoginCode(user))) throw new HttpError(503, "Email isn't working right now. Use your authenticator app or a backup code.");
    return { ok: true, emailHint: maskEmail(user.email) };
  });

  /** Step 2: the emailed, authenticator or backup code. */
  app.post("/login/mfa", limited, async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().min(6).max(20) }), req.body);
    const user = await verifyToken(req, ["mfa"]);
    assertNotLocked(user);
    if (!(await checkSecondFactor(user, code))) {
      await recordFailure(user);
      throw new HttpError(401, `That code didn't work. Emailed codes work for ${EMAIL_CODE_MINUTES} minutes and only the newest one counts; you can ask for a new one.`);
    }
    await clearFailures(user);
    const [fresh] = await db.select().from(employees).where(eq(employees.id, user.id));
    const remaining = await db
      .select({ n: count() })
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.employeeId, user.id), isNull(recoveryCodes.usedAt)));
    return { ...(await session(req, reply, fresh)), recoveryCodesLeft: remaining[0].n };
  });

  /* ── Test company: a sandbox beside the real company, for trying things with sample customers ── */

  /** Owners and admins, and managers in Customers & billing, can go into the test company. */
  const canUseTest = (req: FastifyRequest) => hasRole(req.user.role, "admin") || hasRole(roleIn(req, "customers"), "manager");

  /** In the test company: the person's own sign-in in the real company, when they're an owner or admin there (still active). */
  async function realAdmin(req: FastifyRequest, realCompanyId: string) {
    const [me] = await db.select({ linked: employees.linkedEmployeeId }).from(employees).where(eq(employees.id, req.user.sub));
    if (!me?.linked) return null;
    const [real] = await db.select().from(employees).where(eq(employees.id, me.linked));
    return real && real.companyId === realCompanyId && !isInactive(real.status) && hasRole(real.role as Role, "admin") ? real : null;
  }

  async function testCompanyOf(realCompanyId: string) {
    const [t] = await db.select().from(companies).where(eq(companies.testOfCompanyId, realCompanyId));
    return t ?? null;
  }

  app.get("/test-company", { preHandler: authenticate }, async (req) => {
    const [company] = await db.select().from(companies).where(eq(companies.id, req.user.companyId));
    if (company.testOfCompanyId) {
      const [real] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, company.testOfCompanyId));
      return { isTest: true, realCompanyName: real?.name ?? null, canCopyIn: !!(await realAdmin(req, company.testOfCompanyId)) };
    }
    const test = await testCompanyOf(company.id);
    return { isTest: false, exists: !!test, name: test?.name ?? null, canCreate: req.user.role === "owner", canOpen: canUseTest(req), canCopy: hasRole(req.user.role, "admin") };
  });

  /** The owner makes the test company (once). It gets its own copy of nothing: no people, customers or settings. */
  app.post("/test-company", { preHandler: authenticate }, async (req) => {
    if (req.user.role !== "owner") throw new HttpError(403, "Only the owner can create the test company");
    const [company] = await db.select().from(companies).where(eq(companies.id, req.user.companyId));
    if (company.testOfCompanyId) throw new HttpError(400, "This is already the test company");
    if (await testCompanyOf(company.id)) throw new HttpError(409, "The test company already exists");
    // Getting in always goes through a signed-in session in the real company, so two-factor isn't asked again.
    const [test] = await db.insert(companies).values({ name: `${company.name} (Test)`, timezone: company.timezone, testOfCompanyId: company.id, twoFactorRequiredFor: "none" }).returning();
    return { id: test.id, name: test.name };
  });

  /**
   * Switches into the test company, making this person's test sign-in the first time (owner stays owner; others are admins).
   * Asked from inside the test company already (an app whose screens are behind its sign-in), it answers with that same
   * sign-in, so the app catches up instead of showing an error.
   */
  app.post("/test-company/open", { preHandler: authenticate }, async (req, reply) => {
    const [here] = await db.select({ testOf: companies.testOfCompanyId }).from(companies).where(eq(companies.id, req.user.companyId));
    if (here?.testOf) {
      const [self] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
      return session(req, reply, self);
    }
    if (!canUseTest(req)) throw new HttpError(403, "You don't have access to the test company");
    const test = await testCompanyOf(req.user.companyId);
    if (!test) throw new HttpError(404, "There's no test company yet");
    const [me] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
    let [linked] = await db.select().from(employees).where(and(eq(employees.companyId, test.id), eq(employees.linkedEmployeeId, me.id)));
    if (!linked) {
      const [{ people }] = await db.select({ people: count() }).from(employees).where(eq(employees.companyId, test.id));
      [linked] = await db.insert(employees).values({
        companyId: test.id, linkedEmployeeId: me.id, firstName: me.firstName, lastName: me.lastName,
        email: testEmail(me.id), role: me.role === "owner" ? "owner" : "admin", payType: "salary",
      }).returning();
      // The very first visit finds the sample customers already there.
      if (people === 0) {
        const today = await companyToday(test.id);
        const firstIn = linked;
        await db.transaction((tx) => addSamples(tx, test.id, firstIn.id, today));
      }
    } else if (isInactive(linked.status)) throw new HttpError(403, "Your test company sign-in has been turned off");
    return session(req, reply, linked);
  });

  /**
   * Back from the test company to the real one, as the real person (who must still have access). Asked from the real
   * company already (an app still showing the test company after the switch), it answers with that same sign-in, so the
   * app catches up instead of saying "You're not in the test company".
   */
  app.post("/test-company/back", { preHandler: authenticate }, async (req, reply) => {
    const [me] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
    const [company] = await db.select().from(companies).where(eq(companies.id, me.companyId));
    if (!company.testOfCompanyId) return session(req, reply, me);
    if (!me.linkedEmployeeId) throw new HttpError(400, "This test company sign-in has no real sign-in to go back to. Sign out and sign in again.");
    const [real] = await db.select().from(employees).where(eq(employees.id, me.linkedEmployeeId));
    if (!real || real.companyId !== company.testOfCompanyId || isInactive(real.status)) {
      clearSessionCookie(reply);
      throw new HttpError(401, "Please sign in again.");
    }
    return session(req, reply, real);
  });

  /** The owner deletes the test company and everything in it (the real company is untouched). */
  app.delete("/test-company", { preHandler: authenticate }, async (req) => {
    if (req.user.role !== "owner") throw new HttpError(403, "Only the owner can delete the test company");
    const test = await testCompanyOf(req.user.companyId);
    if (!test) throw new HttpError(404, "There's no test company");
    await db.delete(companies).where(eq(companies.id, test.id));
    return { ok: true };
  });

  /**
   * Owners and admins, from the real company: copy the test company's services and packages (with the products and
   * mixes they use) into it. The GET says what it would do and changes nothing; names the real company already has are left alone.
   */
  async function copyFromTest(req: FastifyRequest, apply: boolean) {
    if (!hasRole(req.user.role, "admin")) throw new HttpError(403, "Only owners and admins can copy from the test company");
    const [company] = await db.select().from(companies).where(eq(companies.id, req.user.companyId));
    if (company.testOfCompanyId) throw new HttpError(400, "Go back to your real company to copy into it");
    const test = await testCompanyOf(company.id);
    if (!test) throw new HttpError(404, "There's no test company");
    return { from: test.name, into: company.name, ...(await copyPriceList(test.id, company.id, req.user.sub, { apply })) };
  }
  /**
   * In the test company: today's route from the sample customers for the person asking (on the Sample truck), so the
   * phone app's Today and the dispatch board have stops to try; DELETE takes the untouched ones away (lib/sampleRoute.ts).
   */
  app.post("/test-company/sample-route", { preHandler: authenticate }, async (req) => {
    if (!canUseTest(req)) throw new HttpError(403, "You don't have access to the test company");
    return fillSampleRoute(req.user.companyId, req.user.sub);
  });
  app.delete("/test-company/sample-route", { preHandler: authenticate }, async (req) => {
    if (!canUseTest(req)) throw new HttpError(403, "You don't have access to the test company");
    return clearSampleRoute(req.user.companyId, req.user.sub);
  });

  /**
   * In the test company (owners and admins of the real company): copy the real company's services and packages in,
   * with the products and mixes they use and every other active product and mix, so the sample stops and the app's
   * chemicals step work like the real thing. Names the test company already has are left alone; product costs stay
   * behind (everyone in the test company is an admin there). The GET says what it would do and changes nothing.
   */
  async function copyFromReal(req: FastifyRequest, apply: boolean) {
    const [company] = await db.select().from(companies).where(eq(companies.id, req.user.companyId));
    if (!company.testOfCompanyId) throw new HttpError(400, "Go into the test company to copy your price list into it");
    if (!(await realAdmin(req, company.testOfCompanyId))) throw new HttpError(403, "Only owners and admins of the real company can copy its price list into the test company");
    const [real] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, company.testOfCompanyId));
    return { from: real?.name ?? "your company", into: company.name, ...(await copyPriceList(company.testOfCompanyId, company.id, req.user.sub, { apply, everyChemical: true, costs: false })) };
  }
  app.get("/test-company/copy-from-real", { preHandler: authenticate }, async (req) => copyFromReal(req, false));
  app.post("/test-company/copy-from-real", { preHandler: authenticate }, async (req) => copyFromReal(req, true));

  app.get("/test-company/copy-price-list", { preHandler: authenticate }, async (req) => copyFromTest(req, false));
  app.post("/test-company/copy-price-list", { preHandler: authenticate }, async (req) => copyFromTest(req, true));

  app.get("/me", { preHandler: authenticate }, async (req) => {
    const [user] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
    const [company] = await db.select().from(companies).where(eq(companies.id, user.companyId));
    // Access by area (Permissions page), so the website and app show only what this person can use.
    // Not for every signed-in person: the storage key, and the accounting connection (and its encrypted key).
    return { user: publicEmployee(user), company: publicCompany(company), access: { areas: req.user.areas ?? {}, managesPermissions: !!req.user.managesPermissions, claude: !!req.user.claude, claudeChanges: !!req.user.claudeChanges, claudeSends: !!req.user.claudeSends, sprayOriginal: !!req.user.sprayOriginal, chemicalTracking: await hasChemicalAccess(req), texting: await hasTextingAccess(req) } };
  });

  /** What the Security settings page shows. */
  app.get("/security", { preHandler: authenticate }, async (req) => {
    const [user] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
    const [{ n }] = await db
      .select({ n: count() })
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.employeeId, user.id), isNull(recoveryCodes.usedAt)));
    const policy = await companyPolicy(user.companyId);
    return {
      twoFactorEnabled: !!user.totpSecret,
      twoFactorEnabledAt: user.totpEnabledAt,
      twoFactorRequired: twoFactorRequired(policy, user.role as Role),
      /** How signing in checks it's you: an authenticator app, an emailed code, or just the password. */
      twoFactorMethod: user.totpSecret ? "app" : twoFactorRequired(policy, user.role as Role) && emailTransport() ? "email" : "none",
      emailHint: maskEmail(user.email),
      recoveryCodesLeft: n,
      policy,
    };
  });

  // ---- Two-factor setup ----

  /** Starts setup: a new secret to scan. Works signed in, or with a setup-required token. */
  app.post("/mfa/setup", async (req) => {
    const user = await verifyToken(req, ["session", "mfa-setup"]);
    const secret = newTotpSecret();
    await db.update(employees).set({ totpPendingSecret: encrypt(secret) }).where(eq(employees.id, user.id));
    const [company] = await db.select().from(companies).where(eq(companies.id, user.companyId));
    return { secret, otpauthUri: otpauthUri(secret, user.email, `Crewdesk (${company.name})`) };
  });

  /** Confirms setup with a first code; returns backup codes (shown once) and, in the setup-required flow, a session. */
  app.post("/mfa/enable", async (req, reply) => {
    const { code } = parse(z.object({ code: z.string() }), req.body);
    const user = await verifyToken(req, ["session", "mfa-setup"]);
    if (!user.totpPendingSecret) throw new HttpError(400, "Start two-factor setup first");
    const step = verifyTotp(decrypt(user.totpPendingSecret), code);
    if (step === null) throw new HttpError(400, "That code didn't match. Make sure your phone's clock is set automatically and try the newest code.");
    const [updated] = await db
      .update(employees)
      .set({ totpSecret: user.totpPendingSecret, totpPendingSecret: null, totpEnabledAt: new Date(), totpLastStep: step })
      .where(eq(employees.id, user.id))
      .returning();
    const codes = await newRecoveryCodes(user.id);
    return { recoveryCodes: codes, ...(req.user.purpose === "mfa-setup" ? await session(req, reply, updated) : {}) };
  });

  /** Turns two-factor off (needs password and a current code), unless the company requires it. */
  app.post("/mfa/disable", { preHandler: authenticate }, async (req) => {
    const body = parse(z.object({ password: z.string(), code: z.string() }), req.body);
    const [user] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
    // When it's required, turning off the app goes back to emailed codes, so email has to work.
    if (twoFactorRequired(await companyPolicy(user.companyId), user.role as Role) && !emailTransport()) {
      throw new HttpError(403, "Your company requires two-factor sign-in for your role, and email isn't set up for codes");
    }
    if (!user.passwordHash || !(await bcrypt.compare(body.password, user.passwordHash))) throw new HttpError(401, "Wrong password");
    if (!(await checkSecondFactor(user, body.code))) throw new HttpError(401, "That code didn't work");
    await db
      .update(employees)
      .set({ totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null })
      .where(eq(employees.id, user.id));
    await db.delete(recoveryCodes).where(eq(recoveryCodes.employeeId, user.id));
    return { ok: true };
  });

  app.post("/mfa/recovery-codes", { preHandler: authenticate }, async (req) => {
    const { code } = parse(z.object({ code: z.string() }), req.body);
    const [user] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
    if (!user.totpSecret) throw new HttpError(400, "Two-factor isn't turned on");
    if (!(await checkSecondFactor(user, code))) throw new HttpError(401, "That code didn't work");
    return { recoveryCodes: await newRecoveryCodes(user.id) };
  });

  // ---- Passwords and sessions ----

  /** Changes your own password. Other devices are signed out; this one gets a fresh session. */
  app.post("/password", { preHandler: authenticate }, async (req, reply) => {
    const body = parse(z.object({ currentPassword: z.string(), newPassword: passwordSchema }), req.body);
    const [user] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
    if (user.passwordHash && !(await bcrypt.compare(body.currentPassword, user.passwordHash))) {
      throw new HttpError(401, "Your current password is wrong");
    }
    await db.update(employees).set({ passwordHash: await bcrypt.hash(body.newPassword, 10) }).where(eq(employees.id, user.id));
    const fresh = await signOutEverywhere(user.id);
    return deliverSession(req, reply, issueToken(app, fresh));
  });

  app.post("/logout-all", { preHandler: authenticate }, async (req, reply) => {
    await signOutEverywhere(req.user.sub);
    clearSessionCookie(reply);
    return { ok: true };
  });

  /** Signs out this browser (clears the session cookie). */
  app.post("/logout", async (_req, reply) => {
    clearSessionCookie(reply);
    return { ok: true };
  });

  /** Always answers the same way, so it can't be used to find out who has an account. */
  app.post("/forgot-password", limited, async (req) => {
    const { email } = parse(z.object({ email: z.string().email() }), req.body);
    const [user] = await db.select().from(employees).where(eq(employees.email, email.toLowerCase()));
    if (user && !isInactive(user.status)) {
      const token = randomToken();
      await db.insert(passwordResets).values({
        employeeId: user.id,
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000),
      });
      const link = `${WEB_URL}/reset-password?token=${token}`;
      await sendSystemEmail(
        user.email,
        "Reset your Crewdesk password",
        `Someone asked to reset the password for ${user.email}.\n\nReset it here (the link works once, for ${RESET_TTL_MINUTES} minutes):\n${link}\n\nIf this wasn't you, ignore this email; your password hasn't changed.`,
        `<div style="font-family:system-ui,sans-serif;max-width:520px;color:#1c2330">
<p>Someone asked to reset the password for <strong>${user.email}</strong>.</p>
<p><a href="${link}" style="background:#1f6feb;color:#fff;padding:9px 14px;border-radius:7px;text-decoration:none">Choose a new password</a></p>
<p style="color:#667085;font-size:13px">The link works once, for ${RESET_TTL_MINUTES} minutes. If this wasn't you, ignore this email; your password hasn't changed.</p></div>`,
      ).catch((err) => req.log.error(err, "password reset email failed"));
    }
    return { ok: true };
  });

  /** Sets a new password from an emailed link. Two-factor (if on) is still needed to sign in afterwards. */
  app.post("/reset-password", limited, async (req) => {
    const body = parse(z.object({ token: z.string().min(10), password: passwordSchema }), req.body);
    const [reset] = await db
      .update(passwordResets)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(passwordResets.tokenHash, sha256(body.token)),
          eq(passwordResets.purpose, "reset"),
          isNull(passwordResets.usedAt),
          gt(passwordResets.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!reset) throw new HttpError(400, "This reset link has expired or was already used. Ask for a new one.");
    await db
      .update(employees)
      .set({ passwordHash: await bcrypt.hash(body.password, 10), failedLoginCount: 0, lockedUntil: null })
      .where(eq(employees.id, reset.employeeId));
    await signOutEverywhere(reset.employeeId);
    return { ok: true };
  });

  // ---- Company policy ----

  app.get("/policy", { preHandler: [authenticate, requireRole("admin", AREA)] }, async (req) => ({ twoFactorRequiredFor: await companyPolicy(req.user.companyId) }));

  /**
   * Sets who must use two-factor. People newly covered who haven't set it up
   * are signed out, so their next sign-in walks them through setup.
   */
  app.put("/policy", { preHandler: [authenticate, requireRole("owner", AREA)] }, async (req: FastifyRequest) => {
    const { twoFactorRequiredFor } = parse(z.object({ twoFactorRequiredFor: z.enum(TWO_FACTOR_POLICIES) }), req.body);
    await db.update(companies).set({ twoFactorRequiredFor }).where(eq(companies.id, req.user.companyId));
    const staff = await db.select().from(employees).where(eq(employees.companyId, req.user.companyId));
    let signedOut = 0;
    for (const e of staff) {
      if (e.id !== req.user.sub && !e.totpSecret && e.passwordHash && twoFactorRequired(twoFactorRequiredFor, e.role as Role)) {
        await signOutEverywhere(e.id);
        signedOut++;
      }
    }
    return { twoFactorRequiredFor, signedOut };
  });
};

export default routes;
