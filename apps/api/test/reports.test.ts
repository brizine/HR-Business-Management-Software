/**
 * Operations reports, checked against a small made-up company whose numbers are known: close rate, sales,
 * cancellations, customers, revenue, money owed, job costing (with and without pay), callbacks and chemical use.
 * Every report's totals are counted from the same rows as its groups, demo customers are left out, and only the
 * people allowed see chemical use and labor cost.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq, inArray } from "drizzle-orm";
import { REPORTS, monthsBetween } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customers, employees, estimates, invoicePayments, invoices, payRates, visitProducts, visits } from "../src/db/schema";
import { setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@reports.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
let companyId = "";
let range = "";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** A moment on a day that's the same day in the company's own time (Central). */
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00Z`);

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const ok = async (method: string, url: string, who: string | null, payload?: unknown) => { const r = await call(method, url, who, payload); expect(r.status, `${method} ${url}: ${JSON.stringify(r.body).slice(0, 400)}`).toBe(200); return r.body; };
const line = (description: string, cents: number, serviceTypeId?: string) => ({ ...(serviceTypeId ? { serviceTypeId } : {}), description, quantity: 1, unitPriceCents: cents });
const report = (name: string, by?: string, who = "owner") => ok("GET", `/reports/${name}?${range}${by ? `&by=${by}` : ""}`, who);
const rowsBy = (r: any) => Object.fromEntries(r.rows.map((x: any) => [x.label, x.values]));
/** The rows add up to the totals line, for the columns that can be added up. */
const addsUp = (r: any, keys: string[]) => { for (const k of keys) expect(r.rows.reduce((s: number, x: any) => s + (x.values[k] ?? 0), 0), `${r.name} by ${r.by}: ${k}`).toBe(r.totals[k]); };

/** An estimate as it stands after being sent (and answered), with the days set. */
async function estimate(who: string, customer: string, lines: ReturnType<typeof line>[], o: { sent: number; status: "sent" | "accepted" | "declined"; answered?: number }) {
  const e = await ok("POST", "/estimates", who, { customerId: ID[customer], propertyId: ID[`${customer}Home`], title: "Lawn care", lines });
  await db.update(estimates).set({ status: o.status, sentAt: at(plus(today, o.sent), "16:00"), respondedAt: o.answered != null ? at(plus(today, o.answered), "16:00") : null }).where(eq(estimates.id, e.id));
  return e;
}
/** A work order completed on a day, with the times the phone would have recorded. */
async function job(customer: string, title: string, lines: ReturnType<typeof line>[], o: { day: number; who: string[]; start: string | null; end: string }) {
  const v = await ok("POST", "/visits", "office", { title, customerId: ID[customer], propertyId: ID[`${customer}Home`], date: today, lines, assigneeIds: o.who.map((w) => ID[w]) });
  await ok("POST", `/visits/${v.id}/complete`, "office");
  const day = plus(today, o.day);
  await db.update(visits).set({ date: day, startedAt: o.start ? at(day, o.start) : null, completedAt: at(day, o.end), timedMinutes: null }).where(eq(visits.id, v.id));
  return v.id as string;
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Numbers Co", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await ok("PUT", "/company", "owner", { name: "Numbers Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0915", email: "office@reports.test", timezone: "America/Chicago" });
  // Tad is paid $20 an hour (going to $25 tomorrow, which mustn't change the past); Tess is on a $62,400 salary, which is $30 an hour.
  for (const [key, first, role, payType, payRateCents] of [["office", "Oli", "manager", "hourly", 2200], ["tad", "Tad", "employee", "hourly", 2000], ["tess", "Tess", "employee", "salary", 6_240_000]] as const) {
    ID[key] = (await ok("POST", "/employees", "owner", { firstName: first, lastName: "Field", email: email(key), password: "password123", role, payType, payRateCents })).id;
    T[key] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(key), password: "password123" } })).json().token;
  }
  today = (await ok("GET", "/todos?limit=1", "owner")).today;
  range = `from=${plus(today, -30)}&to=${today}`;
  await db.delete(payRates).where(inArray(payRates.employeeId, [ID.tad, ID.tess]));
  [{ companyId }] = await db.select({ companyId: employees.companyId }).from(employees).where(eq(employees.id, ID.tad));
  await db.insert(payRates).values({ companyId, employeeId: ID.tad, effectiveDate: plus(today, 1), payType: "hourly", payRateCents: 2500 });
  ID.fert = (await ok("POST", "/service-types", "owner", { name: "Fertilizer", pricing: "flat", priceCents: 5000 })).id;
  ID.aer = (await ok("POST", "/service-types", "owner", { name: "Aeration", pricing: "flat", priceCents: 5000 })).id;
  for (const [k, first, extra] of [["ann", "Ann", { source: "Yard sign" }], ["bo", "Bo", {}], ["cy", "Cy", { kind: "commercial", companyName: "Cy's Diner" }], ["sam", "Sam", {}]] as const) {
    const c = await ok("POST", "/customers", "office", { firstName: first, lastName: "Lane", email: email(k), property: { street: `${first.length} ${first} St`, city: "Norman", zip: "73069" }, ...extra });
    ID[k] = c.id; ID[`${k}Home`] = c.propertyId;
  }
  ID.dee = (await ok("POST", "/customers", "office", { firstName: "Dee", lastName: "Lead", email: email("dee"), status: "lead" })).id;
  // Sam is a demo customer: nothing of theirs may show in any report.
  await db.update(customers).set({ sample: true }).where(eq(customers.id, ID.sam));

  // ── Estimates ──
  ID.e1 = (await estimate("office", "ann", [line("Fertilizer", 10000, ID.fert), line("Aeration", 5000, ID.aer)], { sent: -20, status: "accepted", answered: -18 })).id;
  ID.e2 = (await estimate("office", "bo", [line("Fertilizer", 8000, ID.fert)], { sent: -15, status: "declined", answered: -14 })).id;
  ID.e3 = (await estimate("owner", "cy", [line("Aeration", 20000, ID.aer)], { sent: -10, status: "sent" })).id;
  // Sent before the range and accepted inside it: a sale in these dates, but not one of the estimates sent in them.
  ID.e4 = (await estimate("owner", "ann", [line("Fertilizer", 6000, ID.fert)], { sent: -40, status: "accepted", answered: -5 })).id;
  await ok("POST", "/estimates", "office", { customerId: ID.bo, propertyId: ID.boHome, title: "Never sent", lines: [line("Aeration", 9900, ID.aer)] });
  await estimate("office", "sam", [line("Fertilizer", 99900, ID.fert)], { sent: -3, status: "accepted", answered: -2 });

  // ── Invoices and money ──
  const inv = async (customer: string, l: ReturnType<typeof line>, set: Record<string, unknown>) => {
    const i = await ok("POST", "/invoices", "office", { customerId: ID[customer], propertyId: ID[`${customer}Home`], lines: [l] });
    if (Object.keys(set).length) await db.update(invoices).set(set as never).where(eq(invoices.id, i.id));
    return i.id as string;
  };
  ID.i1 = await inv("ann", line("Fertilizer", 10000, ID.fert), { status: "partial", issueDate: plus(today, -12), dueDate: plus(today, 10), paidCents: 6000 });
  ID.i2 = await inv("bo", line("Aeration", 5000, ID.aer), { status: "sent", issueDate: plus(today, -50), dueDate: plus(today, -45) });
  ID.i3 = await inv("cy", line("Aeration", 7000, ID.aer), { status: "sent", issueDate: plus(today, -8), dueDate: plus(today, -1) });
  await inv("cy", line("Fertilizer", 4400, ID.fert), {});
  await inv("sam", line("Fertilizer", 99900, ID.fert), { status: "sent", issueDate: plus(today, -9), dueDate: plus(today, -2) });
  await db.insert(invoicePayments).values({ companyId, invoiceId: ID.i1, customerId: ID.ann, amountCents: 6000, method: "check", receivedOn: plus(today, -10), refundedCents: 1000 });

  // ── Work: four completed work orders, one of them a callback ──
  ID.v1 = await job("ann", "Round 1", [line("Fertilizer", 10000, ID.fert)], { day: -6, who: ["tad"], start: "15:00", end: "16:00" });
  ID.v2 = await job("bo", "Aeration", [line("Aeration", 5000, ID.aer)], { day: -4, who: ["tad", "tess"], start: "15:00", end: "15:30" });
  // No Arrived tap: there's no time to cost.
  ID.v4 = await job("cy", "Round 1", [line("Fertilizer", 8000, ID.fert)], { day: -3, who: ["tess"], start: null, end: "17:00" });
  const cb = await ok("POST", `/visits/${ID.v1}/callback`, "office", { reason: "Weeds came back", date: today });
  await ok("POST", `/visits/${cb.id}/complete`, "office");
  await db.update(visits).set({ startedAt: at(today, "15:00"), completedAt: at(today, "15:20"), timedMinutes: null }).where(eq(visits.id, cb.id));
  ID.cb = cb.id;
  await job("sam", "Demo round", [line("Fertilizer", 99900, ID.fert)], { day: -2, who: ["tad"], start: "15:00", end: "16:00" });
  // What was applied: a costed product on Ann's lawn, and one with no cost on Bo's.
  await db.insert(visitProducts).values([
    { companyId, visitId: ID.v1, serviceTypeId: ID.fert, productName: "Weed Stop", amountPer1000: 1.5, areaSqFt: 8000, amount: 12, unit: "oz", costCents: 1500, costDate: plus(today, -6) },
    { companyId, visitId: ID.v2, serviceTypeId: ID.aer, productName: "Pelletized Lime", amountPer1000: 8, areaSqFt: 5000, amount: 40, unit: "lb", costCents: null, costDate: plus(today, -4) },
  ]);

  // ── A package, then Bo leaves (after the aeration was done) ──
  const pkg = await ok("POST", "/packages", "owner", { name: "Two Step", rounds: [
    { name: "Round 1", serviceTypeId: ID.fert, startDate: plus(today, 10), endDate: plus(today, 30), minDays: 0 },
    { name: "Round 2", serviceTypeId: ID.fert, startDate: plus(today, 50), endDate: plus(today, 70), minDays: 0 },
  ] });
  await ok("POST", "/packages/enrollments", "office", { propertyId: ID.boHome, packageId: pkg.id, renewal: "auto", rounds: pkg.rounds.map((r: any) => ({ roundId: r.id, include: true, quantity: 1, unitPriceCents: 5500, budgetedHours: 0.5 })) });
  const reasons = await ok("GET", "/crm/cancel-reasons", "office");
  const reason = reasons.find((r: any) => !r.commentRequired);
  ID.reason = reason.label;
  await ok("POST", `/customers/${ID.bo}/cancel`, "office", { reasonId: reason.id });
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("operations reports", () => {
  it("who sees which reports: managers in Customers & billing; chemical use and labor cost are held back", async () => {
    const owner = await ok("GET", "/reports", "owner");
    expect(owner).toMatchObject({ today, seesPay: true });
    expect(owner.reports.map((r: any) => r.name)).toEqual([...REPORTS]);
    const office = await ok("GET", "/reports", "office");
    expect(office.seesPay).toBe(false);
    expect(office.reports.map((r: any) => r.name)).toEqual(REPORTS.filter((r) => r !== "chemicals"));
    expect((await call("GET", "/reports", "tad")).status).toBe(403);
    expect((await call("GET", `/reports/revenue?${range}`, "tad")).status).toBe(403);
    expect((await call("GET", `/reports/chemicals?${range}`, "office")).status).toBe(403);
    // What can be asked for.
    expect((await call("GET", `/reports/profit?${range}`, "owner")).status).toBe(404);
    expect((await call("GET", `/reports/revenue?${range}&by=tech`, "owner")).body.error).toMatch(/can be grouped by month, service, customer/);
    expect((await call("GET", `/reports/revenue?from=${today}`, "owner")).status).toBe(400);
    expect((await call("GET", `/reports/revenue?from=${today}&to=${plus(today, -1)}`, "owner")).status).toBe(400);
    expect((await call("GET", `/reports/revenue?from=2019-01-01&to=${today}`, "owner")).status).toBe(400);
    // With no dates it's this year so far.
    const ytd = await ok("GET", "/reports/revenue", "owner");
    expect(ytd).toMatchObject({ from: `${today.slice(0, 4)}-01-01`, to: today, by: "month" });
  });

  it("close rate: estimates sent in the dates, by who wrote them, by service and by month", async () => {
    const staff = await report("close-rate", "staff");
    expect(staff).toMatchObject({ title: "Close Rate", by: "staff", byLabel: "Who wrote it", from: plus(today, -30), to: today });
    expect(rowsBy(staff)).toEqual({
      "Oli Field": { sent: 2, accepted: 1, declined: 1, waiting: 0, closeRate: 50, sentCents: 23000, wonCents: 15000, avgDays: 2 },
      "Lee Owner": { sent: 1, accepted: 0, declined: 0, waiting: 1, closeRate: 0, sentCents: 20000, wonCents: 0, avgDays: null },
    });
    // The one sent 40 days ago, the draft and the demo customer's are not among them.
    const totals = { sent: 3, accepted: 1, declined: 1, waiting: 1, closeRate: 33.3, sentCents: 43000, wonCents: 15000, avgDays: 2 };
    expect(staff.totals).toEqual(totals);
    addsUp(staff, ["sent", "accepted", "declined", "waiting", "sentCents", "wonCents"]);
    // By service: the estimate with two services is under both, with each service's own money; the total still counts it once.
    const service = await report("close-rate"); // the first grouping is by service
    expect(service.by).toBe("service");
    expect(rowsBy(service)).toEqual({
      Aeration: { sent: 2, accepted: 1, declined: 0, waiting: 1, closeRate: 50, sentCents: 25000, wonCents: 5000, avgDays: 2 },
      Fertilizer: { sent: 2, accepted: 1, declined: 1, waiting: 0, closeRate: 50, sentCents: 18000, wonCents: 10000, avgDays: 2 },
    });
    expect(service.totals).toEqual(totals);
    expect(service.notes.join(" ")).toMatch(/counted under both/);
    // By month: every month in the range has a row, oldest first, and they add up.
    const month = await report("close-rate", "month");
    expect(month.rows.map((r: any) => r.key)).toEqual(monthsBetween(plus(today, -30), today));
    expect(month.totals).toEqual(totals);
    addsUp(month, ["sent", "accepted", "declined", "waiting", "sentCents", "wonCents"]);
  });

  it("sales: estimates accepted in the dates, whenever they were sent; packages started, by month", async () => {
    const staff = await report("sales");
    expect(staff.by).toBe("staff");
    expect(rowsBy(staff)).toEqual({ "Oli Field": { sold: 1, soldCents: 15000, avgCents: 15000 }, "Lee Owner": { sold: 1, soldCents: 6000, avgCents: 6000 } });
    expect(staff.totals).toEqual({ sold: 2, soldCents: 21000, avgCents: 10500 });
    expect(rowsBy(await report("sales", "source"))).toEqual({ "Yard sign": { sold: 2, soldCents: 21000, avgCents: 10500 } });
    expect(rowsBy(await report("sales", "service"))).toEqual({ Fertilizer: { sold: 2, soldCents: 16000, avgCents: 8000 }, Aeration: { sold: 1, soldCents: 5000, avgCents: 5000 } });
    const month = await report("sales", "month");
    expect(month.columns.map((c: any) => c.key)).toEqual(["sold", "soldCents", "avgCents", "packages", "packageCents"]);
    // Bo's package started today: two rounds at $55.
    expect(month.totals).toEqual({ sold: 2, soldCents: 21000, avgCents: 10500, packages: 1, packageCents: 11000 });
    addsUp(month, ["sold", "soldCents", "packages", "packageCents"]);
    expect(month.rows.at(-1).values).toMatchObject({ packages: 1, packageCents: 11000 });
  });

  it("cancellations: the customer, their property and their package, by reason, package, service, month and last tech", async () => {
    const reason = await report("cancellations");
    expect(reason.by).toBe("reason");
    expect(rowsBy(reason)).toEqual({ [ID.reason]: { customers: 1, properties: 1, packages: 1, cameBack: 0 } });
    expect(reason.totals).toEqual({ customers: 1, properties: 1, packages: 1, cameBack: 0 });
    expect(rowsBy(await report("cancellations", "package"))).toEqual({ "Two Step": { packages: 1, cameBack: 0 } });
    expect(rowsBy(await report("cancellations", "service"))).toEqual({ Fertilizer: { packages: 1, cameBack: 0 } });
    const month = await report("cancellations", "month");
    expect(month.rows.at(-1).values).toEqual({ customers: 1, properties: 1, packages: 1, cameBack: 0 });
    addsUp(month, ["customers", "properties", "packages"]);
    // The last work order completed at Bo's was the aeration, with Tad and Tess on it.
    const tech = await report("cancellations", "tech");
    expect(tech.rows).toHaveLength(1);
    expect(["Tad Field", "Tess Field"]).toContain(tech.rows[0].label);
    expect(tech.rows[0].values).toEqual({ customers: 1, properties: 1, packages: 1, cameBack: 0 });
    // Before the range, nothing.
    expect((await ok("GET", `/reports/cancellations?from=${plus(today, -60)}&to=${plus(today, -1)}`, "owner")).rows).toEqual([]);
  });

  it("customers: new ones, leads, cancelled and the net change, by source and type", async () => {
    const month = await report("customers");
    expect(month.by).toBe("month");
    // Ann, Bo and Cy are customers (Bo has since cancelled), Dee is still a lead; the demo customer isn't counted.
    expect(month.totals).toEqual({ newCustomers: 3, leads: 1, cancelled: 1, cameBack: 0, net: 2 });
    addsUp(month, ["newCustomers", "leads", "cancelled", "cameBack", "net"]);
    expect(rowsBy(await report("customers", "source"))).toEqual({
      "Not recorded": { newCustomers: 2, leads: 1, cancelled: 1, cameBack: 0, net: 1 },
      "Yard sign": { newCustomers: 1, leads: 0, cancelled: 0, cameBack: 0, net: 1 },
    });
    expect(rowsBy(await report("customers", "type"))).toEqual({
      Residential: { newCustomers: 2, leads: 1, cancelled: 1, cameBack: 0, net: 1 },
      Commercial: { newCustomers: 1, leads: 0, cancelled: 0, cameBack: 0, net: 1 },
    });
  });

  it("revenue: invoiced and collected by month and customer; invoice lines by service", async () => {
    const month = await report("revenue");
    // Ann's and Cy's invoices are in the dates; Bo's was sent 50 days ago; the draft and the demo customer's are left out.
    const totals = { invoices: 2, invoicedCents: 17000, taxCents: 0, collectedCents: 6000, refundedCents: 1000, netCents: 5000 };
    expect(month.totals).toEqual(totals);
    addsUp(month, Object.keys(totals));
    const customer = await report("revenue", "customer");
    expect(rowsBy(customer)).toEqual({
      "Ann Lane": { invoices: 1, invoicedCents: 10000, taxCents: 0, collectedCents: 6000, refundedCents: 1000, netCents: 5000 },
      "Cy's Diner": { invoices: 1, invoicedCents: 7000, taxCents: 0, collectedCents: 0, refundedCents: 0, netCents: 0 },
    });
    expect(customer.rows[0]).toMatchObject({ label: "Ann Lane", href: `/customers/${ID.ann}` });
    expect(customer.totals).toEqual(totals);
    const service = await report("revenue", "service");
    expect(rowsBy(service)).toEqual({ Fertilizer: { invoices: 1, lines: 1, lineCents: 10000 }, Aeration: { invoices: 1, lines: 1, lineCents: 7000 } });
    expect(service.totals).toEqual({ invoices: 2, lines: 2, lineCents: 17000 });
  });

  it("money owed: unpaid invoices as of today, by how late they are", async () => {
    const r = await report("money-owed");
    expect(r).toMatchObject({ by: "customer", from: null, to: null, today });
    expect(rowsBy(r)).toEqual({
      "Cy's Diner": { invoices: 1, currentCents: 0, d30Cents: 7000, d60Cents: 0, d90Cents: 0, olderCents: 0, totalCents: 7000 },
      "Bo Lane": { invoices: 1, currentCents: 0, d30Cents: 0, d60Cents: 5000, d90Cents: 0, olderCents: 0, totalCents: 5000 },
      "Ann Lane": { invoices: 1, currentCents: 4000, d30Cents: 0, d60Cents: 0, d90Cents: 0, olderCents: 0, totalCents: 4000 },
    });
    expect(r.totals).toEqual({ invoices: 3, currentCents: 4000, d30Cents: 7000, d60Cents: 5000, d90Cents: 0, olderCents: 0, totalCents: 16000 });
    // Invoice by invoice, the latest first; the dates asked for make no difference.
    const each = await report("money-owed", "invoice");
    expect(each.rows.map((x: any) => [x.href, x.values.totalCents])).toEqual([[`/invoices/${ID.i2}`, 5000], [`/invoices/${ID.i3}`, 7000], [`/invoices/${ID.i1}`, 4000]]);
    expect(each.rows[0].sub).toMatch(/45 days past due/);
    expect(each.totals).toEqual(r.totals);
  });

  it("job costing: a payroll admin sees labor and margin; everyone else sees materials only", async () => {
    const full = await report("job-costing", "service");
    // Fertilizer: Ann's round ($100; Tad for an hour at $20; $15 of product), Cy's round ($80; no times, so no labor), and the callback ($0; Tad for 20 minutes).
    // Aeration: Bo's ($50; Tad at $20 and Tess at $30 for half an hour each; a product with no cost).
    expect(rowsBy(full)).toEqual({
      Fertilizer: { jobs: 3, revenueCents: 18000, hours: 1 + 20 / 60, laborCents: 2000 + 667, materialCents: 1500, costCents: 4167, marginCents: 13833, marginPct: 76.9 },
      Aeration: { jobs: 1, revenueCents: 5000, hours: 1, laborCents: 2500, materialCents: 0, costCents: 2500, marginCents: 2500, marginPct: 50 },
    });
    expect(full.totals).toEqual({ jobs: 4, revenueCents: 23000, hours: 2 + 20 / 60, laborCents: 5167, materialCents: 1500, costCents: 6667, marginCents: 16333, marginPct: 71 });
    expect(full.notes.join(" ")).toMatch(/1 work order has no usable times/);
    expect(full.notes.join(" ")).toMatch(/1 work order uses a product that had no cost/);
    // By property: Ann's has the round and its callback.
    const property = await report("job-costing");
    expect(property.by).toBe("property");
    const ann = property.rows.find((r: any) => r.href === `/properties/${ID.annHome}`);
    expect(ann).toMatchObject({ label: "3 Ann St", sub: "Ann Lane · Norman", values: { jobs: 2, revenueCents: 10000, laborCents: 2667, materialCents: 1500, marginCents: 5833, marginPct: 58.3 } });
    addsUp(property, ["jobs", "revenueCents", "laborCents", "materialCents", "costCents", "marginCents"]);
    addsUp(await report("job-costing", "month"), ["jobs", "revenueCents", "laborCents", "materialCents"]);

    // The office manager isn't a payroll admin: no labor, no hours, no margin that would give pay away.
    const plain = await report("job-costing", "service", "office");
    expect(plain.columns.map((c: any) => c.key)).toEqual(["jobs", "revenueCents", "materialCents", "afterCents", "afterPct"]);
    expect(rowsBy(plain)).toEqual({
      Fertilizer: { jobs: 3, revenueCents: 18000, materialCents: 1500, afterCents: 16500, afterPct: 91.7 },
      Aeration: { jobs: 1, revenueCents: 5000, materialCents: 0, afterCents: 5000, afterPct: 100 },
    });
    expect(JSON.stringify(plain)).not.toMatch(/laborCents|marginCents|"hours"/);
    expect(plain.notes.join(" ")).toMatch(/only payroll admins see/);
  });

  it("callbacks against the work completed, by service, tech and month", async () => {
    const service = await report("callbacks");
    expect(rowsBy(service)).toEqual({ Fertilizer: { jobs: 2, callbacks: 1, rate: 50 }, Aeration: { jobs: 1, callbacks: 0, rate: 0 } });
    expect(service.totals).toEqual({ jobs: 3, callbacks: 1, rate: 33.3 });
    // The callback is for Ann's round, which Tad did. The aeration counts for both people on it.
    expect(rowsBy(await report("callbacks", "tech"))).toEqual({ "Tad Field": { jobs: 2, callbacks: 1, rate: 50 }, "Tess Field": { jobs: 2, callbacks: 0, rate: 0 } });
    const month = await report("callbacks", "month");
    expect(month.totals).toEqual({ jobs: 3, callbacks: 1, rate: 33.3 });
    addsUp(month, ["jobs", "callbacks"]);
  });

  it("chemical use: what the completed work orders say was applied", async () => {
    const product = await report("chemicals");
    expect(product.by).toBe("product");
    expect(product.rows.map((r: any) => [r.label, r.sub, r.values])).toEqual([
      ["Weed Stop", "oz", { applications: 1, amount: 12, sqFt: 8000, costCents: 1500 }],
      ["Pelletized Lime", "lb", { applications: 1, amount: 40, sqFt: 5000, costCents: 0 }],
    ]);
    // Ounces and pounds aren't added together.
    expect(product.totals).toEqual({ applications: 2, amount: null, sqFt: 13000, costCents: 1500 });
    expect(product.notes.join(" ")).toMatch(/1 product line has no cost/);
    expect(rowsBy(await report("chemicals", "service"))).toEqual({ Fertilizer: { applications: 1, products: 1, sqFt: 8000, costCents: 1500 }, Aeration: { applications: 1, products: 1, sqFt: 5000, costCents: 0 } });
    expect(rowsBy(await report("chemicals", "tech"))).toEqual({ "Tad Field": { applications: 2, products: 2, sqFt: 13000, costCents: 1500 }, "Tess Field": { applications: 1, products: 1, sqFt: 5000, costCents: 0 } });
    addsUp(await report("chemicals", "month"), ["applications", "products", "sqFt", "costCents"]);
  });

  it("a cancelled customer who comes back is counted as back, in the month they came back", async () => {
    await ok("POST", `/customers/${ID.bo}/reactivate`, "office", {});
    expect((await report("customers")).totals).toEqual({ newCustomers: 3, leads: 1, cancelled: 1, cameBack: 1, net: 3 });
    expect((await report("cancellations")).totals).toMatchObject({ customers: 1, cameBack: 1 });
  });
});
