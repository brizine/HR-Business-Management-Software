/** Moving a property to another customer (a correction, or a handover), refusing a duplicate address, and removing a mistaken residency row. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { setPushTransport } from "../src/lib/notify";
import { setEmailTransport } from "../src/lib/channels";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@move.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
const call = async (method: string, url: string, who: string, payload?: unknown) => {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null; try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
};
const customer = async (first: string, street?: string) => {
  const r = await call("POST", "/customers", "owner", { firstName: first, lastName: "Lee", email: email(first.toLowerCase()), ...(street ? { property: { street, city: "Norman", state: "OK", zip: "73069" } } : {}) });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { id: string; propertyId: string | null };
};
const page = async (id: string) => (await call("GET", `/customers/${id}`, "owner")).body;

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Move Co", firstName: "Mo", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  await call("POST", "/employees", "owner", { firstName: "Olive", lastName: "Office", email: email("office"), password: "password123", role: "manager" });
  T.office = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("office"), password: "password123" } })).json().token;
  const wrong = await customer("Wrong", "2000 Old Central Dr");
  const amy = await customer("Amy");
  Object.assign(ID, { wrong: wrong.id, prop: wrong.propertyId!, amy: amy.id });
  // History under the wrong customer: a done work order, a paid invoice, an open invoice, an open work order.
  const done = (await call("POST", "/visits", "owner", { title: "Early Spring", customerId: ID.wrong, propertyId: ID.prop, date: "2026-03-01", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body.id;
  await call("POST", `/visits/${done}/complete`, "owner", {});
  const inv1 = await call("POST", "/invoices", "owner", { customerId: ID.wrong, propertyId: ID.prop, lines: [{ description: "Early Spring", quantity: 1, unitPriceCents: 5000 }] });
  expect(inv1.status, JSON.stringify(inv1.body)).toBe(200);
  ID.paid = inv1.body.id;
  await call("POST", `/invoices/${ID.paid}/send`, "owner", { via: ["paper"] });
  await call("POST", `/invoices/${ID.paid}/payments`, "owner", { amountCents: 5000, method: "check" });
  ID.open = (await call("POST", "/invoices", "owner", { customerId: ID.wrong, propertyId: ID.prop, lines: [{ description: "Spring", quantity: 1, unitPriceCents: 6000 }] })).body.id;
  await call("POST", `/invoices/${ID.open}/send`, "owner", { via: ["paper"] });
  ID.todo = (await call("POST", "/visits", "owner", { title: "Summer", customerId: ID.wrong, propertyId: ID.prop, scheduling: "waitlist", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body.id;
});

afterAll(async () => {
  setEmailTransport(null);
  await app.close();
  await pool.end();
});

describe("moving a property", () => {
  it("refuses a second property at an address already on the books, naming whose it is, unless told it's really another", async () => {
    const r = await call("POST", "/properties", "owner", { street: "2000 old central drive", city: "Norman", state: "OK", zip: "73069", billToCustomerId: ID.amy, checkDuplicate: true });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: "duplicate_address", existing: { id: ID.prop, customerName: "Wrong Lee" } });
    expect(r.body.error).toMatch(/already a property of Wrong Lee/);
    // The same through Add customer with a property.
    expect((await call("POST", "/customers", "owner", { firstName: "Dup", lastName: "Lee", email: email("dup"), property: { street: "2000 Old Central Dr", city: "Norman", state: "OK", zip: "73069", checkDuplicate: true } })).status).toBe(409);
    // The check the form uses as the address is typed.
    expect((await call("GET", "/properties/address-check?street=2000%20Old%20Central%20Dr&zip=73069", "office")).body).toMatchObject([{ id: ID.prop, customerName: "Wrong Lee" }]);
    expect((await call("GET", "/properties/address-check?street=2001%20Old%20Central%20Dr&zip=73069", "office")).body).toEqual([]);
    // Without the forms' check (the API, imports): made as asked. Said to be a second unit: allowed too.
    expect((await call("POST", "/customers", "owner", { firstName: "Api", lastName: "Lee", email: email("api"), property: { street: "2000 Old Central Dr", city: "Norman", state: "OK", zip: "73069" } })).status).toBe(200);
    const ok = await call("POST", "/properties", "owner", { street: "2000 Old Central Dr", city: "Norman", state: "OK", zip: "73069", name: "Unit B", billToCustomerId: ID.amy, checkDuplicate: true, allowDuplicate: true });
    expect(ok.status).toBe(200);
    ID.unitB = ok.body.id;
  });

  it("previews a correction, then moves everything at the property to the right customer, erasing the wrong one's time on it", async () => {
    // Managers may not; admins may.
    expect((await call("GET", `/properties/${ID.prop}/move-preview?customerId=${ID.amy}&mode=correction`, "office")).status).toBe(403);
    const pv = (await call("GET", `/properties/${ID.prop}/move-preview?customerId=${ID.amy}&mode=correction`, "owner")).body;
    expect(pv).toMatchObject({ from: { name: "Wrong Lee" }, to: { name: "Amy Lee" }, mode: "correction" });
    expect(pv.moves).toEqual(expect.arrayContaining([expect.stringMatching(/^2 work orders \(1 still to do\)/), expect.stringMatching(/^2 invoices \(\$60\.00 still owed, which Amy Lee will owe\) and 1 payment on them/)]));
    expect(pv.notes[0]).toMatch(/Wrong Lee's time on the property is erased/);
    const r = await call("POST", `/properties/${ID.prop}/move`, "owner", { customerId: ID.amy, mode: "correction" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Amy has it all: the property (since the day the wrong customer "got" it), the invoices and the balance, the history.
    const amy = await page(ID.amy);
    expect(amy.properties.map((p: any) => p.id)).toEqual(expect.arrayContaining([ID.prop, ID.unitB]));
    expect(amy.properties.find((p: any) => p.id === ID.prop)).toMatchObject({ endDate: null, role: "bill_to" });
    expect((await call("GET", `/invoices/${ID.open}`, "owner")).body.customerId).toBe(ID.amy);
    expect((await call("GET", `/invoices/${ID.paid}`, "owner")).body.customerId).toBe(ID.amy);
    expect((await call("GET", `/visits/${ID.todo}`, "owner")).body.customerId).toBe(ID.amy);
    // The wrong customer has nothing left of it: no property, no past property, no invoices.
    const wrong = await page(ID.wrong);
    expect(wrong.properties.some((p: any) => p.id === ID.prop)).toBe(false);
    expect((await call("GET", `/customers/${ID.wrong}/invoices`, "owner")).body.rows ?? (await call("GET", `/invoices?customerId=${ID.wrong}`, "owner")).body.rows ?? []).toHaveLength(0);
    // Property page: Amy is the bill-to, nobody else is listed.
    const p = (await call("GET", `/properties/${ID.prop}`, "owner")).body;
    expect(p.assignments.filter((a: any) => !a.endDate).map((a: any) => [a.role, a.name])).toEqual([["bill_to", "Amy Lee"]]);
    expect(p.assignments.some((a: any) => a.customerId === ID.wrong)).toBe(false);
  });

  it("a handover moves only what's still to come; the old customer keeps what they were invoiced", async () => {
    const bob = await customer("Bob");
    const before = (await call("GET", `/invoices/${ID.open}`, "owner")).body;
    const pv = (await call("GET", `/properties/${ID.prop}/move-preview?customerId=${bob.id}&mode=handover`, "owner")).body;
    expect(pv.moves).toEqual(expect.arrayContaining([expect.stringMatching(/^1 open work order/)]));
    expect(pv.stays.join(" ")).toMatch(/2 invoices \(\$60\.00 still owed\), 1 payment and 0 credits stay with Amy Lee/);
    const r = await call("POST", `/properties/${ID.prop}/move`, "owner", { customerId: bob.id, mode: "handover" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await call("GET", `/visits/${ID.todo}`, "owner")).body.customerId).toBe(bob.id);
    expect((await call("GET", `/invoices/${ID.open}`, "owner")).body.customerId).toBe(before.customerId);
    // Amy's time on it ended yesterday and shows in her past properties; Bob is its bill-to from today.
    const amy = await page(ID.amy);
    expect(amy.properties.find((p: any) => p.id === ID.prop).endDate).toBeTruthy();
    const p = (await call("GET", `/properties/${ID.prop}`, "owner")).body;
    expect(p.assignments.filter((a: any) => !a.endDate).map((a: any) => a.name)).toEqual(["Bob Lee"]);
    // Moving to the customer who already has it is refused.
    expect((await call("POST", `/properties/${ID.prop}/move`, "owner", { customerId: bob.id, mode: "handover" })).status).toBe(400);
  });

  it("an admin can remove an ended residency row added by mistake; current ones can't be removed", async () => {
    const bobId = (await call("GET", `/properties/${ID.prop}`, "owner")).body.assignments.find((a: any) => !a.endDate).customerId;
    await call("POST", `/properties/${ID.prop}/assign`, "owner", { customerId: bobId, role: "resident" });
    const lives = (await call("GET", `/properties/${ID.prop}`, "owner")).body.assignments.find((a: any) => a.role === "resident" && !a.endDate);
    expect((await call("DELETE", `/properties/${ID.prop}/assignments/${lives.assignmentId}`, "owner")).status).toBe(400);
    await call("POST", `/properties/${ID.prop}/assignments/${lives.assignmentId}/end`, "owner", {});
    expect((await call("DELETE", `/properties/${ID.prop}/assignments/${lives.assignmentId}`, "office")).status).toBe(403);
    expect((await call("DELETE", `/properties/${ID.prop}/assignments/${lives.assignmentId}`, "owner")).body).toEqual({ ok: true });
    expect((await call("GET", `/properties/${ID.prop}`, "owner")).body.assignments.some((a: any) => a.assignmentId === lives.assignmentId)).toBe(false);
  });
});
