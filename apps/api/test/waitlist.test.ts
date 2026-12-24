/** The waiting list: windows, badges, the card rule, time estimates, workload, scheduling, back, bulk and saved views. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customerPaymentMethods, customers, properties, visits } from "../src/db/schema";
import { setPushTransport } from "../src/lib/notify";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { retimeStops } from "../src/lib/stopTimes";
import { quietFarFromNow } from "./quiet";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@waitlist.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
let companyId = "";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const sent: EmailMessage[] = [];
const list = async (q = "") => (await call("GET", `/waitlist${q}`, "owner")).body;
const row = async (id: string, q = "") => (await list(q)).rows.find((r: any) => r.id === id);

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { sent.push(m); } });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Wait Co", firstName: "Wren", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  // The owner's deletes need deleting switched on (Settings → Recycle Bin); these tests are about the deletes themselves.
  await call("PUT", "/recycle-bin/deleting", "owner", { on: true, autoOff: "never" });
  await call("PUT", "/company", "owner", { name: "Wait Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@waitlist.test", timezone: "America/Chicago" });
  expect((await call("PUT", "/previsit/settings", "owner", { quiet: quietFarFromNow() })).status).toBe(200);
  ID.mgr = (await call("POST", "/employees", "owner", { firstName: "Mo", lastName: "Manager", email: email("mgr"), password: "password123", role: "manager" })).body.id;
  T.mgr = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("mgr"), password: "password123" } })).json().token;
  ID.tech = (await call("POST", "/employees", "owner", { firstName: "Tia", lastName: "Tech", email: email("tech"), password: "password123", role: "employee" })).body.id;
  T.tech = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("tech"), password: "password123" } })).json().token;
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;

  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000, setupMinutes: 5, minutesPer1000: 3 })).body.id;
  ID.crew = (await call("POST", "/crews", "owner", { name: "North", color: "#2563eb", memberIds: [ID.tech], dailyHours: 6 })).body.id;
  const customer = async (first: string, prop: Record<string, unknown>) => {
    const c = (await call("POST", "/customers", "owner", { firstName: first, lastName: "Lee", email: email(first.toLowerCase()), property: { city: "Norman", zip: "73069", ...prop } })).body.id as string;
    return { c, p: (await call("GET", `/customers/${c}`, "owner")).body.properties[0].id as string };
  };
  const a = await customer("Ann", { street: "1 Oak St", lawnSqFt: 10000, pets: "Two dogs" });
  const b = await customer("Bob", { street: "2 Elm St", lawnSqFt: 4000 });
  Object.assign(ID, { ann: a.c, annProp: a.p, bob: b.c, bobProp: b.p });
  companyId = (await db.select({ companyId: customers.companyId }).from(customers).where(eq(customers.id, b.c)))[0].companyId;
  const wo = async (title: string, c: { c: string; p: string }, extra: Record<string, unknown> = {}) =>
    (await call("POST", "/visits", "owner", { title, customerId: c.c, propertyId: c.p, scheduling: extra.date ? "single" : "waitlist", lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }], ...extra })).body.id as string;
  // Ann: done 10 days ago; the next round waits at least 21 days, due in 5 days.
  ID.done = await wo("Round 1", a, { date: plus(today, -10) });
  await call("POST", `/visits/${ID.done}/complete`, "owner", {});
  await db.update(visits).set({ startedAt: new Date(Date.now() - 45 * 60_000), completedAt: new Date() }).where(eq(visits.id, ID.done));
  ID.annNext = await wo("Round 2", a, { minDaysAfterLast: 21, dueBy: plus(today, 5), priority: "high", windowStart: "13:00" });
  ID.bobNext = await wo("Round 2", b);
  ID.later = await wo("Round 3", b, { releaseOn: plus(today, 30) });
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("waiting list", () => {
  it("lists undated open work orders with their window, badges and time estimate", async () => {
    const l = await list();
    expect(l.today).toBe(today);
    expect(l.requireCard).toBe(false);
    expect(l.crews).toMatchObject([{ id: ID.crew, name: "North", dailyHours: 6 }]);
    const ids = l.rows.map((r: any) => r.id);
    expect(ids).toEqual(expect.arrayContaining([ID.annNext, ID.bobNext]));
    // Released later: only with "upcoming".
    expect(ids).not.toContain(ID.later);
    expect(ids).not.toContain(ID.done);
    expect((await list("?upcoming=1")).rows.map((r: any) => r.id)).toContain(ID.later);

    const ann = l.rows.find((r: any) => r.id === ID.annNext);
    expect(ann).toMatchObject({
      lastServiceOn: plus(today, -10), eligible: plus(today, 11), dueBy: plus(today, 5), priority: "high", windowStart: "13:00",
      service: { name: "Fertilizer" }, customer: { name: "Ann Lee" }, property: { street: "1 Oak St", sqFt: 10000 }, totalCents: 5000, needsCard: false,
    });
    expect(ann.badges).toEqual(["closing", "early", "high", "dog"]);
    // One timed visit (45 min) replaces the size estimate (5 + 3 × 10 = 35).
    expect(ann).toMatchObject({ estMinutes: 45, estSource: "history" });
    // Bob: no history, so from size: 5 + 3 × 4 = 17.
    expect(await row(ID.bobNext)).toMatchObject({ estMinutes: 17, estSource: "size", badges: [], eligible: null });
  });

  it("typed hours are the first visit's guess: the property's real times replace them from the first timed visit", async () => {
    const add = async (prop: { c: string; p: string }, extra: Record<string, unknown>) =>
      (await call("POST", "/visits", "owner", { title: "Extra", customerId: prop.c, propertyId: prop.p, scheduling: "waitlist", lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }], ...extra })).body.id as string;
    const ann = { c: ID.ann, p: ID.annProp }, bob = { c: ID.bob, p: ID.bobProp };
    ID.grub = (await call("POST", "/service-types", "owner", { name: "Grub control", priceCents: 4000, setupMinutes: 2, minutesPer1000: 1 })).body.id;
    const made = [
      // Ann has one timed fertilizer visit (45 min): it replaces the 1.5 h typed, whole (not blended).
      await add(ann, { budgetedHours: 1.5 }),
      // Bob has none: the typed hours stand.
      await add(bob, { budgetedHours: 1.5 }),
      // Fertilizer and grub together: Ann's fertilizer-only visit doesn't time it, so the lawn size does (35 + 2 + 10).
      await add(ann, { lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }, { serviceTypeId: ID.grub, description: "Grub control", quantity: 1, unitPriceCents: 4000 }] }),
    ];
    try {
      expect(await row(made[0])).toMatchObject({ estMinutes: 45, estSource: "history", estUsed: 1, estTyped: 90 });
      expect(await row(made[1])).toMatchObject({ estMinutes: 90, estSource: "set", estTyped: 90 });
      expect(await row(made[2])).toMatchObject({ estMinutes: 47, estSource: "size", estTyped: null });
    } finally {
      for (const id of made) await call("DELETE", `/visits/${id}`, "owner");
    }
  });

  it("side-by-side stops: the second isn't charged the first's time, and ones Completed together share by lawn size", async () => {
    const neighbor = async (first: string, street: string, lawnSqFt: number) => {
      const c = (await call("POST", "/customers", "owner", { firstName: first, lastName: "Side", email: email(first.toLowerCase()), property: { street, city: "Norman", zip: "73069", lawnSqFt } })).body.id as string;
      return { c, p: (await call("GET", `/customers/${c}`, "owner")).body.properties[0].id as string };
    };
    const cal = await neighbor("Cal", "10 Side St", 10000), dee = await neighbor("Dee", "12 Side St", 5000);
    const stop = async (n: { c: string; p: string }, when: Record<string, unknown> = { scheduling: "single", date: today, crewId: ID.crew, assigneeIds: [ID.tech] }) =>
      (await call("POST", "/visits", "owner", { title: "Round", customerId: n.c, propertyId: n.p, ...when, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body.id as string;
    const a = await stop(cal), b = await stop(dee);
    const made = [a, b];
    try {
      // The tech pulls up and taps Arrived on both an hour ago.
      for (const id of [a, b]) expect((await call("POST", `/visits/${id}/start`, "tech")).status).toBe(200);
      const t0 = new Date(Date.now() - 60 * 60_000);
      await db.update(visits).set({ startedAt: t0 }).where(eq(visits.id, a));
      await db.update(visits).set({ startedAt: t0 }).where(eq(visits.id, b));
      // Completed together: the hour is shared by lawn size (5 + 3 × 10 = 35 and 5 + 3 × 5 = 20).
      for (const id of [a, b]) expect((await call("POST", `/visits/${id}/complete`, "tech", {})).status).toBe(200);
      const timed = async (id: string) => (await call("GET", `/visits/${id}`, "owner")).body;
      expect(await timed(a)).toMatchObject({ trackedMinutes: 60, timedMinutes: 38 });
      expect(await timed(b)).toMatchObject({ trackedMinutes: 60, timedMinutes: 22 });
      // Completed one after the other instead (9:00 Arrived on both, 9:30 and 10:00): half an hour each.
      await db.update(visits).set({ completedAt: new Date(t0.getTime() + 30 * 60_000) }).where(eq(visits.id, a));
      await retimeStops(companyId, { startedAt: t0, completedAt: new Date() });
      expect((await timed(a)).timedMinutes).toBe(30);
      expect((await timed(b)).timedMinutes).toBe(30);
      // Dee's next round is estimated from the half hour, not the hour on site.
      const next = await stop(dee, { scheduling: "waitlist" });
      made.push(next);
      expect(await row(next)).toMatchObject({ estMinutes: 30, estSource: "history" });
      // Reopening Cal's stop leaves Dee's on its own again: the whole hour.
      expect((await call("POST", `/visits/${a}/reopen`, "owner")).status).toBe(200);
      expect((await timed(b)).timedMinutes).toBe(60);
      expect((await timed(a)).timedMinutes).toBeNull();
    } finally {
      for (const id of made) await call("DELETE", `/visits/${id}`, "owner");
    }
  });

  it("is for managers", async () => {
    expect((await call("GET", "/waitlist", "tech")).status).toBe(403);
    expect((await call("GET", "/waitlist", "mgr")).status).toBe(200);
  });

  it("won't schedule before the eligible date without a reason, and records it", async () => {
    const date = plus(today, 2);
    const no = await call("POST", "/waitlist/schedule", "owner", { visitIds: [ID.annNext, ID.bobNext], date, crewId: ID.crew });
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/eligible/);
    const ok = await call("POST", "/waitlist/schedule", "mgr", { visitIds: [ID.annNext, ID.bobNext], date, crewId: ID.crew, makePreferred: true, notify: true, earlyReason: "Customer asked for it before the party" });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ scheduled: 2, early: 1, texted: 0 });
    const [v] = await db.select().from(visits).where(eq(visits.id, ID.annNext));
    expect(v).toMatchObject({ date, crewId: ID.crew, earlyReason: "Customer asked for it before the party", earlyById: ID.mgr, waitingSince: null });
    const [b] = await db.select().from(visits).where(eq(visits.id, ID.bobNext));
    expect(b.earlyReason).toBeNull();
    // The crew's people do it, and it's now the property's preferred crew.
    expect((await call("GET", `/visits/${ID.bobNext}`, "owner")).body.assignees.map((x: any) => x.id)).toContain(ID.tech);
    expect((await list()).rows.map((r: any) => r.id)).not.toContain(ID.annNext);
  });

  it("shows the booked hours per crew against their day", async () => {
    const w = (await call("GET", `/waitlist/workload?from=${today}&days=7`, "owner")).body;
    expect(w.dates).toHaveLength(7);
    const north = w.crews.find((c: any) => c.id === ID.crew);
    expect(north.dailyHours).toBe(6);
    // Ann (40 min) + Bob (17 min) on day 3, to the tenth of an hour.
    // (No route yet, so no drive to add to the time on site.)
    expect(north.days[2]).toEqual({ count: 2, hours: 1, drive: 0 });
    expect(north.days[0]).toEqual({ count: 0, hours: 0, drive: 0 });
  });

  it("goes back to the list with a reason (rain)", async () => {
    const r = await call("POST", "/waitlist/back", "owner", { visitIds: [ID.bobNext], reason: "rain", note: "Storms all afternoon" });
    expect(r.body).toEqual({ moved: 1 });
    const back = await row(ID.bobNext);
    expect(back).toMatchObject({ date: null, backReason: "Rain: Storms all afternoon", preferredCrewId: ID.crew });
    expect((await call("POST", "/waitlist/back", "owner", { visitIds: [ID.done], reason: "rain" })).status).toBe(400);
  });

  it("needs a card on file when the company says so, unless excused", async () => {
    expect((await call("PUT", "/waitlist/settings", "mgr", { requireCardOnFile: true })).status).toBe(403);
    expect((await call("PUT", "/waitlist/settings", "owner", { requireCardOnFile: true })).status).toBe(200);
    // Saving the other billing settings keeps it.
    const s = (await call("GET", "/invoices/settings", "owner")).body;
    await call("PUT", "/invoices/settings", "owner", { ...s, requireCardOnFile: undefined, lateFees: undefined, autoSend: undefined, estimateDeposit: undefined });
    expect((await call("GET", "/invoices/settings", "owner")).body.requireCardOnFile).toBe(true);

    expect(await row(ID.bobNext)).toMatchObject({ needsCard: true, badges: ["needs_card"] });
    const no = await call("POST", "/waitlist/schedule", "owner", { visitIds: [ID.bobNext], date: plus(today, 3) });
    expect(no.status).toBe(409);
    expect(no.body.error).toMatch(/Bob Lee/);

    // An expired card doesn't count; a good one does.
    const [y] = today.split("-").map(Number);
    await db.insert(customerPaymentMethods).values({ companyId, customerId: ID.bob, stripePaymentMethodId: "pm_old", type: "card", brand: "visa", last4: "4242", expMonth: 1, expYear: y - 1 });
    expect((await row(ID.bobNext)).needsCard).toBe(true);
    await db.insert(customerPaymentMethods).values({ companyId, customerId: ID.bob, stripePaymentMethodId: "pm_new", type: "card", brand: "visa", last4: "4444", expMonth: 12, expYear: y + 2 });
    expect((await row(ID.bobNext)).needsCard).toBe(false);

    // A property that pays with its own card needs that one: another of the customer's doesn't make up for it.
    const cards = await db.select().from(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, ID.bob));
    const oldCard = cards.find((m) => m.stripePaymentMethodId === "pm_old")!.id, newCard = cards.find((m) => m.stripePaymentMethodId === "pm_new")!.id;
    const propertyTag = async () => (await call("GET", `/properties/${ID.bobProp}`, "owner")).body.needsCard;
    const customerTag = async () => (await call("GET", `/customers/${ID.bob}`, "owner")).body.properties.find((p: any) => p.id === ID.bobProp).needsCard;
    expect(await propertyTag()).toBeNull();
    await db.update(properties).set({ paymentMethodId: oldCard }).where(eq(properties.id, ID.bobProp));
    expect((await row(ID.bobNext)).needsCard).toBe(true);
    expect(await propertyTag()).toBe("The card this property pays with has run out");
    expect(await customerTag()).toBe("The card this property pays with has run out");
    await db.update(properties).set({ paymentMethodId: newCard }).where(eq(properties.id, ID.bobProp));
    expect((await row(ID.bobNext)).needsCard).toBe(false);
    expect(await propertyTag()).toBeNull();
    expect(await customerTag()).toBeNull();

    // One whose last charge failed doesn't count, until a charge goes through or the office says it works again.
    await db.update(customerPaymentMethods).set({ lastFailedAt: new Date(), lastFailReason: "Declined: not enough funds" }).where(eq(customerPaymentMethods.id, newCard));
    expect((await row(ID.bobNext)).needsCard).toBe(true);
    expect(await propertyTag()).toBe("The last charge to the card or bank account this property pays with failed");
    expect((await call("POST", `/payments/attention/methods/${newCard}/works`, "tech", {})).status).toBe(403);
    expect((await call("POST", "/payments/attention/methods/00000000-0000-4000-8000-000000000000/works", "owner", {})).status).toBe(404);
    expect((await call("POST", `/payments/attention/methods/${newCard}/works`, "owner", {})).status).toBe(200);
    expect((await row(ID.bobNext)).needsCard).toBe(false);

    // A property whose invoices go to someone else needs a card of its own: the customer's doesn't cover it.
    await db.update(properties).set({ paymentMethodId: null, billingEmail: "tenant@example.com" }).where(eq(properties.id, ID.bobProp));
    expect((await row(ID.bobNext)).needsCard).toBe(true);
    expect(await propertyTag()).toMatch(/its own bill to email/);
    await db.update(properties).set({ paymentMethodId: newCard }).where(eq(properties.id, ID.bobProp));
    expect((await row(ID.bobNext)).needsCard).toBe(false);
    await db.update(properties).set({ paymentMethodId: null, billingEmail: null }).where(eq(properties.id, ID.bobProp));
    await db.delete(customerPaymentMethods).where(eq(customerPaymentMethods.customerId, ID.bob));

    // Excused (with why), then back on.
    expect((await call("PUT", "/waitlist/card-exempt", "owner", { customerId: ID.bob, exempt: true })).status).toBe(400);
    await call("PUT", "/waitlist/card-exempt", "owner", { customerId: ID.bob, exempt: true, reason: "Pays by check, net 30" });
    expect((await row(ID.bobNext)).needsCard).toBe(false);
    await call("PUT", "/waitlist/card-exempt", "owner", { customerId: ID.bob, exempt: false });
    expect((await row(ID.bobNext)).needsCard).toBe(true);
    // The tag shows on the property only while a card is required of it.
    expect(await propertyTag()).toBe("No card or bank account is on file");
    await call("PUT", "/waitlist/card-exempt", "owner", { propertyId: ID.bobProp, exempt: true, reason: "Commercial account" });
    expect((await row(ID.bobNext)).needsCard).toBe(false);
    expect(await propertyTag()).toBeNull();
    expect(await customerTag()).toBeNull();
    await call("PUT", "/waitlist/settings", "owner", { requireCardOnFile: false });
  });

  it("keeps how the customer wants to hear before a visit (the property can differ)", async () => {
    await call("PUT", `/waitlist/customer/${ID.bob}`, "owner", { notifyBefore: "call" });
    expect((await row(ID.bobNext)).badges).toContain("call_ahead");
    await call("PUT", `/waitlist/property/${ID.bobProp}`, "owner", { notifyBefore: "text", preferredCrewId: null });
    expect(await row(ID.bobNext)).toMatchObject({ badges: ["text_ahead"], preferredCrewId: null, customer: { notifyBefore: "call" } });
    await call("POST", "/waitlist/schedule", "owner", { visitIds: [ID.bobNext], date: plus(today, 4), notify: true });
    // Texting isn't connected: when the notices go (Send now here), counted as not texted.
    const r = await call("POST", "/previsit/send", "owner", { date: plus(today, 4) });
    expect(r.body).toMatchObject({ sent: 1, texted: 0, notTexted: 1, emailed: 0, notEmailed: 0, toCall: [] });
    await call("POST", "/waitlist/back", "owner", { visitIds: [ID.bobNext], reason: "customer" });
  });

  it("Email ahead: scheduling tells nobody; Send now (or the evening before) emails them, and a move after that tells them again", async () => {
    await call("PUT", `/waitlist/property/${ID.bobProp}`, "owner", { notifyBefore: "email", preferredCrewId: null });
    expect((await row(ID.bobNext)).badges).toEqual(["email_ahead"]);
    sent.length = 0;
    const day = plus(today, 4);
    // Put on a day: nothing goes out yet (customers hear the evening before, Settings → Pre visit notifications).
    const r = await call("POST", "/waitlist/schedule", "owner", { visitIds: [ID.bobNext], date: day, windowStart: "09:00", windowEnd: "12:00", notify: true });
    expect(r.body).toMatchObject({ scheduled: 1, emailed: 0, queued: 0 });
    expect(sent).toHaveLength(0);
    // Send now for that day: the company's "Reschedule" email, filled in from the work order.
    const now = await call("POST", "/previsit/send", "owner", { date: day });
    expect(now.body).toMatchObject({ sent: 1, texted: 0, notTexted: 0, emailed: 1, notEmailed: 0, toCall: [] });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: email("bob"), fromName: "Wait Co", replyTo: "office@waitlist.test" });
    expect(sent[0].subject).toMatch(/^Wait Co: your fertilizer is scheduled for \w+day, \w+ \d+, \d{4}$/);
    expect(sent[0].text).toMatch(/Hello Bob,\n\nWe're scheduled for fertilizer at 2 Elm St on \w+day, \w+ \d+, \d{4}, arriving between 9:00 AM and 12:00 PM\.\n\nThank you,\nWait Co/);
    // A service notice, not marketing: no unsubscribe link, and nothing about texting.
    expect(sent[0].text).not.toMatch(/unsubscribe|STOP/i);
    // Told once about that day: Send now again says nothing more.
    expect((await call("POST", "/previsit/send", "owner", { date: day })).body).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(1);
    // Moved to another day from the dispatch board: one email (the "Reschedule" wording) with the new day.
    const moved = await call("POST", "/dispatch/edit", "owner", { visitIds: [ID.bobNext], to: "board", date: plus(today, 6), routeOrder: "keep" });
    expect(moved.body).toMatchObject({ to: "board", queued: 1, emailed: 1, notEmailed: 0, texted: 0 });
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toMatch(/We're scheduled for fertilizer at 2 Elm St on/);
    // They know the new day, but the evening before (Send now here) still brings that day's notice, once.
    expect((await call("POST", "/previsit/send", "owner", { date: plus(today, 6) })).body).toMatchObject({ sent: 1 });
    expect((await call("POST", "/previsit/send", "owner", { date: plus(today, 6) })).body).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(3);
    // Sent back for the weather: told that.
    const back = await call("POST", "/dispatch/edit", "owner", { visitIds: [ID.bobNext], to: "waitlist", reason: "rain" });
    expect(back.body).toMatchObject({ to: "waitlist", queued: 1, emailed: 1 });
    expect(sent).toHaveLength(4);
    expect(sent[3].text).toMatch(/Because of rain, we couldn't get to your fertilizer on .+\. We'll be in touch with a new day\./);
    // Back on a day: nobody's been told about it, so moving it again before the evening before says nothing.
    await call("POST", "/waitlist/schedule", "owner", { visitIds: [ID.bobNext], date: plus(today, 5), notify: true, earlyReason: "Customer asked" });
    await call("POST", "/dispatch/edit", "owner", { visitIds: [ID.bobNext], to: "board", date: plus(today, 6), routeOrder: "keep" });
    expect(sent).toHaveLength(4);
    await call("POST", "/waitlist/back", "owner", { visitIds: [ID.bobNext], reason: "customer" });
    // No email address on file: counted as not emailed, so the office knows to call.
    const bob = (await call("GET", `/customers/${ID.bob}`, "owner")).body;
    await db.update(customers).set({ email: null }).where(eq(customers.id, ID.bob));
    await call("POST", "/waitlist/schedule", "owner", { visitIds: [ID.bobNext], date: day, notify: true, earlyReason: "Customer asked" });
    const none = await call("POST", "/previsit/send", "owner", { date: day });
    expect(none.body).toMatchObject({ sent: 1, emailed: 0, notEmailed: 1 });
    await db.update(customers).set({ email: bob.email }).where(eq(customers.id, ID.bob));
    await call("POST", "/waitlist/back", "owner", { visitIds: [ID.bobNext], reason: "customer" });
    await call("PUT", `/waitlist/property/${ID.bobProp}`, "owner", { notifyBefore: "text", preferredCrewId: null });
  });

  it("the day-change messages are the company's own templates: changed words go out, and Reset puts Crewdesk's back", async () => {
    await call("PUT", `/waitlist/property/${ID.bobProp}`, "owner", { notifyBefore: "email", preferredCrewId: null });
    const list = (await call("GET", "/templates", "owner")).body as { id: string; systemKey: string | null; name: string; subject: string; body: string; channel: string }[];
    // One email and one text for each change, all Crewdesk's own.
    const mine = list.filter((t) => t.systemKey?.startsWith("day_"));
    expect(mine.map((t) => t.name).sort()).toEqual(["Back to the waiting list", "Better timing for your lawn", "Coming sooner", "Moved at your request", "Moved for the weather", "Reschedule", "We're running behind"]
      .flatMap((n) => [`${n} (Crewdesk)`, `${n} text (Crewdesk)`]).sort());
    const tpl = mine.find((t) => t.systemKey === "day_scheduled_email")!;
    const original = tpl.body;
    // The office rewrites it.
    const put = await call("PUT", `/templates/${tpl.id}`, "owner", { channel: "email", name: tpl.name, subject: "{{CUSTOMER_FIRST_NAME}}, see you {{EVENT_DATE}}", body: "<p>Hi {{CUSTOMER_FIRST_NAME}}! The {{EVENT_SERVICE}} crew comes to {{EVENT_PROPERTY_STREET}} on {{EVENT_DATE}} (was {{EVENT_PREVIOUS_DATE}}).</p>" });
    expect(put.status).toBe(200);
    sent.length = 0;
    await call("POST", "/waitlist/schedule", "owner", { visitIds: [ID.bobNext], date: plus(today, 4), notify: true, earlyReason: "Customer asked" });
    const r = await call("POST", "/previsit/send", "owner", { date: plus(today, 4) });
    expect(r.body).toMatchObject({ sent: 1, emailed: 1 });
    expect(sent[0].subject).toMatch(/^Bob, see you \w+day, \w+ \d+, \d{4}$/);
    expect(sent[0].text).toMatch(/Hi Bob! The fertilizer crew comes to 2 Elm St on \w+day, \w+ \d+, \d{4} \(was \)\./);
    // Moved in Edit work orders with the "Reschedule" wording: the day it was on fills in too.
    sent.length = 0;
    await call("POST", "/dispatch/edit", "owner", { visitIds: [ID.bobNext], to: "board", date: plus(today, 6), routeOrder: "keep", message: "scheduled" });
    expect(sent[0].text).toMatch(/\(was \w+day, \w+ \d+, \d{4}\)\./);
    // Reset: Crewdesk's words again.
    const reset = await call("POST", `/templates/${tpl.id}/reset`, "owner");
    expect(reset.body).toMatchObject({ name: "Reschedule (Crewdesk)", body: original });
    sent.length = 0;
    await call("POST", "/dispatch/edit", "owner", { visitIds: [ID.bobNext], to: "board", date: plus(today, 7), routeOrder: "keep", message: "scheduled" });
    expect(sent[0].text).toMatch(/Hello Bob,\n\nWe're scheduled for fertilizer at 2 Elm St on/);
    // Crewdesk's own can't be deleted.
    expect((await call("DELETE", `/templates/${tpl.id}`, "owner")).status).toBe(400);
    // Edit work orders' Pre Visit Notification menu: the prebuilt messages in order, each with the company's text wording.
    const menu = (await call("GET", "/dispatch/edit/messages", "owner")).body;
    expect(menu.company).toBe("Wait Co");
    expect(menu.messages.map((m: { label: string }) => m.label)).toEqual(["Reschedule", "Moved for the weather", "Moved at your request", "We're running behind", "Coming sooner", "Better timing for your lawn"]);
    expect(menu.messages[3]).toMatchObject({ key: "behind", text: expect.stringMatching(/^\{\{COMPANY_NAME\}\}: we're running behind schedule/) });
    // Another message picked: its words go out. "Moved for the weather" says the weather is why.
    sent.length = 0;
    await call("POST", "/dispatch/edit", "owner", { visitIds: [ID.bobNext], to: "board", date: plus(today, 8), routeOrder: "keep", notify: true, message: "behind" });
    expect(sent[0].subject).toMatch(/^Wait Co: your fertilizer is moving to \w+day, \w+ \d+, \d{4}$/);
    expect(sent[0].text).toMatch(/We're running behind schedule, so your fertilizer at 2 Elm St is moving to \w+day, \w+ \d+, \d{4}, arriving .+\. We're sorry for the change\./);
    // "We're running behind" to a day further off than tomorrow doesn't count as told about it (the evening before
    // will), so a further move says nothing until they've been told: Send now tells them, then the weather move does.
    sent.length = 0;
    await call("POST", "/previsit/send", "owner", { date: plus(today, 8) });
    expect(sent).toHaveLength(1);
    await call("POST", "/dispatch/edit", "owner", { visitIds: [ID.bobNext], to: "board", date: plus(today, 9), routeOrder: "keep", notify: true, message: "moved" });
    expect(sent[1].text).toMatch(/Because of the weather, your fertilizer is moving to \w+day/);
    expect((await call("POST", "/dispatch/edit", "owner", { visitIds: [ID.bobNext], to: "board", date: plus(today, 10), notify: true, message: "nonsense" })).status).toBe(400);
    await call("POST", "/waitlist/back", "owner", { visitIds: [ID.bobNext], reason: "customer" });
    await call("PUT", `/waitlist/property/${ID.bobProp}`, "owner", { notifyBefore: "text", preferredCrewId: null });
  });

  it("does things to many at once: priority, skip, delete", async () => {
    expect((await call("POST", "/waitlist/bulk", "owner", { visitIds: [ID.bobNext, ID.later], action: "priority", priority: "low" })).body).toEqual({ done: 2, kept: 0 });
    expect((await row(ID.later, "?upcoming=1")).priority).toBe("low");
    expect((await call("POST", "/waitlist/bulk", "owner", { visitIds: [ID.bobNext], action: "skip" })).status).toBe(400);
    expect((await call("POST", "/waitlist/bulk", "owner", { visitIds: [ID.bobNext], action: "skip", reason: "Moved away" })).body).toEqual({ done: 1, kept: 0 });
    expect(await row(ID.bobNext)).toBeUndefined();
    expect((await call("POST", "/waitlist/bulk", "mgr", { visitIds: [ID.later], action: "delete" })).status).toBe(403);
    expect((await call("POST", "/waitlist/bulk", "owner", { visitIds: [ID.later, ID.done], action: "delete" })).body).toEqual({ done: 1, kept: 1 });
    expect((await call("GET", `/visits/${ID.later}`, "owner")).status).toBe(404);
  });

  it("saves views for you or for everyone", async () => {
    const config = { filters: [{ key: "badge", value: "closing" }], columns: ["customer", "service", "due"], sort: { key: "due", dir: "asc" } };
    const mine = (await call("POST", "/waitlist/views", "mgr", { page: "waitlist", name: "Closing soon", config })).body;
    const shared = (await call("POST", "/waitlist/views", "mgr", { page: "waitlist", name: "Everyone", shared: true, config })).body;
    expect(mine).toMatchObject({ name: "Closing soon", shared: false, mine: true, config });
    expect((await call("GET", "/waitlist/views", "mgr")).body.map((v: any) => v.name)).toEqual(["Closing soon", "Everyone"]);
    // The owner sees the shared one, not the manager's own.
    expect((await call("GET", "/waitlist/views", "owner")).body.map((v: any) => v.name)).toEqual(["Everyone"]);
    expect((await call("DELETE", `/waitlist/views/${mine.id}`, "owner")).status).toBe(403);
    expect((await call("DELETE", `/waitlist/views/${shared.id}`, "mgr")).status).toBe(403);
    expect((await call("DELETE", `/waitlist/views/${shared.id}`, "owner")).status).toBe(200);
    expect((await call("DELETE", `/waitlist/views/${mine.id}`, "mgr")).status).toBe(200);
  });

  it("keeps waiting-since: set when made undated, and when the date is removed", async () => {
    const [b] = await db.select().from(visits).where(eq(visits.id, ID.annNext));
    expect(b.waitingSince).toBeNull();
    const v = (await call("GET", `/visits/${ID.annNext}`, "owner")).body;
    await call("PUT", `/visits/${ID.annNext}`, "owner", { ...v, date: null, lines: v.lines.map((l: any) => ({ serviceTypeId: l.serviceTypeId, description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents })) });
    const [a] = await db.select().from(visits).where(eq(visits.id, ID.annNext));
    expect(a.date).toBeNull();
    expect(a.waitingSince).not.toBeNull();
  });

  it("pending dispatch: on the office's board, off the tech's list and silent, until confirmed", async () => {
    const day = plus(today, 8);
    await call("PUT", `/waitlist/property/${ID.bobProp}`, "owner", { notifyBefore: "email", preferredCrewId: ID.crew });
    const made = (await call("POST", "/visits", "owner", { title: "Pending one", customerId: ID.bob, propertyId: ID.bobProp, scheduling: "waitlist", lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body.id as string;
    sent.length = 0;
    // Put on the day as pending: nobody is told, even with notify ticked.
    const put = await call("POST", "/dispatch/edit", "owner", { visitIds: [made], to: "board", date: day, crewId: ID.crew, routeOrder: "keep", notify: true, pending: true });
    expect(put.status).toBe(200);
    expect(sent).toHaveLength(0);
    const board = (await call("GET", `/dispatch/list?from=${day}&to=${day}`, "owner")).body.rows.find((r: any) => r.id === made);
    expect(board).toMatchObject({ pending: true, status: "open" });
    // The tech on that crew doesn't see it; the office does.
    const mine = (await call("GET", `/visits?mine=true&from=${day}&to=${day}`, "tech")).body;
    expect(mine.items.some((r: any) => r.id === made)).toBe(false);
    expect((await call("GET", `/visits/${made}`, "tech")).status).toBe(404);
    expect((await call("GET", `/visits/${made}`, "owner")).status).toBe(200);
    // Moving it to another day while pending tells nobody either, and Send now leaves pending ones alone.
    await call("POST", "/dispatch/edit", "owner", { visitIds: [made], to: "board", date: plus(day, 1), routeOrder: "keep", notify: true });
    expect((await call("POST", "/previsit/send", "owner", { date: plus(day, 1) })).body).toMatchObject({ sent: 0 });
    expect(sent).toHaveLength(0);
    // Confirming the day releases it; the customer hears the evening before (or from Send now).
    const ok = await call("POST", "/dispatch/confirm", "owner", { date: plus(day, 1) });
    expect(ok.body).toMatchObject({ confirmed: 1, emailed: 0 });
    expect((await call("POST", "/previsit/send", "owner", { date: plus(day, 1) })).body).toMatchObject({ sent: 1, emailed: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toMatch(/scheduled for fertilizer at 2 Elm St/);
    expect((await call("GET", `/visits/${made}`, "tech")).status).toBe(200);
    expect((await call("GET", `/dispatch/list?from=${plus(day, 1)}&to=${plus(day, 1)}`, "owner")).body.rows.find((r: any) => r.id === made)).toMatchObject({ pending: false });
    // Nothing left to confirm.
    expect((await call("POST", "/dispatch/confirm", "owner", { date: plus(day, 1) })).body).toMatchObject({ confirmed: 0 });
    await call("DELETE", `/visits/${made}`, "owner");
    await call("PUT", `/waitlist/property/${ID.bobProp}`, "owner", { notifyBefore: "text", preferredCrewId: null });
  });

  it("two techs: stops count in one tech's minutes, and estimates are for the crew that does them", async () => {
    const eve = (await call("POST", "/customers", "owner", { firstName: "Eve", lastName: "Pair", email: email("eve"), property: { street: "20 Pair St", city: "Norman", zip: "73069", lawnSqFt: 8000 } })).body.id as string;
    const eveProp = (await call("GET", `/customers/${eve}`, "owner")).body.properties[0].id as string;
    const pair = (await call("POST", "/crews", "owner", { name: "Pair", color: "#16a34a", memberIds: [ID.tech, ID.mgr], dailyHours: 8 })).body.id as string;
    const wo = async (when: Record<string, unknown>) => (await call("POST", "/visits", "owner", { title: "Round", customerId: eve, propertyId: eveProp, ...when, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body.id as string;
    // A finished stop, `daysAgo`, that took `minutes` with these people on it.
    const done = async (people: string[], daysAgo: number, minutes: number) => {
      const id = await wo({ scheduling: "single", date: today, assigneeIds: people });
      await call("POST", `/visits/${id}/start`, "owner");
      await call("POST", `/visits/${id}/complete`, "owner", {});
      const end = new Date(Date.now() - daysAgo * 86_400_000);
      await db.update(visits).set({ startedAt: new Date(end.getTime() - minutes * 60_000), completedAt: end, timedMinutes: minutes }).where(eq(visits.id, id));
      return id;
    };
    const made: string[] = [];
    try {
      made.push(await done([ID.tech], 30, 40));
      // On the Pair crew (two people) it's planned at 60% of the 40 minutes one tech took; with nobody on it, one tech's 40.
      const forPair = await wo({ scheduling: "waitlist", crewId: pair });
      const alone = await wo({ scheduling: "waitlist" });
      made.push(forPair, alone);
      expect(await row(forPair)).toMatchObject({ estMinutes: 24, estSource: "history", estTechs: 2, estOneTech: 40 });
      expect(await row(alone)).toMatchObject({ estMinutes: 40, estTechs: 1 });
      // Putting the one-tech work order on the Pair crew's day adds the two-tech time.
      const preview = await call("POST", "/dispatch/edit/preview", "owner", { visitIds: [alone], date: plus(today, 3), crewId: pair, routeOrder: "keep" });
      expect(preview.body).toMatchObject({ addsMinutes: 24 });
      // So does moving one from the one-person crew (its tech comes off; the Pair crew's two go on).
      const fromNorth = await wo({ scheduling: "waitlist", crewId: ID.crew, assigneeIds: [ID.tech] });
      made.push(fromNorth);
      expect(await row(fromNorth)).toMatchObject({ estMinutes: 40, estTechs: 1 });
      expect((await call("POST", "/dispatch/edit/preview", "owner", { visitIds: [fromNorth], date: plus(today, 3), crewId: pair, routeOrder: "keep" })).body).toMatchObject({ addsMinutes: 24 });
      // Scheduled onto the Pair crew, it gets their two people, and their day books the two-tech time (0.4 h).
      expect((await call("POST", "/dispatch/edit", "owner", { visitIds: [fromNorth], to: "board", date: plus(today, 3), crewId: pair, routeOrder: "keep" })).status).toBe(200);
      const day = (await call("GET", `/waitlist/workload?from=${plus(today, 3)}&days=1`, "owner")).body;
      expect(day.crews.find((c: any) => c.id === pair).days[0]).toMatchObject({ count: 1, hours: 0.4 });
      // A two-tech stop of 24 minutes counts as 40 for one tech, and gives the figure from their own stops: 60%.
      made.push(await done([ID.tech, ID.mgr], 20, 24));
      // Only one two-tech stop so far: counted, but too few for a figure.
      expect((await call("GET", "/waitlist/crew-factor", "owner")).body).toEqual({
        current: 60,
        periods: [{ key: "30", label: "Last 30 days", percent: null, stops: 1 }, { key: "90", label: "Last 90 days", percent: null, stops: 1 }, { key: "365", label: "Last 12 months", percent: null, stops: 1 }],
      });
      expect(await row(alone)).toMatchObject({ estMinutes: 40, estUsed: 2 });
      // Two more two-tech stops (26 and 22 minutes against one tech's 40): the running figure is the middle, 60%.
      made.push(await done([ID.tech, ID.mgr], 15, 26), await done([ID.tech, ID.mgr], 10, 22));
      expect((await call("GET", "/waitlist/crew-factor", "owner")).body.periods).toEqual([
        { key: "30", label: "Last 30 days", percent: 60, stops: 3 }, { key: "90", label: "Last 90 days", percent: 60, stops: 3 }, { key: "365", label: "Last 12 months", percent: 60, stops: 3 },
      ]);
      // At 50%: the two-tech stops are 44, 52 and 48 one-tech minutes (newest first), then one tech's 40; newest counting more:
      // (44 × 4 + 52 × 3 + 48 × 2 + 40) ÷ 10 = 47, so 24 for two.
      expect((await call("PUT", "/waitlist/settings", "mgr", { twoTechPercent: 50 })).status).toBe(403);
      expect((await call("PUT", "/waitlist/settings", "owner", { twoTechPercent: 50 })).body).toEqual({ requireCardOnFile: false, twoTechPercent: 50 });
      expect(await row(forPair)).toMatchObject({ estMinutes: 24, estOneTech: 47 });
      expect((await call("PUT", "/waitlist/settings", "owner", { twoTechPercent: 10 })).status).toBe(400);
    } finally {
      await call("PUT", "/waitlist/settings", "owner", { twoTechPercent: 60 });
      for (const id of made) await call("DELETE", `/visits/${id}`, "owner");
    }
  });
});
