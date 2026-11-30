/**
 * The KPI Cockpit: each number worked out from the company's own records. Estimates (time to close,
 * close ratio, lead response), invoices and payments (time to get paid, client values, revenue by
 * service, month revenue), work orders (labor efficiency, what's scheduled, average sizes, recurring
 * against one-time), recurring packages (attrition), the time clock (effective rate), dispatch capacity
 * (booked out) and the business address (service area). Sample customers never count.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { milesBetween, type KpiCockpit } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { employees, estimates, invoiceLines, invoicePayments, invoices, prepayments, properties, propertyPackages, timeEntries, visits } from "../src/db/schema";
import { setDispatchLocator } from "../src/lib/dispatch";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@kpi.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let companyId = "", today = "";
const SHOP = { lat: 35.2226, lng: -97.4395 };
const RAE_AT = { lat: 35.3226, lng: -97.4395 };
const PAT_AT = { lat: 35.4226, lng: -97.4395 };
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body };
}
const visit = async (customer: string, property: string, date: string, o: { cents?: number; hours?: number; billing?: string } = {}) => (await call("POST", "/visits", "owner", {
  title: "Work", customerId: ID[customer], propertyId: ID[property], date, billing: o.billing ?? "invoice",
  lines: [{ description: "Service", quantity: 1, unitPriceCents: o.cents ?? 10000, budgetedHours: o.hours ?? 1 }],
})).body.id as string;
const kpi = async () => (await call("GET", "/kpi", "owner")).body as KpiCockpit;

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setDispatchLocator(async () => SHOP);
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "KPI Co", firstName: "Kim", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token; companyId = signup.company.id; ID.owner = signup.user?.id ?? signup.employee?.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "KPI Co", addressLine1: "1601 Deskin Dr", city: "Norman", state: "OK", zip: "73069", timezone: "America/Chicago" });
  for (const [who, first, role] of [["tess", "Tess", "employee"], ["ozzie", "Ozzie", "manager"]] as const) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: first, lastName: "Staff", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  // Tess takes 6 hours a day, 25 a week at most; Ozzie works in the office (not counted toward capacity).
  await db.update(employees).set({ dailyCapacityHours: 6, weeklyCapacityHours: 25 }).where(eq(employees.id, ID.tess));
  await db.update(employees).set({ capacityExcluded: true }).where(eq(employees.id, ID.ozzie));
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;

  ID.rae = (await call("POST", "/customers", "owner", { firstName: "Rae", lastName: "Recurring", email: email("rae") })).body.id;
  ID.pat = (await call("POST", "/customers", "owner", { firstName: "Pat", lastName: "Project", email: email("pat") })).body.id;
  ID.raeProp = (await call("POST", "/properties", "owner", { street: "1 Elm St", city: "Norman", zip: "73069", billToCustomerId: ID.rae })).body.id;
  ID.patProp = (await call("POST", "/properties", "owner", { street: "2 Oak St", city: "Norman", zip: "73069", billToCustomerId: ID.pat })).body.id;
  await db.update(properties).set(RAE_AT).where(eq(properties.id, ID.raeProp));
  await db.update(properties).set(PAT_AT).where(eq(properties.id, ID.patProp));
  // Demo customers, which never count.
  await call("POST", "/crm/sample-customers", "owner", {});
  ID.jane = (await call("GET", "/customers?q=jane", "owner")).body.rows[0].id;
  ID.janeProp = (await call("GET", `/customers/${ID.jane}`, "owner")).body.properties[0].id;
});

afterAll(async () => { await app.close(); await flushNotifications(); await pool.end(); });

describe("KPI Cockpit", () => {
  it("estimates: time to close, close ratio and lead response time", async () => {
    const est = async (customer: string, set: Partial<typeof estimates.$inferInsert>) => {
      const id = (await call("POST", "/estimates", "owner", { customerId: ID[customer], lines: [{ description: "Work", quantity: 1, unitPriceCents: 10000 }] })).body.id as string;
      await db.update(estimates).set(set).where(eq(estimates.id, id));
    };
    // Asked for 6 days ago, sent 4 days ago, accepted a day ago: 3 days to close, 2 to respond.
    await est("pat", { status: "accepted", requestedAt: ago(6), sentAt: ago(4), respondedAt: ago(1) });
    // No request date: from when it was started (3 days ago) to sent (2 days ago). Still waiting.
    await est("rae", { status: "sent", createdAt: ago(3), sentAt: ago(2) });
    await est("rae", { status: "draft" });
    await est("jane", { status: "sent", sentAt: ago(1) });
    const k = await kpi();
    expect(k.months).toHaveLength(12);
    expect(k.months.at(-1)).toBe(today.slice(0, 7));
    expect(k.timeToClose.last30).toBe(3);
    expect(k.closeRatio.last30).toBe(50);
    expect(k.leadResponse.last30).toBe(1.5);
    expect(k.timeToClose.months.filter((x) => x != null)).toEqual([3]);
  });

  it("invoices and payments: time to get paid, client values, revenue by service, month revenue", async () => {
    const inv = async (customer: string, sentOn: string, lines: { name?: string; cents: number; lateFee?: boolean }[], pays: { cents: number; on: string; method?: string }[]) => {
      const total = lines.reduce((t, l) => t + l.cents, 0);
      const [i] = await db.insert(invoices).values({ companyId, customerId: ID[customer], status: "paid", issueDate: sentOn, dueDate: sentOn, sentOn, subtotalCents: total, totalCents: total, paidCents: total }).returning();
      for (const [n, l] of lines.entries()) {
        const svc = l.name ? (await call("POST", "/service-types", "owner", { name: l.name, pricing: "flat", priceCents: l.cents, incomeAccountCode: "4000" })).body.id : null;
        await db.insert(invoiceLines).values({ invoiceId: i.id, serviceTypeId: svc, description: l.name ?? "Late fee", unitPriceCents: l.cents, amountCents: l.cents, isLateFee: !!l.lateFee, sortOrder: n });
      }
      for (const p of pays) await db.insert(invoicePayments).values({ companyId, invoiceId: i.id, customerId: ID[customer], amountCents: p.cents, method: p.method ?? "check", receivedOn: p.on });
      return i.id;
    };
    await inv("pat", plus(today, -10), [{ name: "Aeration", cents: 20000 }], [{ cents: 20000, on: plus(today, -2) }]); // 8 days
    await inv("rae", plus(today, -5), [{ name: "Fertilizer", cents: 10000 }, { cents: 500, lateFee: true }], [{ cents: 10500, on: today, method: "card" }]); // 5 days
    // Paid from a prepayment: not counted for time to get paid, nor as money in (the prepayment was).
    await inv("rae", plus(today, -40), [{ name: "Grub control", cents: 3000 }], [{ cents: 3000, on: plus(today, -1), method: "prepaid" }]);
    await db.insert(prepayments).values({ companyId, number: 1, customerId: ID.rae, description: "Season", coversCents: 5000, amountCents: 5000, status: "open", method: "cash", receivedOn: today });
    // A demo customer's payment never counts.
    await inv("jane", plus(today, -3), [{ cents: 99900 }], [{ cents: 99900, on: today }]);
    // Rae has recurring packages: one running, one cancelled this month (attrition 1 of 2).
    const [pp] = await db.insert(propertyPackages).values({ companyId, propertyId: ID.raeProp, customerId: ID.rae, packageName: "Lawn program", startedOn: plus(today, -200) }).returning();
    ID.pp = pp.id;
    await db.insert(propertyPackages).values({ companyId, propertyId: ID.raeProp, customerId: ID.rae, packageName: "Tree program", startedOn: plus(today, -100), status: "cancelled", cancelledAt: new Date() });

    const k = await kpi();
    expect(k.timeToGetPaid.last30).toBe(6.5);
    expect(k.lifetimeValueRecurringCents).toBe(15500);
    expect(k.annualValueRecurringCents).toBe(15500);
    expect(k.annualValueProjectCents).toBe(20000);
    expect(k.revenueByService).toEqual([{ name: "Aeration", cents: 20000 }, { name: "Fertilizer", cents: 10000 }, { name: "Grub control", cents: 3000 }]);
    // 35,500 in all over the 12 months; this month has what came in this month.
    expect(k.monthRevenue.months.reduce((t: number, x) => t + (x ?? 0), 0)).toBe(35500);
    expect(k.monthRevenue.thisMonth).toBe(15500 + (plus(today, -2).startsWith(today.slice(0, 7)) ? 20000 : 0));
    expect(k.attrition.thisMonth).toBe(50);
  });

  it("work orders: labor efficiency, what's scheduled, average sizes and recurring against one-time", async () => {
    const now = Date.now();
    const done = async (id: string, set: Partial<typeof visits.$inferInsert>) => db.update(visits).set({ status: "completed", startedAt: new Date(now - 3 * 3600_000), completedAt: new Date(now - 3600_000), ...set }).where(eq(visits.id, id));
    // Budgeted 2 hours, done in 100 minutes; budgeted 1 hour, took 80 minutes: 180 budgeted over 180 on site.
    const one = await visit("pat", "patProp", today, { cents: 30000, hours: 2 });
    await done(one, { timedMinutes: 100 });
    const rec = await visit("rae", "raeProp", today, { cents: 6000, hours: 1 });
    await done(rec, { timedMinutes: 80, propertyPackageId: ID.pp });
    // Scheduled today but billed nowhere: its hours count, its money doesn't.
    await visit("pat", "patProp", today, { cents: 9999, hours: 1.5, billing: "none" });
    await visit("jane", "janeProp", today, { cents: 50000, hours: 9 });
    const tomorrow = plus(today, 1);
    await visit("pat", "patProp", tomorrow, { cents: 12000, hours: 2.5 });

    const k = await kpi();
    expect(k.laborEfficiency.last30).toBe(100);
    expect(k.potential.today).toEqual({ from: today, to: today, hours: 4.5, cents: 36000 });
    expect(k.potential.tomorrow).toEqual({ from: tomorrow, to: tomorrow, hours: 2.5, cents: 12000 });
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    expect(k.potential.thisWeek.from).toBe(plus(today, -weekday));
    expect(k.potential.thisWeek.to).toBe(plus(today, 6 - weekday));
    expect(k.averageProject.thisMonth).toBe(30000);
    expect(k.averageRecurring.thisMonth).toBe(6000);
    expect(k.recurringVsProject).toEqual({ recurringCents: 6000, projectCents: 30000 });
  });

  it("the time clock: collected per hour worked (office people left out)", async () => {
    const at = new Date(Date.now() - 5 * 3600_000);
    await db.insert(timeEntries).values({ companyId, employeeId: ID.tess, clockIn: at, clockOut: new Date(at.getTime() + 4 * 3600_000) });
    await db.insert(timeEntries).values({ companyId, employeeId: ID.ozzie, clockIn: at, clockOut: new Date(at.getTime() + 10 * 3600_000) });
    const k = await kpi();
    const i = k.effectiveRate.months.findIndex((x) => x != null);
    expect(k.effectiveRate.months.filter((x) => x != null)).toHaveLength(1);
    expect(k.effectiveRate.months[i]).toBe(Math.round(k.monthRevenue.months[i]! / 4));
  });

  it("capacity, booked out and the service area", async () => {
    // The owner (8 a day: 40 a week) and Tess (6 a day, capped at 25).
    let k = await kpi();
    expect(k.capacity).toEqual({ employees: 2, hoursPerEmployee: 32.5, weeklyHours: 65 });
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    const next = plus(today, 7 - weekday);
    expect(k.bookedOut.weeks.map((w) => [w.from, w.to])).toEqual([0, 1, 2, 3].map((i) => [plus(next, i * 7), plus(next, i * 7 + 6)]));
    expect(k.bookedOut.fullThrough).toBeNull();
    // More than a week's capacity booked next week: full through its Saturday.
    await visit("pat", "patProp", plus(next, 1), { hours: 70 });
    k = await kpi();
    expect(k.bookedOut.weeks[0].hours).toBe(70);
    expect(k.bookedOut.weeks[0].capacity).toBeLessThanOrEqual(65);
    expect(k.bookedOut.weeks[1].hours).toBe(0);
    expect(k.bookedOut.fullThrough).toBe(plus(next, 6));

    // The office's own Booked Out Until date.
    expect((await call("PUT", "/kpi/booked-out-until", "owner", { until: "2027-01-09" })).status).toBe(200);
    expect((await kpi()).bookedOut.until).toBe("2027-01-09");
    expect((await call("PUT", "/kpi/booked-out-until", "owner", { until: "next week" })).status).toBe(400);
    await call("PUT", "/kpi/booked-out-until", "owner", { until: "" });
    expect((await kpi()).bookedOut.until).toBeNull();

    // Miles from the business: the last 30 days' work orders on average, and the farthest property served.
    const rae = milesBetween(SHOP, RAE_AT), pat = milesBetween(SHOP, PAT_AT);
    expect(k.serviceArea.hasBusinessAddress).toBe(true);
    expect(k.serviceArea.averageMiles).toBeCloseTo((rae + pat) / 2, 2);
    expect(k.serviceArea.radiusMiles).toBeCloseTo(pat, 2);
  });

  it("is for the office: a tech can't see it", async () => {
    expect((await call("GET", "/kpi", "tess")).status).toBe(403);
    expect((await call("PUT", "/kpi/booked-out-until", "tess", { until: "2027-01-09" })).status).toBe(403);
    expect((await call("GET", "/kpi", "ozzie")).status).toBe(200);
  });
});
