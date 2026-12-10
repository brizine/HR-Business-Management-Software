import { formatMoney } from "./money";

/**
 * How a work order's billing reads on its row in a customer's or property's Work Orders box: done ones say which invoice
 * billed them and where it stands ("Invoice 1042 · Paid", "Invoice 1042 · $45.00 owed"), or that they aren't invoiced
 * yet; ones coming up say when a prepayment or a level billing agreement already covers them.
 */
export interface BillingRowVisit {
  status: string;
  /** "invoice", "level" or "none" (don't invoice). */
  billing: string;
  /** Whether it bills itself (null: everything on it is covered by its level billing agreement). */
  invoiced?: boolean | null;
  invoice?: { id: string; number: number | null; status: string; balanceCents?: number | null; prepaid?: boolean } | null;
  levelAgreement?: { label: string } | null;
  propertyId?: string | null;
  lines?: { serviceTypeId?: string | null }[];
}

export interface BillingLabel {
  text: string;
  tone: "ok" | "warn" | "bad" | "";
  /** The invoice it links to. */
  invoiceId?: string;
}

/** A done (or skipped) work order's billing, for its History row. Null: nothing to say (skipped, or not done). */
export function workOrderBilling(v: BillingRowVisit): BillingLabel | null {
  if (v.status !== "completed") return null;
  if (v.billing === "none") return { text: "Not billed", tone: "" };
  const inv = v.invoice && v.invoice.status !== "void" ? v.invoice : null;
  if (inv) {
    const name = inv.number != null ? `Invoice ${inv.number}` : "Draft invoice";
    if (inv.status === "draft") return { text: `${name} · not sent yet`, tone: "warn", invoiceId: inv.id };
    if (inv.status === "paid") return { text: `${name} · ${inv.prepaid ? "Prepaid" : "Paid"}`, tone: "ok", invoiceId: inv.id };
    const owed = inv.balanceCents ?? null;
    return { text: owed != null ? `${name} · ${formatMoney(owed)} owed` : name, tone: owed ? "bad" : "", invoiceId: inv.id };
  }
  // Everything on it is billed by its level billing agreement's monthly invoices.
  if (v.billing === "level" && v.invoiced === null) return { text: v.levelAgreement ? `Level billing ${v.levelAgreement.label}` : "Level billing", tone: "ok" };
  return { text: "Not invoiced yet", tone: "warn" };
}

/** An open prepayment as the customer's prepayments list gives it. */
export interface PrepaymentForRow {
  number: number;
  status: string;
  cashLeftCents: number;
  propertyId?: string | null;
  propertyIds?: string[] | null;
  serviceTypeIds?: string[] | null;
}

/**
 * The prepayment that will pay for a work order still to come: one with money left, for its property (or any), and for
 * a service on it (or any service). Null when none does.
 */
export function prepaymentFor(v: Pick<BillingRowVisit, "propertyId" | "lines" | "billing">, prepayments: PrepaymentForRow[]): PrepaymentForRow | null {
  if (v.billing === "none") return null;
  const services = new Set((v.lines ?? []).map((l) => l.serviceTypeId).filter((x): x is string => !!x));
  return prepayments.find((p) => {
    if (p.status !== "open" || p.cashLeftCents <= 0) return false;
    const props = p.propertyIds?.length ? p.propertyIds : p.propertyId ? [p.propertyId] : [];
    if (props.length && (!v.propertyId || !props.includes(v.propertyId))) return false;
    return !p.serviceTypeIds?.length || p.serviceTypeIds.some((s) => services.has(s));
  }) ?? null;
}

/** A badge for a work order still to come: covered by a prepayment, or billed by a level billing agreement. */
export function upcomingBilling(v: BillingRowVisit, prepayments: PrepaymentForRow[]): BillingLabel | null {
  if (v.billing === "level") return { text: v.levelAgreement ? `Level billing ${v.levelAgreement.label}` : "Level billing", tone: "ok" };
  const p = prepaymentFor(v, prepayments);
  return p ? { text: `Prepaid (PP-${p.number})`, tone: "ok" } : null;
}
