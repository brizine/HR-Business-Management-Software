import { and, eq, inArray, or } from "drizzle-orm";
import { DEFAULT_ESTIMATE_LAYOUT, cleanEstimateLayout, fillLayoutText, prepaySavingsText, type EstimateLayout } from "@crewdesk/shared";
import { db } from "../db";
import { companies, customers, estimateLayouts } from "../db/schema";
import { HttpError } from "./errors";

/**
 * Estimate layouts (see packages/shared/src/estimateLayout.ts): which one an estimate uses, and its words filled in
 * for the customer.
 */
type Picks = { companyId: string; layoutId?: string | null; textLayoutId?: string | null };

/** Layouts picked on a form must be the company's. */
export async function checkLayouts(companyId: string, ...ids: (string | null | undefined)[]) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return;
  const found = await db.select({ id: estimateLayouts.id }).from(estimateLayouts).where(and(eq(estimateLayouts.companyId, companyId), inArray(estimateLayouts.id, want)));
  if (found.length !== want.length) throw new HttpError(400, "That estimate layout doesn't exist");
}

/**
 * The layout for an estimate opened from an email (and its PDF), or from a text: its own, else the company's
 * default for that; a text falls back to the email one. Crewdesk's standard layout when there's none.
 */
export async function layoutFor(e: Picks, via: "email" | "text"): Promise<EstimateLayout> {
  const ids = [e.layoutId, e.textLayoutId].filter((x): x is string => !!x);
  const rows = await db.select().from(estimateLayouts)
    .where(and(eq(estimateLayouts.companyId, e.companyId), or(eq(estimateLayouts.isDefault, true), eq(estimateLayouts.isTextDefault, true), ...(ids.length ? [inArray(estimateLayouts.id, ids)] : []))));
  const own = (id?: string | null) => (id ? rows.find((r) => r.id === id) : undefined);
  const emailOne = own(e.layoutId) ?? rows.find((r) => r.isDefault);
  const pick = via === "text" ? own(e.textLayoutId) ?? rows.find((r) => r.isTextDefault) ?? emailOne : emailOne;
  return pick ? cleanEstimateLayout(pick.layout) : DEFAULT_ESTIMATE_LAYOUT;
}

const longDate = (d: string | null | undefined) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");

/** The layout with its words filled in for this estimate's customer (text blocks, the offer line, the add-ons line). */
export async function filledLayout(layout: EstimateLayout, e: { companyId: string; customerId: string; validUntil: string | null; prepayDiscountKind: string | null; prepayDiscountValue: number | null }) {
  const [c] = await db.select({ firstName: customers.firstName, lastName: customers.lastName, company: customers.companyName }).from(customers).where(eq(customers.id, e.customerId));
  const [co] = await db.select({ name: companies.name, phone: companies.phone }).from(companies).where(eq(companies.id, e.companyId));
  const values = {
    CUSTOMER_FIRST_NAME: c?.firstName || c?.company || "", CUSTOMER_NAME: [c?.firstName, c?.lastName].filter(Boolean).join(" ") || c?.company || "",
    COMPANY_NAME: co?.name ?? "", COMPANY_PHONE: co?.phone ?? "", ESTIMATE_VALID_UNTIL: longDate(e.validUntil), PREPAY_SAVINGS: prepaySavingsText(e.prepayDiscountKind, e.prepayDiscountValue),
  };
  return { ...layout, sections: layout.sections.map((s) => ({ ...s, heading: fillLayoutText(s.heading, values), body: fillLayoutText(s.body, values) })) };
}
