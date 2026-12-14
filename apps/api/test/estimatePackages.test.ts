/**
 * Estimates: sending by email and/or text (each service's price per application in the text), copying the link,
 * packages on estimates (always included), starting them (by the office or automatically), add-ons as one-time work
 * orders, estimate templates, reminders for unanswered estimates, and the card-on-file step.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { roundTiming } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { setEmailTransport, type EmailMessage } from "../src/lib/channels";
import { TEXT_QUEUE, setTextingProvider } from "../src/lib/texting";
import { runEstimateReminders } from "../src/lib/estimateReminders";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@estpkg.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const mails: EmailMessage[] = [];
const texts: { to: string; body: string }[] = [];
const KEY = `pkg-key-${suffix}`;
TEXT_QUEUE.gapMs = 0;
setTextingProvider({
  ready: true,
  async check(c) { if (c.key !== KEY) throw new Error("Talkroute didn't accept that API key"); return { accountName: "Test" }; },
  async numbers() { return [{ number: "+14055550199", label: "Office", canSend: true }]; },
  async send(_c, to, body) { texts.push({ to, body }); return { id: `m_${suffix}_${texts.length}` }; },
  async inbound() { return []; },
});

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
let today = "";
const tokenOf = (link: string) => link.split("/estimate/")[1];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async (m) => { mails.push(m); } });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Pkg Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("PUT", "/company", "owner", { name: "Pkg Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", email: "office@estpkg.test", timezone: "America/Chicago" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer & weed control", priceCents: 6500 })).body.id;
  ID.grub = (await call("POST", "/service-types", "owner", { name: "Grub control", priceCents: 8500 })).body.id;
  ID.amy = (await call("POST", "/customers", "office", { firstName: "Amy", lastName: "Aster", phone: "(405) 555-0101", email: email("amy"), delivery: ["email", "text"], property: { street: "5 Elm St", city: "Norman", zip: "73069" } })).body.id;
  ID.amyProp = (await call("GET", `/customers/${ID.amy}`, "office")).body.properties[0].id;
  ID.ned = (await call("POST", "/customers", "office", { firstName: "Ned", lastName: "Noemail", phone: "(405) 555-0102", delivery: ["text"], property: { street: "9 Oak St", city: "Norman", zip: "73069" } })).body.id;
  ID.nedProp = (await call("GET", `/customers/${ID.ned}`, "office")).body.properties[0].id;
  const pkg = await call("POST", "/packages", "owner", { name: "Eco Lawn", rounds: [
    { name: "Spring", serviceTypeId: ID.fert, startDate: today, endDate: plus(today, 40), minDays: 0 },
    { name: "Summer", serviceTypeId: ID.fert, startDate: plus(today, 50), endDate: plus(today, 90), minDays: 30 },
    { name: "Fall", serviceTypeId: ID.fert, startDate: plus(today, 100), endDate: plus(today, 140), minDays: 30 },
  ] });
  expect(pkg.status, JSON.stringify(pkg.body)).toBe(200);
  ID.pkg = pkg.body.id;
  ID.rounds = JSON.stringify(pkg.body.rounds.map((r: any) => r.id));
});

afterAll(async () => {
  setTextingProvider(null);
  setEmailTransport(null);
  await app.close();
  await flushNotifications();
  await pool.end();
});

const rounds = () => JSON.parse(ID.rounds) as string[];
/** The package's three rounds at $65 (the customer can't untick them) and a grub add-on they can. */
const packageEstimate = (customerId: string, propertyId: string, more: object = {}) => ({
  customerId, propertyId, title: "2027 lawn program",
  lines: [
    ...rounds().map((r, i) => ({ serviceTypeId: ID.fert, description: ["Spring", "Summer", "Fall"][i], quantity: 1, unitPriceCents: 6500, packageId: ID.pkg, packageRoundId: r })),
    { serviceTypeId: ID.grub, description: "Grub control", quantity: 1, unitPriceCents: 8500, optional: true, selected: false, recommended: true },
  ],
  ...more,
});

describe("estimates by text, packages, templates and reminders", () => {
  it("sends by text with each service's price per application, by email, or both; copies the link", async () => {
    const e = (await call("POST", "/estimates", "office", packageEstimate(ID.amy, ID.amyProp))).body;
    ID.amyEst = e.id;
    // Package rounds are always in, even sent as optional.
    expect(e.lines.slice(0, 3).map((l: any) => [l.optional, l.included, l.packageName])).toEqual([[false, true, "Eco Lawn"], [false, true, "Eco Lawn"], [false, true, "Eco Lawn"]]);
    expect(e.packages).toEqual([{ id: ID.pkg, name: "Eco Lawn", rounds: 3, totalCents: 19500 }]);
    // Texting isn't connected yet.
    expect((await call("POST", `/estimates/${e.id}/send`, "office", { via: ["text"] })).body.error).toMatch(/isn't connected/);
    await call("PUT", "/texting/settings", "owner", { apiKey: KEY, fromNumber: "405-555-0199" });
    const s = await call("POST", `/estimates/${e.id}/send`, "office", { via: ["email", "text"] });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ status: "sent", emailedTo: email("amy"), textedTo: "+14055550101", sentVia: ["email", "text"], textError: null });
    expect(texts.at(-1)!.to).toBe("+14055550101");
    expect(texts.at(-1)!.body).toContain("Fertilizer & weed control $65.00 per application (3 applications); Grub control $85.00 (optional)");
    expect(texts.at(-1)!.body).toContain(`/estimate/${tokenOf(s.body.link)}`);
    expect(texts.at(-1)!.body).not.toMatch(/\$280\.00|\$195\.00/);
    // No email address: by text alone, to another number if typed.
    const ned = (await call("POST", "/estimates", "office", { customerId: ID.ned, propertyId: ID.nedProp, lines: [{ description: "Core aeration", quantity: 1, unitPriceCents: 9500 }] })).body;
    expect((await call("POST", `/estimates/${ned.id}/send`, "office", {})).body.error).toMatch(/no email address/);
    const n = await call("POST", `/estimates/${ned.id}/send`, "office", { via: ["text"], textTo: "(405) 555-0177" });
    expect(n.body).toMatchObject({ textedTo: "+14055550177", emailedTo: null, sentVia: ["text"] });
    expect(texts.at(-1)).toMatchObject({ to: "+14055550177" });
    // Copy Link: a draft counts as sent.
    const draft = (await call("POST", "/estimates", "office", { customerId: ID.ned, lines: [{ description: "Mulch", quantity: 1, unitPriceCents: 4000 }] })).body;
    const link = await call("POST", `/estimates/${draft.id}/link`, "office");
    expect(link.body).toMatchObject({ markedSent: true, link: expect.stringContaining("/estimate/") });
    expect((await call("GET", `/estimates/${draft.id}`, "office")).body).toMatchObject({ status: "sent", sentVia: ["link"] });
  });

  it("a package goes on an estimate once per address: picked twice it's refused, by name; another address can have it too", async () => {
    const pkgLines = (propertyId?: string) => rounds().map((r, i) => ({ serviceTypeId: ID.fert, description: ["Spring", "Summer", "Fall"][i], quantity: 1, unitPriceCents: 6500, packageId: ID.pkg, packageRoundId: r, ...(propertyId ? { propertyId } : {}) }));
    const twice = await call("POST", "/estimates", "office", { customerId: ID.amy, propertyId: ID.amyProp, lines: [...pkgLines(), ...pkgLines()] });
    expect(twice.status).toBe(400);
    expect(twice.body.error).toBe("Eco Lawn is on this estimate twice. Take one of them off (all of its rounds), then save.");
    // Editing can't add it a second time either.
    const once = (await call("POST", "/estimates", "office", { customerId: ID.amy, propertyId: ID.amyProp, lines: pkgLines() })).body;
    const again = await call("PUT", `/estimates/${once.id}`, "office", { customerId: ID.amy, propertyId: ID.amyProp, lines: [...once.lines.map((l: any) => ({ ...l })), ...pkgLines()] });
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/Eco Lawn is on this estimate twice/);
    // Once for this house and once for another address on the same estimate is fine.
    const two = await call("POST", "/estimates", "office", { customerId: ID.amy, propertyId: ID.amyProp, lines: [...pkgLines(), ...pkgLines(ID.nedProp)] });
    expect(two.status, JSON.stringify(two.body)).toBe(200);
    await call("DELETE", `/estimates/${once.id}`, "office");
    await call("DELETE", `/estimates/${two.body.id}`, "office");
  });

  it("the customer can't untick the package; Start the Package puts it on the property and makes the add-ons", async () => {
    const e = (await call("GET", `/estimates/${ID.amyEst}`, "office")).body;
    const token = tokenOf(e.link);
    const page = (await call("GET", `/public/estimates/${token}`, null)).body;
    expect(page.estimate.packages[0]).toMatchObject({ name: "Eco Lawn", rounds: 3 });
    // Each round says roughly when it is (months, from the round's window); a service that isn't a round says nothing.
    const when = [roundTiming(today, plus(today, 40)), roundTiming(plus(today, 50), plus(today, 90)), roundTiming(plus(today, 100), plus(today, 140))];
    expect(when.every((w) => /^[A-Z][a-z]{2}( to [A-Z][a-z]{2})?$/.test(w ?? ""))).toBe(true);
    expect(page.estimate.lines.map((l: any) => l.timing)).toEqual([...when, null]);
    expect(e.lines.map((l: any) => l.timing)).toEqual([...when, null]);
    // Choosing only the grub add-on still keeps the three rounds.
    const grub = e.lines[3].id;
    const r = await call("POST", `/public/estimates/${token}/respond`, null, { action: "accept", name: "Amy Aster", selectedLineIds: [grub] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estimate.totalCents).toBe(19500 + 8500);
    // Not started yet (the company leaves that to the office), so the office starts it.
    expect((await call("GET", `/estimates/${ID.amyEst}`, "office")).body.startedAt).toBeNull();
    const s = await call("POST", `/estimates/${ID.amyEst}/start`, "office");
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body.started.packages).toMatchObject([{ name: "Eco Lawn", created: 3, missed: 0 }]);
    expect(s.body.started.workOrders).toHaveLength(1);
    expect(s.body.startedText).toMatch(/Eco Lawn: 3 rounds on the waiting list; 1 add-on work order/);
    const enr = (await call("GET", `/packages/enrollments?propertyId=${ID.amyProp}`, "office")).body.items[0];
    expect(enr.rounds.map((x: any) => [x.included, x.unitPriceCents, !!x.visit])).toEqual([[true, 6500, true], [true, 6500, true], [true, 6500, true]]);
    const addOn = (await call("GET", `/visits/${s.body.started.workOrders[0].id}`, "office")).body;
    expect(addOn).toMatchObject({ title: "Grub control", date: null, billing: "invoice", totalCents: 8500, estimateId: ID.amyEst });
    expect((await call("POST", `/estimates/${ID.amyEst}/start`, "office")).body.error).toMatch(/started already/);
    expect((await call("GET", `/estimates/${ID.amyEst}`, "office")).body).toMatchObject({ propertyPackageId: enr.id, madeWorkOrders: [{ title: "Grub control" }] });
  });

  it("starts automatically when the company says so; an estimate with no package isn't started", async () => {
    expect((await call("PUT", "/invoices/settings/estimates", "office", { startPackagesOnAccept: true })).status).toBe(403);
    expect((await call("PUT", "/invoices/settings/estimates", "owner", { startPackagesOnAccept: true })).body).toMatchObject({ startPackagesOnAccept: true });
    const e = (await call("POST", "/estimates", "office", packageEstimate(ID.ned, ID.nedProp))).body;
    const sent = (await call("POST", `/estimates/${e.id}/send`, "office", { via: ["text"] })).body;
    const r = await call("POST", `/public/estimates/${tokenOf(sent.link)}/respond`, null, { action: "accept", name: "Ned", selectedLineIds: [] });
    expect(r.status).toBe(200);
    const after = (await call("GET", `/estimates/${e.id}`, "office")).body;
    expect(after.startedAt).not.toBeNull();
    expect(after.madeWorkOrders).toEqual([]);
    expect((await call("GET", `/packages/enrollments?propertyId=${ID.nedProp}`, "office")).body.items).toHaveLength(1);
    const plain = (await call("POST", "/estimates", "office", { customerId: ID.ned, lines: [{ description: "Mulch", quantity: 1, unitPriceCents: 4000 }] })).body;
    await call("POST", `/estimates/${plain.id}/respond`, "office", { action: "accept", selectedLineIds: [] });
    expect((await call("POST", `/estimates/${plain.id}/start`, "office")).body.error).toMatch(/no package/);
  });

  it("estimate templates: a package and add-ons; saved from an estimate", async () => {
    expect((await call("POST", "/estimate-templates", "office", { name: "Empty" })).body.issues[0].message).toBe("Add a package or at least one service");
    const t = await call("POST", "/estimate-templates", "office", {
      name: "Eco Lawn + add-ons", title: "Lawn program", packageId: ID.pkg, validDays: 30,
      lines: [{ serviceTypeId: ID.grub, description: "Grub control", optional: true, recommended: true }, { description: "Gate fee", unitPriceCents: 500, optional: false }],
    });
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    expect(t.body).toMatchObject({ package: { name: "Eco Lawn" }, lines: [{ unitPriceCents: null, optional: true, recommended: true }, { unitPriceCents: 500, optional: false, selected: true }] });
    expect((await call("GET", "/estimate-templates?active=1", "office")).body.map((x: any) => x.name)).toContain("Eco Lawn + add-ons");
    const saved = await call("POST", `/estimate-templates/from-estimate/${ID.amyEst}`, "office", { name: "Amy's program" });
    expect(saved.body).toMatchObject({ packageId: ID.pkg, title: "2027 lawn program", lines: [{ serviceTypeId: ID.grub, unitPriceCents: null, optional: true }] });
    expect((await call("DELETE", `/estimate-templates/${saved.body.id}`, "office")).status).toBe(200);
  });

  it("reminds about unanswered estimates as set up, the way they were sent, and stops", async () => {
    const e = (await call("POST", "/estimates", "office", { customerId: ID.amy, propertyId: ID.amyProp, lines: [{ serviceTypeId: ID.grub, description: "Grub control", quantity: 1, unitPriceCents: 8500 }] })).body;
    await call("POST", `/estimates/${e.id}/send`, "office", { via: ["email", "text"] });
    await db.execute(sql`update estimates set sent_at = now() - interval '4 days' where id = ${e.id}`);
    // Off until turned on.
    expect(await runEstimateReminders()).toBe(0);
    await call("PUT", "/invoices/settings/estimates", "owner", { estimateReminders: { enabled: true, firstAfterDays: 3, everyDays: 7, max: 2 } });
    const before = { mails: mails.length, texts: texts.length };
    expect(await runEstimateReminders()).toBeGreaterThanOrEqual(1);
    expect(mails.slice(before.mails).some((m) => m.to === email("amy") && /Reminder/.test(m.subject))).toBe(true);
    expect(texts.slice(before.texts).some((x) => x.to === "+14055550101" && /a reminder from/.test(x.body))).toBe(true);
    expect((await call("GET", `/estimates/${e.id}`, "office")).body).toMatchObject({ remindersSent: 1, lastRemindedOn: today });
    // Not again the same day; the next 7 days after; then no more.
    await runEstimateReminders();
    expect((await call("GET", `/estimates/${e.id}`, "office")).body.remindersSent).toBe(1);
    await db.execute(sql`update estimates set last_reminded_on = last_reminded_on - 7 where id = ${e.id}`);
    await runEstimateReminders();
    expect((await call("GET", `/estimates/${e.id}`, "office")).body.remindersSent).toBe(2);
    await db.execute(sql`update estimates set last_reminded_on = last_reminded_on - 30 where id = ${e.id}`);
    await runEstimateReminders();
    expect((await call("GET", `/estimates/${e.id}`, "office")).body.remindersSent).toBe(2);
    await call("PUT", "/invoices/settings/estimates", "owner", { estimateReminders: { enabled: false, firstAfterDays: 3, everyDays: 7, max: 2 } });
  });

  it("asks for a card on file after accepting, only when the company requires one and online payments are set up", async () => {
    await call("PUT", "/waitlist/settings", "owner", { requireCardOnFile: true });
    const e = (await call("GET", `/estimates/${ID.amyEst}`, "office")).body;
    // Without online payments (Stripe), there's nothing to put on file from the page.
    expect((await call("GET", `/public/estimates/${tokenOf(e.link)}`, null)).body.card).toEqual({ needed: false, onFile: false, autopay: null });
    await call("PUT", "/waitlist/settings", "owner", { requireCardOnFile: false });
  });

  it("a package can be an add-on the customer takes whole; templates hold add-on packages", async () => {
    const shrubSvc = (await call("POST", "/service-types", "owner", { name: "Tree & shrub care", priceCents: 5500 })).body.id;
    const shrub = await call("POST", "/packages", "owner", { name: "Tree & Shrub", rounds: [
      { name: "Spring shrubs", serviceTypeId: shrubSvc, startDate: today, endDate: plus(today, 40) },
      { name: "Fall shrubs", serviceTypeId: shrubSvc, startDate: plus(today, 100), endDate: plus(today, 140) },
    ] });
    expect(shrub.status, JSON.stringify(shrub.body)).toBe(200);
    const zed = (await call("POST", "/customers", "office", { firstName: "Zed", lastName: "Zinnia", email: email("zed"), property: { street: "3 Ash St", city: "Norman", zip: "73069" } })).body.id;
    const zedProp = (await call("GET", `/customers/${zed}`, "office")).body.properties[0].id;
    // The first round says the package is optional; the second follows it (a package is one choice).
    const est = await call("POST", "/estimates", "office", { ...packageEstimate(zed, zedProp), lines: [
      ...packageEstimate(zed, zedProp).lines.slice(0, 3),
      { serviceTypeId: shrubSvc, description: "Spring shrubs", quantity: 1, unitPriceCents: 5500, packageId: shrub.body.id, packageRoundId: shrub.body.rounds[0].id, optional: true, selected: false, recommended: true },
      { serviceTypeId: shrubSvc, description: "Fall shrubs", quantity: 1, unitPriceCents: 5500, packageId: shrub.body.id, packageRoundId: shrub.body.rounds[1].id },
    ] });
    expect(est.status, JSON.stringify(est.body)).toBe(200);
    expect(est.body.lines.map((l: any) => [l.optional, l.selected, l.recommended])).toEqual([
      [false, true, false], [false, true, false], [false, true, false], [true, false, true], [true, false, true],
    ]);
    expect(est.body.totalCents).toBe(19500);
    expect((await call("POST", `/estimates/${est.body.id}/send`, "office", { via: ["email"] })).status).toBe(200);
    const token = tokenOf((await call("GET", `/estimates/${est.body.id}`, "office")).body.link);
    // Ticking any of it takes the whole package.
    const r = await call("POST", `/public/estimates/${token}/respond`, null, { action: "accept", name: "Zed Zinnia", selectedLineIds: [est.body.lines[4].id] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estimate.totalCents).toBe(19500 + 11000);
    expect(r.body.estimate.chosenLineIds.sort()).toEqual([est.body.lines[3].id, est.body.lines[4].id].sort());
    // The company starts packages as they're accepted (set above): both packages go on the property, no add-on work orders.
    const on = (await call("GET", `/packages/enrollments?propertyId=${zedProp}`, "office")).body.items;
    expect(on.map((x: any) => x.rounds.length).sort()).toEqual([2, 3]);
    expect((await call("GET", `/estimates/${est.body.id}`, "office")).body.madeWorkOrders).toEqual([]);

    // A template with the package and add-ons: a package and a service.
    const bad = await call("POST", "/estimate-templates", "office", { name: "Bad", packageId: ID.pkg, lines: [{ packageId: ID.pkg, description: "Eco Lawn" }] });
    expect(bad.body.error).toBe("The main package can't be an add-on too");
    const tpl = await call("POST", "/estimate-templates", "office", { name: "Lawn + shrubs", packageId: ID.pkg, lines: [
      { packageId: shrub.body.id, description: "Tree & Shrub", optional: true, recommended: true }, { serviceTypeId: ID.grub, description: "Grub control" },
    ] });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(200);
    expect(tpl.body.lines.map((l: any) => [l.packageId, l.serviceTypeId, l.description])).toEqual([[shrub.body.id, null, "Tree & Shrub"], [null, ID.grub, "Grub control"]]);
    // Saved from the estimate: the always-included package is the template's; the optional one an add-on.
    const saved = await call("POST", `/estimate-templates/from-estimate/${est.body.id}`, "office", { name: "From Zed" });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.packageId).toBe(ID.pkg);
    expect(saved.body.lines).toMatchObject([{ packageId: shrub.body.id, description: "Tree & Shrub", optional: true, recommended: true }]);
  });

  it("copying a package makes a new one with the same rounds", async () => {
    const copy = await call("POST", `/packages/${ID.pkg}/copy`, "owner");
    expect(copy.status, JSON.stringify(copy.body)).toBe(200);
    const orig = (await call("GET", `/packages/${ID.pkg}`, "office")).body;
    expect(copy.body).toMatchObject({ name: `${orig.name} (copy)`, propertyCount: 0 });
    expect(copy.body.rounds.map((r: any) => [r.name, r.startDate, r.endDate])).toEqual(orig.rounds.map((r: any) => [r.name, r.startDate, r.endDate]));
    expect(copy.body).not.toHaveProperty("renewsIntoId");
  });
});
