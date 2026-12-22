/**
 * "On my way": the tech taps it on a stop and the customer is told at once. Crewdesk's own automation is the
 * master switch (shipped off; while it's off there's no button). It goes by the customer's preferred contact,
 * once per stop, to tenants ticked for service notifications too, with nothing sent when it's turned off for the
 * customer or the property, or before 7 AM. And one automation turned off or on for many properties at once.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { automationRuns, automationSteps, automations, properties, visits } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { runAutomations } from "../src/lib/automations";
import { ON_MY_WAY_CLOCK } from "../src/lib/onMyWay";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { TEXT_QUEUE, setTextingProvider } from "../src/lib/texting";
import { localParts, zonedTime } from "../src/lib/tz";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@omw.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const all: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
let sentTexts = 0;
const mails = () => all.filter((m) => ["pat", "tia", "cal", "sam"].some((k) => m.to === email(k)));
/** An automation counts from when it was switched on: put that at a time of day (today), just before a tap. */
const onSince = (id: string, time: string) => db.update(automations).set({ enabledAt: zonedTime(today, time, TZ) }).where(eq(automations.id, id));
const KEY = `omw-key-${suffix}`;
const TZ = "America/Chicago";
const today = localParts(new Date(), TZ).date;
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The clock for On my way: a time of day today, a little later each time it's set (each tap is its own moment). */
let ticks = 0;
const clockAt = (time: string, day = today) => { const at = new Date(zonedTime(day, time, TZ).getTime() + ++ticks * 1000); ON_MY_WAY_CLOCK.now = () => at; };
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550199", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `m_${suffix}_${++sentTexts}` }; },
  async inbound() { return []; },
});

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
/** A work order for one of Tess's stops (today unless said). */
async function stop(customer: string, propertyId: string, title = "Round 3", date = today, assigneeIds = [ID.tess]) {
  const r = await call("POST", "/visits", "office", { title, customerId: ID[customer], propertyId, date, assigneeIds, lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 6000 }] });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id as string;
}
const tap = (visitId: string, who = "tess") => call("POST", `/visits/${visitId}/on-my-way`, who);
const mine = async (visitId: string) => ((await call("GET", `/visits?mine=true&status=active&to=${plus(today, 8)}`, "tess")).body.items as any[]).find((v) => v.id === visitId);
const cond = (key: string) => ({ key, tagIds: [], categoryIds: [], serviceIds: [] });
const act = (action: string, more: Record<string, unknown> = {}) => ({ waitMinutes: 0, action, templateId: null, employeeIds: [], tagId: null, todoTitle: null, ...more });

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { all.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Way Co", firstName: "Ava", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; ID.company = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Way Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@omw.test", phone: "(405) 555-0100", timezone: TZ });
  expect((await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0199" })).status).toBe(200);
  for (const [k, first, role] of [["office", "Olive", "manager"], ["tess", "Tess", "employee"], ["tom", "Tom", "employee"]] as const) {
    ID[k] = (await call("POST", "/employees", "owner", { firstName: first, lastName: "Staff", email: email(k), password: "password123", role })).body.id;
    T[k] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(k), password: "password123" } })).json().token;
  }
  const mk = async (key: string, body: Record<string, unknown>, street: string) => {
    const c = await call("POST", "/customers", "office", { ...body, property: { street, city: "Norman", zip: "73069" } });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    ID[key] = c.body.id;
    ID[`${key}Home`] = (await call("GET", `/customers/${c.body.id}`, "office")).body.properties[0].id;
  };
  await mk("pat", { firstName: "Pat", lastName: "Pine", email: email("pat"), preferredContact: ["email"] }, "10 Home St");
  await mk("tia", { firstName: "Tia", lastName: "Teal", phone: "(405) 555-0111", preferredContact: ["text"] }, "30 Text St");
  await mk("cal", { firstName: "Cal", lastName: "Cole", phone: "(405) 555-0122", preferredContact: ["call"] }, "40 Call Ct");
  await mk("sam", { firstName: "Sam", lastName: "Sage", email: email("sam") }, "50 Tenant Trl");
  ID.rental = (await call("POST", "/properties", "office", { street: "20 Rental Rd", city: "Norman", zip: "73069", billToCustomerId: ID.pat })).body.id;
});

afterAll(async () => {
  setEmailTransport(null); setTextingProvider(null);
  ON_MY_WAY_CLOCK.now = () => new Date();
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("On my way", () => {
  it("Crewdesk's own automation is there, switched off; while it's off there's no button and a tap is refused", async () => {
    const list = (await call("GET", "/automations", "owner")).body.automations as any[];
    expect(list.filter((a) => a.system).map((a) => [a.name, a.kind, a.enabled]).sort()).toEqual([["Card on file needed (Crewdesk)", "sequence", false], ["Failed payment (Crewdesk)", "sequence", false], ["On my way (Crewdesk)", "sequence", false], ["Review request (Crewdesk)", "sequence", false], ["Service completed (Crewdesk)", "sequence", false], ["Service reminder (Crewdesk)", "simple", false]]);
    const omw = list.find((a) => a.name === "On my way (Crewdesk)");
    ID.omw = omw.id;
    expect(omw.def.blocks).toHaveLength(1);
    expect(omw.def.blocks[0].trigger.key).toBe("visit_on_the_way");
    expect(omw.def.blocks[0].actions.map((a: any) => [a.action, a.waitMinutes, !!a.templateId, !!a.textTemplateId])).toEqual([["message_customer", 0, true, true]]);
    expect(omw.problems).toEqual([]);
    expect((await call("DELETE", `/automations/${omw.id}`, "owner")).body.error).toMatch(/can't be deleted/);
    // Looking again makes no second one.
    expect(((await call("GET", "/automations", "owner")).body.automations as any[]).filter((a) => a.system)).toHaveLength(6);
    ID.patStop = await stop("pat", ID.patHome);
    expect(await mine(ID.patStop)).toMatchObject({ canOnMyWay: false, onTheWay: null });
    clockAt("08:00");
    const r = await tap(ID.patStop);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/isn't switched on/);
  });

  it("switched on: the tech taps, and the customer is told at once by their preferred contact, once", async () => {
    expect((await call("POST", `/automations/${ID.omw}/enabled`, "owner", { enabled: true })).body).toMatchObject({ enabled: true });
    // As if it had been on since yesterday (the test's clock is a time of day today).
    await db.update(automations).set({ enabledAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(automations.id, ID.omw));
    expect(await mine(ID.patStop)).toMatchObject({ canOnMyWay: true, onTheWay: null, customer: { prefersCall: false } });
    all.length = 0; texts.length = 0;
    clockAt("08:01");
    const r = await tap(ID.patStop);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.told).toEqual([expect.stringMatching(new RegExp(`^Message sent to Pat Pine by email at ${email("pat")} \\("Way Co is on the way"\\) successfully$`))]);
    expect(r.body).toMatchObject({ canOnMyWay: false, onTheWay: { by: "Tess Staff" } });
    const mail = mails().find((m) => m.to === email("pat"))!;
    expect(mail.subject).toBe("Way Co is on the way");
    expect(mail.html).toContain("Tess from Way Co is on the way to 10 Home St, Norman, OK 73069.");
    expect(mail.html).not.toMatch(/minutes|arriv/i);
    expect(texts).toHaveLength(0);
    // Once: a second tap is refused, and the next check of the automations sends nothing more.
    const again = await tap(ID.patStop);
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/already tapped/);
    await runAutomations(new Date(ON_MY_WAY_CLOCK.now().getTime() + 5 * 60_000));
    expect(mails().filter((m) => m.to === email("pat"))).toHaveLength(1);
    expect(await mine(ID.patStop)).toMatchObject({ canOnMyWay: false, onTheWay: { by: "Tess Staff" } });

    // Tia prefers a text.
    const tia = await stop("tia", ID.tiaHome);
    clockAt("08:05");
    const t = await tap(tia);
    expect(t.body.told).toEqual([expect.stringMatching(/^Message sent to Tia Teal by text at .*0111 successfully$/)]);
    expect(texts).toEqual([{ to: expect.stringMatching(/4055550111$/), body: "Hi Tia, Tess from Way Co is on the way to 30 Text St, Norman, OK 73069." }]);

    // Cal would rather be phoned: nothing is sent, and the tech is told to call.
    const cal = await stop("cal", ID.calHome);
    expect(await mine(cal)).toMatchObject({ canOnMyWay: true, customer: { prefersCall: true } });
    all.length = 0; texts.length = 0;
    clockAt("08:10");
    const c = await tap(cal);
    expect(c.status).toBe(200);
    expect(c.body.told).toEqual(["Cal Cole prefers a phone call, so nothing was sent", "Call ahead: Cal Cole at (405) 555-0122"]);
    expect([mails().length, texts.length]).toEqual([0, 0]);
    expect(c.body.onTheWay).toMatchObject({ by: "Tess Staff" });
  });

  it("only the crew on the stop or a manager can tap it, and only for a stop of today's that's still open", async () => {
    const mineOnly = await stop("pat", ID.patHome, "Aeration");
    // Tom isn't on it: to him it isn't there.
    expect((await tap(mineOnly, "tom")).status).toBe(404);
    const tomorrow = await stop("tia", ID.tiaHome, "Round 4", plus(today, 1));
    clockAt("08:15");
    const early = await tap(tomorrow);
    expect(early.status).toBe(400);
    expect(early.body.error).toMatch(/On my way is for today's stops/);
    expect((await mine(tomorrow)).canOnMyWay).toBe(false);
    // Already there: no need to say so.
    const there = await stop("cal", ID.calHome, "Grub control");
    await call("POST", `/visits/${there}/start`, "tess");
    const late = await tap(there);
    expect(late.status).toBe(400);
    expect(late.body.error).toMatch(/on site|in progress/i);
    // The office can tap it for the crew; the message still names who tapped.
    all.length = 0;
    clockAt("08:20");
    const byOffice = await tap(mineOnly, "office");
    expect(byOffice.status, JSON.stringify(byOffice.body)).toBe(200);
    expect(byOffice.body.onTheWay).toMatchObject({ by: "Olive Staff" });
    expect(mails().find((m) => m.to === email("pat"))!.html).toContain("Olive from Way Co is on the way");
  });

  it("two work orders at one address are one stop: both are marked and the customer hears once", async () => {
    const [a, b] = [await stop("pat", ID.rental, "Round 3"), await stop("pat", ID.rental, "Grub control")];
    // Tom's work order there today is his own stop.
    const toms = await stop("pat", ID.rental, "Tree spray", today, [ID.tom]);
    all.length = 0;
    clockAt("08:30");
    const r = await tap(a);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await mine(b)).toMatchObject({ canOnMyWay: false, onTheWay: { by: "Tess Staff" } });
    expect(mails().filter((m) => m.to === email("pat"))).toHaveLength(1);
    expect((await tap(b)).body.error).toMatch(/already tapped/);
    const [tomRow] = await db.select({ at: visits.onTheWayAt }).from(visits).where(eq(visits.id, toms));
    expect(tomRow.at).toBeNull();
    clockAt("08:40");
    expect((await tap(toms, "tom")).status).toBe(200);
    expect(mails().filter((m) => m.to === email("pat"))).toHaveLength(2);
    expect(mails().at(-1)!.html).toContain("Tom from Way Co is on the way to 20 Rental Rd");
  });

  it("a tenant ticked for service notifications is told too, whatever the customer's own preference", async () => {
    const tina = await call("POST", `/properties/${ID.samHome}/contacts`, "office", { firstName: "Tina", lastName: "Tenant", cellPhone: "(405) 555-0133", formOfContact: "text", notify: true });
    expect(tina.status, JSON.stringify(tina.body)).toBe(200);
    const s = await stop("sam", ID.samHome);
    all.length = 0; texts.length = 0;
    clockAt("09:00");
    const r = await tap(s);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.told[0]).toMatch(/^Message sent to Sam Sage by email .* successfully\. Also their contacts: Tina Tenant \(tenant\) by text$/);
    expect(mails().filter((m) => m.to === email("sam"))).toHaveLength(1);
    expect(texts).toEqual([{ to: expect.stringMatching(/4055550133$/), body: "Tess from Way Co is on the way to 50 Tenant Trl, Norman, OK 73069. Reply STOP to opt out." }]);
    // Cal prefers a call, but a tenant at Cal's address still hears.
    await call("POST", `/properties/${ID.calHome}/contacts`, "office", { firstName: "Ren", lastName: "Renter", cellPhone: "(405) 555-0144", formOfContact: "text", notify: true });
    const c = await stop("cal", ID.calHome, "Round 5");
    texts.length = 0;
    clockAt("09:05");
    const told = (await tap(c)).body.told;
    expect(told[0]).toBe("Cal Cole prefers a phone call, so nothing was sent. Also their contacts: Ren Renter (tenant) by text");
    expect(texts.map((t) => t.to)).toEqual([expect.stringMatching(/4055550144$/)]);
  });

  it("the customer's own contact ticked for service notifications (a spouse) is told too, by text to their cell", async () => {
    expect((await call("PUT", `/customers/${ID.sam}`, "office", { firstName: "Sam", lastName: "Sage", email: email("sam"),
      contacts: [{ name: "Willa Sage", relation: "Spouse", phone: "(405) 555-0155", notify: true }, { name: "Accounts", email: email("acct") }] })).status).toBe(200);
    const s = await stop("sam", ID.samHome, "Round 7");
    texts.length = 0;
    clockAt("09:10");
    const told = (await tap(s)).body.told;
    expect(told[0]).toMatch(/Also their contacts: Tina Tenant \(tenant\) by text; Willa Sage \(spouse\) by text$/);
    expect(texts.map((t) => t.to).sort()).toEqual([expect.stringMatching(/4055550133$/), expect.stringMatching(/4055550155$/)].sort());
    expect(texts.find((t) => t.to.endsWith("4055550155"))!.body).toBe("Tess from Way Co is on the way to 50 Tenant Trl, Norman, OK 73069. Reply STOP to opt out.");
  });

  it("turned off for the property or for the customer: nothing is sent to anyone, and the stop is still marked", async () => {
    await call("PUT", `/automations/property/${ID.samHome}/${ID.omw}`, "office", { on: false });
    const s = await stop("sam", ID.samHome, "Round 6");
    all.length = 0; texts.length = 0;
    clockAt("09:30");
    const r = await tap(s);
    expect(r.status).toBe(200);
    expect(r.body.told).toEqual(["Nothing was sent: turned off for this property"]);
    expect(r.body.onTheWay).toMatchObject({ by: "Tess Staff" });
    expect([mails().length, texts.length]).toEqual([0, 0]);
    await call("PUT", `/automations/property/${ID.samHome}/${ID.omw}`, "office", { on: true });
    await call("PUT", `/automations/customer/${ID.tia}/${ID.omw}`, "office", { on: false });
    const t = await stop("tia", ID.tiaHome, "Round 6");
    clockAt("09:35");
    expect((await tap(t)).body.told).toEqual(["Nothing was sent: turned off for this customer"]);
    expect(texts).toHaveLength(0);
    await call("PUT", `/automations/customer/${ID.tia}/${ID.omw}`, "office", { on: true });
  });

  it("before 7 AM no text goes (it would arrive after the tech does); an email still does", async () => {
    const t = await stop("tia", ID.tiaHome, "Early round");
    all.length = 0; texts.length = 0;
    clockAt("06:30");
    expect((await tap(t)).body.told).toEqual(["Nothing was sent: it's outside 7 AM to 8 PM"]);
    expect(texts).toHaveLength(0);
    const p = await stop("pat", ID.patHome, "Early round");
    clockAt("06:35");
    expect((await tap(p)).body.told[0]).toMatch(/^Message sent to Pat Pine by email/);
    // From 7 AM a text goes (the other automations wait for 9).
    const t2 = await stop("tia", ID.tiaHome, "Seven o'clock round");
    clockAt("07:05");
    expect((await tap(t2)).body.told[0]).toMatch(/^Message sent to Tia Teal by text/);
    expect(texts).toHaveLength(1);
  });

  it("an automation the office makes with the same trigger is a master switch too", async () => {
    await call("POST", `/automations/${ID.omw}/enabled`, "owner", { enabled: false });
    const fresh = await stop("pat", ID.patHome, "Last round");
    expect((await mine(fresh)).canOnMyWay).toBe(false);
    const tpl = (await call("POST", "/templates", "owner", { channel: "email", audience: "customer", name: "Heading over", subject: "Heading over", body: "<p>See you soon, {{CUSTOMER_FIRST_NAME}}.</p>" })).body.id;
    const own = await call("POST", "/automations", "owner", { kind: "simple", name: "Our own on-the-way note", enabled: true, trigger: cond("visit_on_the_way"), action: act("email_customer", { templateId: tpl }) });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    await onSince(own.body.id, "14:59");
    expect((await mine(fresh)).canOnMyWay).toBe(true);
    all.length = 0;
    clockAt("15:00");
    expect((await tap(fresh)).body.told[0]).toMatch(/"Heading over"/);
    expect(mails().map((m) => m.subject)).toEqual(["Heading over"]);
    await call("POST", `/automations/${own.body.id}/enabled`, "owner", { enabled: false });
    ID.own = own.body.id;
  });
});

describe("one automation off or on for many properties at once", () => {
  const off = async (id: string) => (await db.select({ off: properties.automationOffIds }).from(properties).where(eq(properties.id, id)))[0].off;
  const bulk = (automationId: string, body: unknown, who = "office") => call("POST", `/automations/${automationId}/properties`, who, body);

  it("the ticked properties: turned off, with a count of the ones that already were", async () => {
    const r = await bulk(ID.omw, { on: false, ids: [ID.patHome, ID.rental, ID.tiaHome] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ ok: true, off: true, total: 3, changed: 3, already: 0, stopped: 0 });
    expect(await off(ID.rental)).toEqual([ID.omw]);
    expect(await off(ID.calHome)).toEqual([]);
    // Again, with one more: only the new one changes, and nothing is listed twice.
    expect((await bulk(ID.omw, { on: false, ids: [ID.patHome, ID.rental, ID.calHome] })).body).toMatchObject({ total: 3, changed: 1, already: 2 });
    expect(await off(ID.patHome)).toEqual([ID.omw]);
    expect((await call("GET", `/properties?status=all&automationOff=${ID.omw}`, "office")).body.rows.map((p: any) => p.street)).toEqual(["10 Home St", "20 Rental Rd", "30 Text St", "40 Call Ct"]);
    expect(((await call("GET", "/automations", "office")).body.automations as any[]).find((a) => a.id === ID.omw).offFor).toEqual({ customers: 0, properties: 4 });
  });

  it("everything the Properties list's filters match: back on, by the same filters", async () => {
    // Just the ones whose address has "Rental" in it.
    expect((await bulk(ID.omw, { on: true, match: { status: "all", q: "Rental" } })).body).toMatchObject({ off: false, total: 1, changed: 1, already: 0 });
    expect(await off(ID.rental)).toEqual([]);
    // Everything that has it off.
    const r = await bulk(ID.omw, { on: true, match: { status: "all", automationOff: ID.omw } });
    expect(r.body).toMatchObject({ total: 3, changed: 3, already: 0 });
    expect((await call("GET", `/properties?status=all&automationOff=${ID.omw}`, "office")).body.rows).toEqual([]);
    // Every property: off for all five.
    expect((await bulk(ID.omw, { on: false, match: { status: "all" } })).body).toMatchObject({ total: 5, changed: 5 });
    expect((await bulk(ID.omw, { on: true, match: { status: "all" } })).body).toMatchObject({ total: 5, changed: 5 });
    // The Cell phone filter: the bill-to's cell phone on file or not, in the list and in "all that match" (Tia and Cal have one).
    const cell = async (v: string) => (await call("GET", `/properties?status=all&cell=${v}`, "office")).body.rows.map((p: any) => p.street);
    expect(await cell("with")).toEqual(["30 Text St", "40 Call Ct"]);
    expect(await cell("without")).toEqual(["10 Home St", "20 Rental Rd", "50 Tenant Trl"]);
    expect((await bulk(ID.omw, { on: false, match: { status: "all", cell: "with" } })).body).toMatchObject({ total: 2, changed: 2 });
    expect(await off(ID.tiaHome)).toEqual([ID.omw]);
    expect(await off(ID.patHome)).toEqual([]);
    expect((await bulk(ID.omw, { on: true, match: { status: "all", cell: "with" } })).body).toMatchObject({ total: 2, changed: 2 });
  });

  it("what was waiting at those properties is stopped; the rest carries on", async () => {
    const tpl = (await call("POST", "/templates", "owner", { channel: "email", audience: "customer", name: "On the way, and after", subject: "On the way, and after", body: "<p>Hi.</p>" })).body.id;
    const seq = await call("POST", "/automations", "owner", {
      kind: "sequence", name: "On the way, then a follow-up", enabled: true,
      blocks: [{ trigger: cond("visit_on_the_way"), when: [], actions: [act("email_customer", { templateId: tpl }), act("email_customer", { templateId: tpl, waitMinutes: 1440 })] }], stops: [], stopActions: [],
    });
    expect(seq.status, JSON.stringify(seq.body)).toBe(200);
    await onSince(seq.body.id, "15:59");
    const [p, s] = [await stop("pat", ID.patHome, "Bulk round"), await stop("sam", ID.samHome, "Bulk round")];
    clockAt("16:00"); expect((await tap(p)).status).toBe(200);
    clockAt("16:01"); expect((await tap(s)).status).toBe(200);
    const runs = async () => (await db.select().from(automationRuns).where(and(eq(automationRuns.automationId, seq.body.id)))).map((r) => [r.subjectId, r.status, r.reason]);
    expect((await runs()).sort()).toEqual([[p, "running", null], [s, "running", null]].sort());
    expect((await bulk(seq.body.id, { on: false, ids: [ID.patHome] })).body).toMatchObject({ changed: 1, stopped: 1 });
    expect((await runs()).sort()).toEqual([[p, "stopped", "Turned off for this property"], [s, "running", null]].sort());
    const [run] = await db.select().from(automationRuns).where(and(eq(automationRuns.automationId, seq.body.id), eq(automationRuns.subjectId, p)));
    expect((await db.select().from(automationSteps).where(eq(automationSteps.runId, run.id)).orderBy(automationSteps.idx)).map((x) => x.status)).toEqual(["done", "stopped"]);
    await call("POST", `/automations/${seq.body.id}/enabled`, "owner", { enabled: false });
  });

  it("managers and up; the properties must be the company's; one about the customer as a whole is refused", async () => {
    expect((await bulk(ID.omw, { on: false, ids: [ID.patHome] }, "tess")).status).toBe(403);
    expect((await bulk(ID.omw, { on: false, ids: ["00000000-0000-4000-8000-000000000000"] })).status).toBe(404);
    expect((await bulk("00000000-0000-4000-8000-000000000000", { on: false, ids: [ID.patHome] })).status).toBe(404);
    expect((await bulk(ID.omw, { on: false })).status).toBe(400);
    expect((await bulk(ID.omw, { on: false, ids: [ID.patHome], match: { status: "all" } })).status).toBe(400);
    const tpl = (await call("POST", "/templates", "owner", { channel: "email", audience: "customer", name: "Welcome", subject: "Welcome", body: "<p>Hi.</p>" })).body.id;
    const hello = (await call("POST", "/automations", "owner", { kind: "simple", name: "Hello", enabled: false, trigger: cond("customer_added"), action: act("email_customer", { templateId: tpl }) })).body.id;
    const no = await bulk(hello, { on: false, ids: [ID.patHome] });
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/about the customer as a whole/);
    expect(await off(ID.patHome)).not.toContain(hello);
    // Another company's properties aren't touched by "everything that matches".
    const other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Elsewhere Co", firstName: "Eli", lastName: "Else", email: email("else"), password: "password123" } })).json();
    const theirs = (await app.inject({ method: "GET", url: "/automations", headers: { authorization: `Bearer ${other.token}` } })).json().automations.find((a: any) => a.name === "On my way (Crewdesk)");
    const res = await app.inject({ method: "POST", url: `/automations/${theirs.id}/properties`, payload: { on: false, match: { status: "all" } }, headers: { authorization: `Bearer ${other.token}` } });
    expect(res.json()).toMatchObject({ total: 0, changed: 0 });
    expect(await off(ID.calHome)).toEqual([]);
  });

  it("a stop moved to another day can be tapped again there", async () => {
    await call("POST", `/automations/${ID.omw}/enabled`, "owner", { enabled: true });
    const tomorrow = plus(today, 1);
    // On since just before this tap: the taps made while it was off stay unanswered.
    await db.update(automations).set({ enabledAt: zonedTime(tomorrow, "08:59", TZ) }).where(eq(automations.id, ID.omw));
    await db.update(visits).set({ date: tomorrow }).where(eq(visits.id, ID.patStop));
    all.length = 0;
    clockAt("09:00", tomorrow);
    const r = await tap(ID.patStop);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.told[0]).toMatch(/^Message sent to Pat Pine by email/);
    expect(mails().filter((m) => m.to === email("pat"))).toHaveLength(1);
    // And not twice there either.
    expect((await tap(ID.patStop)).body.error).toMatch(/already tapped/);
    await call("POST", `/automations/${ID.omw}/enabled`, "owner", { enabled: false });
  });
});
