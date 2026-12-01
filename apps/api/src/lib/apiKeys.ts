import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { hasRole, isInactive, type ApiScope, type Role } from "@crewdesk/shared";
import { db } from "../db";
import { apiKeys, companies, employees } from "../db/schema";
import { accessOf } from "./auth";

/**
 * API keys for the open API. A key is "cdk_" and 40 random characters, shown once when it's made;
 * Crewdesk keeps only its hash and first characters. It acts as the admin who made it, narrowed to
 * its scopes, and stops working when it's revoked or expires, or when that person is no longer an
 * active admin.
 */

const hash = (key: string) => createHash("sha256").update(key).digest("base64url");
export const KEY_PATTERN = /^cdk_[A-Za-z0-9_-]{40}$/;

export async function createKey(o: { companyId: string; employeeId: string; name: string; scopes: ApiScope[]; expiresInDays: number | null }) {
  const key = `cdk_${randomBytes(30).toString("base64url")}`;
  const [row] = await db.insert(apiKeys).values({
    companyId: o.companyId, employeeId: o.employeeId, name: o.name, scopes: o.scopes, prefix: key.slice(0, 12), keyHash: hash(key),
    expiresAt: o.expiresInDays ? new Date(Date.now() + o.expiresInDays * 86_400_000) : null,
  }).returning();
  return { key, row };
}

export async function listKeys(companyId: string) {
  const rows = await db.select({ k: apiKeys, first: employees.firstName, last: employees.lastName }).from(apiKeys)
    .innerJoin(employees, eq(employees.id, apiKeys.employeeId)).where(eq(apiKeys.companyId, companyId)).orderBy(desc(apiKeys.createdAt));
  return rows.map(({ k, first, last }) => ({
    id: k.id, name: k.name, prefix: k.prefix, scopes: k.scopes, actsAs: `${first} ${last}`.trim(), createdAt: k.createdAt, expiresAt: k.expiresAt,
    lastUsedAt: k.lastUsedAt, revokedAt: k.revokedAt, live: !k.revokedAt && (!k.expiresAt || k.expiresAt > new Date()),
  }));
}

export async function revokeKey(companyId: string, id: string, by: string) {
  const [row] = await db.update(apiKeys).set({ revokedAt: new Date(), revokedById: by }).where(and(eq(apiKeys.id, id), eq(apiKeys.companyId, companyId), isNull(apiKeys.revokedAt))).returning();
  return !!row;
}

export interface KeyUser {
  key: typeof apiKeys.$inferSelect;
  employee: typeof employees.$inferSelect;
  company: { id: string; name: string };
  access: Awaited<ReturnType<typeof accessOf>>;
}

/** Who a key belongs to, checked on every call (null: not a live key). */
export async function keyUser(key: string): Promise<KeyUser | null> {
  if (!KEY_PATTERN.test(key)) return null;
  const [k] = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, hash(key)));
  if (!k || k.revokedAt || (k.expiresAt && k.expiresAt < new Date())) return null;
  const [employee] = await db.select().from(employees).where(eq(employees.id, k.employeeId));
  if (!employee || isInactive(employee.status) || !hasRole(employee.role as Role, "admin")) return null;
  const [company] = await db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, k.companyId));
  if (!company) return null;
  if (!k.lastUsedAt || Date.now() - k.lastUsedAt.getTime() > 60_000) await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, k.id));
  return { key: k, employee, company, access: await accessOf(employee) };
}
