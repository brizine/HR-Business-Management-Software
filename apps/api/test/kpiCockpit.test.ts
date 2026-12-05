/**
 * The KPI Cockpit: each number worked out from the company's own records. Estimates (time to close,
 * close ratio, lead response), invoices and payments (time to get paid, client values, revenue by
 * service, month revenue), work orders (labor efficiency, what's scheduled, average sizes, recurring
 * against one-time), recurring packages (attrition), the time clock (effective rate), dispatch capacity
 * (booked out) and the business address (service area). Sample customers never count.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { milesBetween, yearEarlier, type KpiCockpit, type KpiDetail } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { crmTags, customers, employees, estimates, invoiceLines, invoicePayments, invoices, prepayments, properties, propertyPackages, serviceTypes, timeEntries, visitAssignees, visits } from "../src/db/schema";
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
const kpi = async (qs = "") => (await call("GET", `/kpi${qs ? `?${qs}` : ""}`, "owner")).body as KpiCockpit;
const detail = async (qs: string) => (await call("GET", `/kpi/detail?${qs}`, "owner")).body as KpiDetail;
const sumOf = (xs: (number | null)[]) => xs.reduce((t: number, x) => t + (x ?? 0), 0);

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
    expect(k.timeToClose.value).toBe(3);
    expect(k.closeRatio.value).toBe(50);
    expect(k.leadResponse.value).toBe(1.5);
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
    expect(k.timeToGetPaid.value).toBe(6.5);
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
    ID.one = one;
    await done(one, { timedMinutes: 100 });
    const rec = await visit("rae", "raeProp", today, { cents: 6000, hours: 1 });
    await done(rec, { timedMinutes: 80, propertyPackageId: ID.pp });
    // Scheduled today but billed nowhere: its hours count, its money doesn't.
    await visit("pat", "patProp", today, { cents: 9999, hours: 1.5, billing: "none" });
    await visit("jane", "janeProp", today, { cents: 50000, hours: 9 });
    const tomorrow = plus(today, 1);
    await visit("pat", "patProp", tomorrow, { cents: 12000, hours: 2.5 });

    const k = await kpi();
    expect(k.laborEfficiency.value).toBe(100);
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
    // On a Saturday, tomorrow's 2.5-hour visit (booked in an earlier test) is already in next week.
    expect(k.bookedOut.weeks[0].hours).toBe(weekday === 6 ? 72.5 : 70);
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

  it("filters: a tag, a service, a Map Code or a tech narrows every number", async () => {
    // A tag on Pat (the customer): only Pat's estimates, invoices, money and work.
    const [tag] = await db.insert(crmTags).values({ companyId, name: "Cockpit test" }).returning();
    ID.tag = tag.id;
    await db.update(customers).set({ tagIds: [tag.id] }).where(eq(customers.id, ID.pat));
    let k = await kpi(`tagId=${tag.id}`);
    expect(k.filters).toMatchObject({ tagId: tag.id });
    expect(k.closeRatio.value).toBe(100);
    expect(k.timeToGetPaid.value).toBe(8);
    expect(k.annualValueProjectCents).toBe(20000);
    expect(k.annualValueRecurringCents).toBeNull();
    expect(sumOf(k.monthRevenue.months)).toBe(20000);
    expect(k.potential.today).toMatchObject({ hours: 3.5, cents: 30000 });
    expect(k.recurringVsProject).toEqual({ recurringCents: 0, projectCents: 30000 });
    // Time-clock hours aren't kept by customer, so the effective rate says why it's blank.
    expect(k.effectiveRate.thisMonth).toBeNull();
    expect(k.effectiveRate.unavailable).toMatch(/time-clock hours/);

    // A service: records with it, and only its share of the money.
    const [aer] = await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, companyId), eq(serviceTypes.name, "Aeration")));
    ID.aer = aer.id;
    k = await kpi(`serviceTypeId=${aer.id}`);
    expect(k.revenueByService).toEqual([{ name: "Aeration", cents: 20000 }]);
    expect(k.timeToGetPaid.value).toBe(8);
    expect(sumOf(k.monthRevenue.months)).toBe(20000);
    expect(k.closeRatio.value).toBeNull();
    expect(k.potential.today).toMatchObject({ hours: 0, cents: 0 });

    // A Map Code (the property's): only Rae's property.
    await db.update(properties).set({ mapCode: "N1" }).where(eq(properties.id, ID.raeProp));
    k = await kpi("mapCode=N1");
    expect(k.recurringVsProject).toEqual({ recurringCents: 6000, projectCents: 0 });
    expect(k.laborEfficiency.value).toBe(75);

    // A tech: the work orders they were on, their capacity and their time clock.
    await db.insert(visitAssignees).values({ visitId: ID.one, employeeId: ID.tess });
    k = await kpi(`employeeId=${ID.tess}`);
    expect(k.laborEfficiency.value).toBe(120);
    expect(k.capacity).toEqual({ employees: 1, hoursPerEmployee: 25, weeklyHours: 25 });
    expect(k.averageProject.thisMonth).toBe(30000);
    expect(k.averageRecurring.thisMonth).toBeNull();
    expect(k.closeRatio.value).toBeNull();
    expect(k.effectiveRate.unavailable).toBeNull();
  });

  it("dates: a range in place of the last 30 days, this month and the last 12 months", async () => {
    const from = plus(today, -5), to = plus(today, -1);
    const k = await kpi(`from=${from}&to=${to}`);
    expect(k.window).toEqual({ from, to, custom: true });
    expect(k.monthWindow).toEqual({ from, to });
    expect(k.yearWindow).toEqual({ from, to });
    expect(k.closeRatio.value).toBe(50);
    expect(k.timeToGetPaid.value).toBe(8);
    expect(k.monthRevenue.thisMonth).toBe(20000);
    expect(k.annualValueRecurringCents).toBeNull();
    // Later than today: up to today. Not both ends, backwards, or all ahead of today: refused.
    expect((await kpi(`from=${from}&to=${plus(today, 30)}`)).window.to).toBe(today);
    expect((await call("GET", `/kpi?from=${from}`, "owner")).status).toBe(400);
    expect((await call("GET", `/kpi?from=${to}&to=${from}`, "owner")).status).toBe(400);
    expect((await call("GET", `/kpi?from=${plus(today, 2)}&to=${plus(today, 9)}`, "owner")).status).toBe(400);
  });

  it("each number opens the rows behind it, and they add up to the number", async () => {
    const k = await kpi();
    let d = await detail("metric=closeRatio");
    expect(d.rows).toHaveLength(2);
    expect(d.summary).toMatch(/1 of 2 estimates sent were accepted \(50%\)/);
    expect(d.rows.every((r) => r.href?.startsWith("/estimates/"))).toBe(true);

    d = await detail("metric=timeToGetPaid");
    expect(d.rows.map((r) => r.cells.days)).toEqual([8, 5]);
    expect(d.rows[0].href).toMatch(/^\/invoices\//);
    expect(d.columns.map((c) => c.label)).toEqual(["Invoice", "Customer", "Sent", "Paid", "Days", "Total"]);

    d = await detail("metric=monthRevenue");
    expect(sumOf(d.rows.map((r) => r.cells.cents as number))).toBe(k.monthRevenue.thisMonth);
    d = await detail("metric=revenueByService&service=Aeration");
    expect(d.rows.map((r) => r.cells.cents)).toEqual([20000]);
    d = await detail("metric=potential&period=today");
    expect(d.rows).toHaveLength(3);
    expect(d.rows.find((r) => r.cells.hours === 1.5)?.cells.cents).toBeNull();
    expect(d.link?.href).toBe(`/calendar?v=day&d=${today}`);
    expect((await detail("metric=capacity")).rows).toHaveLength(2);
    expect((await detail("metric=attrition")).rows.map((r) => r.cells.name)).toEqual(["Tree program"]);
    // On a Saturday, tomorrow's visit starts next week's list.
    expect((await detail("metric=bookedOut")).rows.map((r) => r.cells.hours)).toEqual(new Date(`${today}T12:00:00Z`).getUTCDay() === 6 ? [2.5, 70] : [70]);
    expect((await detail("metric=laborEfficiency")).rows).toHaveLength(2);
    expect((await detail("metric=lifetimeValueRecurring")).rows.map((r) => [r.cells.customer, r.cells.cents])).toEqual([["Rae Recurring", 15500]]);
    expect((await detail("metric=effectiveRate")).rows.map((r) => [r.cells.name, r.cells.hours])).toEqual([["Tess Staff", 4]]);
    d = await detail("metric=serviceArea");
    expect(d.rows.map((r) => r.href)).toEqual([`/properties/${ID.patProp}`, `/properties/${ID.raeProp}`]);
    // The filters narrow the lists too.
    expect((await detail(`metric=closeRatio&employeeId=${ID.tess}`)).rows).toHaveLength(0);
    expect((await detail(`metric=closeRatio&tagId=${ID.tag}`)).sub).toMatch(/Tag: Cockpit test/);
    expect((await call("GET", "/kpi/detail?metric=nope", "owner")).status).toBe(400);
    const opts = (await call("GET", "/kpi/options", "owner")).body;
    expect(opts.tags.map((t: any) => t.name)).toContain("Cockpit test");
    expect(opts.mapCodes).toBeDefined();
    expect(opts.people.map((p: any) => p.name)).toContain("Tess Staff");
  });

  it("month revenue against the same dates last year, and the year to date", async () => {
    const lastYear = yearEarlier(today);
    const [i] = await db.insert(invoices).values({ companyId, customerId: ID.pat, status: "paid", issueDate: lastYear, dueDate: lastYear, sentOn: lastYear, subtotalCents: 4000, totalCents: 4000, paidCents: 4000 }).returning();
    await db.insert(invoiceLines).values({ invoiceId: i.id, description: "Spring cleanup", unitPriceCents: 4000, amountCents: 4000 });
    await db.insert(invoicePayments).values({ companyId, invoiceId: i.id, customerId: ID.pat, amountCents: 4000, method: "check", receivedOn: lastYear });
    const k = await kpi();
    expect(k.monthRevenue.lastYear).toBe(4000);
    expect(k.monthRevenue.lastYearMonths[11]).toBe(4000);
    expect(k.monthRevenue.yearToDate).toMatchObject({ from: `${today.slice(0, 4)}-01-01`, to: today, lastYearCents: 4000 });
    expect(k.monthRevenue.yearToDate.cents).toBe(sumOf(k.monthRevenue.months.slice(12 - Number(today.slice(5, 7)))));
    expect(k.monthRevenue.firstPaymentOn).toBe(lastYear);
    // Not in the last 12 months, so the yearly values don't change.
    expect(k.annualValueProjectCents).toBe(20000);
    const d = await detail("metric=monthRevenue&lastYear=1");
    expect(d.title).toMatch(/a year earlier/);
    expect(d.rows.map((r) => r.cells.cents)).toEqual([4000]);
  });

  it("is for the office: a tech can't see it", async () => {
    expect((await call("GET", "/kpi", "tess")).status).toBe(403);
    expect((await call("GET", "/kpi/detail?metric=closeRatio", "tess")).status).toBe(403);
    expect((await call("GET", "/kpi/options", "tess")).status).toBe(403);
    expect((await call("PUT", "/kpi/booked-out-until", "tess", { until: "2027-01-09" })).status).toBe(403);
    expect((await call("GET", "/kpi", "ozzie")).status).toBe(200);
  });
});
