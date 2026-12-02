import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { productLabels } from "../db/schema";

/**
 * Each product's current label: the newest one uploaded (older ones are kept, since each chemical record links the label
 * in force on its day). `productIds` narrows it to those products.
 */
export async function currentLabels(companyId: string, productIds?: string[]) {
  if (productIds && !productIds.length) return new Map<string, typeof productLabels.$inferSelect>();
  const rows = await db.select().from(productLabels)
    .where(and(eq(productLabels.companyId, companyId), productIds ? inArray(productLabels.productId, productIds) : undefined))
    .orderBy(desc(productLabels.createdAt));
  const byProduct = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!byProduct.has(r.productId)) byProduct.set(r.productId, r);
  return byProduct;
}
