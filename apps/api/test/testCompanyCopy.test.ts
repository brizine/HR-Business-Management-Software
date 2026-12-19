/**
 * Copying the test company's services and packages into the real company: with the products, mixes
 * and methods the copied services use; whatever the real company already has by name is left alone
 * and used instead. The preview says exactly what the copy does, and changes nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, asc, eq } from "drizzle-orm";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import {
  applicationMethods, chemicalMixItems, chemicalMixes, packageLines, packages, productCosts, productLabels, productRates, products, serviceMixes,
  serviceProducts, serviceTypes,
} from "../src/db/schema";

let app: FastifyInstance;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@copyco.test`;
const T: Record<string, string> = {};
let realId = "", testId = "";

async function call(method: string, url: string, token: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
  return { status: res.statusCode, body: res.json() };
}
const one = async <T>(rows: Promise<T[]>) => (await rows)[0];

beforeAll(async () => {
  app = await buildApp({ logger: false });
  const signup = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Copy Co", firstName: "Owen", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = signup.token;
  realId = signup.company.id;
  await call("PUT", "/auth/policy", T.owner, { twoFactorRequiredFor: "none" });
  for (const [who, role] of [["admin", "admin"], ["manager", "manager"]] as const) {
    await call("POST", "/employees", T.owner, { firstName: who, lastName: "Person", email: email(who), password: "password123", role });
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  await call("POST", "/auth/test-company", T.owner);
  const into = await call("POST", "/auth/test-company/open", T.owner);
  T.testOwner = into.body.token;
  testId = into.body.company.id;

  /* The test company's price list, as the office set it up. */
  const [rideOn] = await db.insert(applicationMethods).values({ companyId: testId, name: "Ride-on 0.5gal/1000ft", galPer1000: 0.5 }).returning();
  const [prodiamine] = await db.insert(products).values({ companyId: testId, name: "Prodiamine 65 WDG", useUnit: "oz", epaRegNo: "100-834", productType: "herbicide" }).returning();
  const [low, high] = await db.insert(productRates).values([
    { productId: prodiamine.id, name: "Low", amountPer1000: 0.2, applicationMethodId: rideOn.id, sortOrder: 0 },
    { productId: prodiamine.id, name: "High", amountPer1000: 0.4, sortOrder: 1 },
  ]).returning();
  void high;
  await db.insert(productCosts).values({ productId: prodiamine.id, costPerPurchaseUnitCents: 8900, vendor: "SiteOne", effectiveFrom: "2026-01-15" });
  await db.insert(productLabels).values({ companyId: testId, productId: prodiamine.id, fileName: "prodiamine-label.pdf", contentType: "application/pdf", sizeBytes: 1234, storageKey: `product-labels/${prodiamine.id}/label.pdf` });
  const [speedzone] = await db.insert(products).values({ companyId: testId, name: "SpeedZone", useUnit: "fl oz" }).returning();
  await db.insert(productRates).values({ productId: speedzone.id, name: "Spot", amountPer1000: 1.1 });
  // In both companies: the real one's is used, and gets the rate it's missing.
  const [urea] = await db.insert(products).values({ companyId: testId, name: "Urea 46-0-0", useUnit: "lb" }).returning();
  const [, heavy] = await db.insert(productRates).values([{ productId: urea.id, name: "Standard", amountPer1000: 1, sortOrder: 0 }, { productId: urea.id, name: "Heavy", amountPer1000: 2, sortOrder: 1 }]).returning();
  // Only on a service that's skipped: stays behind.
  const [merit] = await db.insert(products).values({ companyId: testId, name: "Merit 0.5G", useUnit: "lb" }).returning();
  const [meritRate] = await db.insert(productRates).values({ productId: merit.id, name: "Label", amountPer1000: 2.3 }).returning();
  const [tank] = await db.insert(chemicalMixes).values({ companyId: testId, name: "Fall Pre-M Tank", applicationMethodId: rideOn.id, notes: "Agitate first" }).returning();
  await db.insert(chemicalMixItems).values([{ mixId: tank.id, productId: prodiamine.id, ratePer1000: 0.4, sortOrder: 0 }, { mixId: tank.id, productId: speedzone.id, ratePer1000: 1.1, sortOrder: 1 }]);

  const [r1, aer, grub] = await db.insert(serviceTypes).values([
    { companyId: testId, name: "Round 1 Pre-Emergent", pricing: "per_thousand", priceCents: 1200, minimumCents: 4500, chemical: true, taxable: true, setupMinutes: 5, minutesPer1000: 1.5, incomeAccountCode: "4100", sortOrder: 0 },
    { companyId: testId, name: "Aeration", pricing: "flat", priceCents: 9500, sortOrder: 1 },
    { companyId: testId, name: "Grub Control", pricing: "flat", priceCents: 7000, sortOrder: 2 },
    { companyId: testId, name: "Old Service", active: false, sortOrder: 3 },
  ]).returning();
  await db.insert(serviceProducts).values([
    { serviceTypeId: r1.id, productId: prodiamine.id, productRateId: low.id, startDate: "2026-02-01", sortOrder: 0 },
    { serviceTypeId: r1.id, productId: urea.id, productRateId: heavy.id, sortOrder: 1 },
    { serviceTypeId: grub.id, productId: merit.id, productRateId: meritRate.id, sortOrder: 0 },
  ]);
  await db.insert(serviceMixes).values({ serviceTypeId: r1.id, mixId: tank.id, sortOrder: 0 });
  const [eco26, eco27] = await db.insert(packages).values([
    { companyId: testId, name: "Eco Lawn 2026", description: "Six rounds", renewalDate: "2026-12-31", sortOrder: 0 },
    { companyId: testId, name: "Eco Lawn 2027", sortOrder: 1 },
    { companyId: testId, name: "Basic Program", sortOrder: 2 },
  ]).returning();
  await db.insert(packageLines).values([
    { packageId: eco26.id, serviceTypeId: r1.id, description: "Round 1", startDate: "2026-02-15", endDate: "2026-03-31", minDays: 30, budgetedHours: 0.4, sortOrder: 0 },
    { packageId: eco26.id, serviceTypeId: grub.id, description: "Grubs", startDate: "2026-05-01", endDate: "2026-06-15", unitPriceCents: 6500, notes: "Water in", sortOrder: 1 },
    { packageId: eco27.id, serviceTypeId: aer.id, description: "Aeration", startDate: "2027-09-01", endDate: "2027-10-31", sortOrder: 0 },
  ]);

  /* What the real company already has. */
  await db.insert(serviceTypes).values({ companyId: realId, name: "grub  control", pricing: "flat", priceCents: 8000, sortOrder: 0 });
  const [realUrea] = await db.insert(products).values({ companyId: realId, name: "urea 46-0-0", useUnit: "lb" }).returning();
  await db.insert(productRates).values({ productId: realUrea.id, name: "Standard", amountPer1000: 1 });
  await db.insert(packages).values({ companyId: realId, name: "Basic Program", description: "The real one", sortOrder: 0 });
});

afterAll(async () => { await app.close(); await pool.end(); });

const realCount = async () => (await db.select().from(serviceTypes).where(eq(serviceTypes.companyId, realId))).length;

describe("copying services and packages from the test company", () => {
  it("only owners and admins, from the real company", async () => {
    expect((await call("GET", "/auth/test-company", T.admin)).body).toMatchObject({ canCopy: true });
    expect((await call("GET", "/auth/test-company", T.manager)).body).toMatchObject({ canCopy: false });
    expect((await call("GET", "/auth/test-company/copy-price-list", T.manager)).status).toBe(403);
    expect((await call("POST", "/auth/test-company/copy-price-list", T.manager)).status).toBe(403);
    expect((await call("GET", "/auth/test-company/copy-price-list", T.testOwner)).status).toBe(400);
  });

  it("the preview says what comes over and what's left alone, and changes nothing", async () => {
    const before = await realCount();
    const p = await call("GET", "/auth/test-company/copy-price-list", T.admin);
    expect(p.status).toBe(200);
    expect(p.body).toEqual({
      from: "Copy Co (Test)", into: "Copy Co",
      services: { add: ["Round 1 Pre-Emergent", "Aeration", "Old Service"], skip: ["Grub Control"] },
      packages: { add: ["Eco Lawn 2026", "Eco Lawn 2027"], skip: ["Basic Program"] },
      products: { add: ["Prodiamine 65 WDG", "SpeedZone"], reuse: ["Urea 46-0-0"], addRates: ["urea 46-0-0: Heavy"] },
      mixes: { add: ["Fall Pre-M Tank"], reuse: [] },
      methods: { add: ["Ride-on 0.5gal/1000ft"] },
      labels: 1,
    });
    expect(await realCount()).toBe(before);
    expect(await db.select().from(products).where(eq(products.companyId, realId))).toHaveLength(1);
    expect(await db.select().from(applicationMethods).where(eq(applicationMethods.companyId, realId))).toHaveLength(0);
  });

  it("the copy brings the services, their chemicals and the packages, each pointing at the real company's own", async () => {
    const preview = (await call("GET", "/auth/test-company/copy-price-list", T.owner)).body;
    const done = await call("POST", "/auth/test-company/copy-price-list", T.owner);
    expect(done.status).toBe(200);
    expect(done.body).toEqual(preview);

    const real = await db.select().from(serviceTypes).where(eq(serviceTypes.companyId, realId));
    const svc = (name: string) => real.find((s) => s.name === name)!;
    expect(real.map((s) => [s.name, s.sortOrder, s.active]).sort((a, b) => (a[1] as number) - (b[1] as number)))
      .toEqual([["grub  control", 0, true], ["Round 1 Pre-Emergent", 1, true], ["Aeration", 2, true], ["Old Service", 3, false]]);
    expect(svc("Round 1 Pre-Emergent")).toMatchObject({ pricing: "per_thousand", priceCents: 1200, minimumCents: 4500, chemical: true, taxable: true, setupMinutes: 5, minutesPer1000: 1.5, incomeAccountCode: "4100" });
    // The real company's own Grub Control is untouched.
    expect(svc("grub  control").priceCents).toBe(8000);

    // The service applies the copied product at its copied rate (on the copied method), and the real Urea at the rate added to it.
    const methods = await db.select().from(applicationMethods).where(eq(applicationMethods.companyId, realId));
    expect(methods.map((m) => m.name)).toEqual(expect.arrayContaining(["Truck 2gal/1000ft", "Spreader (not mixed)", "Ride-on 0.5gal/1000ft"]));
    const rideOn = methods.find((m) => m.name.startsWith("Ride-on"))!;
    const mine = await db.select({ link: serviceProducts, product: products, rate: productRates }).from(serviceProducts)
      .innerJoin(products, eq(products.id, serviceProducts.productId)).innerJoin(productRates, eq(productRates.id, serviceProducts.productRateId))
      .where(eq(serviceProducts.serviceTypeId, svc("Round 1 Pre-Emergent").id)).orderBy(asc(serviceProducts.sortOrder));
    expect(mine.map((m) => [m.product.name, m.product.companyId === realId, m.rate.name, m.rate.productId === m.product.id, m.link.startDate])).toEqual([
      ["Prodiamine 65 WDG", true, "Low", true, "2026-02-01"],
      ["urea 46-0-0", true, "Heavy", true, null],
    ]);
    expect(mine[0].rate.applicationMethodId).toBe(rideOn.id);
    expect(mine[0].product).toMatchObject({ epaRegNo: "100-834", productType: "herbicide", useUnit: "oz" });
    expect((await db.select().from(productRates).where(eq(productRates.productId, mine[0].product.id))).map((r) => r.name)).toEqual(["Low", "High"]);
    expect(await db.select().from(productRates).where(eq(productRates.productId, mine[1].product.id))).toHaveLength(2);
    expect(await one(db.select().from(productCosts).where(eq(productCosts.productId, mine[0].product.id)))).toMatchObject({ costPerPurchaseUnitCents: 8900, vendor: "SiteOne", effectiveFrom: "2026-01-15" });
    const label = await one(db.select().from(productLabels).where(eq(productLabels.productId, mine[0].product.id)));
    expect(label).toMatchObject({ companyId: realId, fileName: "prodiamine-label.pdf" });
    expect(label.storageKey).toContain("product-labels/");
    // The mix, on the copied method, with the copied products.
    const [mixLink] = await db.select().from(serviceMixes).where(eq(serviceMixes.serviceTypeId, svc("Round 1 Pre-Emergent").id));
    const mix = await one(db.select().from(chemicalMixes).where(eq(chemicalMixes.id, mixLink.mixId)));
    expect(mix).toMatchObject({ companyId: realId, name: "Fall Pre-M Tank", applicationMethodId: rideOn.id, notes: "Agitate first" });
    const items = await db.select({ name: products.name, companyId: products.companyId, rate: chemicalMixItems.ratePer1000 }).from(chemicalMixItems).innerJoin(products, eq(products.id, chemicalMixItems.productId)).where(eq(chemicalMixItems.mixId, mix.id)).orderBy(asc(chemicalMixItems.sortOrder));
    expect(items).toEqual([{ name: "Prodiamine 65 WDG", companyId: realId, rate: 0.4 }, { name: "SpeedZone", companyId: realId, rate: 1.1 }]);
    // Merit was only on the skipped service, so it stayed behind.
    expect(await db.select().from(products).where(and(eq(products.companyId, realId), eq(products.name, "Merit 0.5G")))).toHaveLength(0);

    // Packages: rounds on the real company's services (Grub Control is the real one), and 2026 renews into the copied 2027.
    const pk = await db.select().from(packages).where(eq(packages.companyId, realId));
    const eco26 = pk.find((p) => p.name === "Eco Lawn 2026")!, eco27 = pk.find((p) => p.name === "Eco Lawn 2027")!;
    expect(eco26).toMatchObject({ description: "Six rounds", renewalDate: "2026-12-31", sortOrder: 1 });
    expect(pk.filter((p) => p.name === "Basic Program")).toEqual([expect.objectContaining({ description: "The real one" })]);
    const rounds = await db.select().from(packageLines).where(eq(packageLines.packageId, eco26.id));
    expect(rounds.map((r) => [r.description, r.serviceTypeId, r.startDate, r.endDate, r.minDays, r.budgetedHours, r.unitPriceCents, r.notes]).sort()).toEqual([
      ["Grubs", svc("grub  control").id, "2026-05-01", "2026-06-15", null, null, 6500, "Water in"],
      ["Round 1", svc("Round 1 Pre-Emergent").id, "2026-02-15", "2026-03-31", 30, 0.4, null, null],
    ]);
    expect((await one(db.select().from(packageLines).where(eq(packageLines.packageId, eco27.id)))).serviceTypeId).toBe(svc("Aeration").id);
    // The packages page in the real company shows them.
    const list = await call("GET", "/packages?all=1", T.owner);
    expect(list.body.map((p: { name: string }) => p.name)).toEqual(expect.arrayContaining(["Eco Lawn 2026", "Eco Lawn 2027", "Basic Program"]));
  });

  it("copying again adds nothing: it's all there by name", async () => {
    const again = await call("POST", "/auth/test-company/copy-price-list", T.admin);
    expect(again.body.services).toEqual({ add: [], skip: ["Round 1 Pre-Emergent", "Aeration", "Grub Control", "Old Service"] });
    expect(again.body.packages).toEqual({ add: [], skip: ["Eco Lawn 2026", "Eco Lawn 2027", "Basic Program"] });
    expect(again.body.products).toEqual({ add: [], reuse: [], addRates: [] });
    expect(await realCount()).toBe(4);
  });
});

describe("copying the real company's price list into the test company", () => {
  it("only owners and admins of the real company, from inside the test company", async () => {
    T.testManager = (await call("POST", "/auth/test-company/open", T.manager)).body.token;
    T.testAdmin = (await call("POST", "/auth/test-company/open", T.admin)).body.token;
    expect((await call("GET", "/auth/test-company", T.testOwner)).body).toMatchObject({ isTest: true, canCopyIn: true });
    expect((await call("GET", "/auth/test-company", T.testAdmin)).body).toMatchObject({ isTest: true, canCopyIn: true });
    // A manager is an admin inside the test company, but not in the real one: no copy.
    expect((await call("GET", "/auth/test-company", T.testManager)).body).toMatchObject({ isTest: true, canCopyIn: false });
    expect((await call("GET", "/auth/test-company/copy-from-real", T.testManager)).status).toBe(403);
    expect((await call("POST", "/auth/test-company/copy-from-real", T.testManager)).status).toBe(403);
    // From the real company it's the other copy.
    expect((await call("GET", "/auth/test-company/copy-from-real", T.owner)).status).toBe(400);
  });

  it("brings the real services and packages, the chemicals they use and every other active product and mix, without costs", async () => {
    // New in the real company: a chemical service with a product (and its cost), a product and a mix on no service, and an inactive product.
    const [pre] = await db.insert(products).values({ companyId: realId, name: "Real Pre-M", useUnit: "oz", productType: "herbicide" }).returning();
    const [preRate] = await db.insert(productRates).values({ productId: pre.id, name: "Label", amountPer1000: 0.5 }).returning();
    await db.insert(productCosts).values({ productId: pre.id, costPerPurchaseUnitCents: 12000, effectiveFrom: "2026-01-01" });
    const [iron] = await db.insert(products).values({ companyId: realId, name: "Real Only Iron", useUnit: "fl oz" }).returning();
    await db.insert(products).values({ companyId: realId, name: "Retired Product", useUnit: "lb", active: false });
    const [tank] = await db.insert(chemicalMixes).values({ companyId: realId, name: "Real Only Tank" }).returning();
    await db.insert(chemicalMixItems).values({ mixId: tank.id, productId: iron.id, ratePer1000: 1.5 });
    const [r2] = await db.insert(serviceTypes).values({ companyId: realId, name: "Real Round 2", pricing: "flat", priceCents: 6000, chemical: true, sortOrder: 9 }).returning();
    await db.insert(serviceProducts).values({ serviceTypeId: r2.id, productId: pre.id, productRateId: preRate.id });

    const testServices = async () => (await db.select().from(serviceTypes).where(eq(serviceTypes.companyId, testId))).length;
    const before = await testServices();
    const p = await call("GET", "/auth/test-company/copy-from-real", T.testOwner);
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ from: "Copy Co", into: "Copy Co (Test)" });
    expect(p.body.services.add).toEqual(["Real Round 2"]);
    expect(p.body.services.skip).toEqual(expect.arrayContaining(["grub  control", "Round 1 Pre-Emergent", "Aeration"]));
    expect(p.body.products.add).toEqual(expect.arrayContaining(["Real Pre-M", "Real Only Iron"]));
    expect(p.body.products.add).not.toContain("Retired Product");
    expect(p.body.mixes.add).toEqual(["Real Only Tank"]);
    expect(await testServices()).toBe(before);

    const done = await call("POST", "/auth/test-company/copy-from-real", T.testOwner);
    expect(done.status).toBe(200);
    expect(done.body).toEqual(p.body);
    const [copied] = await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, testId), eq(serviceTypes.name, "Real Round 2")));
    const links = await db.select({ name: products.name, companyId: products.companyId, productId: products.id }).from(serviceProducts).innerJoin(products, eq(products.id, serviceProducts.productId)).where(eq(serviceProducts.serviceTypeId, copied.id));
    expect(links).toEqual([expect.objectContaining({ name: "Real Pre-M", companyId: testId })]);
    // Costs stay in the real company.
    expect(await db.select().from(productCosts).where(eq(productCosts.productId, links[0].productId))).toHaveLength(0);
    const mix = await one(db.select().from(chemicalMixes).where(and(eq(chemicalMixes.companyId, testId), eq(chemicalMixes.name, "Real Only Tank"))));
    const items = await db.select({ name: products.name, companyId: products.companyId }).from(chemicalMixItems).innerJoin(products, eq(products.id, chemicalMixItems.productId)).where(eq(chemicalMixItems.mixId, mix.id));
    expect(items).toEqual([{ name: "Real Only Iron", companyId: testId }]);
    // The real company is untouched.
    expect(await db.select().from(serviceTypes).where(and(eq(serviceTypes.companyId, realId), eq(serviceTypes.name, "Real Round 2")))).toHaveLength(1);

    // Again: nothing new to bring.
    const again = await call("POST", "/auth/test-company/copy-from-real", T.testAdmin);
    expect(again.body.services.add).toEqual([]);
    expect(again.body.products.add).toEqual([]);
    expect(again.body.mixes.add).toEqual([]);
  });
});
