import { formatTaxRate } from "@crewdesk/shared";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";

/**
 * A field left blank uses something else: the customer's email, the company's usual terms or tax rate, the customer's
 * setting on a property. Crewdesk shows the value in use, with where it comes from beside it, so nobody has to go and
 * look it up. The field itself stays blank, so it keeps following that value when it changes.
 */
export type UsualBilling = { termsDays: number; taxEnabled: boolean; taxName?: string; defaultTaxRate: number };

/** The company's usual terms and sales tax (Settings → Company Defaults → Billing), for those who can read them. */
export function useUsualBilling() {
  const { can } = useAuth();
  return useApi<UsualBilling>(can("manager", "customers") ? "/invoices/settings" : null).data;
}

/** Days to pay in words: "Due on receipt", "30 days". */
export const termsWords = (days: number) => (days === 0 ? "Due on receipt" : `${days} day${days === 1 ? "" : "s"}`);

/** The company's rate as it applies, and where it comes from: "8.25%" (your usual rate), or none while sales tax is off. */
export const usualTax = (b: UsualBilling) => (b.taxEnabled ? { value: formatTaxRate(b.defaultTaxRate), from: "your usual rate" } : { value: "No sales tax", from: "turned off" });
/** The same as one line, for a box's placeholder: "8.25% (your usual rate)". */
export const usualTaxWords = (b: UsualBilling) => { const t = usualTax(b); return `${t.value} (${t.from})`; };

/** A value in use that comes from somewhere else: the value, then where it comes from, in grey. */
export function Inherited({ value, from, below = false }: { value: React.ReactNode; from: string; /** The note on its own line under the value (an email, say, that shouldn't be pushed into wrapping). */ below?: boolean }) {
  return <span data-inherited={below ? "below" : ""}>{value}{below ? "" : " "}<span className="muted">({from})</span></span>;
}
