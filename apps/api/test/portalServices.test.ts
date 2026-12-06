/**
 * The portal's services side and account changes: the next service and the Services page (upcoming, to be scheduled,
 * done, and the program's rounds), a tenant's sign-in that shows services and nothing about money, reminders, which
 * card pays for which property, a receipt to download, and a new email address confirmed with a code.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { roundTiming } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customerContacts, customerPaymentMethods, customers, invoicePayments, properties, propertyAssignments } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@svc.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let companyId = "";
let today = "";
const sent: EmailMessage[] = [];

async function call(method: string, url: string, who: string | null, payload?: unknown, extra: { cookie?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(extra.headers ?? {}) };
  if (who) headers.authorization = `Bearer ${T[who]}`;
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers, cookies: extra.cookie ? { crewdesk_portal: extra.cookie } : undefined });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body, headers: res.headers, cookies: res.cookies };
}
const ok = async (r: Promise<{ status: number; body: any }>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const portal = (method: string, url: string, cookie: string, payload?: unknown) => call(method, url, null, payload, { cookie, headers: { "x-crewdesk-client": "web" } });
async function signIn(addr: string) {
  sent.length = 0;
  await db.execute(sql`delete from portal_codes where email = ${addr}`);
  expect((await call("POST", "/portal/start", null, { email: addr, companyId })).status).toBe(200);
  const code = sent.find((m) => m.to === addr)!.subject.match(/^(\d{6}) is your/)![1];
  const v = await call("POST", "/portal/verify", null, { email: addr, code, companyId });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return v.cookies.find((c) => c.name === "crewdesk_portal")!.value;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
const order = (customerId: string, propertyId: string, more: object = {}) => ({ title: "Service", customerId, propertyId, lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 6000 }], ...more });

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); } });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Service Co", firstName: "Sy", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Service Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0100", email: "office@svc.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await ok(call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 }))).id;
  // Lana owns two rentals and pays for both; Tom rents the first one.
  const lana = await ok(call("POST", "/customers", "office", { firstName: "Lana", lastName: "Lord", email: email("lana"), property: { street: "1 Rental Rd", city: "Norman", zip: "73069" } }));
  ID.lana = lana.id; ID.p1 = lana.propertyId;
  ID.p2 = (await ok(call("POST", "/properties", "office", { street: "2 Rental Rd", city: "Norman", state: "OK", zip: "73069", billToCustomerId: ID.lana }))).id;
  ID.tom = (await ok(call("POST", "/customers", "office", { firstName: "Tom", lastName: "Tenant", email: email("tom"), phone: "(405) 555-0177" }))).id;
  await ok(call("POST", `/properties/${ID.p1}/assign`, "office", { customerId: ID.tom, role: "resident" }));
  // Someone with nothing to do with either.
  const other = await ok(call("POST", "/customers", "office", { firstName: "Otto", lastName: "Other", email: email("otto"), property: { street: "9 Far St", city: "Norman", zip: "73069" } }));
  ID.otto = other.id; ID.p9 = other.propertyId;

  // A program on the first rental: one round whose window is open now, one later in the year.
  const round = (name: string, from: number, to: number) => ({ name, serviceTypeId: ID.fert, startDate: plus(today, from), endDate: plus(today, to), minDays: 20 });
  const pkg = await ok(call("POST", "/packages", "owner", { name: "Lawn Program", renewalDate: plus(today, 330), rounds: [round("Round 1", -10, 30), round("Round 2", 60, 100), round("Round 3", 120, 150)] }));
  for (const x of pkg.rounds) ID[x.name] = x.id;
  const e = await ok(call("POST", "/packages/enrollments", "office", { propertyId: ID.p1, packageId: pkg.id, renewal: "call", rounds: [
    { roundId: ID["Round 1"], include: true, unitPriceCents: 4500 }, { roundId: ID["Round 2"], include: true, unitPriceCents: 4500 }, { roundId: ID["Round 3"], include: false },
  ] }));
  // Round 1 is put on the schedule for next week.
  ID.r1 = e.rounds.find((r: any) => r.name === "Round 1").visit.id;
  await ok(call("PUT", `/visits/${ID.r1}`, "office", { ...(await call("GET", `/visits/${ID.r1}`, "office")).body, date: plus(today, 6) }));
  // A one-off already done last month (before Tom moved in), one done yesterday, and one at the second rental in two days.
  ID.old = (await ok(call("POST", "/visits", "office", order(ID.lana, ID.p1, { title: "Grub control", date: plus(today, -30), lines: [{ serviceTypeId: ID.fert, description: "Grub control", quantity: 1, unitPriceCents: 8000 }] })))).id;
  await ok(call("POST", `/visits/${ID.old}/complete`, "office", {}));
  ID.recent = (await ok(call("POST", "/visits", "office", order(ID.lana, ID.p1, { title: "Weed control", date: plus(today, -1), lines: [{ serviceTypeId: ID.fert, description: "Weed control", quantity: 1, unitPriceCents: 5000 }] })))).id;
  await ok(call("POST", `/visits/${ID.recent}/complete`, "office", { notes: "Gate was stuck, used the side" }));
  ID.soon = (await ok(call("POST", "/visits", "office", order(ID.lana, ID.p2, { title: "Aeration", date: plus(today, 2), lines: [{ serviceTypeId: ID.fert, description: "Core aeration", quantity: 1, unitPriceCents: 9500 }] })))).id;
  // Tom moved in a week ago.
  await db.update(propertyAssignments).set({ startDate: plus(today, -7) }).where(and(eq(propertyAssignments.customerId, ID.tom), eq(propertyAssignments.propertyId, ID.p1)));
  // What Lana owes: one invoice for the first rental.
  const inv = await ok(call("POST", "/invoices", "owner", { customerId: ID.lana, propertyId: ID.p1, lines: [{ serviceTypeId: ID.fert, description: "Weed control", quantity: 1, unitPriceCents: 5000 }] }));
  await ok(call("POST", `/invoices/${inv.id}/send`, "owner", { via: ["paper"] }));
  ID.inv = inv.id;
});

afterAll(async () => {
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the bill-to's portal", () => {
  it("the home page has the next service; the Services page has what's coming, what's done and the program", async () => {
    ID.lanaCookie = await signIn(email("lana"));
    const me = await ok(portal("GET", "/portal/me", ID.lanaCookie));
    expect(me.viewer).toMatchObject({ servicesOnly: false });
    expect(me.nextService).toMatchObject({ state: "scheduled", date: plus(today, 2), services: ["Core aeration"], address: expect.stringContaining("2 Rental Rd") });
    expect(me.customers[0]).toMatchObject({ servicesOnly: false, notifyBefore: expect.any(String), balanceCents: 5000 });
    expect(me.customers[0].properties.map((p: any) => [p.address.split(",")[0], p.role, p.paymentMethodId])).toEqual([["1 Rental Rd", "bill_to", null], ["2 Rental Rd", "bill_to", null]]);

    const s = await ok(portal("GET", "/portal/services", ID.lanaCookie));
    expect(s.today).toBe(today);
    const [one, two] = s.properties;
    expect(one).toMatchObject({ id: ID.p1, role: "bill_to", next: { state: "scheduled", date: plus(today, 6), round: "Round 1" } });
    expect(one.upcoming).toMatchObject([{ id: ID.r1, state: "scheduled", date: plus(today, 6), services: ["Fertilization"], round: "Round 1" }]);
    // Round 2 has no day yet: roughly when, from its window, and never a promised date.
    expect(one.waiting).toMatchObject([{ state: "waiting", date: null, round: "Round 2", timing: roundTiming(plus(today, 60), plus(today, 100)) }]);
    // The bill-to sees everything done there, newest first.
    expect(one.past.map((x: any) => [x.date, x.services[0]])).toEqual([[plus(today, -1), "Weed control"], [plus(today, -30), "Grub control"]]);
    expect(one.programs).toMatchObject([{ name: "Lawn Program", state: "active", rounds: [
      { name: "Round 1", state: "scheduled", date: plus(today, 6) }, { name: "Round 2", state: "coming", date: null, timing: roundTiming(plus(today, 60), plus(today, 100)) },
    ] }]);
    // The round they didn't take isn't listed, and nothing on the page is about money or the crew's notes.
    expect(one.programs[0].rounds).toHaveLength(2);
    expect(JSON.stringify(s)).not.toMatch(/Cents|Gate was stuck|unitPrice/);
    expect(two).toMatchObject({ id: ID.p2, upcoming: [{ id: ID.soon, date: plus(today, 2) }], waiting: [], past: [], programs: [] });
    // Otto's property isn't theirs to see.
    expect(s.properties.map((p: any) => p.id)).not.toContain(ID.p9);
    expect((await call("GET", "/portal/services", null)).status).toBe(401);
  });

  it("rough timing is months, never a day", () => {
    expect(roundTiming("2027-02-10", "2027-03-25")).toBe("Feb to Mar");
    expect(roundTiming("2027-04-01", "2027-04-30")).toBe("Apr");
    expect(roundTiming("2026-12-01", "2027-01-31")).toBe("Dec to Jan");
    expect(roundTiming(null, "2027-05-15")).toBe("May");
    expect(roundTiming(null, null)).toBeNull();
  });

  it("chooses how they're told a visit is coming", async () => {
    expect((await portal("PUT", `/portal/customers/${ID.lana}/reminders`, ID.lanaCookie, { notifyBefore: "text" })).body.error).toMatch(/mobile number/);
    expect(await ok(portal("PUT", `/portal/customers/${ID.lana}/reminders`, ID.lanaCookie, { notifyBefore: "email" }))).toEqual({ notifyBefore: "email" });
    expect((await ok(portal("GET", "/portal/me", ID.lanaCookie))).customers[0].notifyBefore).toBe("email");
    expect((await call("GET", `/customers/${ID.lana}`, "office")).body.notifyBefore).toBe("email");
    expect((await portal("PUT", `/portal/customers/${ID.lana}/reminders`, ID.lanaCookie, { notifyBefore: "pigeon" })).status).toBe(400);
    expect((await portal("PUT", `/portal/customers/${ID.otto}/reminders`, ID.lanaCookie, { notifyBefore: "none" })).status).toBe(404);
  });

  it("chooses which saved card pays for which property", async () => {
    const card = (n: string, customerId: string, isDefault = false) => db.insert(customerPaymentMethods)
      .values({ companyId, customerId, stripePaymentMethodId: `pm_${n}_${suffix}`, type: "card", brand: "visa", last4: n, expMonth: 12, expYear: 2099, isDefault, addedBy: "customer" }).returning().then((r) => r[0].id);
    ID.card1 = await card("1111", ID.lana, true); ID.card2 = await card("2222", ID.lana); ID.ottoCard = await card("9999", ID.otto, true);
    const set = (propertyId: string, methodId: string | null, who = ID.lana) => portal("PUT", `/portal/customers/${who}/properties/${propertyId}/payment-method`, ID.lanaCookie, { methodId });
    expect(await ok(set(ID.p2, ID.card2))).toEqual({ ok: true, methodId: ID.card2 });
    expect((await db.select().from(properties).where(eq(properties.id, ID.p2)))[0].paymentMethodId).toBe(ID.card2);
    const me = await ok(portal("GET", "/portal/me", ID.lanaCookie));
    expect(me.customers[0].properties.map((p: any) => p.paymentMethodId)).toEqual([null, ID.card2]);
    expect(me.customers[0].paymentMethods).toHaveLength(2);
    // Someone else's card, or a property they don't pay for: refused.
    expect((await set(ID.p2, ID.ottoCard)).status).toBe(400);
    expect((await set(ID.p9, ID.card1)).status).toBe(404);
    expect((await set(ID.p2, ID.card1, ID.otto)).status).toBe(404);
    // Back to their default.
    expect(await ok(set(ID.p2, null))).toEqual({ ok: true, methodId: null });
    expect((await db.select().from(properties).where(eq(properties.id, ID.p2)))[0].paymentMethodId).toBeNull();
  });

  it("downloads a receipt for a payment: theirs only", async () => {
    const paid = await ok(call("POST", "/payments", "office", { customerId: ID.lana, receivedOn: today, amountCents: 5000, method: "check", reference: "2210", allocations: [{ invoiceId: ID.inv, amountCents: 5000 }] }));
    expect(paid.status).toBe("completed");
    const [p] = await db.select().from(invoicePayments).where(eq(invoicePayments.invoiceId, ID.inv));
    const me = await ok(portal("GET", "/portal/me", ID.lanaCookie));
    expect(me.paymentHistory).toMatchObject([{ id: p.id, amountCents: 5000, method: "check" }]);
    const pdf = await portal("GET", `/portal/payments/${p.id}/receipt/pdf`, ID.lanaCookie);
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(String(pdf.headers["content-disposition"])).toMatch(/Receipt-\d+-\d{4}-\d{2}-\d{2}\.pdf/);
    expect(Buffer.from(pdf.body).subarray(0, 5).toString()).toBe("%PDF-");
    // What the receipt says.
    const { receiptFor } = await import("../src/lib/receiptPdf");
    expect(await receiptFor(companyId, p.id)).toMatchObject({ receivedOn: today, method: "Check", reference: "2210", pending: false, totalCents: 5000, customer: { name: "Lana Lord" }, parts: [{ invoiceId: ID.inv, amountCents: 5000, balanceCents: 0 }] });
    // Not someone else's, and not without signing in.
    ID.ottoCookie = await signIn(email("otto"));
    expect((await portal("GET", `/portal/payments/${p.id}/receipt/pdf`, ID.ottoCookie)).status).toBe(404);
    expect((await portal("GET", "/portal/payments/not-an-id/receipt/pdf", ID.lanaCookie)).status).toBe(404);
    expect((await call("GET", `/portal/payments/${p.id}/receipt/pdf`, null)).status).toBe(401);
  });
});

describe("a tenant's portal", () => {
  it("shows the services at their address since they moved in, and nothing about money", async () => {
    ID.tomCookie = await signIn(email("tom"));
    const me = await ok(portal("GET", "/portal/me", ID.tomCookie));
    expect(me.viewer).toMatchObject({ servicesOnly: true });
    expect(me.customers).toMatchObject([{ id: ID.tom, servicesOnly: true, balanceCents: 0, paymentMethods: [], properties: [{ id: ID.p1, role: "resident", paymentMethodId: null }] }]);
    expect(me.invoices).toEqual([]);
    expect(me.paymentHistory).toEqual([]);
    expect(me.nextService).toMatchObject({ state: "scheduled", date: plus(today, 6), round: "Round 1" });
    const s = await ok(portal("GET", "/portal/services", ID.tomCookie));
    expect(s.viewer.servicesOnly).toBe(true);
    expect(s.properties).toHaveLength(1);
    expect(s.properties[0]).toMatchObject({ id: ID.p1, role: "resident", upcoming: [{ id: ID.r1 }], programs: [{ name: "Lawn Program" }] });
    // Done since they moved in; not the one from before.
    expect(s.properties[0].past.map((x: any) => x.services[0])).toEqual(["Weed control"]);
    expect(JSON.stringify(s)).not.toMatch(/Cents|2 Rental Rd/);
  });

  it("can't see the owner's invoices or pay, save a card, turn on autopay or get a statement", async () => {
    const refused = /Billing is handled by whoever pays for the property/;
    expect((await portal("GET", `/portal/invoices/${ID.inv}`, ID.tomCookie)).status).toBe(404);
    for (const r of [
      await portal("POST", `/portal/customers/${ID.tom}/payment-methods/setup`, ID.tomCookie, {}),
      await portal("PUT", `/portal/customers/${ID.tom}/autopay`, ID.tomCookie, { on: true }),
      await portal("POST", "/portal/prepay", ID.tomCookie, { customerId: ID.tom, amountCents: 5000 }),
      await portal("GET", `/portal/statement/pdf?customerId=${ID.tom}`, ID.tomCookie),
      await portal("PUT", `/portal/customers/${ID.tom}/properties/${ID.p1}/payment-method`, ID.tomCookie, { methodId: null }),
    ]) {
      expect(r.status).toBe(403);
      expect(r.body.error).toMatch(refused);
    }
    // The owner's accounts aren't theirs to touch at all.
    expect((await portal("PUT", `/portal/customers/${ID.lana}/autopay`, ID.tomCookie, { on: true })).status).toBe(404);
    // What a tenant can do: choose their reminders and fix their phone number.
    expect(await ok(portal("PUT", `/portal/customers/${ID.tom}/reminders`, ID.tomCookie, { notifyBefore: "text" }))).toEqual({ notifyBefore: "text" });
    expect((await portal("PUT", `/portal/customers/${ID.tom}/customers`, ID.tomCookie, {})).status).toBe(404);
    expect((await portal("PUT", `/portal/customers/${ID.tom}`, ID.tomCookie, { phone: "(405) 555-0188" })).status).toBe(200);
  });

  it("someone who pays for one place and rents another sees their own money and both sets of services", async () => {
    // Otto also rents the second rental.
    await ok(call("POST", `/properties/${ID.p2}/assign`, "office", { customerId: ID.otto, role: "resident" }));
    const me = await ok(portal("GET", "/portal/me", ID.ottoCookie));
    expect(me.viewer.servicesOnly).toBe(false);
    expect(me.customers[0]).toMatchObject({ servicesOnly: false });
    expect(me.customers[0].properties.map((p: any) => p.role).sort()).toEqual(["bill_to", "resident"]);
    expect(me.customers[0].paymentMethods).toHaveLength(1);
    const s = await ok(portal("GET", "/portal/services", ID.ottoCookie));
    expect(s.properties.map((p: any) => [p.id, p.role]).sort()).toEqual([[ID.p2, "resident"], [ID.p9, "bill_to"]].sort());
  });

  it("the same person as bill-to and resident of one property is its bill-to in the portal", async () => {
    await ok(call("POST", `/properties/${ID.p9}/assign`, "office", { customerId: ID.otto, role: "resident" }));
    const me = await ok(portal("GET", "/portal/me", ID.ottoCookie));
    expect(me.customers[0].properties.filter((p: any) => p.id === ID.p9)).toMatchObject([{ role: "bill_to" }]);
  });
});

describe("a new email address", () => {
  const next = email("lana.new");
  const changeCode = () => sent.find((m) => m.to === next)!.subject.match(/^(\d{6}) confirms your new email address/)![1];

  it("is confirmed with a code sent to the new address; the wrong code changes nothing", async () => {
    sent.length = 0;
    expect((await portal("POST", "/portal/email/start", ID.lanaCookie, { email: "not-an-email" })).status).toBe(400);
    expect((await portal("POST", "/portal/email/start", ID.lanaCookie, { email: email("LANA").toUpperCase() })).body.error).toMatch(/signed in with already/);
    await ok(portal("POST", "/portal/email/start", ID.lanaCookie, { email: next }));
    // The code went to the new address only, and names the old one without spelling it out.
    expect(sent.map((m) => m.to)).toEqual([next]);
    expect(sent[0].text).toContain("l•••@svc.test");
    expect(sent[0].text).not.toContain(email("lana"));
    const code = changeCode();
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await portal("POST", "/portal/email/confirm", ID.lanaCookie, { email: next, code: wrong })).body.error).toMatch(/isn't right/);
    expect((await call("GET", `/customers/${ID.lana}`, "office")).body.email).toBe(email("lana"));
    // That code is no sign-in code: it can't sign anyone in, as the new address or the old.
    expect((await call("POST", "/portal/verify", null, { email: next, code, companyId })).status).toBe(400);
    // Someone else signed in can't use it either.
    expect((await portal("POST", "/portal/email/confirm", ID.tomCookie, { email: next, code })).body.error).toMatch(/expired/);
    ID.changeCode = code;
  });

  it("changes it on their account and the contacts that used it, keeps them signed in, and tells the old address and the office", async () => {
    // A contact on Otto's account uses Lana's old address (she gets copies of his invoices): not hers to change from here.
    await db.insert(customerContacts).values({ companyId, customerId: ID.otto, name: "Lana Lord", email: email("lana"), getsInvoices: true, sortOrder: 0 });
    sent.length = 0;
    const done = await portal("POST", "/portal/email/confirm", ID.lanaCookie, { email: next, code: ID.changeCode });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toEqual({ ok: true, email: next });
    const fresh = done.cookies.find((c) => c.name === "crewdesk_portal")!.value;
    expect((await call("GET", `/customers/${ID.lana}`, "office")).body.email).toBe(next);
    // She could see Otto's account too (as his contact), so her address there moved with her.
    expect((await db.select().from(customerContacts).where(eq(customerContacts.customerId, ID.otto)))[0].email).toBe(next);
    const me = await ok(portal("GET", "/portal/me", fresh));
    expect(me.viewer.email).toBe(next);
    expect(me.customers.map((c: any) => c.id).sort()).toEqual([ID.lana, ID.otto].sort());
    // The old sign-in no longer finds an account.
    expect((await portal("GET", "/portal/me", ID.lanaCookie)).status).toBe(401);
    // The old address hears about it; the code can't be used twice.
    await new Promise((r) => setTimeout(r, 50));
    expect(sent.filter((m) => m.to === email("lana")).map((m) => m.subject)).toEqual(["Your email address for Service Co was changed"]);
    expect(sent.find((m) => m.to === email("lana"))!.text).toMatch(/call us at \(405\) 555-0100/);
    expect((await portal("POST", "/portal/email/confirm", fresh, { email: next, code: ID.changeCode })).status).toBe(400);
    await flushNotifications();
    const notes = (await call("GET", "/notifications", "office")).body;
    expect((notes.items ?? notes)[0]).toMatchObject({ title: "Lana Lord changed their email address in the portal" });
    // And she signs in with the new address from now on.
    ID.lanaCookie = await signIn(next);
    expect((await ok(portal("GET", "/portal/me", ID.lanaCookie))).viewer.email).toBe(next);
    expect((await db.select().from(customers).where(eq(customers.id, ID.lana)))[0].email).toBe(next);
  });

  it("staff viewing as the customer can look, and can't change the email, the reminders or a property's card", async () => {
    const v = await call("POST", "/portal/view-as", "office", { customerId: ID.lana }, { headers: { "x-crewdesk-client": "web" } });
    expect(v.status).toBe(200);
    const staff = v.cookies.find((c) => c.name === "crewdesk_portal")!.value;
    expect((await ok(portal("GET", "/portal/services", staff))).properties).toHaveLength(2);
    for (const r of [
      await portal("POST", "/portal/email/start", staff, { email: email("sneaky") }),
      await portal("PUT", `/portal/customers/${ID.lana}/reminders`, staff, { notifyBefore: "none" }),
      await portal("PUT", `/portal/customers/${ID.lana}/properties/${ID.p1}/payment-method`, staff, { methodId: null }),
    ]) expect(r.status).toBe(403);
  });
});

describe("a paused program", () => {
  it("its round on hold isn't listed as waiting to be scheduled; Resume brings it back", async () => {
    const v = await call("POST", "/portal/view-as", "office", { customerId: ID.lana }, { headers: { "x-crewdesk-client": "web" } });
    const staff = v.cookies.find((c) => c.name === "crewdesk_portal")!.value;
    const first = async () => (await ok(portal("GET", "/portal/services", staff))).properties.find((p: any) => p.id === ID.p1);
    const e = (await call("GET", `/packages/enrollments?propertyId=${ID.p1}`, "office")).body.items.find((x: any) => x.packageName === "Lawn Program");
    expect((await first()).waiting.map((x: any) => x.round)).toContain("Round 2");

    await ok(call("POST", `/packages/enrollments/${e.id}/pause`, "office"));
    const paused = await first();
    expect(paused.waiting.map((x: any) => x.round)).not.toContain("Round 2");
    expect(paused.programs[0]).toMatchObject({ name: "Lawn Program", state: "paused" });
    expect(paused.programs[0].rounds.find((r: any) => r.name === "Round 2")).toMatchObject({ state: "coming", date: null });

    await ok(call("POST", `/packages/enrollments/${e.id}/resume`, "office"));
    const back = await first();
    expect(back.waiting.map((x: any) => x.round)).toContain("Round 2");
    expect(back.programs[0].state).toBe("active");
  });
});
