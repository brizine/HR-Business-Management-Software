/**
 * Making a customer or a property inactive ends what was still to come for them: scheduled work orders after the
 * effective date, everything on the waiting list, their packages (with the same reason), repeating work orders,
 * level billing and automatic payments. The customer gets the "Cancelled" tag. Money already paid ahead is never
 * refunded by itself: it's listed for the office to decide. Cancelling a package on its own asks for a reason too.
 * The work orders that end are kept, marked Cancelled (test/bringBack.test.ts covers bringing them back).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { cancelEffectsText } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { cancellations, crmTags, customerConsents, customerPaymentMethods, customers, properties, tagEvents, visitSeries } from "../src/db/schema";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@cancel.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let companyId = "";
let today = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (d: string, n: number) => iso(new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000));
const ok = async (r: Promise<{ status: number; body: any }>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const addCustomer = async (first: string, street: string, more: object = {}) => {
  const id = (await ok(call("POST", "/customers", "office", { firstName: first, lastName: "Leaving", email: email(first.toLowerCase()), property: { street, city: "Norman", zip: "73069" }, ...more }))).id as string;
  const prop = (await call("GET", `/customers/${id}`, "office")).body.properties[0].id as string;
  return { id, prop };
};
const order = (c: { id: string; prop: string }, more: object = {}) => ({ title: "Fert round", customerId: c.id, propertyId: c.prop, lines: [{ serviceTypeId: ID.fert, description: "Fertilization", quantity: 1, unitPriceCents: 6000 }], ...more });
/** Their work orders that are still live (the cancelled ones are kept, out of the way). */
const visitIds = async (customerId: string) =>
  ((await db.execute(sql`select id, date::text as date, status, title from visits where customer_id = ${customerId} and status <> 'cancelled' order by date nulls first, title`)).rows as { id: string; date: string | null; status: string; title: string }[]);
const cancelledCount = async (customerId: string) => Number((await db.execute(sql`select count(*)::int as n from visits where customer_id = ${customerId} and status = 'cancelled'`)).rows[0].n);
const enroll = (propertyId: string) => ok(call("POST", "/packages/enrollments", "office", { propertyId, packageId: ID.pkg, renewal: "call", rounds: [{ roundId: ID.Spring, include: true, unitPriceCents: 4500 }, { roundId: ID.Summer, include: true, unitPriceCents: 4500 }] }));

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Cancel Co", firstName: "Cam", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token; companyId = s.company.id;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  today = (await call("GET", "/my-day", "office")).body.today;
  ID.fert = (await ok(call("POST", "/service-types", "owner", { name: "Fertilization", priceCents: 6000 }))).id;
  const round = (name: string, from: number, to: number) => ({ name, serviceTypeId: ID.fert, startDate: plus(today, from), endDate: plus(today, to), minDays: 30 });
  const pkg = await ok(call("POST", "/packages", "owner", { name: "Lawn Program", renewalDate: plus(today, 300), rounds: [round("Spring", -5, 40), round("Summer", 50, 90)] }));
  ID.pkg = pkg.id;
  for (const x of pkg.rounds) ID[x.name] = x.id;
  const reasons = (await call("GET", "/crm/cancel-reasons", "office")).body as { id: string; label: string; commentRequired: boolean }[];
  ID.reason = reasons.find((r) => !r.commentRequired)!.id;
  ID.reasonLabel = reasons.find((r) => r.id === ID.reason)!.label;
});

afterAll(async () => {
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("making a customer inactive", () => {
  const C = { id: "", prop: "" };

  it("shows what would end before anything is changed", async () => {
    Object.assign(C, await addCustomer("Cora", "5 Elm St"));
    // A package (two rounds on the waiting list), a one-off next week, one for today, one already done, a weekly repeat with no end.
    const e = await enroll(C.prop);
    expect(e.created).toBe(2);
    ID.enr = e.id;
    ID.later = (await ok(call("POST", "/visits", "office", order(C, { title: "Grub next week", date: plus(today, 7) })))).id;
    ID.todays = (await ok(call("POST", "/visits", "office", order(C, { title: "Today's", date: today })))).id;
    ID.done = (await ok(call("POST", "/visits", "office", order(C, { title: "Done last week", date: plus(today, -7) })))).id;
    await ok(call("POST", `/visits/${ID.done}/complete`, "office", {}));
    const rep = await ok(call("POST", "/visits", "office", order(C, { title: "Mowing", scheduling: "repeat", date: plus(today, 2), rule: { freq: "weekly", end: "count", count: 4 } })));
    ID.series = rep.seriesId;
    // Money on the account: $50 cash with nothing to put it on (prepaid) and a $15 credit.
    const paid = await ok(call("POST", "/payments", "office", { customerId: C.id, receivedOn: today, amountCents: 5000, method: "cash", allocations: [] }));
    expect(paid.prepaymentId).toBeTruthy();
    await ok(call("POST", "/credits", "office", { customerId: C.id, amountCents: 1500, reason: "service_issue", description: "Missed the back yard" }));
    // A card on file, with autopay on (the way new customers start).
    await db.insert(customerPaymentMethods).values({ companyId, customerId: C.id, stripePaymentMethodId: `pm_cancel_${suffix}`, type: "card", brand: "visa", last4: "4242", expMonth: 12, expYear: 2099, isDefault: true, addedBy: "office" });
    expect((await call("GET", `/customers/${C.id}`, "office")).body).toMatchObject({ autopay: true, preferredPayment: "autopay" });

    const p = await ok(call("GET", `/customers/${C.id}/cancel-preview`, "office"));
    expect(p).toMatchObject({ effectiveDate: today, properties: 1 });
    expect(p.effects).toEqual({ scheduled: 5, waiting: 2, kept: 1, packages: 1, series: 1, levelBilling: 0, autopayOff: true, prepaidCents: 5000, creditCents: 1500 });
    expect(cancelEffectsText(p.effects)).toEqual({
      ended: [
        "5 scheduled work orders (dated after the effective date)", "2 work orders on the waiting list", "1 package", "1 repeating work order (no more are made)", "Automatic payments (autopay is turned off)",
      ],
      notes: [
        "The work orders that end are kept as Cancelled, with their prices and notes, to bring back if they sign up again.",
        "1 open work order stays: started, dated on or before the effective date, or on an invoice.",
        "$50.00 prepaid and $15.00 credit stay on their account. Nothing is refunded automatically: it's listed under Billing → Payments → Needs attention for you to decide.",
      ],
    });
    // A later effective date keeps the work up to it.
    expect((await ok(call("GET", `/customers/${C.id}/cancel-preview?effectiveDate=${plus(today, 7)}`, "office"))).effects).toMatchObject({ scheduled: 3, waiting: 2, kept: 3 });
    // Looking changed nothing.
    expect(await visitIds(C.id)).toHaveLength(9);
    expect((await call("GET", `/customers/${C.id}`, "office")).body.status).toBe("active");
  });

  it("ends the work to come, the package, the repeat and autopay; keeps what's done or due; tags them Cancelled", async () => {
    const r = await ok(call("POST", `/customers/${C.id}/cancel`, "office", { reasonId: ID.reason, comment: "Moving away" }));
    expect(r).toMatchObject({ ok: true, propertiesCancelled: 1, effects: { scheduled: 5, waiting: 2, kept: 1, packages: 1, series: 1, autopayOff: true, prepaidCents: 5000, creditCents: 1500 } });
    // Only today's and the finished one are live. The seven that ended are kept, marked Cancelled.
    expect((await visitIds(C.id)).map((v) => v.title).sort()).toEqual(["Done last week", "Today's"]);
    expect(await cancelledCount(C.id)).toBe(7);
    expect((await call("GET", "/waitlist", "office")).body.rows.filter((x: any) => x.customerId === C.id || x.customer?.id === C.id)).toEqual([]);
    // The package is cancelled with the customer's reason.
    const [e] = (await call("GET", `/packages/enrollments?propertyId=${C.prop}`, "office")).body.items;
    expect(e).toMatchObject({ id: ID.enr, status: "cancelled", cancelled: { reason: ID.reasonLabel, effectiveDate: today, comment: "Moving away", by: "Olive Office" } });
    // The repeat makes no more.
    const [s] = await db.select().from(visitSeries).where(eq(visitSeries.id, ID.series));
    expect(s.stoppedAt).toBeTruthy();
    // Autopay is off (card on file now), with a line in the record that says why.
    const c = (await call("GET", `/customers/${C.id}`, "office")).body;
    expect(c).toMatchObject({ status: "cancelled", autopay: false, preferredPayment: "card" });
    const consent = await db.select().from(customerConsents).where(and(eq(customerConsents.customerId, C.id), eq(customerConsents.kind, "autopay")));
    expect(consent).toMatchObject([{ granted: false, source: "office", wording: `Automatic payments stopped: made inactive (${ID.reasonLabel}).` }]);
    // The property went with them, and the history keeps what ended.
    expect(c.properties[0].status).toBe("cancelled");
    expect(c.cancellations).toMatchObject([{ reasonLabel: ID.reasonLabel, comment: "Moving away", effects: { scheduled: 5, waiting: 2, packages: 1 } }]);
    // The "Cancelled" tag, made the first time it's needed, with its line in the tag history.
    const [tag] = await db.select().from(crmTags).where(and(eq(crmTags.companyId, companyId), eq(crmTags.name, "Cancelled")));
    expect(tag).toMatchObject({ color: "red", archived: false });
    expect(c.tagIds).toEqual([tag.id]);
    expect(await db.select().from(tagEvents).where(and(eq(tagEvents.customerId, C.id), eq(tagEvents.tagId, tag.id)))).toMatchObject([{ action: "add", source: "cancelled" }]);
    ID.tag = tag.id;
    // Twice is refused.
    expect((await call("POST", `/customers/${C.id}/cancel`, "office", { reasonId: ID.reason })).status).toBe(400);
  });

  it("lists the money left on the account for the office to decide; nothing was refunded", async () => {
    const a = (await call("GET", "/payments/attention", "office")).body;
    expect(a.cancelled).toEqual([{ customerId: C.id, number: expect.any(Number), name: "Cora Leaving", reason: ID.reasonLabel, effectiveDate: today, prepaidCents: 5000, creditCents: 1500 }]);
    expect((await call("GET", "/payments/attention/count", "office")).body).toMatchObject({ cancelled: 1 });
    expect((await call("GET", `/payments/summary?customerId=${C.id}`, "office")).body).toMatchObject({ prepaidCents: 5000, creditCents: 1500 });
    // The office decided (it stays for when they come back): off the list. It can be put back.
    expect((await call("POST", `/payments/attention/cancelled/${C.id}/handled`, "office", {})).status).toBe(200);
    expect((await call("GET", "/payments/attention", "office")).body.cancelled).toEqual([]);
    expect((await call("GET", "/payments/attention/count", "office")).body).toMatchObject({ cancelled: 0 });
    expect((await call("POST", `/payments/attention/cancelled/${C.id}/handled`, "office", { handled: false })).status).toBe(200);
    expect((await call("GET", "/payments/attention", "office")).body.cancelled).toHaveLength(1);
    expect((await call("POST", `/payments/attention/cancelled/${ID.pkg}/handled`, "office", {})).status).toBe(404);
  });

  it("reactivating takes the tag off and the money off the list; the work is not brought back", async () => {
    await ok(call("POST", `/customers/${C.id}/reactivate`, "office", {}));
    const c = (await call("GET", `/customers/${C.id}`, "office")).body;
    expect(c).toMatchObject({ status: "active", tagIds: [], autopay: false });
    expect((await db.select().from(tagEvents).where(and(eq(tagEvents.customerId, C.id), eq(tagEvents.tagId, ID.tag)))).map((t) => t.action).sort()).toEqual(["add", "remove"]);
    expect((await call("GET", "/payments/attention", "office")).body.cancelled).toEqual([]);
    expect((await visitIds(C.id)).map((v) => v.title).sort()).toEqual(["Done last week", "Today's"]);
    expect((await call("GET", `/packages/enrollments?propertyId=${C.prop}`, "office")).body.items[0].status).toBe("cancelled");
  });

  it("an archived Cancelled tag is left off; a customer with nothing going on ends nothing", async () => {
    await db.update(crmTags).set({ archived: true }).where(eq(crmTags.id, ID.tag));
    const q = await addCustomer("Quinn", "8 Oak St");
    await db.update(customers).set({ preferredPayment: "check", autopay: false }).where(eq(customers.id, q.id));
    const r = await ok(call("POST", `/customers/${q.id}/cancel`, "office", { reasonId: ID.reason }));
    expect(r.effects).toEqual({ scheduled: 0, waiting: 0, kept: 0, packages: 0, series: 0, levelBilling: 0, autopayOff: false, prepaidCents: 0, creditCents: 0 });
    expect(cancelEffectsText(r.effects)).toEqual({ ended: [], notes: [] });
    expect((await call("GET", `/customers/${q.id}`, "office")).body).toMatchObject({ status: "cancelled", tagIds: [], preferredPayment: "check" });
    await db.update(crmTags).set({ archived: false }).where(eq(crmTags.id, ID.tag));
  });

  it("cancelling several at once does the same for each and adds it up", async () => {
    const a = await addCustomer("Abe", "1 Ash St"), b = await addCustomer("Bea", "2 Ash St");
    await ok(call("POST", "/visits", "office", order(a, { date: plus(today, 3) })));
    await ok(call("POST", "/visits", "office", order(b, { date: plus(today, 4) })));
    await ok(call("POST", "/visits", "office", order(b, { scheduling: "waitlist" })));
    const r = await ok(call("POST", "/customers/bulk", "office", { ids: [a.id, b.id], cancel: { reasonId: ID.reason } }));
    expect(r).toMatchObject({ changed: 2, propertiesCancelled: 2, effects: { scheduled: 2, waiting: 1, packages: 0 } });
    expect(await visitIds(a.id)).toEqual([]);
    expect(await visitIds(b.id)).toEqual([]);
    expect([await cancelledCount(a.id), await cancelledCount(b.id)]).toEqual([1, 2]);
    expect((await call("GET", `/customers/${b.id}`, "office")).body.tagIds).toEqual([ID.tag]);
  });

  it("level billing is cancelled with them (no more invoices) and waits to be settled up", async () => {
    const l = await addCustomer("Lev", "3 Ash St");
    const lb = await ok(call("POST", "/level-billing", "office", {
      customerId: l.id, propertyId: l.prop, name: "Lawn plan", services: [{ serviceTypeId: ID.fert, description: "Fertilization", visits: 6, totalCents: 36000 }], firstBillDate: plus(today, 20), invoiceCount: 12,
    }));
    await ok(call("POST", "/visits", "office", order(l, { date: plus(today, 9), billing: "level", levelAgreementId: lb.id })));
    expect((await ok(call("GET", `/customers/${l.id}/cancel-preview`, "office"))).effects).toMatchObject({ scheduled: 1, levelBilling: 1 });
    const r = await ok(call("POST", `/customers/${l.id}/cancel`, "office", { reasonId: ID.reason }));
    expect(r.effects).toMatchObject({ scheduled: 1, levelBilling: 1 });
    expect((await call("GET", `/level-billing/${lb.id}`, "office")).body.status).toBe("cancelled");
    expect(await visitIds(l.id)).toEqual([]);
  });
});

describe("making one property inactive", () => {
  it("ends that property's work and package only; the customer and their other property carry on", async () => {
    const t = await addCustomer("Tess", "10 Birch St");
    const second = (await ok(call("POST", "/properties", "office", { street: "12 Birch St", city: "Norman", state: "OK", zip: "73069", billToCustomerId: t.id }))).id as string;
    await enroll(t.prop);
    await ok(call("POST", "/visits", "office", order(t, { title: "At 10", date: plus(today, 5) })));
    await ok(call("POST", "/visits", "office", order({ id: t.id, prop: second }, { title: "At 12", date: plus(today, 5) })));
    // The property pays automatically by its own choice.
    await db.update(properties).set({ preferredPayment: "autopay" }).where(eq(properties.id, t.prop));
    expect((await ok(call("GET", `/properties/${t.prop}/cancel-preview`, "office"))).effects).toEqual({ scheduled: 1, waiting: 2, kept: 0, packages: 1, series: 0, levelBilling: 0, autopayOff: true, prepaidCents: 0, creditCents: 0 });
    const r = await ok(call("POST", `/properties/${t.prop}/cancel`, "office", { reasonId: ID.reason, effectiveDate: today }));
    expect(r.effects).toMatchObject({ scheduled: 1, waiting: 2, packages: 1, autopayOff: true });
    expect((await visitIds(t.id)).map((v) => v.title)).toEqual(["At 12"]);
    const p = (await call("GET", `/properties/${t.prop}`, "office")).body;
    expect(p).toMatchObject({ status: "cancelled", preferredPayment: "card" });
    // The property's history has its own line, not the package's.
    expect(p.cancellations).toMatchObject([{ reasonLabel: ID.reasonLabel, effects: { scheduled: 1, waiting: 2, packages: 1 } }]);
    expect(await db.select().from(customerConsents).where(and(eq(customerConsents.customerId, t.id), eq(customerConsents.propertyId, t.prop)))).toMatchObject([{ kind: "autopay", granted: false }]);
    const c = (await call("GET", `/customers/${t.id}`, "office")).body;
    expect(c).toMatchObject({ status: "active", tagIds: [], autopay: true });
    // Reactivating the property leaves the package's reason alone.
    await ok(call("POST", `/properties/${t.prop}/reactivate`, "office", {}));
    const rows = await db.select().from(cancellations).where(eq(cancellations.propertyId, t.prop));
    expect(rows.find((x) => x.propertyPackageId)!.reactivatedAt).toBeNull();
    expect(rows.find((x) => !x.propertyPackageId)!.reactivatedAt).toBeTruthy();
  });
});

describe("cancelling a package on its own", () => {
  it("asks for a reason, keeps it with who and when, and shows it on the package", async () => {
    const p = await addCustomer("Pat", "20 Cedar St");
    const e = await enroll(p.prop);
    // No reason: refused, and nothing changes.
    const none = await call("POST", `/packages/enrollments/${e.id}/cancel`, "office", {});
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.body.issues)).toMatch(/Choose a reason/);
    expect((await call("GET", `/packages/enrollments?propertyId=${p.prop}`, "office")).body.items[0]).toMatchObject({ status: "active", cancelled: null });
    const reasons = (await call("GET", "/crm/cancel-reasons", "office")).body as { id: string; label: string; commentRequired: boolean }[];
    const needs = reasons.find((r) => r.commentRequired);
    if (needs) expect((await call("POST", `/packages/enrollments/${e.id}/cancel`, "office", { reasonId: needs.id })).body.error).toMatch(/needs a comment/);
    // Pausing still asks nothing.
    expect((await ok(call("POST", `/packages/enrollments/${e.id}/pause`, "office"))).status).toBe("paused");
    await ok(call("POST", `/packages/enrollments/${e.id}/resume`, "office"));
    const r = await ok(call("POST", `/packages/enrollments/${e.id}/cancel`, "office", { reasonId: ID.reason, effectiveDate: plus(today, -1), comment: "Too expensive this year" }));
    expect(r).toMatchObject({ status: "cancelled", removed: 2, cancelled: { reason: ID.reasonLabel, effectiveDate: plus(today, -1), comment: "Too expensive this year", by: "Olive Office" } });
    // The customer and the property are untouched, and their histories don't list the package's cancellation.
    const c = (await call("GET", `/customers/${p.id}`, "office")).body;
    expect(c).toMatchObject({ status: "active", cancellations: [] });
    expect((await call("GET", `/properties/${p.prop}`, "office")).body).toMatchObject({ status: "active", cancellations: [] });
  });
});
