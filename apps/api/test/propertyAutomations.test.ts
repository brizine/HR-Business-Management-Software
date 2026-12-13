/**
 * A property's own On / Off for automations (its page → Automations): what an automation would do about an
 * invoice, a declined payment, an estimate or a work order at that property is left out, while the customer's
 * other properties carry on; what was still waiting there is stopped; a property can be left out before an
 * automation is turned on for everyone; and ones about the customer as a whole are the customer's switch.
 * A customer can be left out ahead of time the same way, and a new bill-to turns the property's switches back on.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, inArray } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { automationEvents, automationRuns, automationSteps, properties } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { runAutomations } from "../src/lib/automations";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@propauto.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const all: EmailMessage[] = [];
/** Emails to this run's people (other test companies may be running automations too). */
const mine = () => all.filter((m) => m.to.includes(`-${suffix}@`));
let companyId = "";
let ticks = 0;
/** A check of the automations a couple of minutes on (each a little later than the last), so what just happened counts. */
const tick = () => runAutomations(new Date(Date.now() + ++ticks * 2 * 60_000));
/** A check as it would be this many days on. The checks after it are back at today, so a new wait starts from now. */
const daysOn = (days: number) => runAutomations(new Date(Date.now() + days * 86_400_000 + 3_600_000));

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const cond = (key: string) => ({ key, tagIds: [], categoryIds: [], serviceIds: [] });
const act = (action: string, more: Record<string, unknown> = {}) => ({ waitMinutes: 0, action, templateId: null, employeeIds: [], tagId: null, todoTitle: null, ...more });
const runsFor = (automationId: string) => db.select().from(automationRuns).where(eq(automationRuns.automationId, automationId));
const stepsOf = (runId: string) => db.select().from(automationSteps).where(eq(automationSteps.runId, runId)).orderBy(automationSteps.idx);
/** An invoice for one of Pat's properties, emailed (which is what counts as sent). */
async function sentInvoice(propertyId: string | null, cents = 5000, customerId = ID.pat) {
  const inv = await call("POST", "/invoices", "office", { customerId, ...(propertyId ? { propertyId } : {}), lines: [{ description: "Lawn service", quantity: 1, unitPriceCents: cents }] });
  expect(inv.status).toBe(200);
  expect((await call("POST", `/invoices/${inv.body.id}/send`, "office", { via: ["email"] })).status).toBe(200);
  return inv.body.id as string;
}
const card = async (propertyId: string) => (await call("GET", `/automations/property/${propertyId}`, "office")).body;
const row = async (propertyId: string, automationId: string) => (await card(propertyId)).automations.find((a: any) => a.id === automationId);
const turn = (propertyId: string, automationId: string, on: boolean, who = "office") => call("PUT", `/automations/property/${propertyId}/${automationId}`, who, { on });

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { all.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Prop Auto Co", firstName: "Ava", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Prop Auto Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@propauto.test", phone: "(405) 555-0100", timezone: "America/Chicago" });
  for (const [k, first, role] of [["office", "Olive", "manager"], ["tess", "Tess", "employee"]] as const) {
    await call("POST", "/employees", "owner", { firstName: first, lastName: "Staff", email: email(k), password: "password123", role });
    T[k] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(k), password: "password123" } })).json().token;
  }
  // Pat pays for two places: home, and a rental.
  const pat = await call("POST", "/customers", "office", { firstName: "Pat", lastName: "Pine", email: email("pat"), property: { street: "10 Home St", city: "Norman", zip: "73069" } });
  ID.pat = pat.body.id;
  ID.home = (await call("GET", `/customers/${ID.pat}`, "office")).body.properties[0].id;
  const rental = await call("POST", "/properties", "office", { street: "20 Rental Rd", city: "Norman", zip: "73069", billToCustomerId: ID.pat });
  expect(rental.status).toBe(200);
  ID.rental = rental.body.id;
  const tpl = async (name: string, subject: string) => (await call("POST", "/templates", "owner", { channel: "email", audience: "customer", name, subject, body: "<p>Hi {{CUSTOMER_FIRST_NAME}}.</p>" })).body.id as string;
  ID.tplThanks = await tpl("Invoice note", "About invoice {{INVOICE_NUMBER}}");
  ID.tplLater = await tpl("Invoice follow-up", "Still open: invoice {{INVOICE_NUMBER}}");
  ID.tplHello = await tpl("Welcome", "Welcome to {{COMPANY_NAME}}");
});

afterAll(async () => {
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("a property's own On / Off for automations", () => {
  it("lists what can be about the property, with the bill-to; ones about the customer as a whole are counted apart; managers and up", async () => {
    const note = await call("POST", "/automations", "owner", { kind: "simple", name: "Invoice note", enabled: true, trigger: cond("invoice_sent"), action: act("email_customer", { templateId: ID.tplThanks }) });
    const hello = await call("POST", "/automations", "owner", { kind: "simple", name: "Hello", enabled: true, trigger: cond("customer_added"), action: act("email_customer", { templateId: ID.tplHello }) });
    expect([note.status, hello.status]).toEqual([200, 200]);
    ID.note = note.body.id; ID.hello = hello.body.id;
    // Crewdesk's own Failed payment sequence is on a customer's tab though nobody has opened Resources → Automations.
    expect((await call("GET", `/automations/customer/${ID.pat}`, "office")).body.automations.filter((a: any) => a.system).map((a: any) => [a.name, a.enabled, a.off]).sort()).toEqual([["Card on file needed (Crewdesk)", false, false], ["Failed payment (Crewdesk)", false, false], ["On my way (Crewdesk)", false, false], ["Review request (Crewdesk)", false, false], ["Service completed (Crewdesk)", false, false], ["Service reminder (Crewdesk)", false, false]]);
    const c = await card(ID.rental);
    expect(c.billTo).toEqual({ id: ID.pat, name: "Pat Pine" });
    expect(c.automations.find((a: any) => a.id === ID.note)).toMatchObject({ name: "Invoice note", kind: "simple", enabled: true, off: false, customerOff: false, startsWhen: ["Invoice is Sent"] });
    // It's on the property's card too: off for everyone, as it ships.
    const failed = c.automations.find((a: any) => a.name === "Failed payment (Crewdesk)");
    expect(failed).toMatchObject({ kind: "sequence", enabled: false, off: false, startsWhen: ["Customer Payment was declined"] });
    ID.failed = failed.id;
    // A new customer isn't about a property.
    expect(c.automations.some((a: any) => a.id === ID.hello)).toBe(false);
    expect(c.others).toBe(1);
    // Ones that are on for everyone come first.
    expect(c.automations.map((a: any) => a.enabled)).toEqual([...c.automations.map((a: any) => a.enabled)].sort((x: boolean, y: boolean) => Number(y) - Number(x)));
    expect((await call("GET", `/automations/property/${ID.rental}`, "tess")).status).toBe(403);
    expect((await turn(ID.rental, ID.note, false, "tess")).status).toBe(403);
    expect((await call("GET", "/automations/property/00000000-0000-4000-8000-000000000000", "office")).status).toBe(404);
    // Another company's property isn't found.
    const other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Elsewhere Co", firstName: "Eli", lastName: "Else", email: email("else"), password: "password123" } })).json();
    expect((await app.inject({ method: "GET", url: `/automations/property/${ID.rental}`, headers: { authorization: `Bearer ${other.token}` } })).statusCode).toBe(404);
    expect((await app.inject({ method: "PUT", url: `/automations/property/${ID.rental}/${ID.note}`, payload: { on: false }, headers: { authorization: `Bearer ${other.token}` } })).statusCode).toBe(404);
  });

  it("turned off for one property: its invoice starts nothing, the customer's other property carries on, and the customer's tab says where it's off", async () => {
    expect((await turn(ID.rental, ID.note, false)).body).toMatchObject({ ok: true, off: true, stopped: 0 });
    // Twice is the same as once.
    await turn(ID.rental, ID.note, false);
    expect((await db.select({ off: properties.automationOffIds }).from(properties).where(eq(properties.id, ID.rental)))[0].off).toEqual([ID.note]);
    expect(await row(ID.rental, ID.note)).toMatchObject({ off: true, enabled: true });
    expect(await row(ID.home, ID.note)).toMatchObject({ off: false });
    all.length = 0;
    const [atRental, atHome, noProperty] = [await sentInvoice(ID.rental), await sentInvoice(ID.home), await sentInvoice(null)];
    await tick();
    const runs = await runsFor(ID.note);
    expect(runs.find((r) => r.subjectId === atRental)).toMatchObject({ status: "skipped", reason: "Turned off for this property" });
    expect(runs.find((r) => r.subjectId === atHome)).toMatchObject({ status: "done" });
    // An invoice with no property on it is nobody's exception.
    expect(runs.find((r) => r.subjectId === noProperty)).toMatchObject({ status: "done" });
    expect(mine().filter((m) => m.to === email("pat") && /^About invoice/.test(m.subject))).toHaveLength(2);
    // The customer's own tab: still on for Pat, with the property named.
    const tab = (await call("GET", `/automations/customer/${ID.pat}`, "office")).body.automations.find((a: any) => a.id === ID.note);
    expect(tab).toMatchObject({ off: false, offProperties: [{ id: ID.rental, address: "20 Rental Rd, Norman, OK 73069" }] });
    expect((await call("GET", `/automations/customer/${ID.pat}`, "office")).body.automations.find((a: any) => a.id === ID.hello).offProperties).toEqual([]);
    // Back on: the next invoice there gets its note; the one that was skipped stays skipped.
    expect((await turn(ID.rental, ID.note, true)).body).toMatchObject({ off: false });
    all.length = 0;
    const next = await sentInvoice(ID.rental);
    await tick();
    const after = await runsFor(ID.note);
    expect(after.find((r) => r.subjectId === next)).toMatchObject({ status: "done" });
    expect(after.find((r) => r.subjectId === atRental)).toMatchObject({ status: "skipped" });
    expect(mine().filter((m) => /^About invoice/.test(m.subject))).toHaveLength(1);
  });

  it("the customer's own switch still counts, and the property's card says so", async () => {
    await call("PUT", `/automations/customer/${ID.pat}/${ID.note}`, "office", { on: false });
    expect(await row(ID.home, ID.note)).toMatchObject({ off: false, customerOff: true, enabled: true });
    const inv = await sentInvoice(ID.home);
    await tick();
    expect((await runsFor(ID.note)).find((r) => r.subjectId === inv)).toMatchObject({ status: "skipped", reason: "Turned off for this customer" });
    await call("PUT", `/automations/customer/${ID.pat}/${ID.note}`, "office", { on: true });
    expect(await row(ID.home, ID.note)).toMatchObject({ customerOff: false });
    await call("POST", `/automations/${ID.note}/enabled`, "owner", { enabled: false });
  });

  it("turning one off stops what was waiting at that property, and nothing else", async () => {
    const seq = await call("POST", "/automations", "owner", {
      kind: "sequence", name: "Invoice follow-ups", enabled: true,
      blocks: [{ trigger: cond("invoice_sent"), when: [], actions: [act("email_customer", { templateId: ID.tplThanks }), act("email_customer", { templateId: ID.tplLater, waitMinutes: 3 * 1440 })] }],
      stops: [], stopActions: [],
    });
    expect(seq.status).toBe(200);
    const [atRental, atHome] = [await sentInvoice(ID.rental), await sentInvoice(ID.home)];
    await tick();
    const runs = await runsFor(seq.body.id);
    const [rentalRun, homeRun] = [runs.find((r) => r.subjectId === atRental)!, runs.find((r) => r.subjectId === atHome)!];
    expect([rentalRun.status, homeRun.status]).toEqual(["running", "running"]);
    expect((await stepsOf(rentalRun.id)).map((s) => s.status)).toEqual(["done", "waiting"]);
    // Off for the rental: its follow-up won't go; the home's still will.
    expect((await turn(ID.rental, seq.body.id, false)).body).toMatchObject({ off: true, stopped: 1 });
    expect((await runsFor(seq.body.id)).find((r) => r.id === rentalRun.id)).toMatchObject({ status: "stopped", reason: "Turned off for this property" });
    expect((await stepsOf(rentalRun.id)).map((s) => [s.status, s.detail])).toEqual([["done", expect.stringMatching(/^Message sent to Pat Pine/)], ["stopped", "Turned off for this property"]]);
    expect((await runsFor(seq.body.id)).find((r) => r.id === homeRun.id)).toMatchObject({ status: "running" });
    all.length = 0;
    await daysOn(3);
    expect(mine().filter((m) => /^Still open/.test(m.subject))).toHaveLength(1);
    expect((await stepsOf(homeRun.id)).map((s) => s.status)).toEqual(["done", "done"]);
    // Turning it back on doesn't bring the stopped follow-up back.
    await turn(ID.rental, seq.body.id, true);
    await tick();
    expect((await stepsOf(rentalRun.id)).map((s) => s.status)).toEqual(["done", "stopped"]);
    ID.seq = seq.body.id;
  });

  it("a step that comes due after the property was turned off is skipped (a run that slipped past the stop)", async () => {
    const inv = await sentInvoice(ID.rental);
    await tick();
    const run = (await runsFor(ID.seq)).find((r) => r.subjectId === inv)!;
    expect((await stepsOf(run.id)).map((s) => s.status)).toEqual(["done", "waiting"]);
    // As if the switch landed between the stop and the step: straight in the database.
    await db.update(properties).set({ automationOffIds: [ID.seq] }).where(eq(properties.id, ID.rental));
    all.length = 0;
    await daysOn(3);
    expect((await stepsOf(run.id)).map((s) => [s.status, s.detail])[1]).toEqual(["skipped", "Turned off for this property"]);
    expect(mine().filter((m) => /^Still open/.test(m.subject))).toHaveLength(0);
    await call("POST", `/automations/${ID.seq}/enabled`, "owner", { enabled: false });
    await turn(ID.rental, ID.seq, true);
  });

  it("Failed payment: a property can be left out before it's switched on; then a declined payment there does nothing, and one at the other property messages the customer", async () => {
    // Still off for everyone: the rental is left out ahead of time.
    expect((await turn(ID.rental, ID.failed, false)).body).toMatchObject({ off: true, stopped: 0 });
    expect(await row(ID.rental, ID.failed)).toMatchObject({ enabled: false, off: true });
    expect((await call("POST", `/automations/${ID.failed}/enabled`, "owner", { enabled: true })).body).toMatchObject({ enabled: true });
    const [atRental, atHome] = [await sentInvoice(ID.rental, 6000), await sentInvoice(ID.home, 7000)];
    // A declined charge on each, as the payment code records one.
    await db.insert(automationEvents).values([atRental, atHome].map((id) => ({ companyId, customerId: ID.pat, kind: "payment_declined", subjectType: "invoice", subjectId: id })));
    all.length = 0;
    await tick();
    const runs = await runsFor(ID.failed);
    expect(runs.find((r) => r.subjectId === atRental)).toMatchObject({ status: "skipped", reason: "Turned off for this property" });
    const homeRun = runs.find((r) => r.subjectId === atHome)!;
    expect(homeRun.status).toBe("running");
    expect((await stepsOf(homeRun.id)).map((s) => [s.action.action, s.status])).toEqual([["message_customer", "done"], ["retry_payment", "waiting"], ["retry_payment", "waiting"], ["create_assign_todo", "waiting"]]);
    const mails = mine().filter((m) => m.to === email("pat") && /didn't go through/.test(m.subject));
    expect(mails).toHaveLength(1);
    // Off for the home too, now: its retries and the office's to-do won't happen.
    expect((await turn(ID.home, ID.failed, false)).body).toMatchObject({ stopped: 1 });
    expect((await stepsOf(homeRun.id)).map((s) => s.status)).toEqual(["done", "stopped", "stopped", "stopped"]);
    // Neither invoice is lost: both are still open, for the office's Needs attention list.
    const open = (await db.select({ id: automationEvents.subjectId }).from(automationEvents).where(and(eq(automationEvents.companyId, companyId), inArray(automationEvents.subjectId, [atRental, atHome])))).map((e) => e.id);
    expect(open.sort()).toEqual([atRental, atHome].sort());
    await call("POST", `/automations/${ID.failed}/enabled`, "owner", { enabled: false });
  });

  it("work orders, estimates and payments at the property are left out the same way", async () => {
    const twice = (key: string) => ({ trigger: cond(key), when: [], actions: [act("email_customer", { templateId: ID.tplThanks }), act("email_customer", { templateId: ID.tplLater, waitMinutes: 200 * 1440 })] });
    const seq = await call("POST", "/automations", "owner", { kind: "sequence", name: "At the property", enabled: true, blocks: [twice("add_visit"), twice("estimate_sent"), twice("payment_to_account")], stops: [], stopActions: [] });
    expect(seq.status).toBe(200);
    expect((await row(ID.home, seq.body.id)).startsWhen).toEqual(["Work Order is Added", "Estimate is Sent", "Payment Made on an Account"]);
    const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    /** A work order, a sent estimate and a payment on an invoice, all at one property. */
    const three = async (propertyId: string) => {
      const wo = await call("POST", "/visits", "office", { title: "Round 1", customerId: ID.pat, propertyId, date: day, lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 6000 }] });
      const est = await call("POST", "/estimates", "office", { customerId: ID.pat, propertyId, title: "Aeration", lines: [{ description: "Aeration", quantity: 1, unitPriceCents: 9000 }] });
      expect([wo.status, est.status, (await call("POST", `/estimates/${est.body.id}/send`, "office", {})).status]).toEqual([200, 200, 200]);
      const inv = await sentInvoice(propertyId, 4000);
      expect((await call("POST", "/payments", "office", { customerId: ID.pat, amountCents: 4000, method: "check", allocations: [{ invoiceId: inv, amountCents: 4000 }] })).status).toBe(200);
      return [wo.body.id as string, est.body.id as string];
    };
    const kinds = async (ids: string[]) => (await runsFor(seq.body.id)).filter((r) => ids.includes(r.id)).map((r) => [r.subjectType, r.status, r.reason]).sort();
    await three(ID.home);
    await tick();
    const first = (await runsFor(seq.body.id)).map((r) => r.id);
    expect(await kinds(first)).toEqual([["estimate", "running", null], ["payment", "running", null], ["visit", "running", null]]);
    // Off for the home: all three were waiting there.
    expect((await turn(ID.home, seq.body.id, false)).body).toMatchObject({ off: true, stopped: 3 });
    const why = "Turned off for this property";
    expect(await kinds(first)).toEqual([["estimate", "stopped", why], ["payment", "stopped", why], ["visit", "stopped", why]]);
    // The next ones there start nothing; the same at the rental (still on) do.
    await three(ID.home);
    const [woRental, estRental] = await three(ID.rental);
    all.length = 0;
    await tick();
    const later = (await runsFor(seq.body.id)).filter((r) => !first.includes(r.id));
    const atRental = later.filter((r) => r.status === "running");
    expect(later.filter((r) => r.status === "skipped").map((r) => [r.subjectType, r.reason]).sort()).toEqual([["estimate", why], ["payment", why], ["visit", why]]);
    expect(atRental.map((r) => r.subjectType).sort()).toEqual(["estimate", "payment", "visit"]);
    expect(atRental.map((r) => r.subjectId)).toEqual(expect.arrayContaining([woRental, estRental]));
    expect(mine().filter((m) => m.to === email("pat") && /^About invoice/.test(m.subject))).toHaveLength(3);
    await call("POST", `/automations/${seq.body.id}/enabled`, "owner", { enabled: false });
  });

  it("one about the customer as a whole can't be turned off for a property", async () => {
    const r = await turn(ID.rental, ID.hello, false);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/about the customer as a whole/);
    expect((await db.select({ off: properties.automationOffIds }).from(properties).where(eq(properties.id, ID.rental)))[0].off).not.toContain(ID.hello);
    expect((await turn(ID.rental, "00000000-0000-4000-8000-000000000000", false)).status).toBe(404);
    expect((await call("PUT", `/automations/property/${ID.rental}/${ID.note}`, "office", { on: "no" })).status).toBe(400);
    await call("POST", `/automations/${ID.hello}/enabled`, "owner", { enabled: false });
  });

  it("a customer can be left out before an automation is turned on for everyone", async () => {
    const est = await call("POST", "/automations", "owner", { kind: "simple", name: "Estimate note", enabled: false, trigger: cond("estimate_sent"), action: act("email_customer", { templateId: ID.tplThanks }) });
    expect(est.body).toMatchObject({ enabled: false });
    const mine = async () => (await call("GET", `/automations/customer/${ID.pat}`, "office")).body.automations.find((a: any) => a.id === est.body.id);
    expect(await mine()).toMatchObject({ enabled: false, off: false });
    // Off for Pat while it's still off for everyone, and it stays that way.
    expect((await call("PUT", `/automations/customer/${ID.pat}/${est.body.id}`, "office", { on: false })).body).toMatchObject({ ok: true, off: true });
    expect(await mine()).toMatchObject({ enabled: false, off: true });
    expect((await call("POST", `/automations/${est.body.id}/enabled`, "owner", { enabled: true })).body).toMatchObject({ enabled: true });
    expect(await mine()).toMatchObject({ enabled: true, off: true });
    // Someone else, for comparison.
    const uma = (await call("POST", "/customers", "office", { firstName: "Uma", lastName: "Upton", email: email("uma"), property: { street: "30 Other St", city: "Norman", zip: "73069" } })).body.id as string;
    const send = async (customerId: string) => {
      const e = await call("POST", "/estimates", "office", { customerId, title: "Aeration", lines: [{ description: "Aeration", quantity: 1, unitPriceCents: 9000 }] });
      expect((await call("POST", `/estimates/${e.body.id}/send`, "office", {})).status).toBe(200);
      return e.body.id as string;
    };
    const [pats, umas] = [await send(ID.pat), await send(uma)];
    await tick();
    const runs = await runsFor(est.body.id);
    expect(runs.find((r) => r.subjectId === pats)).toMatchObject({ status: "skipped", reason: "Turned off for this customer" });
    expect(runs.find((r) => r.subjectId === umas)).toMatchObject({ status: "done" });
    // Back on for Pat: their next estimate gets it.
    expect((await call("PUT", `/automations/customer/${ID.pat}/${est.body.id}`, "office", { on: true })).body).toMatchObject({ off: false });
    const again = await send(ID.pat);
    await tick();
    expect((await runsFor(est.body.id)).find((r) => r.subjectId === again)).toMatchObject({ status: "done" });
    await call("POST", `/automations/${est.body.id}/enabled`, "owner", { enabled: false });
  });

  it("a new bill-to: the property's switches come back on and are named; a resident or the same bill-to changes nothing", async () => {
    const off = async (id: string) => (await db.select({ off: properties.automationOffIds }).from(properties).where(eq(properties.id, id)))[0].off;
    const page = async (id: string) => (await call("GET", `/properties/${id}`, "office")).body;
    await turn(ID.rental, ID.note, false);
    await turn(ID.rental, ID.failed, false);
    const homeBefore = await off(ID.home);
    expect((await off(ID.rental)).sort()).toEqual([ID.note, ID.failed].sort());
    // The property's page knows them by name, for the warning before the bill-to is changed.
    expect((await page(ID.rental)).automationsOff.map((a: any) => a.name)).toEqual(["Failed payment (Crewdesk)", "Invoice note"]);
    expect((await page(ID.home)).automationsOff.map((a: any) => a.name)).not.toContain("Invoice note");
    // A resident moving in, or the same bill-to put on again: nothing changes.
    const rae = (await call("POST", "/customers", "office", { firstName: "Rae", lastName: "Renter", email: email("rae") })).body.id as string;
    expect((await call("POST", `/properties/${ID.rental}/assign`, "office", { customerId: rae, role: "resident" })).body.cleared.automations).toEqual([]);
    expect((await call("POST", `/properties/${ID.rental}/assign`, "office", { customerId: ID.pat, role: "bill_to" })).body.cleared.automations).toEqual([]);
    expect((await off(ID.rental)).sort()).toEqual([ID.note, ID.failed].sort());
    // Sold: Quinn is the bill-to now. What was off for the property was off with Pat in mind.
    const quinn = (await call("POST", "/customers", "office", { firstName: "Quinn", lastName: "Quay", email: email("quinn") })).body.id as string;
    const moved = await call("POST", `/properties/${ID.rental}/assign`, "office", { customerId: quinn, role: "bill_to" });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.cleared.automations).toEqual(["Failed payment (Crewdesk)", "Invoice note"]);
    expect(await off(ID.rental)).toEqual([]);
    expect((await page(ID.rental)).automationsOff).toEqual([]);
    const c = await card(ID.rental);
    expect(c.billTo).toEqual({ id: quinn, name: "Quinn Quay" });
    expect(c.automations.filter((a: any) => a.off)).toEqual([]);
    // Pat's other property keeps its own switches.
    expect(await off(ID.home)).toEqual(homeBefore);
    // And Quinn gets what everyone gets: the invoice note, and Failed payment when a payment is declined.
    await call("POST", `/automations/${ID.note}/enabled`, "owner", { enabled: true });
    await call("POST", `/automations/${ID.failed}/enabled`, "owner", { enabled: true });
    all.length = 0;
    const inv = await sentInvoice(ID.rental, 5000, quinn);
    await db.insert(automationEvents).values({ companyId, customerId: quinn, kind: "payment_declined", subjectType: "invoice", subjectId: inv });
    await tick();
    expect((await runsFor(ID.note)).find((r) => r.subjectId === inv)).toMatchObject({ status: "done" });
    expect((await runsFor(ID.failed)).find((r) => r.subjectId === inv)).toMatchObject({ status: "running" });
    expect(mine().filter((m) => m.to === email("quinn")).map((m) => m.subject).filter((s) => /^About invoice|didn.t go through/.test(s))).toHaveLength(2);
    await call("POST", `/automations/${ID.note}/enabled`, "owner", { enabled: false });
    await call("POST", `/automations/${ID.failed}/enabled`, "owner", { enabled: false });
  });
});
