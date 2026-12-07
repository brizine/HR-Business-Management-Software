/**
 * The waiting list: each row carries what the new columns show (the customer's balance, how the work order is
 * billed, the preferred payment, where the customer came from, and the company's own property and customer fields);
 * and a saved view can keep column widths, be shared with everyone, and be pinned to each person's own side menu.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { PINNED_VIEWS_MAX } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { customers, employees, invoices, properties, savedViewPins } from "../src/db/schema";
import { setPushTransport } from "../src/lib/notify";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@stage5d.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string | null, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: who ? { authorization: `Bearer ${T[who]}` } : {} });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const ok = async (method: string, url: string, who: string | null, payload?: unknown) => { const r = await call(method, url, who, payload); expect(r.status, `${method} ${url}: ${JSON.stringify(r.body).slice(0, 400)}`).toBe(200); return r.body; };
const line = (description: string, cents: number, serviceTypeId?: string) => ({ ...(serviceTypeId ? { serviceTypeId } : {}), description, quantity: 1, unitPriceCents: cents });
const view = (name: string, extra: Record<string, unknown> = {}, page = "waitlist") => ({ page, name, config: { filters: [{ key: "priority", value: "high" }], columns: ["property", "service", "balance"], sort: { key: "due", dir: "asc" } }, ...extra });

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Columns Co", firstName: "Lee", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  [{ id: ID.owner }] = await db.select({ id: employees.id }).from(employees).where(eq(employees.email, email("owner")));
  await ok("PUT", "/company", "owner", { name: "Columns Co", addressLine1: "1 Main", city: "Norman", state: "OK", zip: "73069", phone: "(405) 555-0914", email: "office@stage5d.test", timezone: "America/Chicago" });
  for (const [key, first, role] of [["office", "Oli", "manager"], ["office2", "Pat", "manager"], ["tech", "Tad", "employee"]] as const) {
    ID[key] = (await ok("POST", "/employees", "owner", { firstName: first, lastName: "Field", email: email(key), password: "password123", role })).id;
    T[key] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(key), password: "password123" } })).json().token;
  }
  ID.fert = (await ok("POST", "/service-types", "owner", { name: "Fertilizer", pricing: "flat", priceCents: 5000 })).id;
  for (const [k, first] of [["ann", "Ann"], ["bo", "Bo"]] as const) {
    const c = await ok("POST", "/customers", "office", { firstName: first, lastName: "Lane", email: email(k), property: { street: `${first.length} ${first} St`, city: "Norman", zip: "73069" } });
    ID[k] = c.id; ID[`${k}Home`] = c.propertyId;
  }
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("stage 5D: the waiting list's columns and saved views", () => {
  it("each row carries the balance, the bill type, the preferred payment, the source and the company's own fields", async () => {
    // The company's own fields: turf and irrigation on properties, a gate key on customers.
    const turf = await ok("POST", "/custom-fields", "owner", { appliesTo: "property", name: "Turf type", type: "select", options: ["Bermuda", "Fescue"] });
    const water = await ok("POST", "/custom-fields", "owner", { appliesTo: "property", name: "Irrigation", type: "checkbox" });
    const key = await ok("POST", "/custom-fields", "owner", { appliesTo: "customer", name: "Has a gate key", type: "checkbox" });
    await db.update(properties).set({ custom: { [turf.id]: "Bermuda", [water.id]: true }, preferredPayment: "check" }).where(eq(properties.id, ID.annHome));
    await db.update(customers).set({ source: "Yard sign", custom: { [key.id]: true } }).where(eq(customers.id, ID.ann));
    // Ann owes on two sent invoices (one part paid, one with a credit); a draft and a void one don't count.
    for (const [cents, set] of [[10000, { status: "sent", paidCents: 2500 }], [4000, { status: "partial", paidCents: 1000, creditedCents: 500 }], [7000, {}], [9000, { status: "void" }]] as const) {
      const inv = await ok("POST", "/invoices", "office", { customerId: ID.ann, propertyId: ID.annHome, lines: [line("Fertilizer", cents)] });
      if (Object.keys(set).length) await db.update(invoices).set(set as never).where(eq(invoices.id, inv.id));
    }
    const a = await ok("POST", "/visits", "office", { title: "Round 4", customerId: ID.ann, propertyId: ID.annHome, scheduling: "waitlist", billing: "none", lines: [line("Fertilizer", 5000, ID.fert)] });
    const b = await ok("POST", "/visits", "office", { title: "Round 4", customerId: ID.bo, propertyId: ID.boHome, scheduling: "waitlist", lines: [line("Fertilizer", 5000, ID.fert)] });
    const rows = (await ok("GET", "/waitlist", "office")).rows;
    const ann = rows.find((r: any) => r.id === a.id), bo = rows.find((r: any) => r.id === b.id);
    expect(ann.billing).toBe("none");
    expect(ann.customer).toMatchObject({ balanceCents: 7500 + 2500, source: "Yard sign", custom: { [key.id]: true } });
    expect(ann.property).toMatchObject({ preferredPayment: "check", custom: { [turf.id]: "Bermuda", [water.id]: true } });
    // Bo: nothing owed, no source, nothing filled in; the property follows the customer's preferred payment.
    expect(bo.billing).toBe("invoice");
    expect(bo.customer).toMatchObject({ balanceCents: 0, source: null, custom: {} });
    expect(bo.property).toMatchObject({ preferredPayment: "autopay", custom: {} });
    // Techs don't see the waiting list at all.
    expect((await call("GET", "/waitlist", "tech")).status).toBe(403);
  });

  it("a saved view keeps column widths, inside sensible limits", async () => {
    const v = await ok("POST", "/waitlist/views", "office", view("Wide property", { config: { ...view("x").config, widths: { property: 320, balance: 90 } } }));
    expect(v).toMatchObject({ name: "Wide property", shared: false, mine: true, pinned: false });
    expect(v.config.widths).toEqual({ property: 320, balance: 90 });
    ID.wide = v.id;
    expect((await call("POST", "/waitlist/views", "office", view("Too wide", { config: { ...view("x").config, widths: { property: 5000 } } }))).status).toBe(400);
    expect((await call("POST", "/waitlist/views", "office", view("Too narrow", { config: { ...view("x").config, widths: { property: 10 } } }))).status).toBe(400);
    // A view saved without widths has none.
    const plain = await ok("POST", "/waitlist/views", "office", view("Plain"));
    expect(plain.config.widths).toBeUndefined();
    await ok("DELETE", `/waitlist/views/${plain.id}`, "office");
  });

  it("a view is pinned to each person's own side menu, and shared by its owner", async () => {
    const mine = () => ok("GET", "/waitlist/views/pinned", "office");
    expect(await mine()).toEqual([]);
    expect(await ok("PUT", `/waitlist/views/${ID.wide}/pin`, "office", { pinned: true })).toEqual({ id: ID.wide, pinned: true });
    // Pinning twice is the same as once.
    await ok("PUT", `/waitlist/views/${ID.wide}/pin`, "office", { pinned: true });
    expect(await mine()).toEqual([{ id: ID.wide, name: "Wide property", page: "waitlist", shared: false }]);
    expect((await ok("GET", "/waitlist/views?page=waitlist", "office")).find((v: any) => v.id === ID.wide).pinned).toBe(true);
    // A dispatch board view pins to the same menu, under its own page.
    const board = await ok("POST", "/waitlist/views", "office", view("North trucks", {}, "dispatch"));
    await ok("PUT", `/waitlist/views/${board.id}/pin`, "office", { pinned: true });
    expect((await mine()).map((v: any) => [v.name, v.page])).toEqual([["Wide property", "waitlist"], ["North trucks", "dispatch"]]);

    // It's Oli's own: Pat can't see it, pin it or share it. Techs can't reach saved views at all.
    expect((await ok("GET", "/waitlist/views?page=waitlist", "office2")).some((v: any) => v.id === ID.wide)).toBe(false);
    expect((await call("PUT", `/waitlist/views/${ID.wide}/pin`, "office2", { pinned: true })).status).toBe(404);
    expect((await call("PUT", `/waitlist/views/${ID.wide}`, "office2", { shared: true })).status).toBe(404);
    expect((await call("GET", "/waitlist/views/pinned", "tech")).status).toBe(403);

    // Oli shares it: Pat sees it (not as theirs, not pinned) and pins it to their own menu.
    expect((await call("PUT", `/waitlist/views/${ID.wide}`, "office", {})).status).toBe(400);
    expect(await ok("PUT", `/waitlist/views/${ID.wide}`, "office", { shared: true })).toMatchObject({ id: ID.wide, shared: true, mine: false, pinned: true });
    expect((await ok("GET", "/waitlist/views?page=waitlist", "office2")).find((v: any) => v.id === ID.wide)).toMatchObject({ shared: true, mine: false, pinned: false });
    await ok("PUT", `/waitlist/views/${ID.wide}/pin`, "office2", { pinned: true });
    expect(await ok("GET", "/waitlist/views/pinned", "office2")).toEqual([{ id: ID.wide, name: "Wide property", page: "waitlist", shared: true }]);
    // Once it's everyone's, only an admin renames it or takes it back.
    expect((await call("PUT", `/waitlist/views/${ID.wide}`, "office", { name: "Mine again" })).status).toBe(403);
    expect((await call("PUT", `/waitlist/views/${ID.wide}`, "office2", { shared: false })).status).toBe(403);
    expect(await ok("PUT", `/waitlist/views/${ID.wide}`, "owner", { name: "Wide columns" })).toMatchObject({ name: "Wide columns", shared: true });
    expect((await mine())[0].name).toBe("Wide columns");

    // The admin takes it back as their own: it leaves everyone else's list and menu.
    await ok("PUT", `/waitlist/views/${ID.wide}/pin`, "owner", { pinned: true });
    expect(await ok("PUT", `/waitlist/views/${ID.wide}`, "owner", { shared: false })).toMatchObject({ shared: false, mine: true, pinned: true });
    expect((await mine()).map((v: any) => v.name)).toEqual(["North trucks"]);
    expect(await ok("GET", "/waitlist/views/pinned", "office2")).toEqual([]);
    expect((await ok("GET", "/waitlist/views/pinned", "owner")).map((v: any) => v.name)).toEqual(["Wide columns"]);
    expect((await db.select().from(savedViewPins).where(eq(savedViewPins.viewId, ID.wide))).map((p) => p.employeeId)).toEqual([ID.owner]);

    // Unpinning takes it off; deleting a view takes its pins with it.
    await ok("PUT", `/waitlist/views/${board.id}/pin`, "office", { pinned: false });
    expect(await mine()).toEqual([]);
    await ok("PUT", `/waitlist/views/${board.id}/pin`, "office", { pinned: true });
    await ok("DELETE", `/waitlist/views/${board.id}`, "office");
    expect(await mine()).toEqual([]);
    expect(await db.select().from(savedViewPins).where(eq(savedViewPins.viewId, board.id))).toEqual([]);
  });

  it("the menu stays a menu: a person pins only so many views", async () => {
    const ids: string[] = [];
    for (let i = 0; i < PINNED_VIEWS_MAX + 1; i++) ids.push((await ok("POST", "/waitlist/views", "office2", view(`View ${i + 1}`))).id);
    for (const id of ids.slice(0, PINNED_VIEWS_MAX)) await ok("PUT", `/waitlist/views/${id}/pin`, "office2", { pinned: true });
    const over = await call("PUT", `/waitlist/views/${ids[PINNED_VIEWS_MAX]}/pin`, "office2", { pinned: true });
    expect(over.status).toBe(400);
    expect(over.body.error).toMatch(new RegExp(`up to ${PINNED_VIEWS_MAX} views`));
    // One already pinned can be pinned again (nothing changes); taking one off makes room.
    await ok("PUT", `/waitlist/views/${ids[0]}/pin`, "office2", { pinned: true });
    await ok("PUT", `/waitlist/views/${ids[0]}/pin`, "office2", { pinned: false });
    await ok("PUT", `/waitlist/views/${ids[PINNED_VIEWS_MAX]}/pin`, "office2", { pinned: true });
    expect((await ok("GET", "/waitlist/views/pinned", "office2")).map((v: any) => v.name)).toEqual([...Array.from({ length: PINNED_VIEWS_MAX - 1 }, (_, i) => `View ${i + 2}`), `View ${PINNED_VIEWS_MAX + 1}`]);
  });
});
