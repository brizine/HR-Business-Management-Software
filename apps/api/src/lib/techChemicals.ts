import { and, asc, eq, inArray } from "drizzle-orm";
import { TREATED_AREA_LABELS, asTreatedArea, type TreatedArea, DEFAULT_APPLICATION_METHODS, costOn, costPerUseUnitCents, familyOf, lineSqFt, type ChemicalCompletion } from "@crewdesk/shared";
import { db } from "../db";
import { currentLabels } from "./productLabels";
import { applicationMethods, chemicalMixItems, chemicalMixes, productCosts, productRates, products, properties, serviceTypes, visitLines, visitProducts, visits } from "../db/schema";
import { HttpError } from "./errors";
import { companyToday, serviceProductLines } from "./productCosts";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Run = typeof db | Tx;

/**
 * The company's application methods (Chemical Tracking), adding the starting list the first time.
 * Not the Spray Mix Calculator: techs change rates there, so records never read from it.
 */
export async function methodsFor(companyId: string, run: Run = db, opts: { all?: boolean } = {}) {
  let rows = await run.select().from(applicationMethods).where(eq(applicationMethods.companyId, companyId)).orderBy(asc(applicationMethods.sortOrder), asc(applicationMethods.name));
  if (!rows.length) {
    rows = await run.insert(applicationMethods)
      .values(DEFAULT_APPLICATION_METHODS.map((m, i) => ({ companyId, name: m.name, galPer1000: m.galPer1000, sortOrder: i })))
      .onConflictDoNothing().returning();
    rows.sort((a, b) => a.sortOrder - b.sortOrder);
  }
  return opts.all ? rows : rows.filter((m) => m.active);
}
type Method = Awaited<ReturnType<typeof methodsFor>>[number];


/**
 * Whether a product is sprayed or spread dry: a rate set on a spray method makes it sprayed, one on a dry method
 * spread; a product whose rates are for any method goes by its unit (liquids are sprayed, the rest spread). The
 * tech sees that kind's methods first (the spray volumes for a sprayed product), the others under Other.
 */
export function appliedAs(useUnit: string, rates: { applicationMethodId?: string | null; carrierGalPer1000: number | null }[], methods: { id: string; galPer1000: number | null }[]): "spray" | "dry" {
  const kinds = rates.map((r) => {
    const m = r.applicationMethodId ? methods.find((x) => x.id === r.applicationMethodId) : null;
    if (m) return m.galPer1000 == null ? "dry" : "spray";
    return r.carrierGalPer1000 != null ? "spray" : null;
  });
  if (kinds.includes("spray")) return "spray";
  if (kinds.includes("dry")) return "dry";
  return familyOf(useUnit) === "volume" ? "spray" : "dry";
}

/**
 * The method a rate is usually applied with: its own method, else one with the same spray volume, else the first
 * of the product's kind (a rate for any method on a sprayed product: the first spray method).
 */
function defaultMethod(methods: Method[], rate: { applicationMethodId?: string | null; carrierGalPer1000: number | null } | null, kind: "spray" | "dry" = "dry") {
  const own = rate?.applicationMethodId ? methods.find((m) => m.id === rate.applicationMethodId) : null;
  if (own) return own;
  const carrier = rate?.carrierGalPer1000 ?? null;
  if (carrier) return methods.find((m) => m.galPer1000 != null && Math.abs(m.galPer1000 - carrier) < 0.01) ?? methods.find((m) => m.galPer1000 != null) ?? methods[0] ?? null;
  const wet = kind === "spray";
  return methods.find((m) => (m.galPer1000 != null) === wet) ?? methods[0] ?? null;
}

/**
 * The area treated on a work order: what its chemical lines cover (the largest, when they differ:
 * a whole-lawn round plus a back-yard-only add-on is still the whole lawn). With no chemical line
 * it's the whole lawn, as before.
 */
function coveredSqFt(lines: { serviceTypeId: string | null; chemical: boolean | null; area: number | null }[], byService: Map<string, { applies: boolean }[]>, whole: number | null) {
  const sizes = lines.filter((l) => appliesChemicals(l, byService)).map((l) => l.area).filter((a): a is number => a != null && a > 0);
  return sizes.length ? Math.max(...sizes) : whole;
}
/** A line that's a chemical service, or whose service applies products. */
const appliesChemicals = (l: { serviceTypeId: string | null; chemical: boolean | null }, byService: Map<string, { applies: boolean }[]>) =>
  !!l.chemical || (!!l.serviceTypeId && (byService.get(l.serviceTypeId) ?? []).some((p) => p.applies));

type AreaLine = { serviceTypeId: string | null; chemical: boolean | null; area: number | null; treatedArea: string | null; site?: string | null; serviceArea?: string | null };
/**
 * The treated areas a work order's chemicals go on (Lawn, Trees & Shrubs, Bare Ground), in its lines' order: each
 * with the size its lines cover (the lawn's size when it's the lawn and nothing else says) and its site. A service's
 * own site wording is used only on a line treating what the service usually does. With no chemical lines, the first line's area.
 */
export function chemicalAreas(lines: AreaLine[], byService: Map<string, { applies: boolean }[]>, lawnSqFt: number | null) {
  const chem = lines.filter((l) => appliesChemicals(l, byService));
  const keys = [...new Set((chem.length ? chem : lines.slice(0, 1)).map((l) => asTreatedArea(l.treatedArea)))];
  if (!keys.length) keys.push("lawn");
  return keys.map((k) => {
    const mine = lines.filter((l) => asTreatedArea(l.treatedArea) === k);
    const own = mine.find((l) => l.site && asTreatedArea(l.serviceArea) === k)?.site ?? null;
    return { treatedArea: k, label: TREATED_AREA_LABELS[k], areaSqFt: coveredSqFt(mine, byService, k === "lawn" ? lawnSqFt : null), site: own };
  });
}

/**
 * What the tech sees when completing a chemical work order: the service's products prefilled
 * (how they're usually applied and the amount for this lawn), the company's application methods,
 * and every active product to add, with its rate for each method. No costs: crews don't see them.
 */
export async function chemicalOptions(visitId: string, companyId: string) {
  const [v] = await db.select({ date: visits.date, propertyId: visits.propertyId }).from(visits).where(eq(visits.id, visitId));
  const day = v?.date ?? (await companyToday(companyId));
  const [prop] = v?.propertyId ? await db.select({ lawnSqFt: properties.lawnSqFt, frontSqFt: properties.frontSqFt, backSqFt: properties.backSqFt, otherSqFt: properties.otherSqFt, custom: properties.custom }).from(properties).where(eq(properties.id, v.propertyId)) : [];
  // Each line's own area: the whole lawn, or the front, back or typed size set on it.
  const lines = (await db.select({ serviceTypeId: visitLines.serviceTypeId, serviceName: serviceTypes.name, chemical: serviceTypes.chemical, site: serviceTypes.applicationSite, serviceArea: serviceTypes.treatedArea, lawnArea: visitLines.lawnArea, lawnAreaSqFt: visitLines.lawnAreaSqFt, treatedArea: visitLines.treatedArea })
    .from(visitLines).leftJoin(serviceTypes, eq(serviceTypes.id, visitLines.serviceTypeId)).where(eq(visitLines.visitId, visitId)).orderBy(asc(visitLines.sortOrder)))
    .map((l) => ({ ...l, area: lineSqFt(l, prop) }));
  const serviceIds = [...new Set(lines.map((l) => l.serviceTypeId).filter((x): x is string => !!x))];
  const byService = await serviceProductLines(serviceIds, day);
  const methods = await methodsFor(companyId);
  const catalog = await db.select({ id: products.id, name: products.name, unit: products.useUnit, productType: products.productType, labelMaxPer1000: products.labelMaxPer1000 })
    .from(products).where(and(eq(products.companyId, companyId), eq(products.active, true))).orderBy(asc(products.name));
  const rates = catalog.length ? await db.select().from(productRates).where(inArray(productRates.productId, catalog.map((c) => c.id))).orderBy(asc(productRates.sortOrder)) : [];
  // Each product's current label, so the tech can open it from the step.
  const labels = await currentLabels(companyId, catalog.map((c) => c.id));

  const productInfo = catalog.map((c) => {
    const own = rates.filter((r) => r.productId === c.id);
    const applied = appliedAs(c.unit, own, methods);
    return {
      ...c,
      // Sprayed or spread: the tech sees that kind's methods first. The label max warns before an over-rate is saved.
      applied,
      ratePer1000: own[0]?.amountPer1000 ?? null,
      defaultMethodId: defaultMethod(methods, own[0] ?? null, applied)?.id ?? null,
      // Only a method the product has its own rate for changes the rate (a stronger backpack rate); the others keep it.
      byMethod: Object.fromEntries(methods.map((m) => [m.id, own.find((r) => r.applicationMethodId === m.id)?.amountPer1000 ?? null])),
      labelId: labels.get(c.id)?.id ?? null,
    };
  });
  const items = lines.flatMap((l) => (l.serviceTypeId ? byService.get(l.serviceTypeId) ?? [] : []).filter((p) => p.applies).map((p) => {
    const area = l.area;
    // A mix on the service: the mix's rate and method, grouped under the mix's name.
    if (p.mixId) {
      const method = methods.find((m) => m.id === p.applicationMethodId) ?? defaultMethod(methods, { carrierGalPer1000: p.carrierGalPer1000 });
      return {
        productId: p.productId, productName: p.productName, unit: p.unit, fromService: true, used: true, mixName: p.mixName,
        methodId: method?.id ?? null, ratePer1000: p.amountPer1000, amount: area ? (p.amountPer1000 * area) / 1000 : null, treatedArea: asTreatedArea(l.treatedArea),
      };
    }
    const rate = rates.find((r) => r.id === p.productRateId) ?? null;
    const method = defaultMethod(methods, rate ?? { carrierGalPer1000: p.carrierGalPer1000 }, productInfo.find((x) => x.id === p.productId)?.applied);
    // The service's chosen rate, unless it's for another method and the product has one for this method.
    const forMethod = method ? rates.find((r) => r.productId === p.productId && r.applicationMethodId === method.id) : null;
    // A rate for any method is the service's rate whatever the method.
    const ratePer1000 = !rate?.applicationMethodId || rate.applicationMethodId === method?.id ? p.amountPer1000 : forMethod?.amountPer1000 ?? p.amountPer1000;
    return {
      productId: p.productId, productName: p.productName, unit: p.unit, fromService: true, used: true, mixName: null as string | null,
      methodId: method?.id ?? null, ratePer1000, amount: area ? (ratePer1000 * area) / 1000 : null, treatedArea: asTreatedArea(l.treatedArea),
    };
  }));
  // Mixes: add every product in one tap, each at the mix's rate, applied the mix's way.
  const mixes = await db.select().from(chemicalMixes).where(and(eq(chemicalMixes.companyId, companyId), eq(chemicalMixes.active, true))).orderBy(asc(chemicalMixes.sortOrder), asc(chemicalMixes.name));
  const mixItems = mixes.length ? await db.select().from(chemicalMixItems).where(inArray(chemicalMixItems.mixId, mixes.map((m) => m.id))).orderBy(asc(chemicalMixItems.sortOrder)) : [];
  const mixList = mixes.map((m) => ({
    id: m.id, name: m.name, notes: m.notes,
    methodId: methods.some((x) => x.id === m.applicationMethodId) ? m.applicationMethodId : null,
    items: mixItems.filter((i) => i.mixId === m.id && catalog.some((c) => c.id === i.productId)).map((i) => ({ productId: i.productId, ratePer1000: i.ratePer1000 })),
  })).filter((m) => m.items.length);
  // Each treated area makes its own record: its size and site (the first is also given alone, for older phone apps).
  const areas = chemicalAreas(lines, byService, prop?.lawnSqFt ?? null);
  // The work order's services and how many products and mixes each brings today, so the tech is told plainly when a
  // service has nothing attached in the Price List (a mix counts once).
  const services = serviceIds.map((id) => ({
    name: lines.find((l) => l.serviceTypeId === id)?.serviceName ?? "Service",
    attached: new Set((byService.get(id) ?? []).filter((p) => p.applies).map((p) => (p.mixId ? `mix:${p.mixId}` : `product:${p.productId}`))).size,
  }));
  return {
    services,
    mixes: mixList,
    chemical: lines.some((l) => l.chemical) || items.length > 0,
    areas,
    areaSqFt: areas[0].areaSqFt,
    site: areas[0].site,
    methods: methods.map((m) => ({ id: m.id, name: m.name, galPer1000: m.galPer1000 })),
    items,
    products: productInfo,
  };
}

/**
 * Saves what the tech says was applied (replacing anything saved before): each used product, the
 * application method (its name and spray volume saved with the row), the rate and amount they
 * confirmed, at the cost in force on the work order's day.
 */
export async function snapshotFromTech(tx: Tx, visitId: string, companyId: string, c: ChemicalCompletion) {
  const [v] = await tx.select({ date: visits.date, propertyId: visits.propertyId }).from(visits).where(eq(visits.id, visitId));
  await tx.delete(visitProducts).where(eq(visitProducts.visitId, visitId));
  if (!v) return 0;
  const day = v.date ?? (await companyToday(companyId));
  const used = c.items.filter((i) => i.used);
  if (!used.length) return 0;
  const [prop] = v.propertyId ? await tx.select({ lawnSqFt: properties.lawnSqFt, frontSqFt: properties.frontSqFt, backSqFt: properties.backSqFt, otherSqFt: properties.otherSqFt, custom: properties.custom }).from(properties).where(eq(properties.id, v.propertyId)) : [];
  const ids = [...new Set(used.map((i) => i.productId))];
  const ps = await tx.select().from(products).where(and(inArray(products.id, ids), eq(products.companyId, companyId)));
  if (ps.length !== ids.length) throw new HttpError(400, "One of the products isn't in your product list");
  const methods = await methodsFor(companyId, tx, { all: true });
  const costs = await tx.select().from(productCosts).where(inArray(productCosts.productId, ids));
  const lines = (await tx.select({ serviceTypeId: visitLines.serviceTypeId, chemical: serviceTypes.chemical, lawnArea: visitLines.lawnArea, lawnAreaSqFt: visitLines.lawnAreaSqFt, treatedArea: visitLines.treatedArea })
    .from(visitLines).leftJoin(serviceTypes, eq(serviceTypes.id, visitLines.serviceTypeId)).where(eq(visitLines.visitId, visitId)).orderBy(asc(visitLines.sortOrder)))
    .map((l) => ({ ...l, area: lineSqFt(l, prop) }));
  const byService = await serviceProductLines([...new Set(lines.map((l) => l.serviceTypeId).filter((x): x is string => !!x))], day, tx);
  // Each treated area's size: what the tech confirmed for it (one area alone: the single size older apps send), else what its lines cover.
  const areas = chemicalAreas(lines, byService, prop?.lawnSqFt ?? null);
  const sizeOf = (k: TreatedArea) => c.areas?.find((a) => a.treatedArea === k)?.areaSqFt
    ?? (k === areas[0].treatedArea && !c.areas?.length ? c.areaSqFt : null)
    ?? areas.find((a) => a.treatedArea === k)?.areaSqFt ?? 0;
  const links = [...byService.values()].flat().filter((l) => l.applies);
  // A product the tech didn't say: the area of the line whose service applies it, else the first area.
  const areaOf = (productId: string, said?: TreatedArea) => {
    if (said) return said;
    const line = lines.find((l) => l.serviceTypeId && (byService.get(l.serviceTypeId) ?? []).some((p) => p.applies && p.productId === productId));
    return line ? asTreatedArea(line.treatedArea) : areas[0].treatedArea;
  };

  const rows = used.map((i, n) => {
    const p = ps.find((x) => x.id === i.productId)!;
    const method = methods.find((m) => m.id === i.methodId);
    if (!method) throw new HttpError(400, "Pick one of your application methods");
    const link = links.find((l) => l.productId === p.id);
    const cost = costOn(costs.filter((x) => x.productId === p.id), day);
    const perUse = costPerUseUnitCents(cost?.costPerPurchaseUnitCents, p.purchaseUnitSize);
    const where = areaOf(p.id, i.treatedArea);
    return {
      companyId, visitId, serviceTypeId: link?.serviceTypeId ?? null, productId: p.id, productRateId: link?.productRateId ?? null, productCostId: cost?.id ?? null,
      productName: p.name, epaRegNo: p.epaRegNo, rateName: link?.rateName ?? null, amountPer1000: i.ratePer1000, areaSqFt: sizeOf(where), treatedArea: where, amount: i.amount, unit: p.useUnit,
      costPerUseUnitCents: perUse, costCents: perUse == null ? null : Math.round(i.amount * perUse), costDate: day,
      applicationMethodId: method.id, methodName: method.name, carrierGalPer1000: method.galPer1000, mixName: i.mixName ?? null, sortOrder: n,
    };
  });
  await tx.insert(visitProducts).values(rows);
  return rows.length;
}
