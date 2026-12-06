/**
 * One price change for every property on a package (Resources → Packages → Change prices): by a percentage or an
 * amount a round, from next season, from now on, or for this season only, with a preview first. Telling the
 * customers is optional: when asked for, each customer gets one notice by their preferred contact.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { changedPrice, defaultPriceNotice, formatMoney } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customerEmails, packagePriceNotices, propertyPackagePriceChanges, propertyPackageRounds, propertyPackages, visits } from "../src/db/schema";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { PRICE_NOTICE_CLOCK, PRICE_NOTICE_GAP, flushPriceNotices, resumePriceNotices } from "../src/lib/packagePrices";
import { TEXT_QUEUE, setTextingProvider } from "../src/lib/texting";
import { localParts, zonedTime } from "../src/lib/tz";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@bulk.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const mails: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
const KEY = `bulk-key-${suffix}`;
const TZ = "America/Chicago";
let today = "";
let rounds: { id: string; name: string }[] = [];
TEXT_QUEUE.gapMs = 0;
PRICE_NOTICE_GAP.ms = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550199", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `m_${suffix}_${texts.length}` }; },
  async inbound() { return []; },
});

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
const ok = async (r: Promise<{ status: number; body: any }>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
/** A customer with one property, put on the package at `cents` a round. */
async function add(first: string, street: string, cents: number, more: Record<string, unknown> = {}, enrollMore: Record<string, unknown> = {}) {
  const id = (await ok(call("POST", "/customers", "office", { firstName: first, lastName: "Bulk", email: email(first.toLowerCase()), property: { street, city: "Norman", zip: "73069" }, ...more }))).id as string;
  const prop = (await call("GET", `/customers/${id}`, "office")).body.properties[0].id as string;
  const e = await enroll(prop, cents, enrollMore);
  Object.assign(ID, { [first]: id, [`${first}Prop`]: prop, [`${first}E`]: e.id });
  return { id, prop, e };
}
const enroll = (propertyId: string, cents: number, more: Record<string, unknown> = {}) =>
  ok(call("POST", "/packages/enrollments", "office", { propertyId, packageId: ID.pkg, renewal: "auto", rounds: rounds.map((r) => ({ roundId: r.id, include: true, unitPriceCents: cents })), ...more }));
/** { Spring: [regular, this season's when it differs], ... } */
const saved = async (enrollmentId: string) => Object.fromEntries((await db.select().from(propertyPackageRounds).where(eq(propertyPackageRounds.propertyPackageId, enrollmentId)))
  .map((r) => [rounds.find((x) => x.id === r.roundId)!.name, [r.unitPriceCents, r.seasonPriceCents]]));
const totals = async (enrollmentId: string) =>
  ((await db.execute(sql`select title, status, total_cents as total from visits where property_package_id = ${enrollmentId} and status <> 'cancelled' order by release_on nulls first, number`)).rows as any[]).map((v) => [v.title, v.status, v.total]);
const preview = (body: unknown, who = "owner") => call("POST", `/packages/${ID.pkg}/prices/preview`, who, body);
const change = (body: unknown, who = "owner") => call("POST", `/packages/${ID.pkg}/prices`, who, body);
const runs = async () => (await ok(call("GET", `/packages/${ID.pkg}/price-runs`, "owner"))).items as any[];
const row = (plan: any, first: string) => plan.rows.find((r: any) => r.enrollmentId === ID[`${first}E`]);
const noticesOf = async (runId: string) => Object.fromEntries((await db.select().from(packagePriceNotices).where(eq(packagePriceNotices.runId, runId))).map((n) => [Object.keys(ID).find((k) => ID[k] === n.customerId)!, [n.status, n.detail]]));
const at = (time: string) => zonedTime(localParts(new Date(), TZ).date, time, TZ);

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  PRICE_NOTICE_CLOCK.now = () => at("10:00");
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Bulk Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await ok(call("PUT", "/company", "owner", { name: "Bulk Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@bulk.test", phone: "(405) 555-0100", timezone: TZ }));
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await ok(call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 }))).id;
  const round = (name: string, from: number, to: number) => ({ name, serviceTypeId: ID.fert, startDate: plus(today, from), endDate: plus(today, to), minDays: 30 });
  const pkg = await ok(call("POST", "/packages", "owner", { name: "Lawn Program", renewalDate: plus(today, 20), rounds: [round("Spring", -5, 40), round("Summer", 50, 90), round("Fall", 100, 140)] }));
  ID.pkg = pkg.id;
  rounds = pkg.rounds;
  for (const x of pkg.rounds) ID[x.name] = x.id;

  // Ada: by email; her Spring round is done. Bea: prefers a text; paused. Cal: two properties. Dee: prefers a phone call.
  const ada = await add("Ada", "1 Elm St", 4500);
  const [spring] = (await db.execute(sql`select id from visits where property_package_id = ${ada.e.id} and title = 'Spring'`)).rows as { id: string }[];
  await db.update(visits).set({ date: today }).where(eq(visits.id, spring.id));
  await ok(call("POST", `/visits/${spring.id}/complete`, "office", {}));
  const bea = await add("Bea", "2 Elm St", 5000, { phone: "(405) 555-0112", preferredContact: ["text"] });
  await ok(call("POST", `/packages/enrollments/${bea.e.id}/pause`, "office"));
  const cal = await add("Cal", "3 Elm St", 4000);
  const second = await ok(call("POST", "/properties", "office", { street: "33 Oak Ave", city: "Norman", state: "OK", zip: "73069", billToCustomerId: cal.id }));
  ID.CalProp2 = second.id;
  ID.CalE2 = (await enroll(second.id, 4250)).id;
  await add("Dee", "4 Elm St", 4500, { phone: "(405) 555-0114", preferredContact: ["call"] });
  // Fay: her season is over and she's waiting on a call about renewing. Gus: next season's, accepted ahead (starts at renewal).
  const fay = await add("Fay", "6 Elm St", 4500, {}, { renewal: "call" });
  await db.update(propertyPackages).set({ status: "ended", callToRenew: true, endedAt: new Date() }).where(eq(propertyPackages.id, fay.e.id));
  const gus = await add("Gus", "7 Elm St", 4500);
  await db.update(propertyPackages).set({ status: "pending" }).where(eq(propertyPackages.id, gus.e.id));
});

afterAll(async () => {
  await flushPriceNotices();
  setTextingProvider(null);
  setEmailTransport(null);
  PRICE_NOTICE_CLOCK.now = () => new Date();
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the preview", () => {
  it("shows what each property would pay, and changes nothing", async () => {
    const plan = await ok(preview({ kind: "renewal", by: "percent", value: 5, roundTo: 25 }));
    expect(plan.rows.map((r: any) => r.customer.name).sort()).toEqual(["Ada Bulk", "Bea Bulk", "Cal Bulk", "Cal Bulk", "Dee Bulk", "Fay Bulk"]);
    // Ada: $45.00 + 5% = $47.25 a round. From next season, so this season's rounds still to come stay as they are.
    expect(row(plan, "Ada")).toMatchObject({ kind: "renewal", paused: false, toCall: false, renewsFromCents: 13500, renewsToCents: 14175, comingFromCents: 9000, comingToCents: 9000 });
    expect(row(plan, "Ada").rounds.map((r: any) => [r.name, r.regularFromCents, r.regularToCents, r.seasonFromCents, r.seasonToCents])).toEqual([["Spring", 4500, 4725, 4500, 4500], ["Summer", 4500, 4725, 4500, 4500], ["Fall", 4500, 4725, 4500, 4500]]);
    // Cal's second property: $42.50 + 5% = $44.625, to the nearest 25¢.
    expect(plan.rows.find((r: any) => r.enrollmentId === ID.CalE2).rounds[0]).toMatchObject({ regularFromCents: 4250, regularToCents: 4475 });
    expect(row(plan, "Bea")).toMatchObject({ paused: true });
    expect(row(plan, "Fay")).toMatchObject({ toCall: true, kind: "renewal", comingFromCents: 0 });
    expect(plan.skipped).toEqual([expect.objectContaining({ enrollmentId: ID.GusE, reason: "Starts at renewal, at the prices the customer accepted" })]);
    expect(await saved(ID.AdaE)).toEqual({ Spring: [4500, null], Summer: [4500, null], Fall: [4500, null] });
    expect(await runs()).toEqual([]);
  });

  it("says how each customer would be told, and shows the notice as the first of them would get it", async () => {
    const plan = await ok(preview({ kind: "renewal", by: "percent", value: 5, notify: defaultPriceNotice("renewal") }));
    // Texting isn't connected yet, so Bea (who prefers a text) would get an email in its place.
    expect(plan.notice).toMatchObject({ texting: false, email: true, counts: { email: 4, text: 0, none: 1 } });
    expect(plan.notice.how[ID.Bea]).toEqual({ how: "email", why: null });
    expect(plan.notice.how[ID.Dee]).toEqual({ how: "none", why: "prefers a phone call, so nothing is sent" });
    expect(plan.notice.sample).toMatchObject({ name: "Ada Bulk", subject: "A change to your Lawn Program price" });
    expect(plan.notice.sample.email).toContain("Hi Ada,");
    expect(plan.notice.sample.email).toContain("is changing starting next season");
    // The plain-text version reads in lines: a round, then its price before and after.
    expect(plan.notice.sample.email).toContain("Spring $45.00 → $47.25\nSummer $45.00 → $47.25\nFall $45.00 → $47.25\nA season $135.00 → $141.75");
    expect(plan.notice.sample.text).toBe("Bulk Co: the price of your Lawn Program is changing starting next season.\n1 Elm St, Norman, OK 73069: $135.00 → $141.75 a season");
    // Without the notice ticked there's no sample.
    expect((await ok(preview({ kind: "renewal", by: "percent", value: 5 }))).notice.sample).toBeNull();
    expect(mails).toHaveLength(0);
  });

  it("is for admins", async () => {
    expect((await preview({ kind: "renewal", by: "percent", value: 5 }, "office")).status).toBe(403);
    expect((await change({ kind: "renewal", by: "percent", value: 5 }, "office")).status).toBe(403);
    expect((await call("GET", `/packages/${ID.pkg}/price-runs`, "office")).status).toBe(403);
  });
});

describe("from next season", () => {
  it("sets what everyone renews at, and leaves this season as it is", async () => {
    const r = await ok(change({ kind: "renewal", by: "percent", value: 5, roundTo: 25 }));
    expect(r).toMatchObject({ properties: 6, rounds: 18, workOrders: 0, notifying: false });
    expect(await saved(ID.AdaE)).toEqual({ Spring: [4725, 4500], Summer: [4725, 4500], Fall: [4725, 4500] });
    expect(await totals(ID.AdaE)).toEqual([["Spring", "completed", 4500], ["Summer", "open", 4500], ["Fall", "open", 4500]]);
    expect(await saved(ID.BeaE)).toEqual({ Spring: [5250, 5000], Summer: [5250, 5000], Fall: [5250, 5000] });
    expect(await saved(ID.CalE2)).toEqual({ Spring: [4475, 4250], Summer: [4475, 4250], Fall: [4475, 4250] });
    // Fay's season is over: when she's renewed after the call, it's at the new price.
    expect(await saved(ID.FayE)).toEqual({ Spring: [4725, 4500], Summer: [4725, 4500], Fall: [4725, 4500] });
    // Gus starts at renewal at the prices he accepted.
    expect(await saved(ID.GusE)).toEqual({ Spring: [4500, null], Summer: [4500, null], Fall: [4500, null] });
    // Each property's own history has it, and says which change it came from.
    const hist = await db.select().from(propertyPackagePriceChanges).where(eq(propertyPackagePriceChanges.propertyPackageId, ID.AdaE));
    expect(hist).toHaveLength(3);
    expect(hist[0]).toMatchObject({ kind: "renewal", fromCents: 4500, toCents: 4500, regularFromCents: 4500, regularToCents: 4725, runId: r.id });
    expect(await runs()).toEqual([expect.objectContaining({ id: r.id, kind: "renewal", changeBy: "percent", value: 5, roundTo: 25, roundNames: null, properties: 6, rounds: 18, workOrders: 0, by: "Pat Owner", notice: null })]);
    expect(mails).toHaveLength(0);
    expect(texts).toHaveLength(0);
  });

  it("Edit prices on one property has it too", async () => {
    const r = await ok(call("PUT", `/packages/enrollments/${ID.DeeE}/prices`, "office", { kind: "renewal", rounds: [{ roundId: ID.Fall, unitPriceCents: 6000 }] }));
    expect(r.changed).toEqual({ rounds: 1, workOrders: 0, leftAlone: 0 });
    expect(await saved(ID.DeeE)).toMatchObject({ Fall: [6000, 4500] });
    expect((await totals(ID.DeeE)).find((x) => x[0] === "Fall")).toEqual(["Fall", "open", 4500]);
  });
});

describe("from now on, for the properties ticked and the rounds chosen", () => {
  it("the rounds still to come take it on their work orders (on hold too); a round that's done keeps what it was charged", async () => {
    const body = { kind: "permanent", by: "amount", value: 200, roundIds: [ID.Summer, ID.Fall], enrollmentIds: [ID.AdaE, ID.BeaE] };
    const plan = await ok(preview(body));
    expect(row(plan, "Ada")).toMatchObject({ comingFromCents: 9000, comingToCents: 9850, renewsFromCents: 14175, renewsToCents: 14575 });
    const r = await ok(change(body));
    expect(r).toMatchObject({ properties: 2, rounds: 4, workOrders: 4 });
    // $47.25 + $2.00 = $49.25, now and at renewal. Spring wasn't chosen.
    expect(await saved(ID.AdaE)).toEqual({ Spring: [4725, 4500], Summer: [4925, null], Fall: [4925, null] });
    expect(await totals(ID.AdaE)).toEqual([["Spring", "completed", 4500], ["Summer", "open", 4925], ["Fall", "open", 4925]]);
    expect(await saved(ID.BeaE)).toEqual({ Spring: [5250, 5000], Summer: [5450, null], Fall: [5450, null] });
    expect(await totals(ID.BeaE)).toEqual([["Spring", "held", 5000], ["Summer", "held", 5450], ["Fall", "held", 5450]]);
    // Cal wasn't ticked.
    expect(await saved(ID.CalE)).toEqual({ Spring: [4200, 4000], Summer: [4200, 4000], Fall: [4200, 4000] });
    expect((await runs())[0]).toMatchObject({ kind: "permanent", changeBy: "amount", value: 200, roundNames: ["Summer", "Fall"], properties: 2, rounds: 4, workOrders: 4 });
  });
});

describe("telling the customers", () => {
  it("is off unless asked for; when asked, each customer gets one notice by their preferred contact", async () => {
    expect((await ok(call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0199" })))).toBeTruthy();
    const notify = { ...defaultPriceNotice("temporary"), subject: "Your {{PACKAGE_NAME}} price this season", intro: "Hi {{CUSTOMER_FIRST_NAME}},\n\nIt was a dry year, so we're taking 10% off {{PRICE_STARTS}}." };
    const body = { kind: "temporary", by: "percent", value: -10, enrollmentIds: [ID.AdaE, ID.BeaE, ID.CalE, ID.CalE2, ID.DeeE], notify };
    const plan = await ok(preview(body));
    expect(plan.notice).toMatchObject({ texting: true, counts: { email: 2, text: 1, none: 1 } });
    expect(plan.notice.how[ID.Bea]).toEqual({ how: "text", why: null });
    // Fay's season is over: nothing of hers changes for this season.
    expect(plan.skipped.map((s: any) => s.enrollmentId).sort()).toEqual([ID.FayE, ID.GusE].sort());

    const r = await ok(change(body));
    expect(r).toMatchObject({ properties: 5, notifying: true });
    await flushPriceNotices();
    expect(await noticesOf(r.id)).toEqual({
      Ada: ["sent", `Sent by email at ${email("ada")}`],
      Bea: ["sent", "Sent by text at +14055550112"],
      Cal: ["sent", `Sent by email at ${email("cal")}`],
      Dee: ["skipped", "Nothing was sent (prefers a phone call, so nothing is sent)"],
    });
    // Ada: this season's price is her regular $49.25 less 10% on the two rounds still to come.
    expect(await saved(ID.AdaE)).toEqual({ Spring: [4725, 4500], Summer: [4925, 4433], Fall: [4925, 4433] });
    const ada = mails.find((m) => m.to === email("ada"))!;
    expect(ada.subject).toBe("Your Lawn Program price this season");
    expect(ada.html).toContain("Hi Ada,");
    expect(ada.html).toContain("we're taking 10% off for the rest of this season.");
    expect(ada.html).toContain("1 Elm St, Norman, OK 73069");
    expect(ada.html).toMatch(/Summer<\/td>.*\$49\.25 → <strong>\$44\.33<\/strong>/);
    expect(ada.html).not.toContain("Spring<");
    expect(ada.html).toMatch(/This season's rounds still to come<\/td>.*\$98\.50 → <strong>\$88\.66<\/strong>/);
    expect(ada.html).toContain("call us at (405) 555-0100");
    expect(ada.html).toContain("unsubscribe");
    // Cal: one email for both of his properties.
    const cal = mails.filter((m) => m.to === email("cal"));
    expect(cal).toHaveLength(1);
    expect(cal[0].html).toContain("3 Elm St, Norman, OK 73069");
    expect(cal[0].html).toContain("33 Oak Ave, Norman, OK 73069");
    // Bea: a text, with what changes.
    expect(texts).toEqual([{ to: "+14055550112", body: "Bulk Co: the price of your Lawn Program is changing for the rest of this season.\n2 Elm St, Norman, OK 73069: $159.00 → $145.35 for this season's rounds still to come" }]);
    expect(mails.filter((m) => m.to === email("dee") || m.to === email("bea"))).toHaveLength(0);
    // The emails are kept with the customer's emails, as a notice of their own kind.
    const [kept] = await db.select().from(customerEmails).where(and(eq(customerEmails.customerId, ID.Ada), eq(customerEmails.via, "price-change")));
    expect(kept).toMatchObject({ direction: "out", aboutLabel: "Price change: Lawn Program", subject: "Your Lawn Program price this season" });
    // The change's own record says how the notices went, and who to call.
    expect((await runs())[0]).toMatchObject({ kind: "temporary", properties: 5, notice: { subject: "Your {{PACKAGE_NAME}} price this season", waiting: 0, sent: 3, skipped: 1, failed: 0, notSent: [{ customer: { id: ID.Dee, name: "Dee Bulk" }, detail: "Nothing was sent (prefers a phone call, so nothing is sent)" }] } });
  });

  it("a text at night waits for the morning", async () => {
    const [m, t] = [mails.length, texts.length];
    PRICE_NOTICE_CLOCK.now = () => at("21:30");
    const r = await ok(change({ kind: "renewal", by: "amount", value: 100, enrollmentIds: [ID.AdaE, ID.BeaE], notify: defaultPriceNotice("renewal") }));
    await flushPriceNotices();
    expect(await noticesOf(r.id)).toMatchObject({ Ada: ["sent", `Sent by email at ${email("ada")}`], Bea: ["waiting", "By text, so it waits for 9 AM to 6 PM"] });
    expect(texts).toHaveLength(t);
    expect(mails).toHaveLength(m + 1);
    expect((await runs())[0].notice).toMatchObject({ waiting: 1, held: 1, sent: 1 });
    // The scheduled checks leave it alone until 9 AM, then it goes.
    await resumePriceNotices();
    await flushPriceNotices();
    expect((await noticesOf(r.id)).Bea[0]).toBe("waiting");
    PRICE_NOTICE_CLOCK.now = () => at("09:05");
    await resumePriceNotices();
    await flushPriceNotices();
    expect((await noticesOf(r.id)).Bea).toEqual(["sent", "Sent by text at +14055550112"]);
    expect(texts.at(-1)!.body).toContain("is changing starting next season.\n2 Elm St, Norman, OK 73069: $161.50 → $164.50 a season");
    PRICE_NOTICE_CLOCK.now = () => at("10:00");
  });

  it("someone who unsubscribed from emails isn't emailed, and is listed", async () => {
    await db.execute(sql`update customers set email_opt_out_at = now() where id = ${ID.Cal}`);
    const m = mails.length;
    const r = await ok(change({ kind: "renewal", by: "amount", value: 100, enrollmentIds: [ID.CalE], notify: defaultPriceNotice("renewal") }));
    await flushPriceNotices();
    expect(await noticesOf(r.id)).toEqual({ Cal: ["skipped", "Nothing was sent (not by text: no mobile number on file; not by email: unsubscribed from emails)"] });
    expect(mails).toHaveLength(m);
  });

  it("after a restart, a notice still in line goes out; one caught mid-send is marked, not sent twice", async () => {
    const r = await ok(change({ kind: "renewal", by: "amount", value: 100, enrollmentIds: [ID.AdaE, ID.DeeE], notify: defaultPriceNotice("renewal") }));
    await flushPriceNotices();
    const m = mails.length;
    // As a restart would leave them: Ada's still in line, Dee's caught part-way through.
    const left = (customerId: string, set: ReturnType<typeof sql>) => db.execute(sql`update package_price_notices set ${set} where run_id = ${r.id} and customer_id = ${customerId}`);
    await left(ID.Ada, sql`status = 'queued', detail = null, sent_at = null, created_at = now() - interval '11 minutes'`);
    await left(ID.Dee, sql`status = 'sending', detail = null, claimed_at = now() - interval '1 minute'`);
    await resumePriceNotices();
    await flushPriceNotices();
    expect(await noticesOf(r.id)).toEqual({ Ada: ["sent", `Sent by email at ${email("ada")}`], Dee: ["sending", null] });
    expect(mails).toHaveLength(m + 1);
    // Dee's has been "sending" too long to still be going.
    await left(ID.Dee, sql`claimed_at = now() - interval '20 minutes'`);
    await resumePriceNotices();
    await flushPriceNotices();
    expect((await noticesOf(r.id)).Dee).toEqual(["failed", "Interrupted while sending (the server restarted); it may not have gone"]);
    expect(mails).toHaveLength(m + 1);
    expect((await runs())[0].notice).toMatchObject({ waiting: 0, held: 0, sent: 1, failed: 1, notSent: [{ customer: { id: ID.Dee, name: "Dee Bulk" }, detail: "Interrupted while sending (the server restarted); it may not have gone" }] });
  });

  it("for a change from now on, the old price in the notice is what the customer pays this season", async () => {
    // Ada's Summer and Fall carry this season's 10% off ($44.33), under a regular price that has gone up since. Spring is done.
    const was = await saved(ID.AdaE);
    expect(was.Summer[1]).toBe(4433);
    const up = (c: number) => changedPrice(c, { by: "percent", value: 5 });
    const m = mails.length;
    const plan = await ok(preview({ kind: "permanent", by: "percent", value: 5, enrollmentIds: [ID.AdaE] }));
    expect(row(plan, "Ada").rounds.find((x: any) => x.name === "Summer")).toMatchObject({ toldFromCents: 4433, toldToCents: up(was.Summer[0]!) });
    await ok(change({ kind: "permanent", by: "percent", value: 5, enrollmentIds: [ID.AdaE], notify: defaultPriceNotice("permanent") }));
    await flushPriceNotices();
    expect(await saved(ID.AdaE)).toEqual({ Spring: [up(was.Spring[0]!), 4500], Summer: [up(was.Summer[0]!), null], Fall: [up(was.Fall[0]!), null] });
    const html = mails[m].html!;
    expect(html).toContain("is changing starting with your next service.");
    // Still to come: what she's paying now, to the new price. Already done: what it renews at.
    expect(html).toContain(`Summer</td> <td style="padding:3px 0;text-align:right;white-space:nowrap">$44.33 → <strong>${formatMoney(up(was.Summer[0]!))}</strong>`);
    expect(html).toContain(`Spring</td> <td style="padding:3px 0;text-align:right;white-space:nowrap">${formatMoney(was.Spring[0]!)} → <strong>${formatMoney(up(was.Spring[0]!))}</strong>`);
    // The season's total moves by exactly what the rounds listed move by.
    const to = up(was.Spring[0]!) + up(was.Summer[0]!) + up(was.Fall[0]!);
    expect(html).toContain(`${formatMoney(was.Spring[0]! + 4433 + 4433)} → <strong>${formatMoney(to)}</strong>`);
  });
});

describe("what it refuses", () => {
  it("nothing to change, a bad amount, and another company's package", async () => {
    expect(await change({ kind: "renewal", by: "percent", value: 5, enrollmentIds: [] })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/nothing to change/) } });
    expect((await change({ kind: "renewal", by: "percent", value: 0 })).status).toBe(400);
    expect((await change({ kind: "renewal", by: "amount", value: 12.5 })).status).toBe(400);
    expect((await change({ by: "percent", value: 5 })).status).toBe(400);
    const other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Bulk Co", firstName: "Ola", lastName: "Other", email: email("other"), password: "password123" } })).json();
    T.other = other.token;
    expect((await preview({ kind: "renewal", by: "percent", value: 5 }, "other")).status).toBe(404);
    expect((await change({ kind: "renewal", by: "percent", value: 5 }, "other")).status).toBe(404);
    expect((await call("GET", `/packages/${ID.pkg}/price-runs`, "other")).status).toBe(404);
  });
});
