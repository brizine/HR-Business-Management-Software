/**
 * The Spray Mix Calculator built on Chemical Tracking (everyone), and the original calculator kept for the owner and
 * the people ticked for it on the Permissions page.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { productForTank, tankCoversSqFt } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { pool } from "../src/db";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@tank.test`;
const T: Record<string, string> = {};
const ID: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}

beforeAll(async () => {
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Tank Co", firstName: "Tia", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["tech", "employee"], ["admin", "admin"]] as const) {
    ID[who] = (await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role })).body.id;
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  T.other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Tank Co", firstName: "Oz", lastName: "Other", email: email("other"), password: "password123" } })).json().token;
  const methods = (await call("GET", "/chemical-tracking/methods", "owner")).body as { id: string; name: string }[];
  ID.truck = methods.find((m) => m.name === "Truck 2gal/1000ft")!.id;
  ID.pack = methods.find((m) => m.name === "Backpack 1gal/1000ft")!.id;
  ID.spreader = methods.find((m) => m.name === "Spreader (not mixed)")!.id;
  const herb = (await call("POST", "/products", "owner", { name: "Tank Broadleaf", productType: "herbicide", useUnit: "ounces liquid", rates: [{ name: "Standard", entered: { amount: 2, unit: "pt", per: "acre" } }] })).body;
  const surf = (await call("POST", "/products", "owner", { name: "Tank Surfactant", productType: "adjuvant", useUnit: "ounces liquid", rates: [{ name: "Standard", amountPer1000: 0.25 }] })).body;
  await call("POST", "/products", "owner", { name: "Tank Granular", productType: "fertilizer", useUnit: "pounds dry", rates: [{ name: "Spring", amountPer1000: 4 }] });
  await call("POST", "/products", "owner", { name: "Tank No Rate", productType: "herbicide", useUnit: "ounces liquid" });
  // A wettable granule measured in dry ounces with a label range (Celsius WG, say), rates for any method.
  ID.celsius = (await call("POST", "/products", "owner", { name: "Tank Celsius WG", productType: "herbicide", useUnit: "ounces dry",
    labelMaxEntered: { amount: 4.9, unit: "oz", per: "acre" },
    rates: [{ name: "Low", entered: { amount: 2.5, unit: "oz", per: "acre" } }, { name: "High", entered: { amount: 4.9, unit: "oz", per: "acre" } }] })).body.id;
  // A fertilizer only ever put down with the spreader.
  await call("POST", "/products", "owner", { name: "Tank Spread Only", productType: "fertilizer", useUnit: "pounds dry", rates: [{ name: "Spring", amountPer1000: 3, applicationMethodId: ID.spreader }] });
  await call("POST", "/products", "owner", { name: "Tank Retired", productType: "herbicide", useUnit: "ounces liquid", active: false, rates: [{ name: "Old", amountPer1000: 1 }] });
  ID.herb = herb.id; ID.surf = surf.id;
  ID.mix = (await call("POST", "/chemical-tracking/mixes", "owner", { name: "Broadleaf + surfactant", applicationMethodId: ID.truck, notes: "Surfactant last", items: [{ productId: herb.id, entered: { amount: 2, unit: "pt", per: "acre" } }, { productId: surf.id, ratePer1000: 0.25 }] })).body.id;
  // The original calculator's sheets (made by the owner).
  await call("POST", "/spray-mixes/template", "owner");
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("the Spray Mix Calculator (Chemical Tracking's rates)", () => {
  it("everyone gets the active products with rates, the mixes and the spray methods; no costs", async () => {
    const r = await call("GET", "/tank-calculator", "tech");
    expect(r.status).toBe(200);
    expect(r.body.products.map((p: any) => [p.name, p.applied])).toEqual([["Tank Broadleaf", "spray"], ["Tank Celsius WG", "dry"], ["Tank Granular", "dry"], ["Tank Spread Only", "dry"], ["Tank Surfactant", "spray"]]);
    const herb = r.body.products.find((p: any) => p.id === ID.herb);
    expect(herb.rates[0].ratePer1000).toBeCloseTo(32 / 43.56, 8);
    expect(herb.rates[0].entered).toEqual({ amount: 2, unit: "pt", per: "acre" });
    expect(r.body.mixes).toHaveLength(1);
    expect(r.body.mixes[0]).toMatchObject({ id: ID.mix, name: "Broadleaf + surfactant", notes: "Surfactant last", methodId: ID.truck });
    expect(r.body.mixes[0].items.map((i: any) => [i.productName, Math.round(i.ratePer1000 * 10000) / 10000])).toEqual([["Tank Broadleaf", 0.7346], ["Tank Surfactant", 0.25]]);
    expect(r.body.methods.filter((m: any) => m.galPer1000 != null).map((m: any) => m.galPer1000)).toEqual([2, 1.5, 1, 0.2548]);
    expect(r.body).toMatchObject({ canOpenOriginal: false, canChangeRates: false });
    expect(JSON.stringify(r.body)).not.toMatch(/cost/i);
    expect((await call("GET", "/tank-calculator", "owner")).body).toMatchObject({ canOpenOriginal: true, canChangeRates: true });
    expect((await call("GET", "/tank-calculator", "other")).body.products).toEqual([]);
  });

  it("offers every product that can go in a tank, with its rates and label maximum, so a rate can be picked or typed", async () => {
    const r = (await call("GET", "/tank-calculator", "tech")).body;
    // Out of the tank only when every rate is for a method that isn't sprayed (the spreader).
    expect(r.products.filter((p: any) => p.tank).map((p: any) => p.name)).toEqual(["Tank Broadleaf", "Tank Celsius WG", "Tank Granular", "Tank Surfactant"]);
    const cel = r.products.find((p: any) => p.id === ID.celsius);
    expect(cel.rates.map((x: any) => [x.name, Math.round(x.ratePer1000 * 1000) / 1000])).toEqual([["Low", 0.057], ["High", 0.112]]);
    expect(cel.labelMaxPer1000).toBeCloseTo(4.9 / 43.56, 8);
    expect(cel.labelMaxEntered).toEqual({ amount: 4.9, unit: "oz", per: "acre" });
    // A product with no rate saved yet comes apart from the rest (older phone apps need a rate): one can be typed.
    expect(r.noRates.map((p: any) => [p.name, p.tank, p.rates])).toEqual([["Tank No Rate", true, []]]);
    expect(r.products.some((p: any) => p.name === "Tank No Rate" || p.name === "Tank Retired")).toBe(false);
    expect((await call("GET", "/tank-calculator", "other")).body.noRates).toEqual([]);
  });

  it("works a tank out from the same rate techs record with", () => {
    // A 100 gal tank at 2 gal per 1,000 covers 50,000 sq ft; a 4 gal backpack at 1 gal per 1,000 covers 4,000.
    expect(tankCoversSqFt(100, 2)).toBe(50_000);
    expect(tankCoversSqFt(4, 1)).toBe(4_000);
    expect(productForTank(32 / 43.56, 50_000)).toBeCloseTo((32 * 100) / 87.12, 8); // the original calculator's 32 oz/acre at 87.12 gal/acre
    expect(tankCoversSqFt(100, null)).toBeNull();
  });
});

describe("the original Spray Mix Calculator", () => {
  it("is for the owner and the people ticked on the Permissions page", async () => {
    expect((await call("GET", "/spray-mixes", "owner")).body.sheets.length).toBeGreaterThan(0);
    // An admin by role isn't in until ticked.
    for (const who of ["tech", "admin"]) {
      expect((await call("GET", "/spray-mixes", who)).status).toBe(403);
      expect((await call("GET", "/auth/me", who)).body.access.sprayOriginal).toBe(false);
    }
    const ticked = await call("PUT", `/permissions/${ID.tech}`, "owner", { areas: {}, sprayOriginal: true });
    expect(ticked.body.sprayOriginal).toBe(true);
    expect((await call("GET", "/auth/me", "tech")).body.access.sprayOriginal).toBe(true);
    expect((await call("GET", "/spray-mixes", "tech")).status).toBe(200);
    expect((await call("GET", "/tank-calculator", "tech")).body.canOpenOriginal).toBe(true);
    // A tech who can open it still can't change it unless chosen as an editor.
    expect((await call("GET", "/spray-mixes", "tech")).body.canEdit).toBe(false);
    const people = (await call("GET", "/permissions", "owner")).body.people as { id: string; sprayOriginal: boolean }[];
    expect(people.find((p) => p.id === ID.tech)?.sprayOriginal).toBe(true);
    expect(people.find((p) => p.id === ID.admin)?.sprayOriginal).toBe(false);
    // Other ticks are kept when this one changes, and it comes off again.
    await call("PUT", `/permissions/${ID.tech}`, "owner", { areas: {}, claude: true });
    expect((await call("GET", "/auth/me", "tech")).body.access).toMatchObject({ sprayOriginal: true, claude: true });
    await call("PUT", `/permissions/${ID.tech}`, "owner", { areas: {}, sprayOriginal: false });
    expect((await call("GET", "/spray-mixes", "tech")).status).toBe(403);
    expect((await call("GET", "/auth/me", "tech")).body.access).toMatchObject({ sprayOriginal: false, claude: true });
  });
});
