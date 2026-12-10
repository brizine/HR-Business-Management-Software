import { and, asc, desc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  COMPANY_DEFAULTS, DEFAULT_BILLING_SETTINGS, DISPATCH_ROUTING, NEW_CUSTOMER_DELIVERY, NO_DAY_PLAN, autoSendSettingsSchema, bundleDiscountSchema, customerName,
  defaultSetting, describeDefault, dispatchSettingsSchema, estimateDepositSettingsSchema, estimateReminderSettingsSchema, hasRole, isAutopayPreference,
  lateFeeSettingsSchema, locationPolicySchema, portalRequestOptionsSchema, roleInArea, sameValue, standardDefault, taxRateSchema, termsLabel, textingChoices,
  textingOptionsSchema, type CompanyDefaultValues, type DefaultKey, type DefaultSetting, type DispatchSettings, type LocationPolicy, type PayFrequency,
} from "@crewdesk/shared";
import { db } from "../db";
import { companies, customerPaymentMethods, customers, employees, invoices, payPeriodApprovers, properties, ptoPolicies, serviceTypes, settingsChanges } from "../db/schema";
import type { AuthUser } from "./auth";
import { HttpError, parse } from "./errors";
import { billingSettings } from "./invoices";
import { saveDispatchSettings, startsWith } from "./dispatch";
import { requestOptions } from "./portalRequests";

/**
 * Settings → Company Defaults on the server: every company-wide default read in one go, one saved or put back at a
 * time, the customers who have their own, and a record of each change (from this page or from wherever else a
 * setting is changed: the dispatch board, Payroll, Integrations, the Website page).
 */

type Values = CompanyDefaultValues;
type Source = "billing" | "dispatch" | "texting" | "portal" | "pay" | "time" | "timeOff";
const BILLING_KEYS = ["terms", "nextInvoiceNumber", "autoApplyCredits", "salesTax", "lateFees", "lateFeeAutoCharge", "autoSend", "newCustomerDelivery",
  "estimateDeposit", "startPackagesOnAccept", "estimateReminders", "bundleDiscount", "requireCardOnFile", "twoTechPercent"] as const;
const DISPATCH_KEYS = ["crewDay", "routeEnds", "driveTimes", "curbside", "learnDriveTimes"] as const;
const TEXTING_KEYS = ["serviceTextsNeedAgreement", "offersByText", "stopReply", "afterHoursReply", "missedCallText", "textsNotify", "portalCodes"] as const;
const SOURCE: Record<DefaultKey, Source> = {
  ...Object.fromEntries(BILLING_KEYS.map((k) => [k, "billing"])), ...Object.fromEntries(DISPATCH_KEYS.map((k) => [k, "dispatch"])),
  ...Object.fromEntries(TEXTING_KEYS.map((k) => [k, "texting"])), portalRequests: "portal", paySchedule: "pay", clockLocation: "time", timeOff: "timeOff",
} as Record<DefaultKey, Source>;
const ALL_KEYS = COMPANY_DEFAULTS.map((d) => d.key) as DefaultKey[];

/** Each setting's value as the page shows it (only the asked-for ones, reading only what they need). */
export async function readDefaults(companyId: string, keys: readonly DefaultKey[] = ALL_KEYS): Promise<Partial<Values>> {
  const need = new Set(keys.map((k) => SOURCE[k]));
  const out: Partial<Values> = {};
  const [co] = await db.select({
    dispatch: companies.dispatchSettings, texting: companies.textingOptions, notifyIds: companies.textingNotifyIds, payFrequency: companies.payFrequency,
    payAnchor: companies.payPeriodAnchor, paydayOffset: companies.paydayOffsetDays, clockIn: companies.clockInLocation, clockOut: companies.clockOutLocation,
  }).from(companies).where(eq(companies.id, companyId));
  if (!co) return out;
  if (need.has("billing")) {
    const b = await billingSettings(companyId);
    Object.assign(out, {
      terms: b.termsDays, nextInvoiceNumber: b.nextInvoiceNumber, autoApplyCredits: b.autoApplyCredits !== false,
      salesTax: { taxEnabled: !!b.taxEnabled, taxName: b.taxName || "Sales tax", defaultTaxRate: b.defaultTaxRate ?? 0 },
      lateFees: { ...DEFAULT_BILLING_SETTINGS.lateFees!, ...(b.lateFees ?? {}) }, lateFeeAutoCharge: !!b.lateFeeAutoCharge,
      autoSend: { ...DEFAULT_BILLING_SETTINGS.autoSend!, ...(b.autoSend ?? {}) }, newCustomerDelivery: b.newCustomerDelivery ?? "auto",
      estimateDeposit: { ...DEFAULT_BILLING_SETTINGS.estimateDeposit!, ...(b.estimateDeposit ?? {}) }, startPackagesOnAccept: !!b.startPackagesOnAccept,
      estimateReminders: { ...DEFAULT_BILLING_SETTINGS.estimateReminders!, ...(b.estimateReminders ?? {}) }, bundleDiscount: b.bundleDiscount ?? null,
      requireCardOnFile: !!b.requireCardOnFile, twoTechPercent: b.twoTechPercent ?? DEFAULT_BILLING_SETTINGS.twoTechPercent!,
    } satisfies Pick<Values, (typeof BILLING_KEYS)[number]>);
  }
  if (need.has("dispatch")) {
    // Read as saved (not through dispatchSettings, which may look the business address up on the map).
    const s = (co.dispatch ?? {}) as Partial<DispatchSettings>;
    const first = startsWith();
    Object.assign(out, {
      crewDay: { loadMinutes: s.day?.loadMinutes ?? NO_DAY_PLAN.loadMinutes, lunchMinutes: s.day?.lunchMinutes ?? NO_DAY_PLAN.lunchMinutes, lunchAt: s.day?.lunchAt ?? NO_DAY_PLAN.lunchAt },
      routeEnds: { startAddress: s.start?.address ?? null, endAddress: s.end?.address ?? null },
      driveTimes: { routing: DISPATCH_ROUTING.includes(s.routing as never) ? s.routing! : first.routing, roadUrl: s.roadUrl ?? null },
      curbside: s.curbside ?? first.curbside, learnDriveTimes: s.learn === true,
    } satisfies Pick<Values, (typeof DISPATCH_KEYS)[number]>);
  }
  if (need.has("texting")) {
    const t = textingChoices(co.texting);
    const ids = co.notifyIds ?? [];
    const people = ids.length ? await db.select({ id: employees.id, first: employees.firstName, last: employees.lastName }).from(employees).where(and(eq(employees.companyId, companyId), inArray(employees.id, ids))) : [];
    const names = ids.map((id) => people.find((p) => p.id === id)).filter(Boolean).map((p) => `${p!.first} ${p!.last}`.trim());
    Object.assign(out, {
      serviceTextsNeedAgreement: !!t.serviceTextsNeedAgreement, offersByText: { needAgreement: !!t.offersNeedAgreement, inPortal: !!t.offersInPortal },
      stopReply: t.stopReply, afterHoursReply: t.autoReply, missedCallText: t.missedCall, textsNotify: { employeeIds: [...ids], names }, portalCodes: !!t.portalCodes,
    } satisfies Pick<Values, (typeof TEXTING_KEYS)[number]>);
  }
  if (need.has("portal")) {
    const offered = await db.select({ name: serviceTypes.name }).from(serviceTypes)
      .where(and(eq(serviceTypes.companyId, companyId), eq(serviceTypes.portalRequest, true), eq(serviceTypes.active, true), eq(serviceTypes.kind, "service")))
      .orderBy(asc(serviceTypes.sortOrder), asc(serviceTypes.name));
    out.portalRequests = { ...(await requestOptions(companyId)), services: offered.map((s) => s.name) };
  }
  if (need.has("pay")) {
    const approvers = await db.select({ first: employees.firstName, last: employees.lastName }).from(payPeriodApprovers).innerJoin(employees, eq(employees.id, payPeriodApprovers.employeeId))
      .where(eq(payPeriodApprovers.companyId, companyId)).orderBy(asc(employees.firstName), asc(employees.lastName));
    out.paySchedule = { frequency: (co.payFrequency as PayFrequency | null) ?? null, anchorDate: co.payAnchor ?? null, paydayOffsetDays: co.paydayOffset ?? 0, approvers: approvers.map((a) => `${a.first} ${a.last}`.trim()) };
  }
  if (need.has("time")) out.clockLocation = { clockIn: co.clockIn as LocationPolicy, clockOut: co.clockOut as LocationPolicy };
  if (need.has("timeOff")) {
    const p = await db.select({ name: ptoPolicies.name }).from(ptoPolicies).where(eq(ptoPolicies.companyId, companyId)).orderBy(asc(ptoPolicies.name));
    out.timeOff = { policies: p.map((x) => x.name) };
  }
  return Object.fromEntries(keys.filter((k) => k in out).map((k) => [k, out[k]])) as Partial<Values>;
}

/* ── Who can see and change what ── */

export const canSeeDefault = (user: AuthUser, d: DefaultSetting) => hasRole(roleInArea(user.role, user.areas, d.area), "manager");
export const canEditDefault = (user: AuthUser, d: DefaultSetting) => !d.editedOn && hasRole(roleInArea(user.role, user.areas, d.area), d.role);

/* ── Saving one ── */

const minutes = (max: number) => z.coerce.number().int("Enter whole minutes").min(0, `Enter 0 to ${max} minutes`).max(max, `Enter 0 to ${max} minutes`);
/** What each setting accepts. Settings changed in their own place (the pay schedule, time off) aren't saved here. */
const SCHEMAS: Partial<Record<DefaultKey, z.ZodTypeAny>> = {
  terms: z.number().int().min(0, "Terms can't be below 0 days").max(120, "Terms can be at most 120 days"),
  nextInvoiceNumber: z.number().int().positive("Enter a number above 0").max(99_999_999),
  autoApplyCredits: z.boolean(),
  salesTax: z.object({ taxEnabled: z.boolean(), taxName: z.string().trim().min(1, "Name the tax").max(40), defaultTaxRate: taxRateSchema }),
  lateFees: lateFeeSettingsSchema.refine((l) => !l.enabled || l.rules.length > 0, "Add at least one late fee step, or turn late fees off"),
  lateFeeAutoCharge: z.boolean(),
  autoSend: autoSendSettingsSchema,
  newCustomerDelivery: z.enum(NEW_CUSTOMER_DELIVERY),
  estimateDeposit: estimateDepositSettingsSchema,
  startPackagesOnAccept: z.boolean(),
  estimateReminders: estimateReminderSettingsSchema,
  bundleDiscount: bundleDiscountSchema.nullable(),
  requireCardOnFile: z.boolean(),
  twoTechPercent: z.number().int().min(20, "Two techs take at least 20% of one tech's time").max(100, "Two techs take at most 100% of one tech's time"),
  crewDay: z.object({ loadMinutes: minutes(180), lunchMinutes: minutes(120), lunchAt: dispatchSettingsSchema.shape.lunchAt.unwrap() }),
  routeEnds: dispatchSettingsSchema.pick({ startAddress: true, endAddress: true }).required(),
  driveTimes: z.object({ routing: z.enum(DISPATCH_ROUTING), roadUrl: dispatchSettingsSchema.shape.roadUrl.unwrap() }),
  curbside: z.boolean(),
  learnDriveTimes: z.boolean(),
  serviceTextsNeedAgreement: z.boolean(),
  offersByText: z.object({ needAgreement: z.boolean(), inPortal: z.boolean() }),
  stopReply: textingOptionsSchema.shape.stopReply.unwrap(),
  afterHoursReply: textingOptionsSchema.shape.autoReply,
  missedCallText: textingOptionsSchema.shape.missedCall,
  textsNotify: z.object({ employeeIds: z.array(z.string().uuid()).max(200) }).passthrough(),
  portalCodes: z.boolean(),
  portalRequests: portalRequestOptionsSchema.passthrough(),
  clockLocation: locationPolicySchema,
};

async function saveBilling(companyId: string, patch: Record<string, unknown>) {
  const current = await billingSettings(companyId);
  await db.update(companies).set({ billing: { ...current, ...patch } }).where(eq(companies.id, companyId));
}
async function saveTexting(companyId: string, patch: Record<string, unknown>) {
  await db.update(companies).set({ textingOptions: sql`coalesce(${companies.textingOptions}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb` }).where(eq(companies.id, companyId));
}

/** Writes one setting through the same rules as its own screen. */
async function writeDefault(companyId: string, key: DefaultKey, raw: unknown) {
  const schema = SCHEMAS[key];
  if (!schema) throw new HttpError(400, `${defaultSetting(key)?.label ?? "That setting"} is changed on its own page`);
  const v = parse(schema, raw) as never;
  switch (key) {
    case "terms": return saveBilling(companyId, { termsDays: v });
    case "nextInvoiceNumber": {
      const [{ max }] = await db.select({ max: sql<number | null>`max(${invoices.number})` }).from(invoices).where(eq(invoices.companyId, companyId));
      if (max != null && (v as number) <= max) throw new HttpError(400, `Invoice ${max} has already been used; the next number must be higher`);
      return saveBilling(companyId, { nextInvoiceNumber: v });
    }
    case "autoApplyCredits": return saveBilling(companyId, { autoApplyCredits: v });
    case "salesTax": return saveBilling(companyId, v);
    case "lateFees": case "autoSend": case "estimateDeposit": case "estimateReminders": case "startPackagesOnAccept": case "bundleDiscount":
    case "requireCardOnFile": case "twoTechPercent": case "lateFeeAutoCharge": case "newCustomerDelivery":
      return saveBilling(companyId, { [key]: v });
    case "crewDay": return saveDispatchSettings(companyId, v as Values["crewDay"]);
    case "routeEnds": return saveDispatchSettings(companyId, v as Values["routeEnds"]);
    case "driveTimes": { const d = v as Values["driveTimes"]; return saveDispatchSettings(companyId, { routing: d.routing, roadUrl: d.roadUrl }); }
    case "curbside": return saveDispatchSettings(companyId, { curbside: v });
    case "learnDriveTimes": return saveDispatchSettings(companyId, { learn: v });
    case "serviceTextsNeedAgreement": return saveTexting(companyId, { serviceTextsNeedAgreement: v });
    case "offersByText": { const o = v as Values["offersByText"]; return saveTexting(companyId, { offersNeedAgreement: o.needAgreement, offersInPortal: o.needAgreement && o.inPortal }); }
    case "stopReply": return saveTexting(companyId, { stopReply: v });
    case "afterHoursReply": return saveTexting(companyId, { autoReply: v });
    case "missedCallText": return saveTexting(companyId, { missedCall: v });
    case "portalCodes": return saveTexting(companyId, { portalCodes: v });
    case "textsNotify": {
      const ids = [...new Set((v as { employeeIds: string[] }).employeeIds)];
      const ok = ids.length ? await db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, companyId), inArray(employees.id, ids))) : [];
      await db.update(companies).set({ textingNotifyIds: ids.filter((id) => ok.some((o) => o.id === id)) }).where(eq(companies.id, companyId));
      return;
    }
    case "portalRequests": {
      const { showPrices, retreatDays, straightToWaitlist } = v as Values["portalRequests"];
      await db.update(companies).set({ portalRequestOptions: { showPrices, retreatDays, straightToWaitlist } }).where(eq(companies.id, companyId));
      return;
    }
    case "clockLocation": { const c = v as Values["clockLocation"]; await db.update(companies).set({ clockInLocation: c.clockIn, clockOutLocation: c.clockOut }).where(eq(companies.id, companyId)); return; }
  }
  throw new HttpError(400, "That setting can't be changed here");
}

/* ── The record of changes ── */

/** Records each setting whose value differs between the two readings. */
export async function logChanges(companyId: string, by: string | null, via: string, before: Partial<Values>, after: Partial<Values>) {
  const rows = (Object.keys(after) as DefaultKey[])
    .filter((k) => !defaultSetting(k)?.noHistory && k in before && !sameValue(before[k], after[k]))
    .map((k) => ({ companyId, key: k, before: before[k] ?? null, after: after[k] ?? null, changedById: by, via }));
  if (rows.length) await db.insert(settingsChanges).values(rows);
  return rows.length;
}

/**
 * Runs a save from anywhere that changes company defaults, and records what it changed. `keys` are the settings that
 * save can touch; nothing is recorded when nothing changed.
 */
export async function trackDefaults<T>(user: Pick<AuthUser, "companyId" | "sub">, via: string, keys: readonly DefaultKey[], save: () => Promise<T>): Promise<T> {
  const before = await readDefaults(user.companyId, keys);
  const out = await save();
  await logChanges(user.companyId, user.sub, via, before, await readDefaults(user.companyId, keys));
  return out;
}

/** Saves one setting from the Company Defaults page (or puts it back to Crewdesk's standard), and records it. */
export async function changeDefault(user: AuthUser, key: DefaultKey, value: unknown, via = "Company Defaults") {
  const d = defaultSetting(key);
  if (!d) throw new HttpError(404, "No such setting");
  if (!canEditDefault(user, d)) throw new HttpError(403, "You do not have permission to do that");
  await trackDefaults(user, via, [key], () => writeDefault(user.companyId, key, value));
  return (await readDefaults(user.companyId, [key]))[key];
}

export async function putBackDefault(user: AuthUser, key: DefaultKey) {
  const current = (await readDefaults(user.companyId, [key]))[key];
  const std = current === undefined ? null : standardDefault(key, current as never);
  if (!std) throw new HttpError(400, "That setting has no standard to put back");
  return changeDefault(user, key, std.value, "Put back");
}

export type ChangeRow = { id: string; key: DefaultKey; label: string; before: string; after: string; by: string | null; via: string; at: string };
/** The latest changes, newest first (one setting's, or every one this person can see). */
export async function changeHistory(user: AuthUser, o: { key?: DefaultKey; limit?: number } = {}): Promise<ChangeRow[]> {
  const visible = COMPANY_DEFAULTS.filter((d) => canSeeDefault(user, d)).map((d) => d.key as string);
  if (!visible.length || (o.key && !visible.includes(o.key))) return [];
  const rows = await db.select({ row: settingsChanges, first: employees.firstName, last: employees.lastName }).from(settingsChanges)
    .leftJoin(employees, eq(employees.id, settingsChanges.changedById))
    .where(and(eq(settingsChanges.companyId, user.companyId), o.key ? eq(settingsChanges.key, o.key) : inArray(settingsChanges.key, visible)))
    .orderBy(desc(settingsChanges.at)).limit(Math.min(o.limit ?? 100, 500));
  const words = (k: DefaultKey, v: unknown) => { try { return v == null && k !== "bundleDiscount" ? "—" : describeDefault(k, v as never); } catch { return "—"; } };
  return rows.map(({ row, first, last }) => ({
    id: row.id, key: row.key as DefaultKey, label: defaultSetting(row.key)?.label ?? row.key, before: words(row.key as DefaultKey, row.before), after: words(row.key as DefaultKey, row.after),
    by: first || last ? `${first ?? ""} ${last ?? ""}`.trim() : null, via: row.via, at: row.at.toISOString(),
  }));
}

/* ── Customers who have their own ── */

export type ExceptionRow = { id: string; kind: "customer" | "property"; name: string; detail: string };
type Exceptions = { words: (n: number, values: Partial<Values>) => string; rows: (companyId: string) => Promise<ExceptionRow[]> };
const notCancelled = ne(customers.status, "cancelled");
const LIST_MAX = 500;
const person = (c: { id: string; kind: string | null; firstName: string | null; lastName: string | null; companyName: string | null }) => customerName(c);
const custCols = { id: customers.id, kind: customers.kind, firstName: customers.firstName, lastName: customers.lastName, companyName: customers.companyName };

/** Settings that customers (or properties) can have their own of: how many do, and who. */
const EXCEPTIONS: Partial<Record<DefaultKey, Exceptions>> = {
  terms: {
    words: (n) => `${n} customer${n === 1 ? " has" : "s have"} their own terms`,
    rows: async (companyId) => (await db.select({ ...custCols, termsDays: customers.termsDays }).from(customers)
      .where(and(eq(customers.companyId, companyId), notCancelled, isNotNull(customers.termsDays))).orderBy(asc(customers.lastName), asc(customers.firstName)))
      .map((c) => ({ id: c.id, kind: "customer" as const, name: person(c), detail: termsLabel(c.termsDays ?? 0) })),
  },
  lateFees: {
    words: (n) => `${n} customer${n === 1 ? " has" : "s have"} their own late fees (or none)`,
    rows: async (companyId) => (await db.select({ ...custCols, mode: customers.lateFeeMode }).from(customers)
      .where(and(eq(customers.companyId, companyId), notCancelled, ne(customers.lateFeeMode, "default"))).orderBy(asc(customers.lastName), asc(customers.firstName)))
      .map((c) => ({ id: c.id, kind: "customer" as const, name: person(c), detail: c.mode === "none" ? "No late fees" : "Their own steps" })),
  },
  autoSend: {
    words: (n) => `${n} customer${n === 1 ? " has" : "s have"} their own schedule (or none)`,
    rows: async (companyId) => (await db.select({ ...custCols, mode: customers.autoSendMode }).from(customers)
      .where(and(eq(customers.companyId, companyId), notCancelled, ne(customers.autoSendMode, "default"))).orderBy(asc(customers.lastName), asc(customers.firstName)))
      .map((c) => ({ id: c.id, kind: "customer" as const, name: person(c), detail: c.mode === "off" ? "Not sent automatically" : "Their own schedule" })),
  },
  salesTax: {
    words: (n) => `${n} customer${n === 1 ? " is" : "s are"} tax-exempt or ha${n === 1 ? "s" : "ve"} their own rate`,
    rows: async (companyId) => (await db.select({ ...custCols, exempt: customers.taxExempt, rate: customers.taxRate }).from(customers)
      .where(and(eq(customers.companyId, companyId), notCancelled, or(eq(customers.taxExempt, true), isNotNull(customers.taxRate)))).orderBy(asc(customers.lastName), asc(customers.firstName)))
      .map((c) => ({ id: c.id, kind: "customer" as const, name: person(c), detail: c.exempt ? "Tax-exempt" : `${c.rate}%` })),
  },
  requireCardOnFile: {
    words: (n) => `${n} customer${n === 1 ? " or property is" : "s and properties are"} excused`,
    rows: async (companyId) => {
      const cs = await db.select({ ...custCols, why: customers.cardExemptReason }).from(customers)
        .where(and(eq(customers.companyId, companyId), notCancelled, isNotNull(customers.cardExemptAt))).orderBy(asc(customers.lastName));
      const ps = await db.select({ id: properties.id, name: properties.name, street: properties.street, why: properties.cardExemptReason }).from(properties)
        .where(and(eq(properties.companyId, companyId), isNotNull(properties.cardExemptAt))).orderBy(asc(properties.street));
      return [
        ...cs.map((c) => ({ id: c.id, kind: "customer" as const, name: person(c), detail: c.why ?? "Excused" })),
        ...ps.map((p) => ({ id: p.id, kind: "property" as const, name: p.name || p.street, detail: p.why ?? "Excused" })),
      ];
    },
  },
  lateFeeAutoCharge: {
    words: (n) => `${n} customer${n === 1 ? " is" : "s are"} on autopay with a card or bank account on file`,
    rows: async (companyId) => {
      const rows = await db.selectDistinct({ ...custCols, pref: customers.preferredPayment }).from(customers)
        .innerJoin(customerPaymentMethods, eq(customerPaymentMethods.customerId, customers.id))
        .where(and(eq(customers.companyId, companyId), notCancelled)).orderBy(asc(customers.lastName), asc(customers.firstName));
      return rows.filter((c) => isAutopayPreference(c.pref))
        .map((c) => ({ id: c.id, kind: "customer" as const, name: person(c), detail: c.pref === "autopay_ach" ? "Autopay (bank account)" : "Autopay" }));
    },
  },
  serviceTextsNeedAgreement: {
    words: (n) => `${n} customer${n === 1 ? " has" : "s have"} agreed to texts about their service`,
    rows: async (companyId) => (await db.select({ ...custCols, at: customers.textServiceAt }).from(customers)
      .where(and(eq(customers.companyId, companyId), notCancelled, isNotNull(customers.textServiceAt))).orderBy(asc(customers.lastName), asc(customers.firstName)))
      .map((c) => ({ id: c.id, kind: "customer" as const, name: person(c), detail: `Agreed ${c.at!.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` })),
  },
  offersByText: {
    words: (n) => `${n} customer${n === 1 ? " has" : "s have"} agreed to offers by text`,
    rows: async (companyId) => (await db.select({ ...custCols, at: customers.textOffersAt }).from(customers)
      .where(and(eq(customers.companyId, companyId), notCancelled, isNotNull(customers.textOffersAt))).orderBy(asc(customers.lastName), asc(customers.firstName)))
      .map((c) => ({ id: c.id, kind: "customer" as const, name: person(c), detail: `Agreed ${c.at!.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` })),
  },
};

/** How many customers have their own, for each setting that has them (counted, not listed). */
export async function exceptionCounts(companyId: string, keys: readonly DefaultKey[]): Promise<Partial<Record<DefaultKey, { count: number; words: string }>>> {
  const out: Partial<Record<DefaultKey, { count: number; words: string }>> = {};
  for (const k of keys) {
    const e = EXCEPTIONS[k];
    if (!e) continue;
    const n = (await e.rows(companyId)).length;
    if (n) out[k] = { count: n, words: e.words(n, {}) };
  }
  return out;
}
export async function exceptionList(user: AuthUser, key: DefaultKey) {
  const d = defaultSetting(key);
  const e = EXCEPTIONS[key];
  if (!d || !e || !canSeeDefault(user, d)) throw new HttpError(404, "No list for that setting");
  const rows = await e.rows(user.companyId);
  return { label: d.label, words: rows.length ? e.words(rows.length, {}) : "None", rows: rows.slice(0, LIST_MAX), more: rows.length > LIST_MAX };
}

/** Facts the page needs beside the values (a saved traffic key, the business address). */
export async function defaultsExtras(companyId: string) {
  const [co] = await db.select({ key: companies.trafficKey, s: companies.dispatchSettings, line1: companies.addressLine1, city: companies.city, state: companies.state, zip: companies.zip })
    .from(companies).where(eq(companies.id, companyId));
  const s = (co?.s ?? {}) as Partial<DispatchSettings>;
  const address = [co?.line1, co?.city, [co?.state, co?.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return { trafficKeySaved: !!co?.key, trafficProvider: s.traffic?.provider ?? "here", businessAddress: address || null };
}
