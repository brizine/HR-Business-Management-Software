import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { PACKAGE_RENEW_WARNING_DAYS, daysToRenewal } from "@crewdesk/shared";
import { db } from "../db";
import { companies, notificationLog, packages, propertyPackages } from "../db/schema";
import { notify, staffWithRole } from "./notify";
import { companyToday } from "./payRates";
import { localParts } from "./tz";

/**
 * Package renewal: 30 days before a package's renewal date the office is told (and My Day and the Packages list
 * flag it). Renewing it (routes/packages.ts) moves its rounds to next season's dates, renews everyone on Auto renew at
 * the same prices and rounds, and lists the Call to renew ones to call.
 */

/** How many properties on each package are running or paused (this season's), and how many are waiting on a call. */
export async function renewalCounts(companyId: string, packageIds?: string[]) {
  if (packageIds && !packageIds.length) return new Map<string, { current: number; toCall: number }>();
  const rows = await db.select({
    packageId: propertyPackages.packageId,
    current: sql<number>`count(*) filter (where ${propertyPackages.status} in ('active', 'paused'))::int`,
    toCall: sql<number>`count(*) filter (where ${propertyPackages.callToRenew})::int`,
  }).from(propertyPackages)
    .where(and(eq(propertyPackages.companyId, companyId), isNotNull(propertyPackages.packageId), ...(packageIds ? [inArray(propertyPackages.packageId, packageIds)] : [])))
    .groupBy(propertyPackages.packageId);
  return new Map(rows.map((r) => [r.packageId!, { current: r.current, toCall: r.toCall }]));
}

/**
 * Active packages due for renewal (renewal date within 30 days, or past) and any package with properties waiting on a
 * call to renew: for My Day.
 */
export async function packagesToRenew(companyId: string) {
  const today = await companyToday(companyId);
  const rows = await db.select({ id: packages.id, name: packages.name, renewalDate: packages.renewalDate, active: packages.active }).from(packages)
    .where(eq(packages.companyId, companyId)).orderBy(asc(packages.renewalDate), asc(packages.name));
  const counts = await renewalCounts(companyId, rows.map((p) => p.id));
  return rows.map((p) => {
    const days = daysToRenewal(p.renewalDate, today);
    const c = counts.get(p.id) ?? { current: 0, toCall: 0 };
    return { id: p.id, name: p.name, renewalDate: p.renewalDate, daysLeft: days, due: p.active && days != null && days <= PACKAGE_RENEW_WARNING_DAYS, properties: c.current, toCall: c.toCall };
  }).filter((p) => p.due || p.toCall > 0);
}

/**
 * The warning: once when an active package comes within 30 days of its renewal date, and once more if the date
 * passes before it's renewed. To the admins who keep the packages (Customers & billing). After the morning hour in the
 * company's time zone; each once per renewal date (renewing moves the date on, which re-arms it).
 */
export async function packageRenewalReminders(now: Date, reminderHour: number) {
  let sent = 0;
  const rows = await db.select({ p: packages, tz: companies.timezone }).from(packages).innerJoin(companies, eq(companies.id, packages.companyId))
    .where(and(eq(packages.active, true), isNotNull(packages.renewalDate)));
  const admins = new Map<string, string[]>();
  for (const { p, tz } of rows) {
    const local = localParts(now, tz);
    if (local.minutes < reminderHour * 60) continue;
    const days = daysToRenewal(p.renewalDate, local.date)!;
    if (days > PACKAGE_RENEW_WARNING_DAYS) continue;
    const stage = days < 0 ? "passed" : "soon";
    const [logged] = await db.insert(notificationLog).values({ key: `pkgrenew:${p.id}:${p.renewalDate}:${stage}`, companyId: p.companyId }).onConflictDoNothing().returning();
    if (!logged) continue;
    if (!admins.has(p.companyId)) admins.set(p.companyId, await staffWithRole(p.companyId, "admin", "customers"));
    const n = (await renewalCounts(p.companyId, [p.id])).get(p.id)?.current ?? 0;
    const [y, m, d] = p.renewalDate!.split("-");
    const when = `${m}/${d}/${y}`;
    const on = `${n} propert${n === 1 ? "y is" : "ies are"} on it`;
    notify(p.companyId, admins.get(p.companyId)!, {
      kind: "packages.renewal",
      title: days < 0 ? `Renew ${p.name}: its renewal date has passed` : `Renew ${p.name}: ${days === 0 ? "renews today" : `renews in ${days} day${days === 1 ? "" : "s"}`}`,
      body: `${p.name}'s renewal date is ${when} and ${on}. Renew it to set next season's dates: everyone on Auto renew is renewed at the same prices, and you get a list of the Call to renew ones.`,
      link: { screen: "packages", id: p.id },
    });
    sent++;
  }
  return sent;
}
