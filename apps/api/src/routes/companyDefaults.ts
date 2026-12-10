import type { FastifyPluginAsync } from "fastify";
import { and, desc, eq, inArray } from "drizzle-orm";
import { COMPANY_DEFAULTS, DEFAULT_SECTIONS, defaultSetting, describeDefault, isStandardDefault, standardDefault, type DefaultKey } from "@crewdesk/shared";
import { db } from "../db";
import { employees, settingsChanges } from "../db/schema";
import type { AuthUser } from "../lib/auth";
import { authenticate } from "../lib/auth";
import { HttpError } from "../lib/errors";
import {
  canEditDefault, canSeeDefault, changeDefault, changeHistory, defaultsExtras, exceptionCounts, exceptionList, putBackDefault, readDefaults,
} from "../lib/companyDefaults";

/**
 * Settings → Company Defaults: every company-wide default this person can see, in a line each, with who last changed
 * it, how many customers have their own, and whether it's at Crewdesk's standard. One is saved (or put back) at a time.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  const keyOf = (raw: string): DefaultKey => {
    const d = defaultSetting(raw);
    if (!d) throw new HttpError(404, "No such setting");
    return d.key as DefaultKey;
  };

  /** One setting as the page shows it. */
  async function rows(user: AuthUser, keys: DefaultKey[]) {
    const values = await readDefaults(user.companyId, keys);
    const counts = await exceptionCounts(user.companyId, keys);
    const last = keys.length ? await db.selectDistinctOn([settingsChanges.key], { key: settingsChanges.key, at: settingsChanges.at, via: settingsChanges.via, first: employees.firstName, lastName: employees.lastName })
      .from(settingsChanges).leftJoin(employees, eq(employees.id, settingsChanges.changedById))
      .where(and(eq(settingsChanges.companyId, user.companyId), inArray(settingsChanges.key, keys))).orderBy(settingsChanges.key, desc(settingsChanges.at)) : [];
    return keys.map((key) => {
      const d = defaultSetting(key)!;
      const value = values[key];
      const std = value === undefined ? null : standardDefault(key, value as never);
      const l = last.find((x) => x.key === key);
      return {
        key, value: value ?? null, summary: value === undefined ? "" : describeDefault(key, value as never),
        standard: value === undefined ? null : isStandardDefault(key, value as never), standardWords: std ? describeDefault(key, std.value as never) : null,
        canEdit: canEditDefault(user, d), exceptions: counts[key] ?? null,
        lastChange: l ? { at: l.at.toISOString(), via: l.via, by: l.first || l.lastName ? `${l.first ?? ""} ${l.lastName ?? ""}`.trim() : null } : null,
      };
    });
  }

  app.get("/", async (req) => {
    const visible = COMPANY_DEFAULTS.filter((d) => canSeeDefault(req.user, d));
    const keys = visible.map((d) => d.key as DefaultKey);
    return {
      sections: DEFAULT_SECTIONS.filter((s) => visible.some((d) => d.section === s.key)).map((s) => s.key),
      settings: await rows(req.user, keys),
      extras: await defaultsExtras(req.user.companyId),
    };
  });

  app.put<{ Params: { key: string } }>("/:key", async (req) => {
    const key = keyOf(req.params.key);
    await changeDefault(req.user, key, (req.body as { value?: unknown } | null)?.value);
    return (await rows(req.user, [key]))[0];
  });

  app.post<{ Params: { key: string } }>("/:key/put-back", async (req) => {
    const key = keyOf(req.params.key);
    await putBackDefault(req.user, key);
    return (await rows(req.user, [key]))[0];
  });

  /** Who changed what, newest first: every setting this person can see, or one. */
  app.get<{ Querystring: { key?: string; limit?: string } }>("/history", async (req) => ({
    changes: await changeHistory(req.user, { key: req.query.key ? keyOf(req.query.key) : undefined, limit: Number(req.query.limit) || 100 }),
  }));

  /** The customers (and properties) that have their own instead of this setting. */
  app.get<{ Params: { key: string } }>("/:key/exceptions", async (req) => exceptionList(req.user, keyOf(req.params.key)));

  /** One setting again (after it was changed in its own place, e.g. the pay schedule). */
  app.get<{ Params: { key: string } }>("/:key", async (req) => {
    const key = keyOf(req.params.key);
    if (!canSeeDefault(req.user, defaultSetting(key)!)) throw new HttpError(403, "You do not have permission to do that");
    return (await rows(req.user, [key]))[0];
  });
};

export default routes;
