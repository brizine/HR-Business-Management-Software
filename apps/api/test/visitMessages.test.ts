/**
 * Crewdesk's three ready-made customer messages about a service, each shipped switched off: the day-before
 * reminder (with the arrival window), "your service is complete" (with a link to a summary page that needs no
 * sign-in), and the review request (once per customer per season, only after the services picked, with clicks on
 * its link counted). Against a pretend texting provider and a caught email transport.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { applicationRecordProducts, applicationRecords, reviewRequests, visits } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { runAutomations } from "../src/lib/automations";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { TEXT_QUEUE, setTextingProvider } from "../src/lib/texting";
import { localParts, zonedTime } from "../src/lib/tz";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@notices.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const all: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
let sentTexts = 0;
const KEY = `notices-key-${suffix}`;
const TZ = "America/Chicago";
const today = localParts(new Date(), TZ).date;
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** A time of day (company time) some days from today: the automations are run "then". */
const at = (days: number, time: string) => zonedTime(plus(today, days), time, TZ);
const mailTo = (k: string) => all.filter((m) => m.to === email(k));
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550599", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `n_${suffix}_${++sentTexts}` }; },
  async inbound() { return []; },
});

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, headers: res.headers };
}
async function workOrder(customer: string, o: { title?: string; date?: string; service?: string } = {}) {
  const r = await call("POST", "/visits", "office", {
    title: o.title ?? "Round 3", customerId: ID[customer], propertyId: ID[`${customer}Home`], date: o.date ?? today, assigneeIds: [ID.tess],
    lines: [{ description: o.service === "aeration" ? "Core aeration" : "Fertilizer & weed control", serviceTypeId: ID[o.service ?? "fert"], quantity: 1, unitPriceCents: 6000 }],
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as string;
}
const complete = async (visitId: string, notes?: string) => { const r = await call("POST", `/visits/${visitId}/complete`, "tess", notes ? { notes } : {}); expect(r.status, JSON.stringify(r.body)).toBe(200); };
const own = async () => (await call("GET", "/customer-notices/options", "office")).body;
const turn = async (id: string, enabled: boolean) => expect((await call("POST", `/automations/${id}/enabled`, "owner", { enabled })).status).toBe(200);
const history = async (id: string) => ((await call("GET", `/automations/history?automationId=${id}`, "office")).body.rows as any[]).map((r) => [r.status, r.detail]);

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { all.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Notice Co", firstName: "Ava", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; ID.company = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Notice Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@notices.test", phone: "(405) 555-0500", timezone: TZ });
  expect((await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0599" })).status).toBe(200);
  for (const [k, first, role] of [["office", "Olive", "manager"], ["tess", "Tess", "employee"]] as const) {
    ID[k] = (await call("POST", "/employees", "owner", { firstName: first, lastName: "Staff", email: email(k), password: "password123", role })).body.id;
    T[k] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(k), password: "password123" } })).json().token;
  }
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer & weed control" })).body.id;
  ID.aeration = (await call("POST", "/service-types", "owner", { name: "Core aeration" })).body.id;
  expect(ID.fert && ID.aeration).toBeTruthy();
  const mk = async (key: string, body: Record<string, unknown>, street: string) => {
    const c = await call("POST", "/customers", "office", { ...body, property: { street, city: "Norman", zip: "73069" } });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    ID[key] = c.body.id; ID[`${key}Home`] = c.body.propertyId;
  };
  await mk("pat", { firstName: "Pat", lastName: "Pine", email: email("pat"), preferredContact: ["email"] }, "10 Home St");
  await mk("tia", { firstName: "Tia", lastName: "Teal", phone: "(405) 555-0511", preferredContact: ["text"] }, "30 Text St");
  await mk("cal", { firstName: "Cal", lastName: "Cole", phone: "(405) 555-0522", preferredContact: ["call"] }, "40 Call Ct");
  await mk("eve", { firstName: "Eve", lastName: "Elm", email: email("eve"), preferredContact: ["email"] }, "50 Other Ave");
});

afterAll(async () => {
  setEmailTransport(null); setTextingProvider(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("reminders, the service summary and review requests", () => {
  it("come ready-made and switched off, and can't be deleted", async () => {
    const o = await own();
    expect(o.automations).toMatchObject({
      reminder: { name: "Service reminder (Crewdesk)", enabled: false, kind: "simple" },
      done: { name: "Service completed (Crewdesk)", enabled: false, kind: "sequence" },
      review: { name: "Review request (Crewdesk)", enabled: false, kind: "sequence" },
    });
    expect(o.options).toEqual({ arrivalFromRoute: false, summaryProducts: true, summaryNotes: false, summaryPhotos: true, reviewServiceIds: [] });
    expect(o.reviewUrl).toBeNull();
    expect(o.services.map((s: any) => s.name)).toEqual(["Core aeration", "Fertilizer & weed control"]);
    for (const k of ["reminder", "done", "review"]) ID[k] = o.automations[k].id;
    const list = (await call("GET", "/automations", "office")).body.automations as any[];
    expect(list.filter((a) => a.system).map((a) => a.name).sort()).toEqual(["Card on file needed (Crewdesk)", "Failed payment (Crewdesk)", "On my way (Crewdesk)", "Review request (Crewdesk)", "Service completed (Crewdesk)", "Service reminder (Crewdesk)"]);
    const gone = await call("DELETE", `/automations/${ID.reminder}`, "owner");
    expect(gone.status).toBe(400);
    // Nothing goes while they're off.
    const wo = await workOrder("pat", { date: plus(today, 1) });
    await runAutomations(at(0, "09:30"));
    expect(mailTo("pat")).toEqual([]);
    await db.delete(visits).where(eq(visits.id, wo));
    // A tech can't see or change the choices.
    expect((await call("GET", "/customer-notices/options", "tess")).status).toBe(403);
    expect((await call("PUT", "/customer-notices/options", "office", { summaryNotes: true })).status).toBe(403);
  });

  it("reminds the day before at 9 AM, with the arrival window", async () => {
    await turn(ID.reminder, true);
    const [pat, tia, cal, far] = [await workOrder("pat", { date: plus(today, 1) }), await workOrder("tia", { date: plus(today, 1) }), await workOrder("cal", { date: plus(today, 1) }), await workOrder("eve", { date: plus(today, 2) })];
    await db.update(visits).set({ windowStart: "13:00", windowEnd: "15:00" }).where(eq(visits.id, pat));
    all.length = 0; texts.length = 0;
    expect((await runAutomations(at(0, "08:30"))).started).toBe(0);
    await runAutomations(at(0, "09:30"));
    await runAutomations(at(0, "11:00"));
    // Pat (email): her work order has its own appointment window.
    expect(mailTo("pat")).toHaveLength(1);
    expect(mailTo("pat")[0].subject).toMatch(/^Reminder: Notice Co is coming /);
    expect(mailTo("pat")[0].text).toMatch(/scheduled to service 10 Home St, Norman, OK 73069 on .+, arriving between 1:00 PM and 3:00 PM\./);
    // Tia (text): no window, so "during the day".
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatchObject({ to: "+14055550511" });
    expect(texts[0].body).toMatch(/^Hi Tia, a reminder from Notice Co: we're scheduled to service 30 Text St, Norman, OK 73069 on .+, arriving during the day\. /);
    // Cal prefers a phone call: left for the office. Eve's is two days out: not yet.
    expect(mailTo("eve")).toEqual([]);
    const h = await history(ID.reminder);
    expect(h.filter(([s]) => s === "done")).toHaveLength(2);
    expect(h.find(([s]) => s === "skipped")![1]).toBe("Cal Cole prefers a phone call, so nothing was sent");
    await turn(ID.reminder, false);
    for (const id of [pat, tia, cal, far]) await db.delete(visits).where(eq(visits.id, id));
  });

  it("says the service is complete, with a link to a summary page that needs no sign-in", async () => {
    await turn(ID.done, true);
    const [pat, tia] = [await workOrder("pat"), await workOrder("tia")];
    const next = await workOrder("pat", { title: "Round 4", date: plus(today, 30) });
    await complete(pat, "Dog was out back, skipped the side yard");
    await complete(tia);
    all.length = 0; texts.length = 0;
    await runAutomations(at(1, "10:00"));
    const mail = mailTo("pat")[0];
    expect(mail.subject).toBe("Your service is complete");
    const link = mail.html!.match(/href="(http:\/\/localhost:3000\/service\/[A-Za-z0-9_-]{16})"/)![1];
    expect(mail.html).toContain("See what we did");
    expect(texts[0].body).toMatch(/^Hi Tia, Notice Co has completed your service at 30 Text St, Norman, OK 73069\. See what we did: http:\/\/localhost:3000\/service\/[A-Za-z0-9_-]{16}$/);
    const token = link.split("/").pop()!;
    // The page's data: no sign-in, no prices, no crew notes unless the office chose that.
    const page = await call("GET", `/public/service/${token}`, null);
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({
      company: { name: "Notice Co", phone: "(405) 555-0500", canText: true }, completedOn: today, completedTime: expect.stringMatching(/^\d{1,2}:\d{2}\s[AP]M$/), address: "10 Home St, Norman, OK 73069", title: "Round 3",
      services: ["Fertilizer & weed control"], by: "Tess", products: [], notes: null, next: { date: plus(today, 30), title: "Round 4" },
    });
    // Ids left out: a random one can hold "6000" (it did once: "f60003bd-…").
    expect(JSON.stringify(page.body).replace(/"id":"[^"]*"/g, "")).not.toMatch(/6000|60\.00|Dog was out/);
    // What was applied shows once a record is there (a voided record doesn't).
    const record = async (voided: boolean, name: string) => {
      const [r] = await db.insert(applicationRecords).values({ companyId: ID.company, visitId: pat, companyName: "Notice Co", applicatorName: "Tess Staff", customerName: "Pat Pine", appliedOn: today, treatedArea: "lawn", voidedAt: voided ? new Date() : null }).returning();
      await db.insert(applicationRecordProducts).values({ recordId: r.id, tradeName: name, ratePer1000: 1, unit: "oz", amount: 5, targets: "Broadleaf weeds" });
    };
    await record(false, "Weed-B-Gone Pro");
    await record(true, "Wrong Product");
    expect((await call("GET", `/public/service/${token}`, null)).body.products).toEqual([{ name: "Weed-B-Gone Pro", area: "Lawn", targets: "Broadleaf weeds" }]);
    // The office's choices: show the crew's notes, hide the products.
    const saved = await call("PUT", "/customer-notices/options", "owner", { summaryNotes: true, summaryProducts: false });
    expect(saved.body.options).toMatchObject({ summaryNotes: true, summaryProducts: false, arrivalFromRoute: false });
    expect((await call("GET", `/public/service/${token}`, null)).body).toMatchObject({ notes: "Dog was out back, skipped the side yard", products: null });
    // A made-up link shows nothing, and so does a work order opened again.
    expect((await call("GET", "/public/service/AAAAAAAAAAAAAAAA", null)).status).toBe(404);
    await db.update(visits).set({ status: "open" }).where(eq(visits.id, pat));
    expect((await call("GET", `/public/service/${token}`, null)).status).toBe(404);
    await db.update(visits).set({ status: "completed" }).where(eq(visits.id, pat));
    await turn(ID.done, false);
    await db.delete(visits).where(eq(visits.id, next));
    await call("PUT", "/customer-notices/options", "owner", { summaryNotes: false, summaryProducts: true });
  });

  it("asks for a review once a season, only after the services picked, and counts clicks on its link", async () => {
    const hist = () => history(ID.review);
    // The link has to be a web address.
    expect((await call("PUT", "/customer-notices/options", "owner", { reviewUrl: "javascript:alert(1)" })).status).toBe(400);
    await turn(ID.review, true);
    // With no link set, it says so rather than send a request with nowhere to go.
    await complete(await workOrder("eve"));
    await runAutomations(at(1, "10:00"));
    await runAutomations(at(2, "11:00"));
    expect(await hist()).toEqual([["failed", "No review link is set (Marketing → Reviews)"]]);
    expect((await call("PUT", "/customer-notices/options", "owner", { reviewUrl: "https://g.page/r/notice-co/review", reviewServiceIds: [ID.fert, "00000000-0000-4000-8000-000000000000"] })).body)
      .toMatchObject({ reviewUrl: "https://g.page/r/notice-co/review", options: { reviewServiceIds: [ID.fert] } });

    // Aeration isn't one of the services picked; fertilizer is.
    await complete(await workOrder("pat", { service: "aeration", title: "Aeration" }));
    const fert = await workOrder("pat", { title: "Round 5" });
    await complete(fert);
    await complete(await workOrder("tia"));
    await complete(await workOrder("cal"));
    all.length = 0; texts.length = 0;
    // It waits a day from when the work order was completed: an hour on, nothing has gone.
    await runAutomations(new Date(Date.now() + 3_600_000));
    expect(mailTo("pat")).toEqual([]);
    expect(texts).toEqual([]);
    await runAutomations(at(4, "11:00"));
    const h = await hist();
    expect(h.filter(([, d]) => d === "None of the services picked for review requests is on this work order")).toHaveLength(1);
    expect(h.some(([s, d]) => s === "skipped" && d === "Cal Cole prefers a phone call, so nothing was sent")).toBe(true);
    expect(h.filter(([s, d]) => s === "done" && /^Review request sent to /.test(d))).toHaveLength(2);
    // Pat's email and Tia's text carry a link of their own, not the review page itself.
    expect(mailTo("pat")).toHaveLength(1);
    expect(mailTo("pat")[0].subject).toBe("How did we do?");
    const link = mailTo("pat")[0].html!.match(/href="(http:\/\/localhost:4000\/public\/t\/r\/[A-Za-z0-9_-]{12})"/)![1];
    expect(mailTo("pat")[0].html).not.toContain("g.page");
    expect(texts.map((t) => t.to)).toEqual(["+14055550511"]);
    expect(texts[0].body).toMatch(/leave us a review\? http:\/\/localhost:4000\/public\/t\/r\/[A-Za-z0-9_-]{12} If anything wasn't right/);

    // The report: two asked, nobody has clicked.
    const season = today.slice(0, 4);
    const report = async () => (await call("GET", "/customer-notices/reviews", "office")).body;
    let r = await report();
    expect(r).toMatchObject({ season, asked: 2, clicked: 0, byText: 1, byEmail: 1 });
    expect(r.rows.map((x: any) => [x.customer, x.service, x.byEmail, x.byText, x.clicks]).sort()).toEqual([["Pat Pine", "Round 5", true, false, 0], ["Tia Teal", "Round 3", false, true, 0]]);
    // Pat clicks (twice): she's sent on to the review page, and it's counted.
    const path = link.replace("http://localhost:4000", "");
    const click = await call("GET", path, null);
    expect(click.status).toBe(302);
    expect(click.headers.location).toBe("https://g.page/r/notice-co/review");
    await call("GET", path, null);
    r = await report();
    expect(r).toMatchObject({ asked: 2, clicked: 1 });
    expect(r.rows.find((x: any) => x.customer === "Pat Pine")).toMatchObject({ clicks: 2 });
    expect(r.rows.find((x: any) => x.customer === "Pat Pine").clickedAt).toBeTruthy();
    expect((await call("GET", "/public/t/r/nosuchtoken12", null)).status).toBe(404);

    // Her next service the same season: not asked again.
    await complete(await workOrder("pat", { title: "Round 6" }));
    all.length = 0;
    await runAutomations(at(5, "10:00"));
    await runAutomations(at(6, "11:00"));
    expect(mailTo("pat")).toEqual([]);
    expect((await hist()).some(([s, d]) => s === "skipped" && d === `Pat Pine was already asked for a review this season (${season})`)).toBe(true);
    expect((await report()).asked).toBe(2);
    // Next season she can be asked again: last season's request doesn't stand in the way.
    await db.update(reviewRequests).set({ season: String(Number(season) - 1) }).where(eq(reviewRequests.customerId, ID.pat));
    await complete(await workOrder("pat", { title: "Round 7" }));
    await runAutomations(at(6, "12:00"));
    await runAutomations(at(7, "13:00"));
    expect(mailTo("pat")).toHaveLength(1);
    expect((await report()).seasons).toEqual([season, String(Number(season) - 1)]);
    expect((await call("GET", `/customer-notices/reviews?season=${Number(season) - 1}`, "office")).body).toMatchObject({ asked: 1, clicked: 1 });
    await turn(ID.review, false);
  });
});
