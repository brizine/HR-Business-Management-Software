/**
 * The recycle bin, small everyday deletes: a shift, a file or photo, a document, an estimate, a property contact, a
 * fuel fill-up and a measurement go there and come back. Staff keep these deletes, deleting switched on or not; an
 * estimate that has gone to the customer is the owner's. Stored files stay until the item is deleted for good.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { setEmailTransport } from "../src/lib/channels";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { storage } from "../src/lib/storage";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@binsmall.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
let today = "";

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}
const png = Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001", "hex");
const boundary = "----binsmall";
const upload = async (who: string, url: string, name: string, type: string, fields: Record<string, string> = {}) => {
  const res = await app.inject({
    method: "POST", url,
    payload: Buffer.concat([
      ...Object.entries(fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    headers: { authorization: `Bearer ${T[who]}`, "content-type": `multipart/form-data; boundary=${boundary}` },
  });
  expect(res.statusCode, `${url}: ${res.body.slice(0, 200)}`).toBeLessThan(300);
  return res.json();
};
const bin = async (query = "") => (await call("GET", `/recycle-bin${query}`, "owner")).body as { items: any[]; total: number };
const newest = async (kind: string) => (await bin(`?kind=${kind}`)).items[0];
const restore = (id: string) => call("POST", `/recycle-bin/${id}/restore`, "owner", {});
const count = async (table: string, id: string) => (await pool.query(`select count(*)::int as n from ${table} where id = $1`, [id])).rows[0].n as number;
const keyOf = async (table: string, id: string) => (await pool.query(`select storage_key from ${table} where id = $1`, [id])).rows[0].storage_key as string;
const sw = (on: boolean) => call("PUT", "/recycle-bin/deleting", "owner", { on, autoOff: "never" });

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  setEmailTransport({ send: async () => {} });
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Bin Small Co", firstName: "Olive", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["mgr", "manager"], ["tech", "employee"]]) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  today = (await call("GET", "/todos?limit=1", "owner")).body.today;
  ID.fert = (await call("POST", "/service-types", "owner", { name: "Fertilizer", priceCents: 5000 })).body.id;
  ID.cust = (await call("POST", "/customers", "owner", { firstName: "Ada", lastName: "Lee", email: email("ada"), property: { street: "201 W Gray St", city: "Norman", zip: "73069", lawnSqFt: 10000 } })).body.id;
  ID.prop = (await call("GET", `/customers/${ID.cust}`, "owner")).body.properties[0].id;
});

afterAll(async () => {
  await flushNotifications();
  await app.close();
  await pool.end();
});

describe("the recycle bin: small everyday deletes (deleting switched off throughout, unless said)", () => {
  it("a shift", async () => {
    const s = (await call("POST", "/shifts", "mgr", { employeeId: ID.tech, startsAt: `${today}T14:00:00.000Z`, endsAt: `${today}T22:00:00.000Z`, position: "Spray tech" })).body;
    const id = s.shift?.id ?? s.id;
    expect((await call("DELETE", `/shifts/${id}`, "tech")).status).toBe(403);
    expect((await call("DELETE", `/shifts/${id}`, "mgr")).status).toBe(200);
    expect(await count("shifts", id)).toBe(0);
    const entry = await newest("shift");
    expect(entry).toMatchObject({ kind: "shift", label: "Shift: tech Person", deletedBy: "mgr Person" });
    expect(entry.detail).toMatch(/ · Spray tech · not published yet$/);
    expect((await restore(entry.id)).status).toBe(200);
    expect(await count("shifts", id)).toBe(1);
  });

  it("a customer's file, a work order's photo and a to-do's file: the stored file stays until deleted for good", async () => {
    const cf = await upload("mgr", `/customers/${ID.cust}/files`, "contract.pdf", "application/pdf", { caption: "Signed agreement" });
    const wo = (await call("POST", "/visits", "mgr", { title: "Fertilizer round", customerId: ID.cust, propertyId: ID.prop, scheduling: "single", date: today, lines: [{ serviceTypeId: ID.fert, description: "Fertilizer", quantity: 1, unitPriceCents: 5000 }] })).body;
    const vf = await upload("mgr", `/visits/${wo.id}/files`, "front-yard.png", "image/png");
    const todo = (await call("POST", "/todos", "mgr", { title: "Order tanks", date: today })).body;
    const tf = await upload("mgr", `/todos/${todo.id}/files`, "quote.pdf", "application/pdf");
    const keys = { cf: await keyOf("customer_files", cf.id), vf: await keyOf("visit_files", vf.id), tf: await keyOf("todo_files", tf.id) };

    expect((await call("DELETE", `/customers/${ID.cust}/files/${cf.id}`, "mgr")).status).toBe(200);
    expect((await call("DELETE", `/visits/${wo.id}/files/${vf.id}`, "mgr")).status).toBe(200);
    expect((await call("DELETE", `/todos/${todo.id}/files/${tf.id}`, "mgr")).status).toBe(200);
    for (const [table, id] of [["customer_files", cf.id], ["visit_files", vf.id], ["todo_files", tf.id]]) expect(await count(table, id)).toBe(0);
    const labels = (await bin("?kind=file")).items.map((i) => i.label);
    expect(labels).toEqual(expect.arrayContaining([
      "File on Ada Lee: contract.pdf", `Photo on work order #${wo.number}: front-yard.png`, "File on the to-do “Order tanks”: quote.pdf",
    ]));
    for (const k of Object.values(keys)) expect((await storage.get(k)).length).toBeGreaterThan(0);

    // Put back, each is where it was and opens.
    const items = (await bin("?kind=file")).items;
    for (const i of items.filter((x) => !x.label.startsWith("Photo"))) expect((await restore(i.id)).status).toBe(200);
    expect((await call("GET", `/customers/${ID.cust}/files`, "mgr")).body.map((f: any) => f.fileName)).toEqual(["contract.pdf"]);
    expect(await count("todo_files", tf.id)).toBe(1);

    // The photo is deleted for good: that needs deleting switched on, and only then does its file leave storage.
    const photo = items.find((x) => x.label.startsWith("Photo"));
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [photo.id] })).status).toBe(403);
    await sw(true);
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [photo.id] })).body).toEqual({ deleted: 1 });
    await sw(false);
    await expect(storage.get(keys.vf)).rejects.toThrow();
    expect((await storage.get(keys.cf)).length).toBeGreaterThan(0);
  });

  it("a document; one handed out from another keeps the file they share", async () => {
    const doc = await upload("owner", "/documents", "handbook.txt", "text/plain", { name: "Employee handbook" });
    const key = await keyOf("documents", doc.id);
    // A second document that points at the same stored file, as a copy handed to a new hire does.
    const copy = (await pool.query("insert into documents (company_id, employee_id, name, category, storage_key, mime_type, size_bytes) select company_id, $2, name, category, storage_key, mime_type, size_bytes from documents where id = $1 returning id", [doc.id, ID.tech])).rows[0].id as string;
    expect((await call("DELETE", `/documents/${copy}`, "tech")).status).toBe(403);
    expect((await call("DELETE", `/documents/${copy}`, "mgr")).status).toBe(200);
    const entry = await newest("document");
    expect(entry.label).toBe("Document: Employee handbook (tech Person)");
    await sw(true);
    expect((await call("POST", "/recycle-bin/purge", "owner", { ids: [entry.id] })).body).toEqual({ deleted: 1 });
    await sw(false);
    // The original still uses the file, so it stays.
    expect((await storage.get(key)).length).toBeGreaterThan(0);
    expect((await call("DELETE", `/documents/${doc.id}`, "mgr")).status).toBe(200);
    expect((await restore((await newest("document")).id)).status).toBe(200);
    expect(await count("documents", doc.id)).toBe(1);
  });

  it("an estimate: a draft is staff's to delete; one that has gone to the customer is the owner's, with deleting on", async () => {
    const make = async () => (await call("POST", "/estimates", "mgr", { customerId: ID.cust, title: "Spring program", lines: [{ description: "Fertilizer", quantity: 1, unitPriceCents: 30000 }] })).body;
    const draft = await make();
    expect((await call("DELETE", `/estimates/${draft.id}`, "mgr")).status).toBe(200);
    expect((await call("GET", `/estimates/${draft.id}`, "mgr")).status).toBe(404);
    const entry = await newest("estimate");
    expect(entry).toMatchObject({ kind: "estimate", label: `Estimate #${draft.number}: Ada Lee`, deletedBy: "mgr Person" });
    expect(entry.detail).toBe("Spring program · draft · $300.00");
    expect((await restore(entry.id)).status).toBe(200);
    const back = (await call("GET", `/estimates/${draft.id}`, "mgr")).body;
    expect(back).toMatchObject({ id: draft.id, number: draft.number, status: "draft" });
    expect(back.lines).toHaveLength(1);

    const sent = await make();
    expect((await call("POST", `/estimates/${sent.id}/send`, "mgr", {})).status).toBe(200);
    const mgr = await call("DELETE", `/estimates/${sent.id}`, "mgr");
    expect(mgr.status).toBe(403);
    expect(mgr.body.error).toMatch(/Only a draft can be deleted/);
    const off = await call("DELETE", `/estimates/${sent.id}`, "owner");
    expect(off.status).toBe(403);
    expect(off.body.error).toMatch(/Deleting is switched off/);
    await sw(true);
    expect((await call("DELETE", `/estimates/${sent.id}`, "owner")).status).toBe(200);
    await sw(false);
    expect((await newest("estimate")).detail).toBe("Spring program · sent · $300.00");
    expect((await restore((await newest("estimate")).id)).status).toBe(200);
    expect((await call("GET", `/estimates/${sent.id}`, "mgr")).body.status).toBe("sent");
  });

  it("a property contact, a fuel fill-up and a measurement", async () => {
    const contact = (await call("POST", `/properties/${ID.prop}/contacts`, "mgr", { firstName: "Tom", lastName: "Tenant", relation: "Tenant", cellPhone: "(405) 555-0111" })).body;
    const contactId = contact.id as string;
    expect(contactId).toBeTruthy();
    expect((await call("DELETE", `/properties/${ID.prop}/contacts/${contactId}`, "mgr")).status).toBe(200);
    expect(await newest("contact")).toMatchObject({ label: "Contact at 201 W Gray St: Tom Tenant", detail: "Tenant" });
    expect((await restore((await newest("contact")).id)).status).toBe(200);
    expect(await count("property_contacts", contactId)).toBe(1);

    const truck = (await call("POST", "/assets", "owner", { name: "Truck 7", type: "vehicle" })).body;
    const fuel = (await call("POST", "/fuel", "owner", { assetId: truck.id, date: today, fuelType: "gasoline", quantity: 12.5, totalCostCents: 4100 })).body;
    expect((await call("DELETE", `/fuel/${fuel.id}`, "owner")).status).toBe(200);
    const f = await newest("fuel");
    expect(f.label).toBe("Fuel fill-up: Truck 7");
    expect(f.detail).toMatch(/ · 12\.5 gal gasoline · \$41\.00$/);
    expect((await restore(f.id)).status).toBe(200);
    expect(await count("fuel_entries", fuel.id)).toBe(1);

    const m = (await call("POST", "/measurements", "mgr", {
      name: "201 W Gray St", address: "201 W Gray St, Norman, OK", lat: 35.2226, lng: -97.4395, zoom: 20,
      shapes: [{ id: "a", kind: "turf", zone: "front", label: "Front", points: [[35.2226, -97.4395], [35.2235, -97.4395], [35.2235, -97.4384], [35.2226, -97.4384]] }],
    })).body;
    expect((await call("POST", `/properties/${ID.prop}/measurement`, "mgr", { measurementId: m.id })).status).toBe(200);
    expect((await call("DELETE", `/measurements/${m.id}`, "mgr")).status).toBe(200);
    expect((await pool.query("select measurement_id from properties where id = $1", [ID.prop])).rows[0].measurement_id).toBeNull();
    const entry = await newest("measurement");
    expect(entry.label).toBe("Measurement: 201 W Gray St");
    expect(entry.detail).toMatch(/^201 W Gray St, Norman, OK · [\d,]+ sq ft$/);
    expect((await restore(entry.id)).status).toBe(200);
    // The property shows it again.
    expect((await pool.query("select measurement_id from properties where id = $1", [ID.prop])).rows[0].measurement_id).toBe(m.id);
  });
});
