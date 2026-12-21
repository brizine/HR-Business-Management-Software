/** Editable drop-down menus: plain lists (add/rename/remove) and new wording for fixed choices. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@menus.test`;
const T: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  return { status: res.statusCode, body: res.json() };
}

beforeAll(async () => {
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Menu Co", firstName: "Mo", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("POST", "/employees", "owner", { firstName: "lead", lastName: "X", email: email("lead"), password: "password123", role: "manager" });
  T.lead = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("lead"), password: "password123" } })).json().token;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("drop-down menus", () => {
  it("starts with the default lists and wording", async () => {
    const m = (await call("GET", "/employees/menus", "lead")).body;
    expect(m.mixUnits).toContain("ounces liquid");
    expect(m.documentCategories).toContain("insurance");
    expect(m.assetTypes).toContain("heavy_equipment");
    expect(m.labels).toEqual({});
  });

  it("only the owner edits; renaming a list entry renames what uses it", async () => {
    expect((await call("PUT", "/employees/menus/lists/mixUnits", "lead", { values: ["cups"] })).status).toBe(403);
    expect((await call("PUT", "/employees/menus/lists/nope", "owner", { values: ["x"] })).status).toBe(404);
    const types = await call("PUT", "/employees/menus/lists/assetTypes", "owner", { values: ["vehicle", "mower", "trailer"] });
    expect(types.body.assetTypes).toEqual(["vehicle", "mower", "trailer"]);
    const asset = await call("POST", "/assets", "owner", { name: "Mower 1", type: "mower" });
    expect(asset.status).toBe(200);
    const renamed = await call("POST", "/employees/menus/lists/assetTypes/rename", "owner", { from: "mower", to: "zero-turn mower" });
    expect(renamed.body.assetTypes).toEqual(["vehicle", "zero-turn mower", "trailer"]);
    expect(renamed.body.usage.assetTypes["zero-turn mower"]).toBe(1);
    expect((await call("GET", "/assets", "owner")).body.find((a: any) => a.id === asset.body.id).type).toBe("zero-turn mower");
    expect((await call("POST", "/employees/menus/lists/assetTypes/rename", "owner", { from: "vehicle", to: "trailer" })).status).toBe(409);
  });

  it("how they heard about us is a list the owner keeps: renaming a source renames it on the customers who have it", async () => {
    const m = (await call("GET", "/employees/menus", "lead")).body;
    expect(m.leadSources).toEqual(["Google search", "Google map", "Facebook", "Website", "Referral", "Door hanger", "Yard sign", "Truck", "Repeat customer", "Other"]);
    const cust = await call("POST", "/customers", "owner", { firstName: "Hal", lastName: "Heard", delivery: ["paper"], billingStreet: "1 Heard St", billingCity: "Norman", billingState: "OK", billingZip: "73069", source: "Yard sign" });
    expect(cust.status).toBe(200);
    expect((await call("GET", "/employees/menus", "owner")).body.usage.leadSources["Yard sign"]).toBe(1);
    expect((await call("PUT", "/employees/menus/lists/leadSources", "lead", { values: ["Radio"] })).status).toBe(403);
    const kept = await call("PUT", "/employees/menus/lists/leadSources", "owner", { values: ["Google search", "Yard sign", "Nextdoor"] });
    expect(kept.body.leadSources).toEqual(["Google search", "Yard sign", "Nextdoor"]);
    const renamed = await call("POST", "/employees/menus/lists/leadSources/rename", "owner", { from: "Yard sign", to: "Yard signs" });
    expect(renamed.body.leadSources).toEqual(["Google search", "Yard signs", "Nextdoor"]);
    expect(renamed.body.usage.leadSources).toEqual({ "Yard signs": 1 });
    expect((await call("GET", `/customers/${cust.body.id}`, "owner")).body.source).toBe("Yard signs");
  });

  it("property type belongs to the property: it starts from the customer, is changed or cleared on the property, and renaming a type renames it on the properties", async () => {
    expect((await call("GET", "/employees/menus", "lead")).body.propertyTypes).toEqual(["Residential", "Commercial", "HOA"]);
    // A business's first property starts as Commercial; a person's as Residential.
    const biz = await call("POST", "/customers", "owner", { kind: "commercial", companyName: "Oak Plaza LLC", firstName: "Ann", lastName: "Oak", delivery: ["paper"], billingStreet: "9 Oak St", billingCity: "Norman", billingState: "OK", billingZip: "73069", property: { street: "9 Oak St", city: "Norman", zip: "73069" } });
    expect(biz.status, JSON.stringify(biz.body)).toBe(200);
    const bizProp = (await call("GET", `/customers/${biz.body.id}`, "owner")).body.properties[0];
    expect(bizProp.propertyType).toBe("Commercial");
    const added = await call("POST", "/properties", "owner", { street: "10 Oak St", city: "Norman", zip: "73069", billToCustomerId: biz.body.id, propertyType: "HOA" });
    expect(added.body.propertyType).toBe("HOA");
    const person = await call("POST", "/properties", "owner", { street: "11 Oak St", city: "Norman", zip: "73069" });
    expect(person.body.propertyType).toBe("Residential");
    // Changed on the property itself, then cleared.
    const { id, assignments, measurement, cancellations, companyId, createdAt, updatedAt, createdById, sample, status, mapCodeManual, ...rest } = (await call("GET", `/properties/${bizProp.id}`, "owner")).body;
    const base = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null));
    const rental = await call("PUT", `/properties/${bizProp.id}`, "owner", { ...base, propertyType: "Rental" });
    expect(rental.status, JSON.stringify(rental.body)).toBe(200);
    expect(rental.body.propertyType).toBe("Rental");
    // Renaming the list entry renames it on the properties that have it.
    await call("PUT", "/employees/menus/lists/propertyTypes", "owner", { values: ["Residential", "Commercial", "HOA", "Rental"] });
    expect((await call("GET", "/employees/menus", "owner")).body.usage.propertyTypes).toMatchObject({ Rental: 1, HOA: 1 });
    const renamed = await call("POST", "/employees/menus/lists/propertyTypes/rename", "owner", { from: "Rental", to: "Rent house" });
    expect(renamed.body.propertyTypes).toEqual(["Residential", "Commercial", "HOA", "Rent house"]);
    expect((await call("GET", `/properties/${bizProp.id}`, "owner")).body.propertyType).toBe("Rent house");
    const cleared = await call("PUT", `/properties/${bizProp.id}`, "owner", { ...base, propertyType: "" });
    expect(cleared.body.propertyType).toBeNull();
  });

  it("rewords fixed choices without changing them", async () => {
    expect((await call("PUT", "/employees/menus/labels/employeeStatus", "lead", { labels: { terminated: "Separated" } })).status).toBe(403);
    const saved = await call("PUT", "/employees/menus/labels/employeeStatus", "owner", { labels: { terminated: "Separated", active: "", bogus: "x", inactive: "inactive" } });
    expect(saved.body.labels.employeeStatus).toEqual({ terminated: "Separated" });
    expect((await call("PUT", "/employees/menus/labels/jobTitles", "owner", { labels: {} })).status).toBe(404);
    expect((await call("GET", "/employees/menus", "lead")).body.labels.employeeStatus.terminated).toBe("Separated");
  });

  it("company info: everyone views (EIN for admins only); only the owner edits", async () => {
    const saved = await call("PUT", "/company", "owner", { name: "Menu Co Inc", legalName: "Menu Co LLC", ein: "123456789", addressLine1: "1 Main St", addressLine2: "Suite 2", city: "Denver", state: "co", zip: "80202", phone: "555-0100", email: "office@menu.test", website: "menu.test", timezone: "America/Denver" });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ name: "Menu Co Inc", ein: "12-3456789", timezone: "America/Denver", canEdit: true });
    // Each address box is saved, and the whole address is kept on one line for tax forms.
    expect(saved.body).toMatchObject({ addressLine1: "1 Main St", addressLine2: "Suite 2", city: "Denver", state: "CO", zip: "80202", address: "1 Main St, Suite 2, Denver, CO 80202" });
    // Payroll settings edit the same address; boxes it leaves out keep their value, an empty one clears.
    await call("PUT", "/payroll/settings", "owner", { addressLine2: "" });
    expect((await call("GET", "/company", "owner")).body).toMatchObject({ addressLine1: "1 Main St", addressLine2: null, address: "1 Main St, Denver, CO 80202" });
    expect((await call("PUT", "/company", "owner", { name: "Menu Co Inc", timezone: "America/Denver", zip: "8020" })).status).toBe(400);
    const asLead = (await call("GET", "/company", "lead")).body;
    expect(asLead).toMatchObject({ name: "Menu Co Inc", phone: "555-0100", ein: null, canEdit: false });
    expect((await call("PUT", "/company", "lead", { name: "Hacked", timezone: "America/Denver" })).status).toBe(403);
    expect((await call("PUT", "/company", "owner", { name: "X", timezone: "Mars/Olympus" })).status).toBe(400);
    expect((await call("GET", "/auth/me", "owner")).body.company.name).toBe("Menu Co Inc");
  });

  it("company logo: only the owner sets it; everyone in the company loads it", async () => {
    const upload = (who: string, bytes: Buffer) => {
      const boundary = "----crewdesklogo";
      const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="logo.png"\r\nContent-Type: image/png\r\n\r\n`), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]);
      return app.inject({ method: "PUT", url: "/company/logo", payload, headers: { authorization: `Bearer ${T[who]}`, "content-type": `multipart/form-data; boundary=${boundary}` } });
    };
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 7)]);
    expect((await upload("lead", png)).statusCode).toBe(403);
    expect((await upload("owner", Buffer.from("<svg onload=alert(1)>"))).statusCode).toBe(400);
    const ok = await upload("owner", png);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().hasLogo).toBe(true);
    const img = await app.inject({ method: "GET", url: "/company/logo", headers: { authorization: `Bearer ${T.lead}` } });
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.rawPayload.equals(png)).toBe(true);
    const me = (await call("GET", "/auth/me", "lead")).body.company;
    expect(me.hasLogo).toBe(true);
    expect(me).not.toHaveProperty("logoKey");
    expect((await call("DELETE", "/company/logo", "owner")).body.hasLogo).toBe(false);
  });

  it("company logo: a fitted logo comes as two files, the smaller one for screens", async () => {
    const boundary = "----crewdesklogo";
    const part = (name: string, bytes: Buffer) => Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${name}.png"\r\nContent-Type: image/png\r\n\r\n`), bytes, Buffer.from("\r\n")]);
    const upload = (parts: Buffer[]) => app.inject({ method: "PUT", url: "/company/logo", payload: Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`)]),
      headers: { authorization: `Bearer ${T.owner}`, "content-type": `multipart/form-data; boundary=${boundary}` } });
    const get = (url: string, who = "lead") => app.inject({ method: "GET", url, headers: { authorization: `Bearer ${T[who]}` } });
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const full = Buffer.concat([sig, Buffer.alloc(64, 1)]), small = Buffer.concat([sig, Buffer.alloc(16, 2)]);

    // The website sends both; either order.
    const ok = await upload([part("small", small), part("file", full)]);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ hasLogo: true, logoFitted: true });
    expect((await get("/company/logo")).rawPayload.equals(full)).toBe(true);
    expect((await get("/company/logo?size=full")).rawPayload.equals(full)).toBe(true);
    expect((await get("/company/logo?size=small")).rawPayload.equals(small)).toBe(true);
    expect((await get("/company/logo?size=huge")).rawPayload.equals(full)).toBe(true);
    // The public address (customer portal, emails, the phone app's sign-in screen) serves both as well.
    const id = (await call("GET", "/auth/me", "owner")).body.company.id;
    expect((await app.inject({ method: "GET", url: `/public/company/${id}/logo?size=small` })).rawPayload.equals(small)).toBe(true);
    expect((await app.inject({ method: "GET", url: `/public/company/${id}/logo` })).rawPayload.equals(full)).toBe(true);

    // The small copy is checked like the logo itself; a bad one saves nothing.
    expect((await upload([part("file", full), part("small", Buffer.from("<svg onload=alert(1)>"))])).statusCode).toBe(400);
    expect((await upload([part("small", small)])).statusCode).toBe(400);
    expect((await get("/company/logo?size=small")).rawPayload.equals(small)).toBe(true);

    // One file alone (an older app, or a logo from before): it serves at every size and can be fitted later.
    const plain = await upload([part("file", full)]);
    expect(plain.json()).toMatchObject({ hasLogo: true, logoFitted: false });
    expect((await get("/company/logo?size=small")).rawPayload.equals(full)).toBe(true);
    expect((await call("DELETE", "/company/logo", "owner")).body).toMatchObject({ hasLogo: false, logoFitted: false });
    expect((await get("/company/logo?size=small")).statusCode).toBe(404);
  });
});
