/**
 * What a customer agrees to in so many words: automatic payments, and offers by text. The same wording is
 * shown where they agree and kept with the record of it (date, time, their device), so what was agreed can be
 * shown later if a charge or a text is questioned.
 */

/** "text_copy": someone (a relative who called to pay, say) asked for a copy of one invoice or estimate by text. */
export const CONSENT_KINDS = ["autopay", "text_offers", "text_service", "text_copy"] as const;

/** The words a customer agrees to for texts about their own service (reminders, updates, invoices and estimates). */
export const textServiceWording = (company: string) =>
  `I agree to get text messages from ${company} about my service: reminders, updates, invoices and estimates. Message and data rates may apply. Reply STOP to opt out at any time.`;

/**
 * What goes on the record when Crewdesk ticks "agreed to offers by text" because a lead became a customer.
 * It is the company's rule, not something that customer did in Crewdesk, and the record says so.
 */
export const NEW_CUSTOMER_OFFERS_WORDING = "Ticked when they became a customer, on the company's rule that a customer agrees to texts (offers included) in their estimate request.";
export type ConsentKind = (typeof CONSENT_KINDS)[number];

/** Where an agreement was given or taken back. */
export const CONSENT_SOURCES = ["portal", "estimate", "pay_link", "card_link", "office", "text", "crewdesk", "website"] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];
export const CONSENT_SOURCE_LABELS: Record<ConsentSource, string> = {
  portal: "by the customer, in the portal",
  estimate: "by the customer, on their estimate",
  pay_link: "by the customer, while paying an invoice online",
  card_link: "by the customer, from a link we sent them",
  office: "by the office",
  text: "by the customer, by text",
  crewdesk: "by Crewdesk",
  website: "by the customer, on the website's request form",
};

/** The words a customer agrees to when automatic payments are turned on. */
export const autopayWording = (company: string) =>
  `I authorize ${company} to charge the payment method I have on file automatically for each invoice when it is sent, until I turn automatic payments off.`;

/** The words a customer agrees to for offers by text (not needed for texts about their own service). */
export const textOffersWording = (company: string) =>
  `I agree to receive offers and news by text message from ${company} at my mobile number. Message frequency varies. Message and data rates may apply. Reply STOP to opt out at any time, or HELP for help.`;

export type ConsentView = {
  id: string; kind: ConsentKind; granted: boolean; source: ConsentSource; at: string;
  /** The office person who recorded it, when the office did. */
  byName: string | null; ip: string | null; userAgent: string | null; wording: string | null; method: string | null;
  /** The property it was about, when it was one property's own way of paying. */
  property: string | null;
  /** A text agreement's number, and the contact's name when it was one of their contacts (not the customer). */
  phone?: string | null; contact?: string | null;
};

/** One line for a record: "Agreed by the customer, in the portal". */
export function consentSummary(c: Pick<ConsentView, "kind" | "granted" | "source" | "byName">): string {
  const what = c.kind === "autopay" ? (c.granted ? "Turned on" : "Turned off") : c.granted ? (c.source === "crewdesk" ? "Ticked" : "Agreed") : "Taken back";
  return `${what} ${c.source === "office" && c.byName ? `by ${c.byName} (office)` : CONSENT_SOURCE_LABELS[c.source] ?? c.source}`;
}
