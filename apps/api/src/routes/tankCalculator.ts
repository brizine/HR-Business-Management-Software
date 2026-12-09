import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { chemicalMixItems, chemicalMixes, productRates, products } from "../db/schema";
import { authenticate } from "../lib/auth";
import { hasChemicalAccess } from "../lib/chemicalAccess";
import { currentLabels } from "../lib/productLabels";
import { appliedAs, methodsFor } from "../lib/techChemicals";

/**
 * The Spray Mix Calculator, built on Chemical Tracking: the company's active products (their rates per 1,000 sq ft,
 * as typed per acre or per 1,000), its mixes and its spray methods. A tank's amounts come from the same rates techs
 * record with, so the tank and the record can't come apart. Everyone signed in can use it (nothing is saved; there
 * are no costs here). Rates are changed in Chemical Tracking → Products and Mixes.
 */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/", async (req) => {
    const companyId = req.user.companyId;
    const methods = await methodsFor(companyId);
    const catalog = await db.select({ id: products.id, name: products.name, unit: products.useUnit, labelMaxPer1000: products.labelMaxPer1000, labelMaxEntered: products.labelMaxEntered })
      .from(products).where(and(eq(products.companyId, companyId), eq(products.active, true))).orderBy(asc(products.name));
    const rates = catalog.length ? await db.select().from(productRates).where(inArray(productRates.productId, catalog.map((c) => c.id))).orderBy(asc(productRates.sortOrder)) : [];
    const labels = await currentLabels(companyId, catalog.map((c) => c.id));
    const mixes = await db.select().from(chemicalMixes).where(and(eq(chemicalMixes.companyId, companyId), eq(chemicalMixes.active, true))).orderBy(asc(chemicalMixes.sortOrder), asc(chemicalMixes.name));
    const items = mixes.length ? await db.select().from(chemicalMixItems).where(inArray(chemicalMixItems.mixId, mixes.map((m) => m.id))).orderBy(asc(chemicalMixItems.sortOrder)) : [];
    const byId = new Map(catalog.map((c) => [c.id, c]));
    const sprayed = new Set(methods.filter((m) => m.galPer1000 != null).map((m) => m.id));
    const all = catalog.map((c) => {
      const own = rates.filter((r) => r.productId === c.id);
      return {
        ...c,
        applied: appliedAs(c.unit, own, methods),
        // It can go in a tank unless every rate it has is for a method that isn't sprayed (a spreader). A wettable
        // granule measured in dry ounces with rates for any method (Celsius WG, say) still goes in.
        tank: !own.length || own.some((r) => !r.applicationMethodId || sprayed.has(r.applicationMethodId)),
        labelId: labels.get(c.id)?.id ?? null,
        rates: own.map((r) => ({ id: r.id, name: r.name, ratePer1000: r.amountPer1000, entered: r.entered, methodId: r.applicationMethodId })),
      };
    });
    return {
      methods: methods.map((m) => ({ id: m.id, name: m.name, galPer1000: m.galPer1000 })),
      products: all.filter((p) => p.rates.length),
      /** Products with no rate saved yet: a rate can be typed for the tank. Apart, as older phone apps need a rate. */
      noRates: all.filter((p) => !p.rates.length),
      mixes: mixes.map((m) => ({
        id: m.id, name: m.name, notes: m.notes, methodId: m.applicationMethodId,
        items: items.filter((i) => i.mixId === m.id && byId.has(i.productId)).map((i) => {
          const p = byId.get(i.productId)!;
          return { productId: p.id, productName: p.name, unit: p.unit, ratePer1000: i.ratePer1000, entered: i.entered, labelId: labels.get(p.id)?.id ?? null };
        }),
      })).filter((m) => m.items.length),
      /** The original calculator (its own sheets and per-acre rates): the owner and people ticked on the Permissions page. */
      canOpenOriginal: !!req.user.sprayOriginal,
      /** Rates are changed in Chemical Tracking: admins and the people they add. */
      canChangeRates: await hasChemicalAccess(req),
    };
  });
};

export default routes;
