import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { eq, sql } from "drizzle-orm";
import { ROLES, effectiveAreaLevels, hasRole, isInactive, roleInArea, type AreaLevels, type PermissionArea, type Role } from "@crewdesk/shared";
import { db } from "../db";
import { companies, employeePermissions, employees, pushTokens } from "../db/schema";
import { deletingOn, mustBeDeleting } from "./deleting";
import { HttpError } from "./errors";
import { pinCanReach } from "./appLock";

/**
 * - session: a normal signed-in session.
 * - mfa: password was right; only good for submitting a two-factor code (app, emailed or backup)
 *   or asking for an emailed code.
 * - mfa-setup: password was right, two-factor is required, there's no authenticator app and email
 *   isn't working, so it has to be set up;
 *   only good for setting it up.
 */
export type TokenPurpose = "session" | "mfa" | "mfa-setup";

export interface AuthUser {
  sub: string;
  companyId: string;
  role: Role;
  /** employees.token_version when issued; bumping it signs the person out everywhere. */
  ver?: number;
  purpose?: TokenPurpose | "view" | "portal" | "label" | "lawn" | "lawn-overlay";
  /**
   * "pin": the app was reopened with a PIN on a truck tablet. Such a session reaches everyday field work only; anything
   * else answers "confirm_needed" until the person confirms with their two-factor code or password.
   */
  via?: "pin";
  /** For "view" tokens: the one document it opens. */
  doc?: string;
  /** For "label" tokens: the one product label it opens. */
  label?: string;
  /** A lawn-picture link (or its outlines image, "lawn-overlay"): the property whose measurement it opens. */
  property?: string;
  /** For "portal" tokens (customers, where sub is their email): set when staff use "View as customer". */
  staff?: string;
  /** For "portal" tokens: the mobile number (E.164) they signed in with, when it was a code by text and not by email. */
  phone?: string;
  /** For "portal" tokens from "View as customer": the one customer shown. */
  cust?: string;
  /** Loaded per request (not in the token): access levels by area that differ from the role. */
  areas?: AreaLevels;
  /** Loaded per request: may this person manage permissions? (Owners always.) */
  managesPermissions?: boolean;
  /** Loaded per request: may this person connect Claude (Permissions page)? (Owners always.) */
  claude?: boolean;
  /** Loaded per request: may Claude make changes for them (after they confirm)? (Owners always.) */
  claudeChanges?: boolean;
  /** Loaded per request: may Claude also send to customers for them (after they confirm)? (Owners always.) */
  claudeSends?: boolean;
  /** Loaded per request: may this person open the original Spray Mix Calculator (its own sheets)? (Owners always.) */
  sprayOriginal?: boolean;
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: AuthUser;
    user: AuthUser;
  }
}

type EmployeeRow = typeof employees.$inferSelect;

export const SESSION_TTL = "7d";
const SESSION_TTL_SECONDS = 7 * 24 * 3600;

export const SESSION_COOKIE = "crewdesk_session";
/** The website sends this on every request; other sites can't (CORS blocks custom headers from them). */
export const WEB_CLIENT_HEADER = "x-crewdesk-client";

const isWebClient = (req: FastifyRequest) => req.headers[WEB_CLIENT_HEADER] === "web";

/**
 * Hands a new session to the client. The website gets an HttpOnly cookie
 * that page scripts can't read (so a script injected into a page can't steal
 * it); the phone app gets the token in the body to keep in its secure storage.
 */
export function deliverSession(req: FastifyRequest, reply: FastifyReply, token: string) {
  if (!isWebClient(req)) return { token };
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return {};
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

/**
 * `expiresIn` shortens a session (reopening a truck tablet with a PIN lasts a working day; confirming it's you, a few
 * minutes); `via: "pin"` marks a session reopened with a PIN, which only reaches everyday field work.
 */
export function issueToken(app: FastifyInstance, e: EmployeeRow, purpose: TokenPurpose = "session", opts: { expiresIn?: string; via?: "pin" } = {}) {
  return app.jwt.sign(
    { sub: e.id, companyId: e.companyId, role: e.role as Role, ver: e.tokenVersion, purpose, ...(opts.via ? { via: opts.via } : {}) },
    { expiresIn: opts.expiresIn ?? (purpose === "session" ? SESSION_TTL : "15m") },
  );
}

/**
 * Verifies the token and re-checks the person on every request, so being
 * made inactive or terminated, signed out everywhere or having a role changed takes effect
 * immediately rather than when the token expires.
 */
export async function verifyToken(req: FastifyRequest, allowed: TokenPurpose[]) {
  try {
    await req.jwtVerify();
  } catch {
    throw new HttpError(401, "Not signed in");
  }
  // View links ("view") are never accepted here; they only open one document.
  if (!allowed.includes((req.user.purpose ?? "session") as TokenPurpose)) throw new HttpError(401, "Not signed in");
  // Cookie-authenticated changes must come from the website itself, not a form on another site.
  const viaCookie = !req.headers.authorization;
  if (viaCookie && !["GET", "HEAD", "OPTIONS"].includes(req.method) && !isWebClient(req)) {
    throw new HttpError(403, "Request blocked: missing the Crewdesk client header");
  }
  const [row] = await db.select().from(employees).where(eq(employees.id, req.user.sub));
  if (!row || isInactive(row.status) || row.tokenVersion !== (req.user.ver ?? 0)) {
    throw new HttpError(401, "Your session has ended. Please sign in again.");
  }
  if (req.user.via === "pin" && !pinCanReach(req.method, req.url)) {
    throw new HttpError(403, "Confirm it's you to open this: enter your two-factor code or your password.", "confirm_needed");
  }
  req.user.role = row.role as Role;
  Object.assign(req.user, await accessOf(row));
  return row;
}

/** Per-person grants on the Permissions page that are yes/no switches, not levels in an area. */
export const SWITCH_GRANTS = ["permissions", "claude", "sprayOriginal"] as const;

/**
 * What a person can do: access by area that differs from their role (their role's settings in the
 * Layout Editor, then anything set for them personally on the Permissions page), whether they manage
 * permissions, and whether they may connect Claude. Owners always may.
 */
export async function accessOf(row: Pick<EmployeeRow, "id" | "companyId" | "role">) {
  const grants = await db.select({ area: employeePermissions.area, level: employeePermissions.level }).from(employeePermissions).where(eq(employeePermissions.employeeId, row.id));
  const [company] = await db.select({ roleAccess: companies.roleAccess }).from(companies).where(eq(companies.id, row.companyId));
  const personal = Object.fromEntries(grants.filter((g) => !(SWITCH_GRANTS as readonly string[]).includes(g.area)).map((g) => [g.area, g.level as Role]));
  return {
    areas: effectiveAreaLevels(row.role as Role, company?.roleAccess, personal),
    managesPermissions: row.role === "owner" || grants.some((g) => g.area === "permissions"),
    claude: row.role === "owner" || grants.some((g) => g.area === "claude"),
    // The Claude switch's level: "employee" looks things up; "manager" also makes changes they confirm; "admin" also sends to customers.
    claudeChanges: row.role === "owner" || grants.some((g) => g.area === "claude" && (g.level === "manager" || g.level === "admin")),
    claudeSends: row.role === "owner" || grants.some((g) => g.area === "claude" && g.level === "admin"),
    // The original Spray Mix Calculator (its own sheets and per-acre rates): owners, and people ticked on the Permissions page.
    sprayOriginal: row.role === "owner" || grants.some((g) => g.area === "sprayOriginal"),
  };
}

/** What this person can do in an area: their role, or the level set for them on the Permissions page. */
export function roleIn(req: { user: AuthUser }, area?: PermissionArea): Role {
  return roleInArea(req.user.role, req.user.areas, area);
}

export async function authenticate(req: FastifyRequest, _reply: FastifyReply) {
  await verifyToken(req, ["session"]);
}

/** preHandler that rejects people below `min` (in `area`, if given). Must run after `authenticate`. */
export function requireRole(min: Role, area?: PermissionArea) {
  return async (req: FastifyRequest) => {
    if (!hasRole(roleIn(req, area), min)) throw new HttpError(403, "You do not have permission to do that");
  };
}

/**
 * preHandler for what only the owner may do, deleting above all. The owner by their own role: a level set for an
 * area on the Permissions page never counts here.
 */
export async function requireOwner(req: FastifyRequest) {
  if (req.user.role !== "owner") throw new HttpError(403, "Only the owner can do that");
}

/**
 * preHandler for a delete that is the owner's alone: the owner, and only while they have deleting switched on
 * (Settings → Recycle Bin). Off, as it usually is, nothing of the kind can be deleted by accident.
 */
export async function requireDeleting(req: FastifyRequest) {
  await requireOwner(req);
  await mustBeDeleting(req.user.companyId);
}

/** Whether this person could delete what is the owner's alone right now: for the screens, to show or hide the buttons. */
export const mayDelete = async (req: FastifyRequest) => req.user.role === "owner" && (await deletingOn(req.user.companyId));

export function isManager(req: FastifyRequest, area?: PermissionArea) {
  return hasRole(roleIn(req, area), "manager");
}

export const TWO_FACTOR_POLICIES = ["none", ...ROLES] as const;
export type TwoFactorPolicy = (typeof TWO_FACTOR_POLICIES)[number];

/** Whether the company's policy makes this role use two-factor sign-in. */
export function twoFactorRequired(policy: string, role: Role) {
  return policy !== "none" && hasRole(role, policy as Role);
}

export async function companyPolicy(companyId: string) {
  const [c] = await db.select({ p: companies.twoFactorRequiredFor }).from(companies).where(eq(companies.id, companyId));
  return c?.p ?? "admin";
}

/** Owners can manage anyone; admins only people ranked below them. */
export function canManageAccount(actor: Role, target: Role) {
  return actor === "owner" || (hasRole(actor, target) && actor !== target);
}

/** Signs the person out of every device and stops pushes to their phones. */
export async function signOutEverywhere(employeeId: string) {
  const [row] = await db
    .update(employees)
    .set({ tokenVersion: sql`${employees.tokenVersion} + 1` })
    .where(eq(employees.id, employeeId))
    .returning();
  await db.delete(pushTokens).where(eq(pushTokens.employeeId, employeeId));
  return row;
}
