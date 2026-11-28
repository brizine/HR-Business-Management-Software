/** Level billing agreements: monthly invoices, work orders on them, packages and recurring work orders, billed against done, settling up. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { portalAgreements, runLevelBilling } from "../src/lib/levelBilling";
import { topUpVisitSeries } from "../src/lib/visitSeries";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@level.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
let today = "";
const fertLine = () => ({ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 6000 });
const grubLine = () => ({ serviceTypeId: ID.grub, description: "Grub control", quantity: 1, unitPriceCents: 8500 });
const agreement = (more: object = {}) => ({
  customerId: ID.cust, propertyId: ID.prop, name: `${today.slice(0, 4)} Lawn Program`, reference: "LP-7", services: [{ serviceTypeId: ID.fert, description: "Fertilization", visits: 7, totalCents: 42000 }],
  firstBillDate: today, invoiceCount: 12, ...more,
});
const workOrder = (more: object = {}) => ({ title: "Fert round", customerId: ID.cust, propertyId: ID.prop, date: today, billing: "level", levelAgreementId: ID.lb, lines: [fertLine()], ...more });
const levelInvoices = async (id: string) =>
  (await db.execute(sql`select id, status, level_index, total_cents, discount_cents, notes from invoices where level_agreement_id = ${id} order by created_at`)).rows as any[];

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Level Co", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["office", "manager"], ["tech", "employee"]] as const) {
    await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role });
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 })).body.id;
  ID.grub = (await call("POST", "/service-types", "owner", { name: "Grub control", priceCents: 8500 })).body.id;
  ID.cust = (await call("POST", "/customers", "office", { firstName: "Ray", lastName: "Peat", email: email("ray"), property: { street: "5 Elm St", city: "Norman", zip: "73069" } })).body.id;
  ID.prop = (await call("GET", `/customers/${ID.cust}`, "office")).body.properties[0].id;
  ID.other = (await call("POST", "/customers", "office", { firstName: "Ann", lastName: "Other", email: email("ann"), property: { street: "9 Oak St", city: "Norman", zip: "73069" } })).body.id;
  today = (await call("GET", "/my-day", "office")).body.today;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("level billing", () => {
  it("adds an agreement: the same amount every month, Each Invoice and the schedule", async () => {
    expect((await call("POST", "/level-billing", "tech", agreement())).status).toBe(403);
    const r = await call("POST", "/level-billing", "office", agreement());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    ID.lb = r.body.id;
    expect(r.body).toMatchObject({ label: expect.stringMatching(/^LB-\d+$/), reference: "LP-7", eachCents: 3500, totalCents: 42000, invoiceCount: 12, billedCount: 0, stage: "active", nextBillDate: today, needsSettle: false });
    expect(r.body.upcoming).toHaveLength(12);
    expect(r.body.upcoming[0]).toEqual({ index: 1, on: today, cents: 3500 });
    // Checks: the price list, the customer's own property, no discount over the total.
    expect((await call("POST", "/level-billing", "office", agreement({ services: [{ serviceTypeId: ID.cust, description: "X", visits: 1, totalCents: 100 }] }))).body.error).toMatch(/isn't on the price list/);
    const otherProp = (await call("GET", `/customers/${ID.other}`, "office")).body.properties[0].id;
    expect((await call("POST", "/level-billing", "office", agreement({ propertyId: otherProp }))).body.error).toMatch(/isn't one of this customer's/);
    expect((await call("POST", "/level-billing", "office", agreement({ discountCents: 50000 }))).status).toBe(400);
    expect((await call("GET", "/level-billing", "office")).body.agreements.map((a: any) => a.id)).toContain(ID.lb);
    expect((await call("GET", `/level-billing?customerId=${ID.cust}&live=1`, "office")).body.agreements).toMatchObject([{ id: ID.lb, serviceTypeIds: [ID.fert] }]);
  });

  it("work orders on it don't invoice its services; anything else is invoiced as usual", async () => {
    const wo = await call("POST", "/visits", "office", workOrder({ lines: [fertLine(), grubLine()] }));
    expect(wo.status, JSON.stringify(wo.body)).toBe(200);
    ID.wo = wo.body.id;
    expect(wo.body).toMatchObject({ billing: "level", totalCents: 14500, billableCents: 8500, levelAgreement: { id: ID.lb, label: expect.stringMatching(/^LB-/) } });
    expect(wo.body.lines.map((l: any) => l.covered)).toEqual([true, false]);
    // Covered only: nothing of its own to invoice.
    ID.woCovered = (await call("POST", "/visits", "office", workOrder())).body.id;
    // A work order needs the agreement, and only the customer's own.
    expect((await call("POST", "/visits", "office", workOrder({ levelAgreementId: null }))).body.issues[0].message).toBe("Pick the level billing agreement");
    const otherProp = (await call("GET", `/customers/${ID.other}`, "office")).body.properties[0].id;
    expect((await call("POST", "/visits", "office", workOrder({ customerId: ID.other, propertyId: otherProp }))).body.error).toMatch(/another customer's/);
    // The calendar shows the badge and only what it bills itself.
    const ev = (await call("GET", `/events?from=${today}&to=${today}`, "office")).body.events.find((e: any) => e.id === ID.wo);
    expect(ev).toMatchObject({ levelBilling: expect.stringMatching(/^LB-/), amountCents: 8500 });

    for (const id of [ID.wo, ID.woCovered]) expect((await call("POST", `/visits/${id}/complete`, "office", {})).status).toBe(200);
    const ready = (await call("GET", "/visits?invoiceable=true", "office")).body.items.map((v: any) => v.id);
    expect(ready).toContain(ID.wo);
    expect(ready).not.toContain(ID.woCovered);
    const inv = await call("POST", `/visits/${ID.wo}/invoice`, "office");
    expect(inv.body.totalCents).toBe(8500);
    expect((await call("POST", `/visits/${ID.woCovered}/invoice`, "office")).body.error).toMatch(/all billed by its level billing agreement/);
  });

  it("makes each monthly invoice on its date, once, with the services done since the last", async () => {
    expect(await runLevelBilling()).toBeGreaterThanOrEqual(1);
    await runLevelBilling();
    const invs = await levelInvoices(ID.lb);
    expect(invs).toHaveLength(1);
    expect(invs[0]).toMatchObject({ status: "draft", level_index: 1, total_cents: 3500 });
    expect(invs[0].notes).toMatch(/invoice 1 of 12/);
    expect(invs[0].notes).toMatch(/Services since the last invoice:\n• .*Fert round/);
    const lines = (await call("GET", `/invoices/${invs[0].id}`, "office")).body.lines;
    expect(lines).toMatchObject([{ serviceTypeId: ID.fert, description: `Fertilization: ${today.slice(0, 4)} Lawn Program (1 of 12)`, unitPriceCents: 3500 }]);
    // Billed $35, two fert rounds done ($60 each): $85 behind.
    const v = (await call("GET", `/level-billing/${ID.lb}`, "office")).body;
    expect(v).toMatchObject({ billedCount: 1, billedCents: 3500, workCents: 12000, diffCents: -8500, standing: "behind" });
    expect(v.services[0]).toMatchObject({ visits: 7, done: 2, workCents: 12000, billedCents: 3500 });
    expect(v.workDone).toHaveLength(2);
    expect(v.upcoming[0].on > today).toBe(true);
    // Made ahead of its date ("Make next invoice"): the one after keeps its own date.
    expect((await call("POST", `/level-billing/${ID.lb}/bill-now`, "office")).status).toBe(200);
    expect((await levelInvoices(ID.lb)).map((i) => i.level_index)).toEqual([1, 2]);
    // No new work since the last one: no list.
    expect((await levelInvoices(ID.lb))[1].notes).not.toMatch(/Services since/);
  });

  it("extends and edits within what's billed; pauses and resumes", async () => {
    const cur = (await call("GET", `/level-billing/${ID.lb}`, "office")).body;
    const terms = { propertyId: ID.prop, reference: cur.reference, name: cur.name, services: cur.services.map((s: any) => ({ serviceTypeId: s.serviceTypeId, description: s.description, visits: s.visits, totalCents: s.totalCents })), discountCents: 0, firstBillDate: cur.firstBillDate, invoiceCount: 12, autoCreate: true };
    expect((await call("PUT", `/level-billing/${ID.lb}`, "office", { ...terms, firstBillDate: plus(today, 3) })).body.error).toMatch(/first date stays/);
    expect((await call("PUT", `/level-billing/${ID.lb}`, "office", { ...terms, invoiceCount: 1 })).body.error).toMatch(/at least 2/);
    expect((await call("PUT", `/level-billing/${ID.lb}`, "office", { ...terms, services: [{ ...terms.services[0], totalCents: 5000 }] })).body.error).toMatch(/billed already/);
    // 14 invoices: the 12 left share the $350 still to bill.
    const ext = await call("PUT", `/level-billing/${ID.lb}`, "office", { ...terms, invoiceCount: 14 });
    expect(ext.status, JSON.stringify(ext.body)).toBe(200);
    expect(ext.body.upcoming).toHaveLength(12);
    expect(ext.body.upcoming.reduce((s: number, u: any) => s + u.cents, 0)).toBe(42000 - 7000);
    expect((await call("POST", `/level-billing/${ID.lb}/pause`, "office")).body.stage).toBe("paused");
    expect((await call("POST", `/level-billing/${ID.lb}/resume`, "office")).body.stage).toMatch(/active|ending_soon/);
  });

  it("links a recurring work order: its open work orders and the ones made later go on the agreement", async () => {
    const s = await call("POST", "/visits", "office", { title: "Mowing", customerId: ID.cust, propertyId: ID.prop, date: plus(today, 1), scheduling: "repeat", rule: { freq: "weekly", every: 1, end: "never" }, lines: [fertLine()] });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    ID.series = s.body.seriesId;
    const linked = await call("POST", `/level-billing/${ID.lb}/links`, "office", { seriesId: ID.series });
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    expect(linked.body.linked).toBeGreaterThan(40);
    expect(linked.body.links.series).toMatchObject([{ id: ID.series, title: "Mowing" }]);
    const billing = async () => (await db.execute(sql`select billing, level_agreement_id from visits where series_id = ${ID.series} group by billing, level_agreement_id`)).rows;
    expect(await billing()).toEqual([{ billing: "level", level_agreement_id: ID.lb }]);
    // Topped up later: still on it.
    await db.execute(sql`update visit_series set generated_through = generated_through - 60 where id = ${ID.series}`);
    await db.execute(sql`delete from visits where series_id = ${ID.series} and date > (select generated_through from visit_series where id = ${ID.series})`);
    await topUpVisitSeries();
    expect(await billing()).toEqual([{ billing: "level", level_agreement_id: ID.lb }]);
    // Unlinked: back to invoicing.
    await call("POST", `/level-billing/${ID.lb}/unlink`, "office", { seriesId: ID.series });
    expect(await billing()).toEqual([{ billing: "invoice", level_agreement_id: null }]);
  });

  it("cancels: unsent drafts go, open work orders are invoiced as usual, then it's settled up", async () => {
    const open = (await call("POST", "/visits", "office", workOrder({ date: plus(today, 5) }))).body.id;
    const c = await call("POST", `/level-billing/${ID.lb}/cancel`, "office");
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body).toMatchObject({ stage: "cancelled", draftsDeleted: 2, billedCount: 0, needsSettle: true, workOrdersBackToInvoicing: 1 });
    expect((await call("GET", `/visits/${open}`, "office")).body).toMatchObject({ billing: "invoice", levelAgreement: null });
    // Nothing was billed (the drafts never went), two rounds were done: $120 to bill.
    expect(c.body.settleUp).toEqual({ kind: "invoice", amountCents: 12000 });
    expect((await call("POST", `/level-billing/${ID.lb}/bill-now`, "office")).body.error).toMatch(/cancelled/);
    const s = await call("POST", `/level-billing/${ID.lb}/settle`, "office", { kind: "invoice", amountCents: 12000 });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ settled: true, needsSettle: false, settlement: { kind: "invoice", amountCents: 12000, diffCents: -12000 } });
    const final = (await call("GET", `/invoices/${s.body.made.invoiceId}`, "office")).body;
    expect(final).toMatchObject({ totalCents: 12000, status: "draft" });
    expect((await call("POST", `/level-billing/${ID.lb}/settle`, "office", { kind: "none" })).body.error).toMatch(/settled up already/);
    expect((await call("POST", "/visits", "office", workOrder())).body.error).toMatch(/been cancelled/);
  });

  it("bills a package by an agreement; renews for the next term; settles with a credit", async () => {
    const pkg = await call("POST", "/packages", "owner", { name: "Eco Lawn", rounds: [{ name: "Spring", serviceTypeId: ID.fert, startDate: today, endDate: plus(today, 30), minDays: 0 }] });
    expect(pkg.status, JSON.stringify(pkg.body)).toBe(200);
    const enr = await call("POST", "/packages/enrollments", "office", { propertyId: ID.prop, packageId: pkg.body.id, renewal: "call", rounds: [{ roundId: pkg.body.rounds[0].id, include: true, unitPriceCents: 6000 }] });
    expect(enr.status, JSON.stringify(enr.body)).toBe(200);
    const a = await call("POST", "/level-billing", "office", agreement({ invoiceCount: 2, propertyPackageId: enr.body.id }));
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.linked).toBe(1);
    expect(a.body.links.packages).toMatchObject([{ id: enr.body.id, name: "Eco Lawn" }]);
    expect((await call("GET", `/visits/${enr.body.rounds[0].visit.id}`, "office")).body).toMatchObject({ billing: "level", levelAgreement: { id: a.body.id } });
    // A $0 drafts check: deleting works while nothing is sent.
    const extra = (await call("POST", "/level-billing", "office", agreement({ name: "Spare" }))).body.id;
    const woSpare = (await call("POST", "/visits", "office", workOrder({ levelAgreementId: extra }))).body.id;
    expect((await call("DELETE", `/level-billing/${extra}`, "office")).status).toBe(200);
    expect((await call("GET", `/visits/${woSpare}`, "office")).body.billing).toBe("invoice");

    await call("POST", `/level-billing/${a.body.id}/bill-now`, "office");
    const second = await call("POST", `/level-billing/${a.body.id}/bill-now`, "office");
    expect(second.status).toBe(200);
    expect((await call("POST", `/level-billing/${a.body.id}/bill-now`, "office")).body.error).toMatch(/All 2 of its invoices are made/);
    // Sent: it can't be deleted any more.
    const inv = (await levelInvoices(a.body.id))[0];
    expect((await call("POST", `/invoices/${inv.id}/send`, "office", { via: ["paper"] })).status).toBe(200);
    expect((await call("DELETE", `/level-billing/${a.body.id}`, "office")).body.error).toMatch(/Cancel it instead/);

    const r = await call("POST", `/level-billing/${a.body.id}/renew`, "office");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const next = (await call("GET", `/level-billing/${r.body.id}`, "office")).body;
    expect(next).toMatchObject({ name: `${Number(today.slice(0, 4)) + 1} Lawn Program`, renewedFrom: { id: a.body.id }, invoiceCount: 2, billedCount: 0 });
    expect(next.links.packages).toMatchObject([{ id: enr.body.id }]);
    expect((await call("POST", `/level-billing/${a.body.id}/renew`, "office")).body.error).toMatch(/renewed already/);

    // Billed the whole $420, nothing done yet: a $420 credit suggested.
    const old = (await call("GET", `/level-billing/${a.body.id}`, "office")).body;
    expect(old).toMatchObject({ stage: "billed", needsSettle: true, billedCents: 42000, workCents: 0, settleUp: { kind: "credit", amountCents: 42000 } });
    const s = await call("POST", `/level-billing/${a.body.id}/settle`, "office", { kind: "credit", amountCents: 42000, note: "Season over" });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ stage: "ended", settlement: { kind: "credit", amountCents: 42000 } });
    const credits = (await call("GET", `/credits?customerId=${ID.cust}`, "office")).body;
    expect(JSON.stringify(credits)).toMatch(/Level billing settle-up/);
  });

  it("settles a cancelled agreement by itself when billed and done come out even", async () => {
    const a = (await call("POST", "/level-billing", "office", agreement({ name: "Even" }))).body;
    const c = await call("POST", `/level-billing/${a.id}/cancel`, "office");
    expect(c.body).toMatchObject({ stage: "cancelled", settled: true, needsSettle: false, settlement: { kind: "none", amountCents: 0 } });
  });

  it("shows customers their plan in the portal, never the running balance", async () => {
    const shown = await portalAgreements([ID.cust]);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown[0]).toMatchObject({ name: expect.any(String), monthlyCents: expect.any(Number), invoiceCount: expect.any(Number) });
    for (const a of shown) for (const k of ["diffCents", "billedCents", "workCents", "standing", "settleUp"]) expect(a).not.toHaveProperty(k);
  });
});
