/** Products: the catalog of chemicals and fertilizers, their named rates, cost history and permissions. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@products.test`;
const T: Record<string, string> = {};

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = res.rawPayload; }
  return { status: res.statusCode, body };
}

beforeAll(async () => {
  app = await buildApp({ logger: false });
  T.owner = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Products Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json().token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["office", "manager"], ["tech", "employee"]] as const) {
    await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role });
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  // A second company, to check products stay with their own company.
  T.other = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Other Co", firstName: "Oz", lastName: "Other", email: email("other"), password: "password123" } })).json().token;
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

const celsius = {
  name: "Testweed WG", productType: "herbicide",
  epaRegNo: "0000-1111", signalWord: "caution", reiHours: 12, targets: "Broadleaf weeds",
  useUnit: "ounces dry", purchaseUnitName: "10 oz bottle", purchaseUnitSize: 10, labelMaxPer1000: 0.085,
  rates: [
    { name: "Medium", amountPer1000: 0.057, method: "truck_spray", carrierGalPer1000: 2 },
    { name: "High", amountPer1000: 0.085, method: "truck_spray", carrierGalPer1000: 2 },
  ],
};

describe("products", () => {
  let id = "";

  it("is Chemical Tracking only: admins, and the people they add", async () => {
    // A manager isn't in until an admin adds them; only admins change the list.
    expect((await call("GET", "/products", "office")).status).toBe(403);
    expect((await call("GET", "/auth/me", "office")).body.access.chemicalTracking).toBe(false);
    expect((await call("GET", "/auth/me", "owner")).body.access.chemicalTracking).toBe(true);
    const people = (await call("GET", "/chemical-tracking/access", "owner")).body.people as { id: string; name: string; access: boolean; admin: boolean }[];
    const office = people.find((p) => p.name === "office Person")!;
    const tech = people.find((p) => p.name === "tech Person")!;
    expect(people.find((p) => p.admin)?.access).toBe(true);
    expect(office.access).toBe(false);
    expect((await call("PUT", `/chemical-tracking/access/${office.id}`, "owner")).status).toBe(200);
    expect((await call("GET", "/auth/me", "office")).body.access.chemicalTracking).toBe(true);
    expect((await call("PUT", `/chemical-tracking/access/${tech.id}`, "office")).status).toBe(403);
    expect((await call("GET", "/products", "tech")).status).toBe(403);
    expect((await call("GET", "/chemical-tracking/methods", "tech")).status).toBe(403);
    // The other company can't add someone from this one.
    expect((await call("PUT", `/chemical-tracking/access/${tech.id}`, "other")).status).toBe(404);
  });

  it("lets Chemical Tracking users add a product with its rates", async () => {
    const made = await call("POST", "/products", "office", celsius);
    expect(made.status).toBe(200);
    id = made.body.id;
    expect(made.body).toMatchObject({ name: "Testweed WG", epaRegNo: "0000-1111", useUnit: "ounces dry", trackRecords: true, currentCost: null, costPerUseUnitCents: null });
    expect(made.body.rates.map((r: { name: string }) => r.name)).toEqual(["Medium", "High"]);
    expect((await call("GET", "/products", "office")).body.map((p: { name: string }) => p.name)).toEqual(["Testweed WG"]);
    expect((await call("GET", "/products", "other")).body).toEqual([]);
    expect((await call("GET", `/products/${id}`, "other")).status).toBe(404);
  });

  it("refuses rates above the label maximum, and duplicate rate names", async () => {
    expect((await call("POST", "/products", "owner", { ...celsius, rates: [{ name: "Too much", amountPer1000: 0.1 }] })).status).toBe(400);
    expect((await call("POST", "/products", "owner", { ...celsius, rates: [{ name: "High", amountPer1000: 0.05 }, { name: "high", amountPer1000: 0.06 }] })).status).toBe(400);
  });

  it("keeps rate ids when editing, adds new ones and drops removed ones", async () => {
    const before = (await call("GET", `/products/${id}`, "office")).body;
    const [medium, high] = before.rates;
    const edited = await call("PUT", `/products/${id}`, "owner", {
      ...celsius,
      rates: [{ ...high, amountPer1000: 0.08 }, { name: "Spot", amountPer1000: 0.03, method: "backpack", carrierGalPer1000: null }],
    });
    expect(edited.status).toBe(200);
    expect(edited.body.rates.map((r: { id: string; name: string; amountPer1000: number }) => [r.name, r.amountPer1000])).toEqual([["High", 0.08], ["Spot", 0.03]]);
    expect(edited.body.rates[0].id).toBe(high.id);
    expect(edited.body.rates.some((r: { id: string }) => r.id === medium.id)).toBe(false);
  });

  it("keeps cost history and uses the cost in force today", async () => {
    await call("POST", `/products/${id}/costs`, "owner", { costPerPurchaseUnitCents: 32000, vendor: "SiteOne", effectiveFrom: "2025-01-15" });
    const later = await call("POST", `/products/${id}/costs`, "owner", { costPerPurchaseUnitCents: 35000, vendor: "SiteOne", effectiveFrom: "2026-02-01" });
    expect(later.body.currentCost).toMatchObject({ costPerPurchaseUnitCents: 35000, effectiveFrom: "2026-02-01" });
    expect(later.body.costPerUseUnitCents).toBe(3500); // $350 per 10 oz bottle = $35.00 per oz
    const future = await call("POST", `/products/${id}/costs`, "owner", { costPerPurchaseUnitCents: 99900, effectiveFrom: "2099-01-01" });
    expect(future.body.currentCost.costPerPurchaseUnitCents).toBe(35000);
    expect(future.body.costs.map((c: { effectiveFrom: string }) => c.effectiveFrom)).toEqual(["2099-01-01", "2026-02-01", "2025-01-15"]);
    const wrong = future.body.costs[0];
    expect((await call("DELETE", `/products/${id}/costs/${wrong.id}`, "tech")).status).toBe(403);
    expect((await call("DELETE", `/products/${id}/costs/${wrong.id}`, "owner")).body.costs).toHaveLength(2);
    expect((await call("POST", `/products/${id}/costs`, "owner", { costPerPurchaseUnitCents: 100, effectiveFrom: "Feb 1" })).status).toBe(400);
  });

  it("hides inactive products unless asked, and finds by name or EPA number", async () => {
    await call("POST", "/products", "owner", { name: "Old Fert 10-10-10", productType: "fertilizer", useUnit: "pounds dry", active: false });
    expect((await call("GET", "/products", "office")).body).toHaveLength(1);
    expect((await call("GET", "/products?all=1", "office")).body).toHaveLength(2);
    expect((await call("GET", "/products?q=0000-11", "office")).body[0].name).toBe("Testweed WG");
    expect((await call("GET", "/products?q=testweed", "office")).body).toHaveLength(1);
    expect((await call("GET", "/products?q=100%25", "office")).body).toHaveLength(0);
  });

  it("targets: ticked from the company's list, which can be added to and renamed (renames follow onto products)", async () => {
    // A starter list, plus what products already name.
    const list = (await call("GET", "/chemical-tracking/targets", "owner")).body.targets as string[];
    expect(list).toEqual(expect.arrayContaining(["Broadleaf weeds", "Crabgrass", "Grubs"]));
    const p = await call("POST", "/products", "owner", { name: "Grub Stop", productType: "insecticide", useUnit: "pounds dry", targets: ["Grubs", "Henbit", "grubs"] });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.targets).toEqual(["Grubs", "Henbit"]);
    // Old-style text still works: split into a list.
    expect((await call("PUT", `/products/${p.body.id}`, "owner", { ...p.body, targets: "Grubs; Henbit, Armyworms" })).body.targets).toEqual(["Grubs", "Henbit", "Armyworms"]);
    expect(JSON.stringify((await call("PUT", "/chemical-tracking/targets", "owner", { targets: ["Grubs", "grubs"] })).body)).toMatch(/on the list twice/);
    const saved = await call("PUT", "/chemical-tracking/targets", "owner", { targets: [...list.filter((t) => t !== "Grubs"), "White grubs", "Henbit"], renames: [{ from: "Grubs", to: "White grubs" }] });
    expect(saved.body).toMatchObject({ productsChanged: 1 });
    expect((await call("GET", "/chemical-tracking/targets", "owner")).body.targets).toEqual(expect.arrayContaining(["White grubs", "Henbit"]));
    expect((await call("GET", `/products/${p.body.id}`, "owner")).body.targets).toEqual(["White grubs", "Henbit", "Armyworms"]);
  });

  it("takes rates as the label prints them, per acre or per 1,000 sq ft, and keeps them as typed", async () => {
    const liquid = {
      name: "Acre Broadleaf", productType: "herbicide", useUnit: "ounces liquid", purchaseUnitName: "2.5 gal jug",
      purchaseSizeEntered: { amount: 2.5, unit: "gal" }, labelMaxEntered: { amount: 4, unit: "pt", per: "acre" },
      rates: [
        { name: "Standard", entered: { amount: 2, unit: "pt", per: "acre" } },
        { name: "Spot", entered: { amount: 1.2, unit: "fl oz", per: "1000" } },
      ],
    };
    const made = await call("POST", "/products", "owner", liquid);
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    // 2 pt = 32 fl oz per acre = 0.7346 fl oz per 1,000 sq ft; the label max 4 pt per acre = 1.4692; a 2.5 gal jug holds 320 fl oz.
    expect(made.body.rates.map((r: any) => [r.name, Math.round(r.amountPer1000 * 10000) / 10000, r.entered, r.applicationMethodId])).toEqual([
      ["Standard", 0.7346, { amount: 2, unit: "pt", per: "acre" }, null], // no method: any method, the same rate
      ["Spot", 1.2, { amount: 1.2, unit: "fl oz", per: "1000" }, null],
    ]);
    expect(made.body.labelMaxPer1000).toBeCloseTo(64 / 43.56, 6);
    expect(made.body.labelMaxEntered).toEqual({ amount: 4, unit: "pt", per: "acre" });
    expect(made.body.purchaseUnitSize).toBe(320);
    expect(made.body.purchaseSizeEntered).toEqual({ amount: 2.5, unit: "gal" });
    // Right at the label max, typed per acre against a max typed per acre: fine; a little over: refused.
    expect((await call("POST", "/products", "owner", { ...liquid, name: "At Max", rates: [{ name: "Max", entered: { amount: 4, unit: "pt", per: "acre" } }] })).status).toBe(200);
    expect((await call("POST", "/products", "owner", { ...liquid, name: "At Max 2", labelMaxEntered: null, labelMaxPer1000: 1.469, rates: [{ name: "Max", entered: { amount: 4, unit: "pt", per: "acre" } }] })).status).toBe(200);
    const over = await call("POST", "/products", "owner", { ...liquid, name: "Over", rates: [{ name: "Heavy", entered: { amount: 4.1, unit: "pt", per: "acre" } }] });
    expect(over.status).toBe(400);
    expect(JSON.stringify(over.body)).toMatch(/Heavy: above the label maximum/);
    // Pounds can't be poured into ounces liquid.
    const wrong = await call("POST", "/products", "owner", { ...liquid, name: "Wrong", rates: [{ name: "Dry", entered: { amount: 2, unit: "lb", per: "acre" } }] });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(wrong.body)).toMatch(/measured by volume/);
    // Measured in gallons instead: the typed rates are worked out again in gallons.
    const gal = await call("PUT", `/products/${made.body.id}`, "owner", { ...liquid, useUnit: "gallons", rates: made.body.rates });
    expect(gal.status, JSON.stringify(gal.body)).toBe(200);
    expect(gal.body.rates[0].amountPer1000).toBeCloseTo(32 / 43.56 / 128, 8);
    expect(gal.body.purchaseUnitSize).toBe(2.5);
    // A granular, by weight, per 1,000 sq ft.
    const fert = await call("POST", "/products", "owner", { name: "Acre Fert 24-0-11", productType: "fertilizer", useUnit: "pounds dry", purchaseSizeEntered: { amount: 50, unit: "lb" }, rates: [{ name: "1 lb N", entered: { amount: 4.17, unit: "lb", per: "1000" } }, { name: "Per acre", entered: { amount: 180, unit: "lb", per: "acre" } }] });
    expect(fert.body.rates.map((r: any) => Math.round(r.amountPer1000 * 1000) / 1000)).toEqual([4.17, 4.132]);
  });
});
