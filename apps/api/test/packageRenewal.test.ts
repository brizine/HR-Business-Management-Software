/**
 * Package renewal: the 30-day warning, renewing a package into itself with next season's dates (Auto renew renewed at
 * the same rounds and prices, Call to renew and paused ones listed to call, Do not renew ended), renewing or not from
 * the list, last season's windows and work orders left alone, and an accepted estimate for a package the property is
 * already on.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, inArray } from "drizzle-orm";
import { nextSeasonDate } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { estimates, packages, prepayOffers, properties, propertyPackages, visitLines, visits } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { packageRenewalReminders } from "../src/lib/packageRenewal";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@renewal.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";
let rounds: any[] = [];

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const on = async (propertyId: string) => (await call("GET", `/packages/enrollments?propertyId=${propertyId}`, "office")).body.items as any[];
const visitRows = (ids: string[]) => db.select({ id: visits.id, packageRoundId: visits.packageRoundId, releaseOn: visits.releaseOn, dueBy: visits.dueBy, propertyPackageId: visits.propertyPackageId }).from(visits).where(inArray(visits.propertyPackageId, ids));

async function customer(name: string, lawnSqFt: number | null) {
  const id = (await call("POST", "/customers", "office", { firstName: name, lastName: "Lane", email: email(name.toLowerCase()), property: { street: `${name.length} ${name} St`, city: "Norman", zip: "73069" } })).body.id;
  const propertyId = (await call("GET", `/customers/${id}`, "office")).body.properties[0].id;
  if (lawnSqFt) await db.update(properties).set({ lawnSqFt }).where(eq(properties.id, propertyId));
  return { id, propertyId };
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Renew Co", firstName: "Rae", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  ID.office = (await call("POST", "/employees", "owner", { firstName: "Oli", lastName: "Office", email: email("office"), password: "password123", role: "manager" })).body.id;
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", pricing: "per_thousand", priceCents: 500, minimumCents: 3000 })).body.id;
  const pkg = await call("POST", "/packages", "owner", {
    name: "Eco Lawn Service", renewalDate: plus(today, 20), rounds: [
      { name: "Early Spring", serviceTypeId: ID.fert, startDate: plus(today, -60), endDate: plus(today, -30), minDays: 35 },
      { name: "Summer", serviceTypeId: ID.fert, startDate: plus(today, 1), endDate: plus(today, 10), minDays: 35 },
      { name: "Fall", serviceTypeId: ID.fert, startDate: plus(today, 11), endDate: plus(today, 25), minDays: 35 },
    ],
  });
  ID.pkg = pkg.body.id;
  rounds = pkg.body.rounds;
  const enroll = (propertyId: string, renewal: string, prices: (number | null)[]) => call("POST", "/packages/enrollments", "office", {
    propertyId, packageId: ID.pkg, renewal, notes: `${renewal} customer`,
    rounds: rounds.map((r, i) => ({ roundId: r.id, include: prices[i] != null, quantity: 1, unitPriceCents: prices[i], budgetedHours: 0.5 })),
  });
  for (const [k, lawn, renewal, prices] of [
    ["ann", 10000, "auto", [5000, null, 6000]], ["bo", 8000, "call", [4000, 4000, 4000]], ["cy", 9000, "none", [4500, 4500, 4500]],
    ["di", 9000, "auto", [4500, 4500, 4500]], ["ed", null, "auto", [4500, 4500, 4500]],
  ] as const) {
    const c = await customer(k[0].toUpperCase() + k.slice(1), lawn);
    ID[k] = c.propertyId;
    const r = await enroll(c.propertyId, renewal, [...prices]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    ID[`${k}Old`] = r.body.id;
  }
  await call("POST", `/packages/enrollments/${ID.diOld}/pause`, "office");
});

afterAll(async () => { await app.close(); await flushNotifications(); await pool.end(); });

describe("package renewal", () => {
  it("warns the admins 30 days ahead, once, and flags it on the list and My Day", async () => {
    const list = (await call("GET", "/packages?all=1", "office")).body.find((p: any) => p.id === ID.pkg);
    expect(list).toMatchObject({ daysToRenewal: 20, toCall: 0 });
    expect((await call("GET", "/my-day", "office")).body.packagesToRenew).toEqual([expect.objectContaining({ id: ID.pkg, due: true, daysLeft: 20, properties: 5, toCall: 0 })]);
    await packageRenewalReminders(new Date(), 0);
    await packageRenewalReminders(new Date(), 0);
    await flushNotifications();
    const mine = (await call("GET", "/notifications", "owner")).body.items.filter((n: any) => n.category === "packages");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: "Renew Eco Lawn Service: renews in 20 days", link: { screen: "packages", id: ID.pkg } });
    expect(mine[0].body).toMatch(/5 properties are on it/);
    // Admins renew packages; the office (a manager) isn't told.
    expect((await call("GET", "/notifications", "office")).body.items.filter((n: any) => n.category === "packages")).toHaveLength(0);
  });

  it("previews: next season's dates a year on, and what happens to each property", async () => {
    // A round added for next year, priced from each lawn.
    const all = [...rounds.map((r) => ({ ...r, startDate: r.startDate, endDate: r.endDate })), { name: "Late Fall", serviceTypeId: ID.fert, startDate: plus(today, 26), endDate: plus(today, 40), minDays: 35 }];
    const put = await call("PUT", `/packages/${ID.pkg}`, "owner", { name: "Eco Lawn Service", renewalDate: plus(today, 20), rounds: all });
    expect(put.body.movedWorkOrders).toBe(0);
    rounds = put.body.rounds;
    expect((await call("GET", `/packages/${ID.pkg}/renewal`, "office")).status).toBe(403);
    const p = (await call("GET", `/packages/${ID.pkg}/renewal`, "owner")).body;
    expect(p).toMatchObject({ package: { id: ID.pkg, name: "Eco Lawn Service" }, renewalDate: nextSeasonDate(plus(today, 20)), counts: { auto: 2, call: 1, paused: 1, none: 1, inactive: 0, prepaid: 0 } });
    expect(p.rounds.map((r: any) => [r.name, r.nextStart, r.nextEnd])).toEqual(rounds.map((r) => [r.name, nextSeasonDate(r.startDate), nextSeasonDate(r.endDate)]));
  });

  it("renews: Auto renew at the same rounds and prices; Call to renew, paused and ones that can't be renewed listed to call", async () => {
    const next = rounds.map((r, i) => ({ id: r.id, startDate: nextSeasonDate(r.startDate), endDate: i === 3 ? plus(nextSeasonDate(r.endDate), 5) : nextSeasonDate(r.endDate) }));
    expect((await call("POST", `/packages/${ID.pkg}/renew`, "office", { renewalDate: nextSeasonDate(plus(today, 20)), rounds: next })).status).toBe(403);
    expect((await call("POST", `/packages/${ID.pkg}/renew`, "owner", { rounds: next.slice(0, 2) })).body.error).toMatch(/rounds have changed/);
    const r = await call("POST", `/packages/${ID.pkg}/renew`, "owner", { renewalDate: nextSeasonDate(plus(today, 20)), rounds: next });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Ann renewed (Early Spring, Fall and the new Late Fall: 3 work orders); Ed's lawn has no size for Late Fall.
    expect(r.body).toMatchObject({ renewed: 1, workOrders: 3, toCall: 3, ended: 1, problems: [expect.objectContaining({ id: ID.edOld, problem: expect.stringMatching(/Late Fall is new this season and has no rate/) })] });
    expect(r.body.package).toMatchObject({ renewalDate: nextSeasonDate(plus(today, 20)), toCall: 3, startDate: next[0].startDate, endDate: next[3].endDate });

    const ann = await on(ID.ann);
    const [fresh, old] = [ann.find((e) => e.status === "active"), ann.find((e) => e.id === ID.annOld)];
    expect(old).toMatchObject({ status: "ended", callToRenew: false, renewedIntoId: fresh.id, season: expect.stringContaining(rounds[0].startDate.slice(0, 4)) });
    expect(fresh).toMatchObject({ renewedFromId: ID.annOld, renewal: "auto", notes: "auto customer", packageName: "Eco Lawn Service" });
    expect(fresh.rounds.map((x: any) => [x.name, x.included, x.unitPriceCents, x.startDate, x.endDate, x.budgetedHours])).toEqual([
      ["Early Spring", true, 5000, next[0].startDate, next[0].endDate, 0.5], ["Summer", false, null, next[1].startDate, next[1].endDate, 0.5],
      ["Fall", true, 6000, next[2].startDate, next[2].endDate, 0.5], ["Late Fall", true, 5000, next[3].startDate, next[3].endDate, null],
    ]);
    // Last season's keeps its own dates, and its Fall work order is still due this season.
    expect(old.rounds.find((x: any) => x.name === "Fall")).toMatchObject({ startDate: rounds[2].startDate, endDate: rounds[2].endDate });
    const wo = await visitRows([ID.annOld, fresh.id]);
    expect(wo.find((v) => v.propertyPackageId === ID.annOld && v.packageRoundId === rounds[2].id)).toMatchObject({ releaseOn: rounds[2].startDate, dueBy: rounds[2].endDate });
    expect(wo.filter((v) => v.propertyPackageId === fresh.id).map((v) => v.releaseOn).sort()).toEqual([next[0].startDate, next[2].startDate, next[3].startDate].sort());

    // The others: Bo (Call to renew), Di (paused) and Ed wait on a call; Cy (Do not renew) just ends.
    expect((await on(ID.bo))[0]).toMatchObject({ id: ID.boOld, status: "ended", callToRenew: true });
    expect((await on(ID.di))[0]).toMatchObject({ id: ID.diOld, status: "ended", callToRenew: true });
    expect((await on(ID.ed))[0]).toMatchObject({ id: ID.edOld, status: "ended", callToRenew: true });
    expect((await on(ID.cy))[0]).toMatchObject({ id: ID.cyOld, status: "ended", callToRenew: false });
    expect((await call("POST", `/packages/enrollments/${ID.cyOld}/pause`, "office")).body.error).toMatch(/season is over/);
    const detail = (await call("GET", `/packages/${ID.pkg}`, "office")).body;
    expect(detail.properties.filter((x: any) => x.callToRenew).map((x: any) => x.id).sort()).toEqual([ID.boOld, ID.diOld, ID.edOld].sort());
    expect((await call("GET", "/my-day", "office")).body.packagesToRenew).toEqual([expect.objectContaining({ id: ID.pkg, due: false, toCall: 3, properties: 1 })]);
  });

  it("the office works the list: renew at last season's prices, or not", async () => {
    const r = await call("POST", `/packages/enrollments/${ID.boOld}/renew`, "office");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Bo's $40 rounds, and Late Fall priced for the 8,000 sq ft lawn ($5 × 8 = $40).
    expect(r.body).toMatchObject({ status: "active", renewal: "call", renewedFromId: ID.boOld, created: 4, totalCents: 16000 });
    expect((await call("POST", `/packages/enrollments/${ID.boOld}/renew`, "office")).body.error).toMatch(/renewed already/);
    expect((await on(ID.bo)).find((e) => e.id === ID.boOld)).toMatchObject({ callToRenew: false, renewedIntoId: r.body.id });
    ID.boNew = r.body.id;

    const no = await call("POST", `/packages/enrollments/${ID.diOld}/no-renew`, "office");
    expect(no.body).toMatchObject({ status: "ended", callToRenew: false, renewal: "none" });

    // Ed's lawn measured: now it can be.
    expect((await call("POST", `/packages/enrollments/${ID.edOld}/renew`, "office")).body.error).toMatch(/no rate/);
    await db.update(properties).set({ lawnSqFt: 7000 }).where(eq(properties.id, ID.ed));
    const ed = await call("POST", `/packages/enrollments/${ID.edOld}/renew`, "office");
    expect(ed.body).toMatchObject({ status: "active", created: 4 });
    ID.edNew = ed.body.id;
    expect((await call("GET", "/packages?all=1", "office")).body.find((p: any) => p.id === ID.pkg)).toMatchObject({ toCall: 0, propertyCount: 3 });
    expect((await call("GET", "/my-day", "office")).body.packagesToRenew).toEqual([]);
  });

  it("editing next season's dates moves this season's waiting work orders, not last season's", async () => {
    const before = await visitRows([ID.boOld]);
    const all = rounds.map((r, i) => ({ ...r, startDate: i === 1 ? plus(nextSeasonDate(r.startDate), 3) : nextSeasonDate(r.startDate), endDate: i === 3 ? plus(nextSeasonDate(r.endDate), 5) : nextSeasonDate(r.endDate) }));
    const put = await call("PUT", `/packages/${ID.pkg}`, "owner", { name: "Eco Lawn Service", renewalDate: nextSeasonDate(plus(today, 20)), rounds: all });
    // Bo's and Ed's Summer (Ann doesn't get Summer).
    expect(put.body.movedWorkOrders).toBe(2);
    expect(await visitRows([ID.boOld])).toEqual(before);
    expect((await on(ID.bo)).find((e) => e.id === ID.boNew).rounds[1].startDate).toBe(all[1].startDate);
    expect((await on(ID.bo)).find((e) => e.id === ID.boOld).rounds[1].startDate).toBe(rounds[1].startDate);
  });

  it("an accepted estimate for a package the property is already on (renewed before a prepay offer) leaves it as it is", async () => {
    const annId = (await on(ID.ann))[0].customer.id;
    const est = (await call("POST", "/estimates", "office", {
      customerId: annId, propertyId: ID.ann, title: "Next season",
      lines: rounds.map((r) => ({ serviceTypeId: ID.fert, description: r.name, quantity: 1, unitPriceCents: 5000, packageId: ID.pkg, packageRoundId: r.id })),
    })).body;
    await call("POST", `/estimates/${est.id}/respond`, "office", { action: "accept", selectedLineIds: [] });
    const s = await call("POST", `/estimates/${est.id}/start`, "office");
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body.startedText).toMatch(/already on it for the season/);
    expect((await on(ID.ann)).filter((e) => e.status === "active")).toHaveLength(1);
  });

  it("putting the package on by hand renews last season's waiting on a call", async () => {
    // Di said no; changed their mind: added again from the property's page.
    await call("PUT", `/packages/enrollments/${ID.diOld}`, "office", { renewal: "call" });
    await db.update(propertyPackages).set({ callToRenew: true }).where(eq(propertyPackages.id, ID.diOld));
    const r = await call("POST", "/packages/enrollments", "office", {
      propertyId: ID.di, packageId: ID.pkg, renewal: "auto", rounds: rounds.map((x) => ({ roundId: x.id, include: true, quantity: 1, unitPriceCents: 4500 })),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.renewedFromId).toBe(ID.diOld);
    expect((await on(ID.di)).find((e) => e.id === ID.diOld)).toMatchObject({ callToRenew: false, renewedIntoId: r.body.id });
  });

  it("a prepay offer accepted before the package is renewed waits for the renewal: no next-season work until then", async () => {
    // This season is the year its last round ends (Fall, 15 days from now: next year's when the test runs in late December).
    const y = Number(plus(today, 15).slice(0, 4));
    const pkg = (await call("POST", "/packages", "owner", { name: "Lawn Plus", renewalDate: plus(today, 20), rounds: [
      { name: "Spring", serviceTypeId: ID.fert, startDate: plus(today, -90), endDate: plus(today, -60) },
      { name: "Fall", serviceTypeId: ID.fert, startDate: plus(today, 2), endDate: plus(today, 15) },
    ] })).body;
    const fay = await customer("Fay", 9000);
    const now = await call("POST", "/packages/enrollments", "office", { propertyId: fay.propertyId, packageId: pkg.id, renewal: "call", rounds: pkg.rounds.map((r: any, i: number) => ({ roundId: r.id, include: true, quantity: 1, unitPriceCents: 5000 + i * 500 })) });
    expect(now.status, JSON.stringify(now.body)).toBe(200);
    // Next season's prepay offer, accepted (before anyone renews the package), at new prices.
    const [{ companyId }] = await db.select({ companyId: packages.companyId }).from(packages).where(eq(packages.id, pkg.id));
    const [offer] = await db.insert(prepayOffers).values({ companyId, name: "Prepay", seasonYear: y + 1, discountValue: 5, deadline: plus(today, 30), via: ["email"], tagName: "PrePay", emailSubject: "", emailBody: "", textBody: "" }).returning();
    const quote = (addOn = false) => call("POST", "/estimates", "office", { customerId: fay.id, propertyId: fay.propertyId, title: "Next season",
      lines: [
        ...pkg.rounds.map((r: any, i: number) => ({ serviceTypeId: ID.fert, description: r.name, quantity: 1, unitPriceCents: 5200 + i * 500, packageId: pkg.id, packageRoundId: r.id })),
        ...(addOn ? [{ description: "Aeration", quantity: 1, unitPriceCents: 9000 }] : []),
      ] });
    const est = (await quote(true)).body;
    await db.update(estimates).set({ prepayOfferId: offer.id }).where(eq(estimates.id, est.id));
    await call("POST", `/estimates/${est.id}/respond`, "office", { action: "accept", selectedLineIds: [] });
    const s = await call("POST", `/estimates/${est.id}/start`, "office");
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body.startedText).toBe(`Lawn Plus: waiting to go on for ${y + 1} when you renew the package (at these prices); 1 add-on work order on the waiting list`);
    // The add-on is next season's too: eligible from its start, so it's not on this season's waiting list.
    expect((await db.select({ releaseOn: visits.releaseOn }).from(visits).where(eq(visits.estimateId, est.id)))).toEqual([{ releaseOn: `${y + 1}-01-01` }]);
    const both = await on(fay.propertyId);
    const next = both.find((e) => e.id !== now.body.id);
    // Waiting: its rounds and the accepted prices, but no dates and nothing on the waiting list.
    expect(next).toMatchObject({ status: "pending", renewedFromId: now.body.id, renewal: "auto", season: null });
    expect(next.rounds.map((r: any) => [r.startDate, r.unitPriceCents, r.visit])).toEqual([[null, 5200, null], [null, 5700, null]]);
    expect(await visitRows([next.id])).toEqual([]);
    expect(both.find((e) => e.id === now.body.id)).toMatchObject({ status: "active", renewedIntoId: next.id });
    expect((await call("POST", `/packages/enrollments/${next.id}/pause`, "office")).body.error).toMatch(/hasn't started/);
    // A second acceptance leaves it as it is.
    const again = (await quote()).body;
    await db.update(estimates).set({ prepayOfferId: offer.id }).where(eq(estimates.id, again.id));
    await call("POST", `/estimates/${again.id}/respond`, "office", { action: "accept", selectedLineIds: [] });
    expect((await call("POST", `/estimates/${again.id}/start`, "office")).body.startedText).toMatch(/already waiting/);

    // Changing this season's Fall dates moves this season's work order (the waiting one has none).
    const fall = pkg.rounds[1];
    const put = await call("PUT", `/packages/${pkg.id}`, "owner", { name: "Lawn Plus", renewalDate: plus(today, 20), rounds: pkg.rounds.map((r: any, i: number) => ({ ...r, endDate: i === 1 ? plus(r.endDate, 1) : r.endDate })) });
    expect(put.body.movedWorkOrders).toBe(1);

    // Renewing: Fay's this season ends (she's not on the list to call), and the waiting one starts with the dates picked.
    const p = (await call("GET", `/packages/${pkg.id}/renewal`, "owner")).body;
    expect(p.counts).toMatchObject({ renewed: 1, prepaid: 1, auto: 0, call: 0 });
    const dates = p.rounds.map((r: any, i: number) => ({ id: r.id, startDate: i === 1 ? plus(r.nextStart, 3) : r.nextStart, endDate: r.nextEnd }));
    const r = await call("POST", `/packages/${pkg.id}/renew`, "owner", { renewalDate: p.renewalDate, rounds: dates });
    expect(r.body).toMatchObject({ renewed: 0, prepaid: 1, toCall: 0, workOrders: 2 });
    const after = await on(fay.propertyId);
    expect(after.find((e) => e.id === now.body.id)).toMatchObject({ status: "ended", callToRenew: false });
    expect(after.find((e) => e.id === next.id)).toMatchObject({ status: "active", totalCents: 10900 });
    expect(after.find((e) => e.id === next.id).rounds.map((x: any) => [x.startDate, x.unitPriceCents])).toEqual([[dates[0].startDate, 5200], [dates[1].startDate, 5700]]);
    const wo = await visitRows([next.id]);
    expect(wo.find((v) => v.packageRoundId === fall.id)).toMatchObject({ releaseOn: dates[1].startDate, dueBy: dates[1].endDate });
  });

  it("saving a package updates its rounds' work orders still on the waiting list (not scheduled ones, prices or hand edits)", async () => {
    const feed = (await call("POST", "/service-types", "owner", { name: "Fert + Grub", pricing: "flat", priceCents: 9000 })).body.id;
    const pkg = (await call("POST", "/packages", "owner", { name: "Edits", rounds: [
      { name: "Early Summer", serviceTypeId: ID.fert, startDate: plus(today, 30), endDate: plus(today, 60), budgetedHours: 0.5 },
      { name: "Fall", serviceTypeId: ID.fert, startDate: plus(today, 70), endDate: plus(today, 90) },
    ] })).body;
    const a = await customer("Gil", 8000), b = await customer("Hana", 8000);
    for (const x of [a, b]) {
      const r = await call("POST", "/packages/enrollments", "office", { propertyId: x.propertyId, packageId: pkg.id, rounds: pkg.rounds.map((r: any) => ({ roundId: r.id, include: true, quantity: 1, unitPriceCents: 4100 })) });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    const wo = async (propertyId: string, round: number) => {
      const [v] = await db.select().from(visits).where(and(eq(visits.propertyId, propertyId), eq(visits.packageRoundId, pkg.rounds[round].id)));
      const [l] = await db.select().from(visitLines).where(eq(visitLines.visitId, v.id));
      return { ...v, line: l };
    };
    // Hana's Early Summer is scheduled; somebody renamed Gil's Fall by hand.
    await db.update(visits).set({ date: plus(today, 35) }).where(eq(visits.id, (await wo(b.propertyId, 0)).id));
    await db.update(visits).set({ title: "Fall (back gate)" }).where(eq(visits.id, (await wo(a.propertyId, 1)).id));
    const put = await call("PUT", `/packages/${pkg.id}`, "owner", { name: "Edits", rounds: [
      { ...pkg.rounds[0], name: "Summer Feed", serviceTypeId: feed, notes: "Water in after", budgetedHours: 0.75 },
      { ...pkg.rounds[1], name: "Autumn" },
    ] });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    // Gil's Summer Feed and Hana's Autumn.
    expect(put.body.updatedWorkOrders).toBe(2);
    const gil = await wo(a.propertyId, 0);
    expect(gil).toMatchObject({ title: "Summer Feed", notes: "Water in after", budgetedHours: 0.75 });
    expect(gil.line).toMatchObject({ serviceTypeId: feed, description: "Fert + Grub", unitPriceCents: 4100, budgetedHours: 0.75 });
    expect(await wo(b.propertyId, 0)).toMatchObject({ title: "Early Summer", notes: null, line: expect.objectContaining({ serviceTypeId: ID.fert }) });
    expect((await wo(a.propertyId, 1)).title).toBe("Fall (back gate)");
    expect((await wo(b.propertyId, 1)).title).toBe("Autumn");
    // The properties' own hours follow too (so a renewal carries them).
    expect((await on(a.propertyId))[0].rounds[0]).toMatchObject({ name: "Summer Feed", budgetedHours: 0.75, unitPriceCents: 4100 });
  });
});
