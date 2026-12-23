/**
 * Before a customer, a lead or a property is added from an office form, whoever may already be that person (or
 * whatever is already at that address) is shown first. The lookup changes nothing and refuses nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { streetKey } from "../src/lib/duplicates";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@dupes.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};
async function call(method: string, url: string, who: string, body?: unknown) {
  const res = await app.inject({ method: method as never, url, headers: { authorization: `Bearer ${T[who]}` }, payload: body as never });
  return { status: res.statusCode, body: res.json() };
}
const people = async (q: Record<string, string>, who = "owner") => (await call("GET", `/customers/matches?${new URLSearchParams(q)}`, who)).body.rows.map((r: any) => [r.name, r.why, r.detail]);
const places = async (q: Record<string, string>, who = "owner") => (await call("GET", `/properties/matches?${new URLSearchParams(q)}`, who)).body.rows.map((r: any) => [r.address, r.why, r.who.map((w: any) => `${w.name} (${w.role})`).join(", ")]);

beforeAll(async () => {
  app = await buildApp({ logger: false });
  const signup = await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Dupes Co", firstName: "Dana", lastName: "Owner", email: email("owner"), password: "password123" } });
  T.owner = signup.json().token;
  await app.inject({ method: "PUT", url: "/auth/policy", payload: { twoFactorRequiredFor: "none" }, headers: { authorization: `Bearer ${T.owner}` } });
  await call("POST", "/employees", "owner", { firstName: "Cam", lastName: "Crew", email: email("crew"), password: "password123", role: "employee" });
  T.crew = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email("crew"), password: "password123" } })).json().token;
  const other = await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "Otto", lastName: "Other", email: email("other"), password: "password123" } });
  T.other = other.json().token;

  const mary = await call("POST", "/customers", "owner", {
    firstName: "Mary", lastName: "Mallow", email: email("mary"), phone: "405-555-0311", altPhone: "405-555-0312",
    property: { street: "123 N. Main St", city: "Norman", state: "OK", zip: "73069" },
    contacts: [{ name: "Mel Mallow", relation: "Spouse", phone: "405-555-0313" }],
  });
  expect(mary.status).toBe(200);
  ID.mary = mary.body.id;
  ID.maryProp = mary.body.propertyId;
  const hoa = await call("POST", "/customers", "owner", { kind: "hoa", companyName: "Meadow Lakes HOA", email: email("hoa"), billingEmail: email("hoa-ap") });
  expect(hoa.status).toBe(200);
  ID.hoa = hoa.body.id;
  // The same street name in another ZIP, and a longer street that only starts the same.
  expect((await call("POST", "/properties", "owner", { street: "123 N Main St", city: "Moore", state: "OK", zip: "73160" })).status).toBe(200);
  expect((await call("POST", "/properties", "owner", { street: "123 N Mainland Dr", city: "Norman", state: "OK", zip: "73069" })).status).toBe(200);
  // The other company has the same person: never seen from here.
  await call("POST", "/customers", "other", { firstName: "Mary", lastName: "Mallow", email: email("mary"), phone: "405-555-0311", property: { street: "123 N Main St", city: "Norman", state: "OK", zip: "73069" } });
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("what a street is looked up by", () => {
  it("is its number and the first real word, whatever follows", () => {
    expect(streetKey("123 Main St")).toBe("123 main");
    expect(streetKey("  123   MAIN Street, Apt 4 ")).toBe("123 main");
    expect(streetKey("123 N. Main St")).toBe("123 n main");
    expect(streetKey("45B Oak Ln")).toBe("45b oak");
    // Not enough typed yet, or not a street address.
    expect(streetKey("123")).toBeNull();
    expect(streetKey("123 N")).toBeNull();
    expect(streetKey("PO Box 12")).toBeNull();
    expect(streetKey("")).toBeNull();
  });
});

describe("who may already be this person", () => {
  it("the same phone: theirs, their other phone, or a contact's, however it's typed", async () => {
    expect(await people({ phone: "(405) 555-0311" })).toEqual([["Mary Mallow", "Same phone number", "(405) 555-0311"]]);
    expect(await people({ phone: "4055550312" })).toEqual([["Mary Mallow", "Same phone number", "(405) 555-0311"]]);
    expect(await people({ altPhone: "+1 405 555 0313" })).toEqual([["Mary Mallow", "Same phone number", "(405) 555-0311"]]);
    expect(await people({ phone: "405-555-0399" })).toEqual([]);
    // Too short to be a number yet.
    expect(await people({ phone: "405555" })).toEqual([]);
  });

  it("the same email, theirs or the one their bills go to", async () => {
    expect(await people({ email: email("mary").toUpperCase() })).toEqual([["Mary Mallow", "Same email", email("mary")]]);
    expect(await people({ billingEmail: email("hoa-ap") })).toEqual([["Meadow Lakes HOA", "Same email", email("hoa-ap")]]);
  });

  it("the same name, and a business by its name", async () => {
    expect(await people({ first: "mary", last: "MALLOW" })).toEqual([["Mary Mallow", "Same name", "(405) 555-0311"]]);
    expect(await people({ first: "Greg", last: "Mallow" })).toEqual([]);
    expect(await people({ company: "meadow lakes hoa" })).toEqual([["Meadow Lakes HOA", "Same company name", email("hoa")]]);
  });

  it("the same service address: St or Street, with or without the dot, but not another ZIP or a longer street name", async () => {
    expect(await people({ street: "123 n main street", zip: "73069" })).toEqual([["Mary Mallow", "Same service address", "123 N. Main St, Norman"]]);
    expect(await people({ street: "123 N Main", zip: "73072" })).toEqual([]);
    expect(await people({ street: "125 N Main St" })).toEqual([]);
  });

  it("one person is listed once, for the surest reason; the one being changed can be left out", async () => {
    expect(await people({ phone: "405-555-0311", email: email("mary"), first: "Mary", last: "Mallow", street: "123 N Main St" })).toEqual([["Mary Mallow", "Same phone number", "(405) 555-0311"]]);
    expect(await people({ phone: "405-555-0311", except: ID.mary })).toEqual([]);
    expect(await people({ phone: "405-555-0311", except: "not-an-id" })).toHaveLength(1);
  });

  it("nothing typed finds nothing; it's for people with Customers & billing access, in their own company", async () => {
    expect(await people({})).toEqual([]);
    expect((await call("GET", "/customers/matches?phone=4055550311", "crew")).status).toBe(403);
    expect(await people({ phone: "405-555-0311" }, "other")).toEqual([["Mary Mallow", "Same phone number", "(405) 555-0311"]]);
    expect((await call("GET", "/customers/matches?phone=4055550311", "other")).body.rows[0].id).not.toBe(ID.mary);
  });
});

describe("what is already at this address", () => {
  it("lists the property with who is on it, an exact street first", async () => {
    expect(await places({ street: "123 N Main St", zip: "73069" })).toEqual([["123 N. Main St, Norman, OK 73069", "Same street address", "Mary Mallow (bill_to)"]]);
    // No ZIP typed: the same street in another town shows too, each with its town.
    expect((await places({ street: "123 n main" })).map((r: string[]) => `${r[0]}: ${r[1]}`).sort()).toEqual([
      "123 N Main St, Moore, OK 73160: Similar street address", "123 N. Main St, Norman, OK 73069: Similar street address",
    ]);
    expect(await places({ street: "123 N Mainland Dr" })).toEqual([["123 N Mainland Dr, Norman, OK 73069", "Same street address", ""]]);
  });

  it("an inactive property still counts, the one being changed doesn't, and not enough typed finds nothing", async () => {
    expect((await call("POST", `/properties/${ID.maryProp}/deactivate`, "owner", {})).status).toBeLessThan(500);
    expect((await places({ street: "123 N Main St", zip: "73069" })).map((r: string[]) => r[0])).toEqual(["123 N. Main St, Norman, OK 73069"]);
    expect(await places({ street: "123 N Main St", zip: "73069", except: ID.maryProp })).toEqual([]);
    expect(await places({ street: "123" })).toEqual([]);
    expect((await call("GET", "/properties/matches?street=123+N+Main+St", "crew")).status).toBe(403);
  });
});
