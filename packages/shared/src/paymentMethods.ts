/** Cards and bank accounts customers save with Stripe for later payments (and autopay). */
export type SavedMethodView = {
  type: "card" | "ach" | string; brand?: string | null; last4?: string | null; expMonth?: number | null; expYear?: number | null;
  bankName?: string | null; accountType?: string | null;
};

const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "Amex", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay" };

/** "Visa ·· 4242" or "Arvest Bank checking ·· 6789". */
export function paymentMethodLabel(m: SavedMethodView): string {
  if (m.type === "ach") return `${m.bankName ?? "Bank"} ${m.accountType ?? "account"} ·· ${m.last4 ?? "????"}`;
  const brand = m.brand ? BRANDS[m.brand] ?? m.brand[0].toUpperCase() + m.brand.slice(1) : "Card";
  return `${brand} ·· ${m.last4 ?? "????"}`;
}

/** "04/28" for a card's expiry; empty for bank accounts. */
export const cardExpiry = (m: SavedMethodView) => (m.type === "card" && m.expMonth && m.expYear ? `${String(m.expMonth).padStart(2, "0")}/${String(m.expYear).slice(-2)}` : "");

/** A card past its expiry month (on the given YYYY-MM-DD day) can't be charged. */
export function cardExpired(m: SavedMethodView, today: string): boolean {
  if (m.type !== "card" || !m.expMonth || !m.expYear) return false;
  const [y, mo] = today.split("-").map(Number);
  return m.expYear < y || (m.expYear === y && m.expMonth < mo);
}

/* ── Card on file ── */

/** A saved card or bank account, as far as "is there one on file?" needs it. */
export type OnFileMethod = SavedMethodView & { id: string; lastFailedAt?: Date | string | null };
/** One that still counts: a card that hasn't run out, and whose last charge didn't fail (either: a bank account's). */
export const methodCounts = (m: OnFileMethod, today: string) => !cardExpired(m, today) && !m.lastFailedAt;
/** Why a property has nothing on file that counts, for the screens. */
export type NoCardReason = "none" | "own_expired" | "own_failed" | "own_missing" | "billed_elsewhere" | "expired" | "failed";
export const NO_CARD_REASONS: Record<NoCardReason, string> = {
  none: "No card or bank account is on file",
  own_expired: "The card this property pays with has run out",
  own_failed: "The last charge to the card or bank account this property pays with failed",
  own_missing: "The card this property pays with is no longer on file",
  billed_elsewhere: "Its invoices go to its own bill to email, and it has no card or bank account of its own",
  expired: "The card on file has run out",
  failed: "The last charge to the card or bank account on file failed",
};
/**
 * Card on file, property by property. A property that pays with its own card or bank account needs that one to
 * still count. A property whose invoices go to someone else (its own bill to email) needs one of its own: the
 * customer's doesn't cover it. Any other property is covered by any of the customer's that still counts.
 * Returns null when it's covered, else why not.
 */
export function noCardReason(methods: OnFileMethod[], property: { paymentMethodId?: string | null; billingEmail?: string | null } | null | undefined, today: string): NoCardReason | null {
  const why = (m: OnFileMethod) => (cardExpired(m, today) ? "expired" : m.lastFailedAt ? "failed" : null);
  if (property?.paymentMethodId) {
    const own = methods.find((m) => m.id === property.paymentMethodId);
    if (!own) return "own_missing";
    const w = why(own);
    return w ? (`own_${w}` as NoCardReason) : null;
  }
  if (property?.billingEmail?.trim()) return "billed_elsewhere";
  if (methods.some((m) => methodCounts(m, today))) return null;
  if (!methods.length) return "none";
  return methods.some((m) => cardExpired(m, today)) && !methods.some((m) => !cardExpired(m, today)) ? "expired" : "failed";
}

/** For the Customers list filter "Payment method on file". */
export const PAYMENT_ON_FILE_OPTIONS = [["card", "Card"], ["ach", "Bank account"], ["none", "None"]] as const;
