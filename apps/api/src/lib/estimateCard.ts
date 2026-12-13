import { eq } from "drizzle-orm";
import { db } from "../db";
import { customers, properties } from "../db/schema";
import { billingSettings } from "./invoices";
import { cardOnFileCheck } from "./paymentMethods";
import { stripeConfig } from "./stripe";

/**
 * Whether a card (or bank account) has to go on file before an estimate's work can be scheduled: the company asks
 * for one (Settings → Company Defaults → Cards & Autopay), neither the customer nor the property is exempt, online
 * payments are set up (that's where the customer adds one), and nothing on file covers the property (its own card,
 * when it pays with one, and one that still works). `onFile`: one does. Pass what's already known to skip looking it up.
 */
export async function estimateCardStep(e: { companyId: string; customerId: string; propertyId: string | null }, o: { requireCard?: boolean; payments?: boolean } = {}) {
  const requireCard = o.requireCard ?? !!(await billingSettings(e.companyId)).requireCardOnFile;
  const payments = o.payments ?? !!(await stripeConfig(e.companyId));
  if (!requireCard || !payments) return { needed: false, onFile: false };
  const [cust] = await db.select({ exempt: customers.cardExemptAt }).from(customers).where(eq(customers.id, e.customerId));
  const [prop] = e.propertyId ? await db.select({ exempt: properties.cardExemptAt }).from(properties).where(eq(properties.id, e.propertyId)) : [];
  if (cust?.exempt || prop?.exempt) return { needed: false, onFile: false };
  const onFile = !(await cardOnFileCheck(e.companyId, [{ customerId: e.customerId, propertyId: e.propertyId }]))(e.customerId, e.propertyId);
  return { needed: !onFile, onFile };
}
