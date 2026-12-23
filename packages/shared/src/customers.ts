import { z } from "zod";
import { PROPERTY_TREAT } from "./lawnArea";
import { optionalTaxRateSchema } from "./tax";
import { normalizePhone } from "./phone";
import { formatMoney } from "./money";

/**
 * Customers and properties (Phase 1 of the customer system). A property is its own record, assigned
 * to customers by role: one bill-to who gets the invoices and pays, plus any residents (tenants) who
 * get reminders. Assignments carry start and end dates, so history survives a sale or a new manager.
 */

export const CUSTOMER_KINDS = ["residential", "commercial", "hoa"] as const;
export type CustomerKind = (typeof CUSTOMER_KINDS)[number];
/**
 * What kind of client the customer is: a person, or a business or HOA named by its company (which then needs a
 * company name, and goes to the books as a business). The property's own type (Residential, Commercial…) is the
 * property's Property Type, not this.
 */
export const CUSTOMER_KIND_LABELS: Record<CustomerKind, string> = { residential: "Person", commercial: "Business", hoa: "HOA" };
/** The property types a company starts with (Settings → Lists & Fields → Drop-down Lists → Property Types). */
export const PROPERTY_TYPES = ["Residential", "Commercial", "HOA"] as const;
/** A new property's type from the kind of customer it's added for (a business's property starts Commercial). */
export const propertyTypeForKind = (kind: string | null | undefined) => (kind === "commercial" ? "Commercial" : kind === "hoa" ? "HOA" : "Residential");

/**
 * Leads haven't bought yet; inactive customers are hidden from everyday lists but never deleted.
 * On screen the status reads "Inactive"; it is stored as "cancelled".
 */
export const CUSTOMER_STATUSES = ["lead", "active", "cancelled"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];
export const CUSTOMER_STATUS_LABELS: Record<CustomerStatus, string> = { lead: "Lead", active: "Active", cancelled: "Inactive" };
/** How a customer's or property's status reads in a badge or a sentence: "inactive" for a cancelled one. */
export const statusWord = (status: string | null | undefined) => (status === "cancelled" ? "inactive" : (status ?? "").replace(/_/g, " "));

/** How invoices and estimates reach the customer (any of them). */
export const DELIVERY_METHODS = ["text", "email", "paper"] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];
export const DELIVERY_LABELS: Record<DeliveryMethod, string> = { email: "Email", paper: "Paper (mail)", text: "Text" };
/**
 * How a new customer gets invoices unless someone chooses (Settings → Company Defaults). "auto" is Crewdesk's rule: by
 * text with a cell phone, else email, else paper. The others are used when the customer has what that way needs.
 */
export const NEW_CUSTOMER_DELIVERY = ["auto", "text", "email", "paper"] as const;
export type NewCustomerDelivery = (typeof NEW_CUSTOMER_DELIVERY)[number];
export const NEW_CUSTOMER_DELIVERY_LABELS: Record<NewCustomerDelivery, string> = {
  auto: "Text when they have a cell phone, else email, else paper",
  text: "Text (email or paper when there's no cell phone)",
  email: "Email (text or paper when there's no email)",
  paper: "Paper by mail (text or email when there's no address)",
};

/**
 * Preferred contact: how a customer would rather hear from the company about anything that isn't an invoice
 * or estimate (any of them). Nothing chosen: it follows how their invoices are sent.
 */
export const CONTACT_METHODS = ["text", "email", "call"] as const;
export type ContactMethod = (typeof CONTACT_METHODS)[number];
export const CONTACT_LABELS: Record<ContactMethod, string> = { text: "Text", email: "Email", call: "Phone call" };

export const PROPERTY_ROLES = ["bill_to", "resident"] as const;
export type PropertyRole = (typeof PROPERTY_ROLES)[number];
export const PROPERTY_ROLE_LABELS: Record<PropertyRole, string> = { bill_to: "Bill-to", resident: "Resident" };

/** Suggestions for "How did they hear about us?" (anything can be typed). */
export const LEAD_SOURCES = ["Google search", "Google map", "Facebook", "Website", "Referral", "Door hanger", "Yard sign", "Truck", "Repeat customer", "Other"] as const;

export const TAG_COLORS = ["gray", "green", "blue", "teal", "purple", "orange", "red", "yellow"] as const;
export type TagColor = (typeof TAG_COLORS)[number];

export const CANCEL_INITIATORS = ["customer", "company"] as const;
export type CancelInitiator = (typeof CANCEL_INITIATORS)[number];

/** The starting reasons for a customer or property going inactive; admins can rename, reorder and add them, or make one inactive. */
export const DEFAULT_CANCEL_REASONS: { label: string; initiatedBy: CancelInitiator; commentRequired?: boolean }[] = [
  { label: "Moved or sold the home", initiatedBy: "customer" },
  { label: "Price", initiatedBy: "customer" },
  { label: "Switched to another company", initiatedBy: "customer" },
  { label: "Doing it themselves", initiatedBy: "customer" },
  { label: "Not happy with results", initiatedBy: "customer" },
  { label: "Scheduling or communication", initiatedBy: "customer" },
  { label: "Financial hardship", initiatedBy: "customer" },
  { label: "Non-payment", initiatedBy: "company" },
  { label: "Other", initiatedBy: "customer", commentRequired: true },
];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const optText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);
const optEmail = z.string().trim().toLowerCase().max(254).email("Enter a valid email").optional().or(z.literal("").transform(() => undefined));
const optPhone = z.string().trim().max(40).optional().transform((v) => (v ? normalizePhone(v) : undefined));
const state = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use the 2-letter state").default("OK");
/** A state typed in a box that saves by itself: two letters, or blank. */
const stateOrBlank = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use the 2-letter state").or(z.literal("").transform(() => undefined)).optional();
const zip = z.string().trim().regex(/^\d{5}(-\d{4})?$/, "Enter a 5-digit ZIP").optional().or(z.literal("").transform(() => undefined));
const sqFt = z.number().nonnegative().max(50_000_000).nullable().optional();

export const customerContactSchema = z.object({
  /** Kept when the contact is saved again (their text agreement stays with them). Left out: a new contact. */
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, "Enter the contact's name").max(120),
  /** e.g. "Spouse", "Property manager", "Accounts payable". */
  relation: optText(60),
  email: optEmail,
  /** Their cell phone: the number texts go to. */
  phone: optPhone,
  otherPhone: optPhone,
  /** Copied on invoices and estimates. */
  getsInvoices: z.boolean().default(false),
  /** Gets the customer's service notifications too (by text to their cell phone, else by email). */
  notify: z.boolean().default(false),
}).refine((k) => !k.notify || !!k.phone || !!k.email, { message: "Add a cell phone or an email for a contact who gets service notifications", path: ["notify"] });
export type CustomerContactInput = z.infer<typeof customerContactSchema>;

const customerFields = z.object({
  kind: z.enum(CUSTOMER_KINDS).default("residential"),
  firstName: optText(80),
  lastName: optText(80),
  companyName: optText(160),
  email: optEmail,
  /** Bill to email: invoices, receipts and billing notices go here instead of their email (blank: their email). */
  billingEmail: optEmail,
  phone: optPhone,
  altPhone: optPhone,
  billingStreet: optText(200),
  billingCity: optText(100),
  billingState: state,
  billingZip: zip,
  /** Left out: defaultDelivery (text when there's a cell phone). */
  delivery: z.array(z.enum(DELIVERY_METHODS)).min(1, "Choose how invoices are sent").max(3).default(["text"]),
  /** Preferred contact (see CONTACT_METHODS). Left out: unchanged (nothing chosen for a new customer); []: follows invoice delivery. */
  preferredContact: z.array(z.enum(CONTACT_METHODS)).max(3).transform((v) => CONTACT_METHODS.filter((m) => v.includes(m))).optional(),
  /** How they heard about ProSpray. */
  source: optText(100),
  /** Commercial accounts that need a PO number on every invoice. */
  poRequired: z.boolean().default(false),
  /** Sales tax: an exempt customer (an HOA, a church, a school) pays none; or their own rate. */
  taxExempt: z.boolean().default(false),
  taxExemptNumber: z.preprocess((v) => (typeof v === "string" && !v.trim() ? null : v), z.string().trim().max(60).nullable()).optional(),
  taxRate: optionalTaxRateSchema,
  notes: optText(5000),
  /** Mr., Mrs., Dr. ... */
  title: optText(20),
  county: optText(60),
  /** Defaults for their new invoices and estimates. */
  discountPercent: z.coerce.number().min(0).max(100).multipleOf(0.01).default(0),
  invoiceNotes: optText(2000),
  /** Days to pay (blank: the company's usual terms). */
  termsDays: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.coerce.number().int().min(0).max(365).nullable()).optional(),
  status: z.enum(["lead", "active"]).default("active"),
  tagIds: z.array(z.string().uuid()).max(50).default([]),
  contacts: z.array(customerContactSchema).max(20).default([]),
});

/**
 * How a customer gets invoices and estimates unless someone chooses: by text when they have a cell
 * phone (text is the default), else by email, else on paper mailed to their billing address.
 */
export function defaultDelivery(c: { phone?: unknown; email?: unknown; billingEmail?: unknown; billingStreet?: unknown }, prefer: NewCustomerDelivery = "auto"): DeliveryMethod[] {
  const has = (v: unknown) => typeof v === "string" && !!v.trim();
  // The company's own choice (Settings → Company Defaults), when the customer has what it needs; else Crewdesk's rule.
  if (prefer === "text" && has(c.phone)) return ["text"];
  if (prefer === "email" && (has(c.email) || has(c.billingEmail))) return ["email"];
  if (prefer === "paper" && has(c.billingStreet)) return ["paper"];
  return has(c.phone) ? ["text"] : has(c.email) || has(c.billingEmail) ? ["email"] : has(c.billingStreet) ? ["paper"] : ["text"];
}

/**
 * Where invoices, receipts and billing notices are emailed: the property's bill to email (for that property's
 * invoices), else the customer's bill to email, else their email. Null: nowhere to email them.
 */
export function billToEmail(c: { email?: string | null; billingEmail?: string | null }, p?: { billingEmail?: string | null } | null): string | null {
  const v = (s?: string | null) => s?.trim() || null;
  return v(p?.billingEmail) ?? v(c.billingEmail) ?? v(c.email);
}
/**
 * How to reach a customer with a message that isn't an invoice or estimate. Their preferred contact when
 * they've chosen one; otherwise the way their invoices go (text, email or both), and for a customer on paper
 * only, a text when there's a phone number, else an email. `call` alone means they'd rather be phoned, so
 * nothing should be sent to them unasked. `chosen` says whether it's their own choice or the fallback.
 */
export function contactWays(c: { preferredContact?: readonly string[] | null; delivery?: readonly string[] | null; phone?: string | null; altPhone?: string | null }): { text: boolean; email: boolean; call: boolean; chosen: boolean } {
  const pref = (c.preferredContact ?? []).filter((m) => (CONTACT_METHODS as readonly string[]).includes(m));
  if (pref.length) return { text: pref.includes("text"), email: pref.includes("email"), call: pref.includes("call"), chosen: true };
  const d = c.delivery ?? [];
  const text = d.includes("text"), email = d.includes("email");
  if (text || email) return { text, email, call: false, chosen: false };
  const phone = !!(c.phone?.trim() || c.altPhone?.trim());
  return { text: phone, email: !phone, call: false, chosen: false };
}
/**
 * Which of a text and an email to send: the ways they prefer that can be used right now, and when none of
 * those can, the other one, so the message still reaches them.
 */
export function pickWays(ways: { text: boolean; email: boolean }, can: { text: boolean; email: boolean }): { text: boolean; email: boolean } {
  const text = ways.text && can.text, email = ways.email && can.email;
  if (text || email) return { text, email };
  return !ways.email && can.email ? { text: false, email: true } : { text: !ways.text && can.text, email: false };
}
/** "Text", "Text, Email", "Phone call"; or what it follows when nothing is chosen: "Text (as invoices are sent)". */
export function contactText(c: Parameters<typeof contactWays>[0]): string {
  const w = contactWays(c);
  const list = CONTACT_METHODS.filter((m) => w[m]).map((m) => CONTACT_LABELS[m]).join(", ");
  return w.chosen ? list : `${list} (as invoices are sent)`;
}
const withDelivery = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) && (v as { delivery?: unknown }).delivery === undefined ? { ...v, delivery: defaultDelivery(v) } : v;

/** What can be wrong between a customer's boxes: each has a name, the box a whole-record save points at, and its words. */
export type CustomerIssue = "name" | "company" | "delivery_email" | "delivery_text" | "delivery_paper" | "contact_email" | "contact_phone";
type IssueCheck = {
  kind?: string | null; firstName?: string | null; lastName?: string | null; companyName?: string | null; email?: string | null; billingEmail?: string | null;
  phone?: string | null; altPhone?: string | null; billingStreet?: string | null; delivery?: readonly string[] | null; preferredContact?: readonly string[] | null;
};
/**
 * What is wrong with a customer as they stand: they need a name, and whatever delivery and contact ways are chosen
 * need somewhere to send to. A whole-record save is refused for any of these; a change to one box is refused only
 * for the ones that change would cause (customerChangeIssue).
 */
export function customerIssues(c: IssueCheck): { issue: CustomerIssue; path: string; message: string }[] {
  const out: { issue: CustomerIssue; path: string; message: string }[] = [];
  const delivery = c.delivery ?? [], contact = c.preferredContact ?? [];
  if (!c.firstName && !c.lastName && !c.companyName) out.push({ issue: "name", path: "lastName", message: "Enter a name or a company name" });
  if ((c.kind ?? "residential") !== "residential" && !c.companyName) out.push({ issue: "company", path: "companyName", message: "Enter the company or HOA name" });
  if (delivery.includes("email") && !c.email && !c.billingEmail) out.push({ issue: "delivery_email", path: "email", message: "Email delivery needs an email address" });
  if (delivery.includes("text") && !c.phone) out.push({ issue: "delivery_text", path: "phone", message: "Text delivery needs a phone number" });
  if (delivery.includes("paper") && !c.billingStreet) out.push({ issue: "delivery_paper", path: "billingStreet", message: "Paper delivery needs a billing address" });
  if (contact.includes("email") && !c.email && !c.billingEmail) out.push({ issue: "contact_email", path: "email", message: "Preferred contact by email needs an email address" });
  if ((contact.includes("text") || contact.includes("call")) && !c.phone && !c.altPhone) out.push({ issue: "contact_phone", path: "phone", message: "Preferred contact by text or phone call needs a phone number" });
  return out;
}
/** The same, said to someone changing one box: what the change would break, and what to do first. */
const CHANGE_ISSUE_WORDS: Record<CustomerIssue, string> = {
  name: "They need a name or a company name.",
  company: "A business or HOA needs its name. Type the name first.",
  delivery_email: "Their invoices go by email, which needs an email address. Untick Email under Invoice delivery first.",
  delivery_text: "Their invoices go by text, which needs a cell phone. Untick Text under Invoice delivery first.",
  delivery_paper: "Their invoices go by mail, which needs a billing address. Untick Paper (mail) under Invoice delivery first.",
  contact_email: "Their preferred contact is email, which needs an email address. Untick Email under Preferred contact first.",
  contact_phone: "Their preferred contact is by phone, which needs a phone number. Untick it under Preferred contact first.",
};
/**
 * Why a change to one box can't be made: the first thing it would leave wrong that wasn't wrong before. Something
 * already wrong on the record (an import that ticked Text with no cell phone) never stops a change to another box.
 */
export function customerChangeIssue(before: IssueCheck, after: IssueCheck): string | null {
  const had = new Set(customerIssues(before).map((i) => i.issue));
  const caused = customerIssues(after).find((i) => !had.has(i.issue));
  return caused ? CHANGE_ISSUE_WORDS[caused.issue] : null;
}

/** A customer needs a name, and whatever delivery methods are chosen need an address to send to. */
function checkCustomer(c: z.infer<typeof customerFields>, ctx: z.RefinementCtx) {
  for (const i of customerIssues(c)) ctx.addIssue({ code: "custom", path: [i.path], message: i.message });
}

const propertyFields = z.object({
  /** Optional label, e.g. "Rental on Elm" or "Clubhouse". */
  name: optText(120),
  /** Residential, Commercial, HOA… from the company's Property Types list. */
  propertyType: optText(80),
  street: z.string().trim().min(1, "Enter the street address").max(200),
  city: optText(100),
  state,
  zip,
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  mapCode: optText(20),
  frontSqFt: sqFt,
  backSqFt: sqFt,
  /** Any measured area that is neither front nor back. */
  otherSqFt: sqFt,
  /** Total lawn size: as entered, or front + back + other when left blank. */
  lawnSqFt: sqFt,
  measurementId: z.string().uuid().nullable().optional(),
  gateCode: optText(60),
  pets: optText(200),
  accessNotes: optText(2000),
  notes: optText(5000),
  tagIds: z.array(z.string().uuid()).max(50).default([]),
  /** Sales tax rate where the property is (blank: the customer's, else the company default). */
  taxRate: optionalTaxRateSchema,
  /** Where to treat (the master for every whole-lawn service here): one of PROPERTY_TREAT; blank or "whole" = the entire lawn. */
  lawnArea: z.preprocess((v) => (typeof v === "string" && !v.trim() ? null : v), z.enum(PROPERTY_TREAT).nullable()).optional(),
});

export const propertySchema = propertyFields;
/**
 * The boxes of Property Info that save by themselves (its other details are custom fields, saved one at a time as
 * values): the address as one change, the label, the type or the tax rate; or one tag put on or taken off.
 */
export const PROPERTY_CHANGE_KEYS = ["street", "city", "state", "zip", "name", "propertyType", "taxRate"] as const;
export type PropertyChangeKey = (typeof PROPERTY_CHANGE_KEYS)[number];
export const propertyChangeSchema = propertyFields.pick({ street: true, city: true, zip: true, name: true, propertyType: true, taxRate: true })
  .partial().extend({ state: stateOrBlank }).strict().refine((v) => Object.keys(v).length > 0, { message: "Nothing was changed" });
export const propertyQuickSchema = z.object({
  change: propertyChangeSchema.optional(),
  tag: z.object({ id: z.string().uuid(), on: z.boolean() }).optional(),
}).refine((v) => [v.change, v.tag].filter((x) => x !== undefined).length === 1, { message: "Send one change at a time" });
export type PropertyQuickInput = z.infer<typeof propertyQuickSchema>;
/** What a customer can change about a property from their portal: how the technician gets in, and what's in the yard. */
export const propertyAccessSchema = z.object({
  gateCode: z.string().trim().max(60).nullable().optional().transform((v) => v || null),
  pets: z.string().trim().max(200).nullable().optional().transform((v) => v || null),
  accessNotes: z.string().trim().max(2000).nullable().optional().transform((v) => v || null),
});
export type PropertyAccess = z.infer<typeof propertyAccessSchema>;
export type PropertyInput = z.infer<typeof propertySchema>;

/** A new customer, optionally with their first service address (assigned to them as bill-to). */
export const customerSchema = z.preprocess(withDelivery, customerFields.extend({
  property: propertyFields.extend({ checkDuplicate: z.boolean().default(false), allowDuplicate: z.boolean().default(false) }).optional(),
  /** The office ticking "agreed to offers by text" as they add the customer (it needs a mobile number). */
  textOffers: z.boolean().optional(),
}).superRefine(checkCustomer));
export type CustomerInput = z.infer<typeof customerSchema>;
export const customerUpdateSchema = z.preprocess(withDelivery, customerFields.superRefine(checkCustomer));
export type CustomerUpdateInput = z.infer<typeof customerUpdateSchema>;

/**
 * The boxes of Customer Info that save by themselves, as one change: a single box, or the boxes that belong together
 * (a name; a billing address). Only the boxes named are changed; one sent blank is cleared.
 */
export const CUSTOMER_CHANGE_KEYS = [
  "kind", "title", "firstName", "lastName", "companyName", "email", "billingEmail", "phone", "altPhone",
  "billingStreet", "billingCity", "billingState", "billingZip", "source", "county", "poRequired", "taxExempt", "taxExemptNumber",
  "taxRate", "discountPercent", "termsDays", "invoiceNotes", "status",
] as const;
export type CustomerChangeKey = (typeof CUSTOMER_CHANGE_KEYS)[number];
export const customerChangeSchema = customerFields.pick({
  kind: true, title: true, firstName: true, lastName: true, companyName: true, email: true, billingEmail: true, phone: true, altPhone: true,
  billingStreet: true, billingCity: true, billingZip: true, source: true, county: true, poRequired: true, taxExempt: true, taxExemptNumber: true,
  taxRate: true, discountPercent: true, termsDays: true, invoiceNotes: true, status: true,
}).partial().extend({ billingState: stateOrBlank }).strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing was changed" });
export type CustomerChangeInput = z.infer<typeof customerChangeSchema>;

/**
 * One thing changed on a customer's page, saved by itself: one invoice delivery tick, one preferred contact tick, the
 * office's customer note, one tag put on or taken off, or one change to Customer Info's boxes. It names the one
 * change, so the server makes it on the record as it stands now and nothing else on the record is saved again.
 */
export const customerQuickSchema = z.object({
  delivery: z.object({ method: z.enum(DELIVERY_METHODS), on: z.boolean() }).optional(),
  preferredContact: z.object({ method: z.enum(CONTACT_METHODS), on: z.boolean() }).optional(),
  notes: z.string().trim().max(5000, "Keep the note under 5,000 characters").nullable().optional(),
  tag: z.object({ id: z.string().uuid(), on: z.boolean() }).optional(),
  change: customerChangeSchema.optional(),
}).refine((v) => [v.delivery, v.preferredContact, v.notes, v.tag, v.change].filter((x) => x !== undefined).length === 1, { message: "Send one change at a time" });
export type CustomerQuickInput = z.infer<typeof customerQuickSchema>;

type HasWays = { email?: string | null; billingEmail?: string | null; phone?: string | null; altPhone?: string | null; billingStreet?: string | null };
/** Why an invoice delivery box can't be ticked for this customer (nothing to send it to), or null. */
export function deliveryNeeds(method: DeliveryMethod, c: HasWays): string | null {
  if (method === "email" && !c.email && !c.billingEmail) return "They have no email on file. Add one under Email, then tick Email.";
  if (method === "text" && !c.phone) return "They have no cell phone on file. Add one under Cell Phone, then tick Text.";
  if (method === "paper" && !c.billingStreet) return "They have no billing address on file. Add one under Billing address, then tick Paper (mail).";
  return null;
}
/**
 * The invoice delivery boxes ticked for a customer with nothing on file to send to that way: the rule a tick is
 * held to. (Crewdesk still gets such an invoice out another way: see the help guide.)
 */
export function deliveryGaps(c: HasWays & { delivery?: readonly string[] | null }): DeliveryMethod[] {
  return DELIVERY_METHODS.filter((m) => (c.delivery ?? []).includes(m) && deliveryNeeds(m, c) !== null);
}
export const DELIVERY_GAP_LABELS: Record<DeliveryMethod, string> = {
  paper: "Paper (mail) ticked, no billing address", email: "Email ticked, no email address", text: "Text ticked, no cell phone",
};
/** The same for a preferred contact box. */
export function contactNeeds(method: ContactMethod, c: HasWays): string | null {
  if (method === "email" && !c.email && !c.billingEmail) return "They have no email on file. Add one under Email, then tick Email.";
  if ((method === "text" || method === "call") && !c.phone && !c.altPhone) return "They have no phone number on file. Add one under Cell Phone, then tick this.";
  return null;
}

/** A new property, optionally assigned straight away to a bill-to customer and residents. */
export const propertyCreateSchema = propertyFields.extend({
  billToCustomerId: z.string().uuid().optional(),
  residentIds: z.array(z.string().uuid()).max(20).default([]),
  /** Refuse the save (409, naming the existing one) when the address is already a property. The office's forms send it; the API and imports don't. */
  checkDuplicate: z.boolean().default(false),
  /** With checkDuplicate: the address is already a property, make a second one anyway (a second unit, say). */
  allowDuplicate: z.boolean().default(false),
});

/** Moving a property to another customer: a correction (it was on the wrong customer: everything goes) or a handover (who pays from now on). */
export const propertyMoveSchema = z.object({
  customerId: z.string().uuid(),
  mode: z.enum(["correction", "handover"]),
});
export type PropertyCreateInput = z.infer<typeof propertyCreateSchema>;

/** Puts a customer on a property. A new bill-to ends the current one the day before it starts. */
export const assignmentSchema = z.object({
  customerId: z.string().uuid(),
  role: z.enum(PROPERTY_ROLES),
  startDate: isoDate.optional(),
});
export const endAssignmentSchema = z.object({ endDate: isoDate.optional() });

/**
 * A contact on a property who isn't a customer: a tenant, a property manager's on-site person, a
 * neighbor with the gate key. They don't get invoices and have no account; they're who the office
 * or the crew reaches about that address, and (when ticked) who gets the property's service
 * notifications. The fields follow Service Autopilot's Add Contact form.
 */
/** The contact types a company starts with (the list can be edited: Edit drop-down menus on a property page). */
export const PROPERTY_CONTACT_TYPES = ["Tenant", "Property manager", "Owner", "Spouse", "Family member", "Neighbor", "Other"] as const;
/** How they'd rather be reached; also how a service notification goes to them. */
export const FORMS_OF_CONTACT = ["call", "text", "email"] as const;
export type FormOfContact = (typeof FORMS_OF_CONTACT)[number];
export const FORM_OF_CONTACT_LABELS: Record<FormOfContact, string> = { call: "Phone call", text: "Text", email: "Email" };
/** The phone boxes, in the order the best number to show is picked. */
export const CONTACT_PHONES = [["cellPhone", "Cell"], ["homePhone", "Home"], ["workPhone", "Work"], ["otherPhone", "Other"]] as const;

const optDate = isoDate.optional().or(z.literal("").transform(() => undefined));
export const propertyContactSchema = z.object({
  firstName: optText(80),
  lastName: optText(80),
  nickname: optText(80),
  /** Contact type: who they are to the property; "Tenant" unless something else is picked. */
  relation: z.string().trim().max(60).optional().transform((v) => v || "Tenant"),
  email: optEmail,
  homePhone: optPhone,
  workPhone: optPhone,
  cellPhone: optPhone,
  otherPhone: optPhone,
  fax: optPhone,
  formOfContact: z.preprocess((v) => (v === "" ? null : v), z.enum(FORMS_OF_CONTACT).nullable()).optional(),
  birthday: optDate,
  notes: optText(1000),
  /** Receives this property's service notifications (the pre-visit notice and the after-application notice). */
  notify: z.boolean().default(false),
  /** When they moved in or started (optional). */
  startDate: optDate,
}).superRefine((c, ctx) => {
  if (!c.firstName && !c.lastName) ctx.addIssue({ code: "custom", path: ["firstName"], message: "Enter the contact's first or last name" });
  const anyPhone = c.cellPhone || c.homePhone || c.workPhone || c.otherPhone;
  if (c.formOfContact === "email" && !c.email) ctx.addIssue({ code: "custom", path: ["formOfContact"], message: "Form of contact is Email, so enter their email address" });
  if (c.formOfContact === "text" && !c.cellPhone) ctx.addIssue({ code: "custom", path: ["formOfContact"], message: "Form of contact is Text, so enter their cell phone" });
  if (c.formOfContact === "call" && !anyPhone) ctx.addIssue({ code: "custom", path: ["formOfContact"], message: "Form of contact is Phone call, so enter a phone number" });
  if (c.notify && !c.email && !anyPhone) ctx.addIssue({ code: "custom", path: ["notify"], message: "To get service notifications they need an email address or a phone number" });
});
export type PropertyContactInput = z.infer<typeof propertyContactSchema>;

type ContactReach = { email?: string | null; cellPhone?: string | null; homePhone?: string | null; workPhone?: string | null; otherPhone?: string | null; formOfContact?: string | null };
/** "Tina Tenant", or the nickname when that's all there is. */
export const contactName = (c: { firstName?: string | null; lastName?: string | null; nickname?: string | null }) =>
  [c.firstName, c.lastName].map((x) => x?.trim()).filter(Boolean).join(" ") || c.nickname?.trim() || "";
/** The number to show or call first: cell, then home, work, other. */
export const contactPhone = (c: ContactReach) => c.cellPhone || c.homePhone || c.workPhone || c.otherPhone || null;
/**
 * How a service notification reaches a contact: their form of contact when they have what it needs
 * (a cell phone for a text, an email address for an email, any phone for a call), else the next
 * thing they do have: email, then a text, then a call from the office. Null: no way to reach them.
 */
export function contactChannel(c: ContactReach): FormOfContact | null {
  const can: Record<FormOfContact, boolean> = { email: !!c.email, text: !!c.cellPhone, call: !!contactPhone(c) };
  const wanted = c.formOfContact as FormOfContact | null | undefined;
  if (wanted && can[wanted]) return wanted;
  return (["email", "text", "call"] as const).find((k) => can[k]) ?? null;
}

export const cancelSchema = z.object({
  reasonId: z.string({ required_error: "Choose a reason", invalid_type_error: "Choose a reason" }).uuid({ message: "Choose a reason" }),
  effectiveDate: isoDate.optional(),
  comment: optText(2000),
});
export type CancelInput = z.infer<typeof cancelSchema>;

/**
 * What making a customer or a property inactive ends with it, and what stays for the office to look at. Kept on the
 * cancellation, and shown before it's confirmed.
 */
export type CancelEffects = {
  /** Open work orders dated after the effective date: taken off the schedule. */
  scheduled: number;
  /** Open work orders with no date: taken off the waiting list. */
  waiting: number;
  /** Open work orders that stay: started, dated on or before the effective date, or on an invoice. */
  kept: number;
  /** Packages cancelled (with the same reason). */
  packages: number;
  /** Repeating work orders that make no more. */
  series: number;
  /** Level billing plans cancelled: no more invoices, and each goes to settle up. */
  levelBilling: number;
  /** Automatic payments were on and are off now. */
  autopayOff: boolean;
  /** Money still on their account: never refunded automatically, listed for the office to decide. */
  prepaidCents: number;
  creditCents: number;
};
export const NO_CANCEL_EFFECTS: CancelEffects = { scheduled: 0, waiting: 0, kept: 0, packages: 0, series: 0, levelBilling: 0, autopayOff: false, prepaidCents: 0, creditCents: 0 };

/** Adds up what several cancellations ended (a bulk cancel). */
export function addCancelEffects(a: CancelEffects, b: CancelEffects): CancelEffects {
  return {
    scheduled: a.scheduled + b.scheduled, waiting: a.waiting + b.waiting, kept: a.kept + b.kept, packages: a.packages + b.packages, series: a.series + b.series,
    levelBilling: a.levelBilling + b.levelBilling, autopayOff: a.autopayOff || b.autopayOff, prepaidCents: a.prepaidCents + b.prepaidCents, creditCents: a.creditCents + b.creditCents,
  };
}

/**
 * The effects in words. `ended`: what goes with them ("3 scheduled work orders"). `notes`: what stays and why (open
 * work orders that are kept, money on the account).
 */
export function cancelEffectsText(e: CancelEffects): { ended: string[]; notes: string[] } {
  const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  const ended = [
    e.scheduled > 0 && `${n(e.scheduled, "scheduled work order")} (dated after the effective date)`,
    e.waiting > 0 && `${n(e.waiting, "work order")} on the waiting list`,
    e.packages > 0 && n(e.packages, "package"),
    e.series > 0 && `${n(e.series, "repeating work order")} (no more are made)`,
    e.levelBilling > 0 && `${n(e.levelBilling, "level billing plan")} (no more invoices; it goes to settle up)`,
    e.autopayOff && "Automatic payments (autopay is turned off)",
  ].filter((x): x is string => !!x);
  const money = [e.prepaidCents > 0 && `${formatMoney(e.prepaidCents)} prepaid`, e.creditCents > 0 && `${formatMoney(e.creditCents)} credit`].filter((x): x is string => !!x);
  const notes = [
    e.scheduled + e.waiting > 0 && `The work ${e.scheduled + e.waiting === 1 ? "order that ends is" : "orders that end are"} kept as Cancelled, with ${e.scheduled + e.waiting === 1 ? "its" : "their"} prices and notes, to bring back if they sign up again.`,
    e.kept > 0 && `${n(e.kept, "open work order stays", "open work orders stay")}: started, dated on or before the effective date, or on an invoice.`,
    money.length > 0 && `${money.join(" and ")} ${money.length > 1 ? "stay" : "stays"} on their account. Nothing is refunded automatically: it's listed under Billing → Payments → Needs attention for you to decide.`,
  ].filter((x): x is string => !!x);
  return { ended, notes };
}

export const cancelReasonSchema = z.object({
  label: z.string().trim().min(1, "Enter the reason").max(100),
  initiatedBy: z.enum(CANCEL_INITIATORS).default("customer"),
  commentRequired: z.boolean().default(false),
  retired: z.boolean().default(false),
});

export const tagSchema = z.object({
  name: z.string().trim().min(1, "Enter the tag name").max(40),
  color: z.enum(TAG_COLORS).default("gray"),
  description: optText(200),
  archived: z.boolean().default(false),
});
export type TagInput = z.infer<typeof tagSchema>;

/** Adds or removes one tag on many customers and/or properties at once. */
export const bulkTagSchema = z.object({
  tagId: z.string().uuid(),
  action: z.enum(["add", "remove"]),
  customerIds: z.array(z.string().uuid()).max(1000).default([]),
  propertyIds: z.array(z.string().uuid()).max(1000).default([]),
  /** Instead of ids: every property the Properties list's search and filters match (the list's own query). */
  propertyMatch: z.record(z.string().max(40), z.string().max(4000)).optional(),
});
/** The most properties one bulk tag change covers. */
export const BULK_TAG_MAX = 5000;

/** How a customer is shown in lists: the company for commercial and HOA accounts, else "First Last". */
export function customerName(c: { kind?: string | null; firstName?: string | null; lastName?: string | null; companyName?: string | null }): string {
  const person = [c.firstName, c.lastName].filter(Boolean).join(" ");
  if (c.companyName && (c.kind !== "residential" || !person)) return c.companyName;
  return person || c.companyName || "Unnamed customer";
}

/** "1234 Elm St, Norman, OK 73069" (parts left out when missing). */
export function formatAddress(a: { street?: string | null; city?: string | null; state?: string | null; zip?: string | null }): string {
  const cityState = [a.city, [a.state, a.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [a.street, cityState].filter(Boolean).join(", ");
}

/**
 * A property's total size: the total as entered (so it can be overridden by hand), or front + back +
 * other when it's left blank and any of those is given.
 */
export function lawnTotal(p: { frontSqFt?: number | null; backSqFt?: number | null; otherSqFt?: number | null; lawnSqFt?: number | null }): number | null {
  if (p.lawnSqFt != null) return Math.round(p.lawnSqFt);
  if (p.frontSqFt != null || p.backSqFt != null || p.otherSqFt != null) return Math.round((p.frontSqFt ?? 0) + (p.backSqFt ?? 0) + (p.otherSqFt ?? 0));
  return null;
}

/** The day before an ISO date (a replaced bill-to's last day). */
export function dayBefore(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** A call or note on a customer (like Homeworks' Call Notes): who to tell, and an optional follow-up to-do. */
export const customerNoteSchema = z.object({
  kind: z.enum(["call", "note"]).default("call"),
  body: z.string().trim().min(1, "Write the note").max(5000),
  notifyIds: z.array(z.string().uuid()).max(20).default([]),
  todoId: z.string().uuid().optional(),
});
export type CustomerNoteInput = z.infer<typeof customerNoteSchema>;
