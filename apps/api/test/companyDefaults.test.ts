/**
 * Settings → Company Defaults: every default read in one go, one saved or put back at a time, who can change what,
 * the customers who have their own, the record of changes (from this page and from the other screens that change the
 * same settings), and how a new customer gets invoices.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@defaults.test`;
const T: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const page = async (who = "owner") => (await call("GET", "/company-defaults", who)).body;
const row = async (key: string, who = "owner") => (await page(who)).settings.find((s: any) => s.key === key);
const put = (key: string, value: unknown, who = "owner") => call("PUT", `/company-defaults/${key}`, who, { value });
const history = async (key?: string) => (await call("GET", `/company-defaults/history${key ? `?key=${key}` : ""}`, "owner")).body.changes as any[];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Defaults Co", firstName: "Dana", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Defaults Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@defaults.test", timezone: "America/Chicago" });
  for (const [k, role] of [["admin", "admin"], ["office", "manager"], ["tech", "employee"]] as const) {
    await call("POST", "/employees", "owner", { firstName: k, lastName: "X", email: email(k), password: "password123", role });
    T[k] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(k), password: "password123" } })).json().token;
  }
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("company defaults", () => {
  it("lists every section and setting for the owner, each in a line, at Crewdesk's standard", async () => {
    const d = await page();
    expect(d.sections).toEqual(["billing", "lateFees", "sending", "estimates", "cards", "scheduling", "messages", "portal", "team"]);
    const terms = d.settings.find((s: any) => s.key === "terms");
    expect(terms).toMatchObject({ value: 0, summary: "Due on receipt", standard: true, canEdit: true, exceptions: null, lastChange: null });
    expect(d.settings.find((s: any) => s.key === "lateFees")).toMatchObject({ summary: "Off: no late fees", standard: true });
    expect(d.settings.find((s: any) => s.key === "newCustomerDelivery")).toMatchObject({ value: "auto", standard: true });
    expect(d.settings.find((s: any) => s.key === "paySchedule")).toMatchObject({ summary: "Not set up yet", standard: null });
    expect(d.settings.find((s: any) => s.key === "timeOff")).toMatchObject({ canEdit: false });
    expect(d.extras).toMatchObject({ trafficKeySaved: false, businessAddress: "1 Main, Norman, OK 73069" });
  });

  it("saves one setting, marks it changed, records who changed what, and puts it back", async () => {
    const saved = await put("terms", 30);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ key: "terms", value: 30, summary: "Net 30: due 30 days after it's sent", standard: false, standardWords: "Due on receipt" });
    expect(saved.body.lastChange).toMatchObject({ by: "Dana Owner", via: "Company Defaults" });
    expect((await call("GET", "/invoices/settings", "owner")).body.termsDays).toBe(30);
    expect((await history("terms"))[0]).toMatchObject({ label: "Payment terms", before: "Due on receipt", after: "Net 30: due 30 days after it's sent", by: "Dana Owner", via: "Company Defaults" });
    // Saving the same value again records nothing.
    await put("terms", 30);
    expect(await history("terms")).toHaveLength(1);
    const back = await call("POST", "/company-defaults/terms/put-back", "owner");
    expect(back.body).toMatchObject({ value: 0, standard: true });
    expect((await history("terms"))[0]).toMatchObject({ before: "Net 30: due 30 days after it's sent", after: "Due on receipt", via: "Put back" });
  });

  it("checks values the way their own screens do", async () => {
    expect((await put("lateFees", { enabled: true, emailCustomer: true, rules: [] })).status).toBe(400);
    expect((await put("terms", -3)).status).toBe(400);
    expect((await put("afterHoursReply", { enabled: true, message: "", hours: { sun: null, mon: null, tue: null, wed: null, thu: null, fri: null, sat: null } })).status).toBe(400);
    expect((await put("paySchedule", { frequency: "weekly" })).status).toBe(400);
    expect((await put("nope", 1)).status).toBe(404);
    const fees = await put("lateFees", { enabled: true, emailCustomer: false, rules: [{ days: 30, kind: "amount", value: 1500 }] });
    expect(fees.body).toMatchObject({ summary: "$15.00 30 days after the invoice is sent", standard: false });
    // Put back only switches it off: the steps stay for next time.
    const off = await call("POST", "/company-defaults/lateFees/put-back", "owner");
    expect(off.body.value).toMatchObject({ enabled: false, rules: [{ days: 30, kind: "amount", value: 1500 }] });
    expect((await call("POST", "/company-defaults/nextInvoiceNumber/put-back", "owner")).status).toBe(400);
  });

  it("saves scheduling, texting, portal and team settings through their own rules", async () => {
    expect((await put("crewDay", { loadMinutes: 15, lunchMinutes: 30, lunchAt: "12:30" })).body.summary).toBe("15 min loading up; 30 min lunch after the stop that ends at or past 12:30 pm");
    expect((await put("crewDay", { loadMinutes: 500, lunchMinutes: 30, lunchAt: "12:30" })).status).toBe(400);
    expect((await put("learnDriveTimes", true)).body).toMatchObject({ value: true, standard: false });
    expect((await put("driveTimes", { routing: "traffic", roadUrl: null })).status).toBe(400);
    expect((await put("stopReply", { enabled: true, message: "You're off our list." })).body.summary).toBe("On: \"You're off our list.\"");
    expect((await call("GET", "/texting/settings", "owner")).body.options.stopReply).toMatchObject({ enabled: true });
    expect((await put("offersByText", { needAgreement: false, inPortal: true })).body.value).toEqual({ needAgreement: false, inPortal: false });
    expect((await put("portalCodes", true)).body.summary).toBe("On: customers can get their sign-in code by text");
    expect((await put("portalRequests", { showPrices: true, retreatDays: 14, straightToWaitlist: false })).body.summary).toBe("No services ticked (each request is a note); prices shown; 14-day guarantee; every request waits for you");
    expect((await put("clockLocation", { clockIn: "required", clockOut: "optional" })).body.summary).toBe("Clock in: Required. Clock out: Optional");
    expect((await call("GET", "/time/location-policy", "owner")).body).toMatchObject({ clockIn: "required" });
  });

  it("records changes made on the other screens too", async () => {
    expect((await call("PUT", "/dispatch/settings", "owner", { loadMinutes: 20 })).status).toBe(200);
    expect((await history("crewDay"))[0]).toMatchObject({ via: "Dispatch board", after: "20 min loading up; 30 min lunch after the stop that ends at or past 12:30 pm" });
    expect((await call("PUT", "/waitlist/settings", "owner", { twoTechPercent: 50 })).status).toBe(200);
    expect((await history("twoTechPercent"))[0]).toMatchObject({ via: "Waiting list", before: "Two techs take 60% of one tech's time", after: "Two techs take 50% of one tech's time" });
    const me = (await call("GET", "/auth/me", "owner")).body.user.id;
    expect((await call("PUT", "/pay-periods/schedule", "owner", { frequency: "weekly", anchorDate: "2026-01-05", paydayOffsetDays: 5, approverIds: [me] })).status).toBe(200);
    expect((await history("paySchedule"))[0]).toMatchObject({ via: "Payroll", before: "Not set up yet" });
    expect((await row("paySchedule")).summary).toBe("Weekly; payday 5 days after the period ends; approved by Dana Owner");
    // Every change, newest first, for the whole page.
    const all = await history();
    expect(all[0].key).toBe("paySchedule");
    expect(all.length).toBeGreaterThanOrEqual(10);
  });

  it("counts and lists the customers who have their own", async () => {
    const mk = async (b: Record<string, unknown>) => (await call("POST", "/customers", "owner", b)).body.id as string;
    const own = await mk({ firstName: "Ola", lastName: "Own", email: email("ola"), termsDays: 15 });
    await mk({ firstName: "Pat", lastName: "Plain", email: email("pat") });
    const terms = await row("terms");
    expect(terms.exceptions).toEqual({ count: 1, words: "1 customer has their own terms" });
    const list = (await call("GET", "/company-defaults/terms/exceptions", "owner")).body;
    expect(list).toMatchObject({ label: "Payment terms", words: "1 customer has their own terms", more: false, rows: [{ id: own, kind: "customer", name: "Ola Own", detail: "Net 15" }] });
    expect((await call("GET", "/company-defaults/twoTechPercent/exceptions", "owner")).status).toBe(404);
  });

  it("lets each person change only what their access allows; others see it read-only", async () => {
    const admin = await page("admin");
    expect(admin.settings.find((s: any) => s.key === "terms").canEdit).toBe(true);
    expect(admin.settings.find((s: any) => s.key === "paySchedule")).toMatchObject({ canEdit: false });
    expect((await put("terms", 10, "admin")).status).toBe(200);
    const office = await page("office");
    expect(office.settings.find((s: any) => s.key === "terms")).toMatchObject({ canEdit: false, summary: "Net 10: due 10 days after it's sent" });
    expect(office.settings.find((s: any) => s.key === "portalRequests").canEdit).toBe(true);
    expect((await put("terms", 15, "office")).status).toBe(403);
    expect((await call("POST", "/company-defaults/terms/put-back", "office")).status).toBe(403);
    const tech = await page("tech");
    expect(tech).toMatchObject({ sections: [], settings: [] });
    expect((await call("GET", "/company-defaults/history", "tech")).body.changes).toEqual([]);
    expect((await call("GET", "/company-defaults/terms/exceptions", "tech")).status).toBe(404);
    expect((await put("terms", 15, "tech")).status).toBe(403);
  });

  it("gives new customers the company's choice of how they get invoices, where they have what it needs", async () => {
    expect((await put("newCustomerDelivery", "email")).body).toMatchObject({ summary: "Email (text or paper when there's no email)", standard: false });
    const both = (await call("POST", "/customers", "owner", { firstName: "Em", lastName: "Both", email: email("em"), phone: "405-555-0101" })).body;
    expect(both.delivery).toEqual(["email"]);
    const phoneOnly = (await call("POST", "/customers", "owner", { firstName: "Ph", lastName: "Only", phone: "405-555-0102" })).body;
    expect(phoneOnly.delivery).toEqual(["text"]);
    // A choice made on the form is kept.
    const chosen = (await call("POST", "/customers", "owner", { firstName: "Pa", lastName: "Per", email: email("pa"), delivery: ["paper"], billingStreet: "2 Elm", billingCity: "Norman", billingZip: "73069" })).body;
    expect(chosen.delivery).toEqual(["paper"]);
    await call("POST", "/company-defaults/newCustomerDelivery/put-back", "owner");
    const auto = (await call("POST", "/customers", "owner", { firstName: "Au", lastName: "To", email: email("au"), phone: "405-555-0103" })).body;
    expect(auto.delivery).toEqual(["text"]);
  });
});
