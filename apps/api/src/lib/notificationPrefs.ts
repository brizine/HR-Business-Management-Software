import { and, eq, inArray } from "drizzle-orm";
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_KIND_KEYS,
  categoryOfKind,
  defaultPreference,
  type DeliveryMode,
  type NotificationCategory,
  type NotificationKind,
  type NotificationKindPreference,
  type NotificationPreference,
} from "@crewdesk/shared";
import { db } from "../db";
import { notificationPreferences, roleNotificationPreferences } from "../db/schema";

/**
 * Which setting a notification follows for a person, in order: their own for that notification, their own for its
 * category, their role's for that notification, their role's for the category, then Crewdesk's standard.
 */
export type Pref = { app: boolean; email: DeliveryMode; sms: DeliveryMode };
export type PrefSource = "own" | "own-category" | "role" | "role-category" | "standard";
export type Rows = Map<string, Pref>;

const pick = (r: { app: boolean; email: string; sms: string }): Pref => ({ app: r.app, email: r.email as DeliveryMode, sms: r.sms as DeliveryMode });

export function resolvePref(kind: NotificationKind | null, category: NotificationCategory, own: Rows | undefined, role: Rows | undefined): Pref & { source: PrefSource } {
  const found =
    (kind && own?.get(kind) && { ...own.get(kind)!, source: "own" as const }) ||
    (own?.get(category) && { ...own.get(category)!, source: "own-category" as const }) ||
    (kind && role?.get(kind) && { ...role.get(kind)!, source: "role" as const }) ||
    (role?.get(category) && { ...role.get(category)!, source: "role-category" as const });
  if (found) return found;
  const d = defaultPreference(category);
  return { app: d.app, email: d.email, sms: d.sms, source: "standard" };
}

/** The saved settings of these people and of their roles, for these keys (categories and notification keys); all keys when left out. */
export async function loadPrefs(companyId: string, people: { id: string; role: string }[], keys?: string[]) {
  const ids = people.map((p) => p.id);
  const roles = [...new Set(people.map((p) => p.role))];
  const [mine, theirs] = await Promise.all([
    ids.length ? db.select().from(notificationPreferences).where(and(inArray(notificationPreferences.employeeId, ids), ...(keys ? [inArray(notificationPreferences.category, keys)] : []))) : [],
    roles.length ? db.select().from(roleNotificationPreferences).where(and(eq(roleNotificationPreferences.companyId, companyId), inArray(roleNotificationPreferences.role, roles), ...(keys ? [inArray(roleNotificationPreferences.key, keys)] : []))) : [],
  ]);
  const own = new Map<string, Rows>();
  for (const r of mine) (own.get(r.employeeId) ?? own.set(r.employeeId, new Map()).get(r.employeeId)!).set(r.category, pick(r));
  const role = new Map<string, Rows>();
  for (const r of theirs) (role.get(r.role) ?? role.set(r.role, new Map()).get(r.role)!).set(r.key, pick(r));
  return { own, role };
}

/**
 * A settings page's rows: each category and each notification, with where its value comes from. `here` is what the
 * page sets (a person's own rows, or a role's); `role` is the person's role's rows, left out on a role's page.
 * Gives the same answers as resolvePref.
 */
export function settingsView(here: Rows, role?: Rows) {
  const preferences = NOTIFICATION_CATEGORIES.map((category): NotificationPreference => {
    const mine = here.get(category), theirs = role?.get(category);
    const p = mine ?? theirs ?? defaultPreference(category);
    return { category, app: p.app, email: p.email, sms: p.sms, source: mine ? "here" : theirs ? "role" : "standard" };
  });
  const kinds = NOTIFICATION_KIND_KEYS.map((kind): NotificationKindPreference => {
    const category = categoryOfKind(kind);
    const mine = here.get(kind);
    // A person's own setting for the whole category comes before anything their role sets.
    const theirs = here.get(category) ? undefined : role?.get(kind);
    const p = mine ?? theirs ?? preferences.find((c) => c.category === category)!;
    return { kind, app: p.app, email: p.email, sms: p.sms, source: mine ? "here" : theirs ? "role" : "category" };
  });
  return { preferences, kinds };
}

export const rowsOf = (rows: { key: string; app: boolean; email: string; sms: string }[]): Rows => new Map(rows.map((r) => [r.key, pick(r)]));
