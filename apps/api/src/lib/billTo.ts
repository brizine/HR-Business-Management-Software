import { eq } from "drizzle-orm";
import { billToEmail } from "@crewdesk/shared";
import { db } from "../db";
import { properties } from "../db/schema";

/**
 * Where an invoice (or a receipt or notice about one) is emailed: its property's bill to email, else the
 * customer's bill to email, else their email. Null: nowhere to email it.
 */
export async function billToEmailFor(cust: { email: string | null; billingEmail: string | null }, propertyId: string | null | undefined): Promise<string | null> {
  const [p] = propertyId ? await db.select({ billingEmail: properties.billingEmail }).from(properties).where(eq(properties.id, propertyId)) : [];
  return billToEmail(cust, p);
}
