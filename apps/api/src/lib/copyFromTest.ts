import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  applicationMethods, chemicalMixItems, chemicalMixes, packageLines, packages, productCosts, productLabels, productRates, products, serviceMixes,
  serviceProducts, serviceTypes,
} from "../db/schema";
import { methodsFor } from "./techChemicals";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A name as it's compared: no case, no spaces at the ends, single spaces between words (as the price list does). */
const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
const byName = <T extends { name: string }>(rows: T[]) => new Map(rows.map((r) => [nameKey(r.name), r]));

/** What copying the test company's price list adds to the real company, and what it leaves alone. */
export interface PriceListCopy {
  services: { add: string[]; skip: string[] };
  packages: { add: string[]; skip: string[] };
  /** Products the copied services and mixes use: new ones, ones the real company already has (by name), and rates added to those. */
  products: { add: string[]; reuse: string[]; addRates: string[] };
  mixes: { add: string[]; reuse: string[] };
  methods: { add: string[] };
  /** Product labels (PDFs and photos) that come with the new products. */
  labels: number;
}

class Preview extends Error {}

/** How a copy runs. */
export interface CopyOptions {
  /** false: work it all out and undo it, so the preview is exactly what the copy will do. */
  apply: boolean;
  /** Every active product and mix comes too, not just the ones the copied services use (into the test company, for the app's menus). */
  everyChemical?: boolean;
  /** Product costs come with new products (true unless said). Off into the test company, where everyone is an admin. */
  costs?: boolean;
}

/**
 * Copies one company's services and packages into another, with the products, mixes and application
 * methods the copied services use: the test company's into the real one (its first use), or the real
 * company's into the test company. Anything the company copied into already has by the same name is
 * left as it is and used instead (a package round on a skipped service points at the service of that
 * name there). The names below say "test" for where it's copied from and "real" for where it goes.
 */
export async function copyPriceList(testId: string, realId: string, byId: string, opts: CopyOptions): Promise<PriceListCopy> {
  let out: PriceListCopy | null = null;
  try {
    await db.transaction(async (tx) => {
      out = await copyIn(tx, testId, realId, byId, opts);
      if (!opts.apply) throw new Preview();
    });
  } catch (e) {
    if (!(e instanceof Preview)) throw e;
  }
  return out!;
}

async function copyIn(tx: Tx, testId: string, realId: string, byId: string, opts: CopyOptions): Promise<PriceListCopy> {
  // The same lock the price list takes, so a service saved at the same moment can't end up twice.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`service-names:${realId}`}))`);
  const out: PriceListCopy = { services: { add: [], skip: [] }, packages: { add: [], skip: [] }, products: { add: [], reuse: [], addRates: [] }, mixes: { add: [], reuse: [] }, methods: { add: [] }, labels: 0 };

  /* Services: which come over, and what each test service is in the real company. */
  const testServices = await tx.select().from(serviceTypes).where(eq(serviceTypes.companyId, testId)).orderBy(asc(serviceTypes.sortOrder), asc(serviceTypes.name));
  const realServices = byName(await tx.select().from(serviceTypes).where(eq(serviceTypes.companyId, realId)));
  const serviceMap = new Map<string, string>();
  const newServices: typeof testServices = [];
  /** Two test services with the same name (from before names had to differ): the first comes over, and the other means it. */
  const coming = new Map<string, string>(), alias: [string, string][] = [];
  for (const s of testServices) {
    const same = realServices.get(nameKey(s.name));
    if (same) { serviceMap.set(s.id, same.id); out.services.skip.push(s.name); continue; }
    const first = coming.get(nameKey(s.name));
    if (first) { alias.push([s.id, first]); continue; }
    coming.set(nameKey(s.name), s.id);
    newServices.push(s);
  }

  /* The chemicals the copied services apply: their products and mixes, the mixes' products, and the methods all of those use. */
  const newIds = newServices.map((s) => s.id);
  const links = newIds.length ? await tx.select().from(serviceProducts).where(inArray(serviceProducts.serviceTypeId, newIds)).orderBy(asc(serviceProducts.sortOrder)) : [];
  const mixLinks = newIds.length ? await tx.select().from(serviceMixes).where(inArray(serviceMixes.serviceTypeId, newIds)).orderBy(asc(serviceMixes.sortOrder)) : [];
  const linkedMixIds = [...new Set(mixLinks.map((m) => m.mixId))];
  // Into the test company every active mix comes too, so the app's Add a mix has them all.
  const testMixes = (opts.everyChemical || linkedMixIds.length)
    ? (await tx.select().from(chemicalMixes).where(eq(chemicalMixes.companyId, testId)).orderBy(asc(chemicalMixes.sortOrder), asc(chemicalMixes.name)))
      .filter((m) => linkedMixIds.includes(m.id) || (opts.everyChemical && m.active))
    : [];
  const realMixes = byName(await tx.select().from(chemicalMixes).where(eq(chemicalMixes.companyId, realId)));
  const newMixes = testMixes.filter((m) => !realMixes.has(nameKey(m.name)));
  const mixItems = newMixes.length ? await tx.select().from(chemicalMixItems).where(inArray(chemicalMixItems.mixId, newMixes.map((m) => m.id))).orderBy(asc(chemicalMixItems.sortOrder)) : [];
  // Into the test company every active product comes too, so the app's Add a product has them all.
  const everyProduct = opts.everyChemical ? (await tx.select({ id: products.id }).from(products).where(and(eq(products.companyId, testId), eq(products.active, true)))).map((p) => p.id) : [];
  const productIds = [...new Set([...links.map((l) => l.productId), ...mixItems.map((i) => i.productId), ...everyProduct])];
  const testProducts = productIds.length ? await tx.select().from(products).where(and(eq(products.companyId, testId), inArray(products.id, productIds))).orderBy(asc(products.name)) : [];
  const realProducts = byName(await tx.select().from(products).where(eq(products.companyId, realId)));
  const newProducts = testProducts.filter((p) => !realProducts.has(nameKey(p.name)));
  const testRates = testProducts.length ? await tx.select().from(productRates).where(inArray(productRates.productId, testProducts.map((p) => p.id))).orderBy(asc(productRates.sortOrder)) : [];

  /* Application methods: the real company's (its starting list, the first time), plus any the copied chemicals use that it hasn't got. */
  const methodIds = new Set([...testRates.map((r) => r.applicationMethodId), ...newMixes.map((m) => m.applicationMethodId)].filter((x): x is string => !!x));
  const methodMap = new Map<string, string>();
  if (methodIds.size) {
    const testMethods = await tx.select().from(applicationMethods).where(and(eq(applicationMethods.companyId, testId), inArray(applicationMethods.id, [...methodIds]))).orderBy(asc(applicationMethods.sortOrder));
    const have = await methodsFor(realId, tx, { all: true });
    const realMethods = byName(have);
    let order = Math.max(-1, ...have.map((m) => m.sortOrder));
    for (const m of testMethods) {
      const same = realMethods.get(nameKey(m.name));
      if (same) { methodMap.set(m.id, same.id); continue; }
      const [row] = await tx.insert(applicationMethods).values({ companyId: realId, name: m.name, galPer1000: m.galPer1000, active: m.active, sortOrder: ++order, updatedById: byId }).returning({ id: applicationMethods.id });
      methodMap.set(m.id, row.id);
      realMethods.set(nameKey(m.name), { ...m, id: row.id });
      out.methods.add.push(m.name);
    }
  }
  const method = (id: string | null) => (id ? methodMap.get(id) ?? null : null);

  /* Products: new ones with their rates, costs and labels; one the real company has by name is used, with any rate it's missing added. */
  const productMap = new Map<string, string>();
  const rateMap = new Map<string, string>();
  const rateRow = (r: (typeof testRates)[number], productId: string, sortOrder: number) => ({
    productId, name: r.name, amountPer1000: r.amountPer1000, entered: r.entered, method: r.method, carrierGalPer1000: r.carrierGalPer1000, applicationMethodId: method(r.applicationMethodId), sortOrder,
  });
  for (const p of testProducts) {
    const mine = testRates.filter((r) => r.productId === p.id);
    const same = realProducts.get(nameKey(p.name));
    if (same) {
      productMap.set(p.id, same.id);
      out.products.reuse.push(p.name);
      // Only the rates the copied services apply are needed on it.
      const needed = mine.filter((r) => links.some((l) => l.productRateId === r.id));
      if (!needed.length) continue;
      const theirs = await tx.select().from(productRates).where(eq(productRates.productId, same.id));
      const rates = byName(theirs);
      let order = Math.max(-1, ...theirs.map((r) => r.sortOrder));
      for (const r of needed) {
        const hit = rates.get(nameKey(r.name));
        if (hit) { rateMap.set(r.id, hit.id); continue; }
        const [row] = await tx.insert(productRates).values(rateRow(r, same.id, ++order)).returning();
        rateMap.set(r.id, row.id);
        rates.set(nameKey(r.name), row);
        out.products.addRates.push(`${same.name}: ${r.name}`);
      }
      continue;
    }
    const { id: _id, companyId: _c, updatedById: _u, updatedAt: _ua, createdAt: _ca, ...fields } = p;
    const [row] = await tx.insert(products).values({ ...fields, companyId: realId, updatedById: byId }).returning({ id: products.id });
    productMap.set(p.id, row.id);
    realProducts.set(nameKey(p.name), { ...p, id: row.id });
    out.products.add.push(p.name);
    for (const r of mine) {
      const [rate] = await tx.insert(productRates).values(rateRow(r, row.id, r.sortOrder)).returning({ id: productRates.id });
      rateMap.set(r.id, rate.id);
    }
    const costs = opts.costs === false ? [] : await tx.select().from(productCosts).where(eq(productCosts.productId, p.id));
    if (costs.length) await tx.insert(productCosts).values(costs.map(({ id: _i, productId: _p, createdById: _b, createdAt: _t, ...c }) => ({ ...c, productId: row.id, createdById: byId })));
    // Labels share the stored file (files are never deleted, and each is sealed with its own key).
    const labels = await tx.select().from(productLabels).where(eq(productLabels.productId, p.id));
    if (labels.length) {
      await tx.insert(productLabels).values(labels.map(({ id: _i, companyId: _c2, productId: _p, uploadedById: _b, createdAt: _t, ...l }) => ({ ...l, companyId: realId, productId: row.id, uploadedById: byId })));
      out.labels += labels.length;
    }
  }

  /* Mixes: new ones with their products; one the real company has by name is used as it is. */
  const mixMap = new Map<string, string>();
  let mixOrder = Math.max(-1, ...[...realMixes.values()].map((m) => m.sortOrder));
  for (const m of testMixes) {
    const same = realMixes.get(nameKey(m.name));
    if (same) { mixMap.set(m.id, same.id); out.mixes.reuse.push(m.name); continue; }
    const [row] = await tx.insert(chemicalMixes).values({ companyId: realId, name: m.name, applicationMethodId: method(m.applicationMethodId), notes: m.notes, active: m.active, sortOrder: ++mixOrder, updatedById: byId }).returning();
    mixMap.set(m.id, row.id);
    realMixes.set(nameKey(m.name), row);
    out.mixes.add.push(m.name);
    const items = mixItems.filter((i) => i.mixId === m.id);
    if (items.length) await tx.insert(chemicalMixItems).values(items.map((i) => ({ mixId: row.id, productId: productMap.get(i.productId)!, ratePer1000: i.ratePer1000, entered: i.entered, sortOrder: i.sortOrder })));
  }

  /* The services, after the real company's own, each with the chemicals it applies. */
  const [{ n: lastService }] = await tx.select({ n: sql<number>`coalesce(max(${serviceTypes.sortOrder}), -1)::int` }).from(serviceTypes).where(eq(serviceTypes.companyId, realId));
  let serviceOrder = lastService;
  for (const s of newServices) {
    const { id: _id, companyId: _c, sortOrder: _o, createdAt: _t, ...fields } = s;
    const [row] = await tx.insert(serviceTypes).values({ ...fields, companyId: realId, sortOrder: ++serviceOrder }).returning({ id: serviceTypes.id });
    serviceMap.set(s.id, row.id);
    out.services.add.push(s.name);
    const mine = links.filter((l) => l.serviceTypeId === s.id && productMap.has(l.productId) && rateMap.has(l.productRateId));
    if (mine.length) await tx.insert(serviceProducts).values(mine.map((l) => ({ serviceTypeId: row.id, productId: productMap.get(l.productId)!, productRateId: rateMap.get(l.productRateId)!, startDate: l.startDate, endDate: l.endDate, sortOrder: l.sortOrder })));
    const mixes = mixLinks.filter((l) => l.serviceTypeId === s.id && mixMap.has(l.mixId));
    if (mixes.length) await tx.insert(serviceMixes).values(mixes.map((l) => ({ serviceTypeId: row.id, mixId: mixMap.get(l.mixId)!, startDate: l.startDate, endDate: l.endDate, sortOrder: l.sortOrder })));
  }
  for (const [dup, first] of alias) serviceMap.set(dup, serviceMap.get(first)!);

  /* Packages, after the real company's own, with their rounds on the real company's services. */
  const testPackages = await tx.select().from(packages).where(eq(packages.companyId, testId)).orderBy(asc(packages.sortOrder), asc(packages.name));
  const realPackages = byName(await tx.select().from(packages).where(eq(packages.companyId, realId)));
  const packageMap = new Map<string, string>();
  const newPackages: typeof testPackages = [];
  // Packages may share a name, so two in the test company both come over.
  for (const p of testPackages) {
    const same = realPackages.get(nameKey(p.name));
    if (same) { packageMap.set(p.id, same.id); out.packages.skip.push(p.name); continue; }
    newPackages.push(p);
  }
  const rounds = newPackages.length ? await tx.select().from(packageLines).where(inArray(packageLines.packageId, newPackages.map((p) => p.id))).orderBy(asc(packageLines.sortOrder)) : [];
  const [{ n: lastPackage }] = await tx.select({ n: sql<number>`coalesce(max(${packages.sortOrder}), -1)::int` }).from(packages).where(eq(packages.companyId, realId));
  let packageOrder = lastPackage;
  for (const p of newPackages) {
    const [row] = await tx.insert(packages).values({ companyId: realId, name: p.name, description: p.description, renewalDate: p.renewalDate, active: p.active, sortOrder: ++packageOrder }).returning({ id: packages.id });
    packageMap.set(p.id, row.id);
    out.packages.add.push(p.name);
    const mine = rounds.filter((r) => r.packageId === p.id);
    if (mine.length) {
      await tx.insert(packageLines).values(mine.map(({ id: _i, packageId: _p, serviceTypeId, ...r }) => ({ ...r, packageId: row.id, serviceTypeId: serviceTypeId ? serviceMap.get(serviceTypeId) ?? null : null })));
    }
  }
  return out;
}
