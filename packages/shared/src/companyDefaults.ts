import type { PermissionArea } from "./permissions";
import type { Role } from "./roles";
import { termsLabel } from "./billing";
import { describeLateFeeRule, describeSchedule, type AutoSendSettings, type LateFeeSettings } from "./billingRules";
import { DEPOSIT_FOR_LABELS, describeDepositRule, type EstimateDepositSettings } from "./deposits";
import type { EstimateReminderSettings } from "./estimates";
import { NEW_CUSTOMER_DELIVERY_LABELS, type NewCustomerDelivery } from "./customers";
import { NO_DAY_PLAN, type DayPlan, type DispatchRouting } from "./dispatch";
import { PAY_FREQUENCY_LABELS, type PayFrequency } from "./payPeriods";
import { LOCATION_POLICY_LABELS, type LocationPolicy } from "./location";
import { DEFAULT_PORTAL_REQUEST_OPTIONS, clockWords, type PortalRequestOptions } from "./website";
import { TEXT_DAYS, type TextingChoices } from "./texting";

/**
 * Settings → Company Defaults: every company-wide default in one place, by section. Each setting says who can change
 * it, whether a change reaches records already open or only new ones, how to say its value in a line, and (where
 * there is one) Crewdesk's standard value, so a changed one can be marked and put back.
 */

export const DEFAULT_SECTIONS = [
  { key: "billing", label: "Billing", blurb: "Invoice numbers, terms, credits and sales tax." },
  { key: "lateFees", label: "Late Fees", blurb: "Fees on unpaid invoices, and charging them to autopay customers." },
  { key: "sending", label: "Sending Invoices", blurb: "Sending by themselves, and how new customers get invoices." },
  { key: "estimates", label: "Estimates", blurb: "Deposits, reminders, packages and the bundle discount." },
  { key: "cards", label: "Cards & Autopay", blurb: "A card or bank account on file before work is scheduled." },
  { key: "scheduling", label: "Scheduling", blurb: "The crew's day, where routes start and end, drive times and two-tech stops." },
  { key: "messages", label: "Customer Messages", blurb: "Texting rules, automatic replies, and who's told about texts." },
  { key: "portal", label: "Portal", blurb: "Signing in by text, and asking for a service." },
  { key: "team", label: "Team", blurb: "Pay periods, clocking in and time off." },
] as const;
export type DefaultSection = (typeof DEFAULT_SECTIONS)[number]["key"];

/** Whether a change reaches records already made: only new ones, open ones too, or straight away (nothing to wait for). */
export type DefaultReach = "new" | "open" | "now";
export const DEFAULT_REACH_LABELS: Record<DefaultReach, string> = { new: "New records only", open: "Open records too", now: "Right away" };

export type DefaultSetting = {
  key: string;
  section: DefaultSection;
  label: string;
  /** Who can change it: at least this role in this area. The owner can change everything; others with the area see it. */
  area: PermissionArea;
  role: Role;
  reach: DefaultReach;
  /** What a change does to what's already there, in a line. */
  reachWords: string;
  /** An example, where one makes it clearer. */
  example?: string;
  /** Extra words people might search for. */
  keywords: string;
  /** Changed somewhere else, not on this page (the page opens that place's own editor or links to it). */
  editedOn?: string;
  /** Kept out of the change history (a list of records, not one setting). */
  noHistory?: boolean;
};

export const COMPANY_DEFAULTS = [
  /* ── Billing ── */
  { key: "terms", section: "billing", label: "Payment terms", area: "customers", role: "admin", reach: "new",
    reachWords: "Invoices sent from now on. Invoices already sent keep their due date, and customers with their own terms keep theirs.",
    example: "Change Net 15 to Net 30 today: an invoice sent tomorrow is due in 30 days, and one sent last week is still due on its old date.",
    keywords: "net 15 net 30 due on receipt due date terms days" },
  { key: "nextInvoiceNumber", section: "billing", label: "Next invoice number", area: "customers", role: "admin", reach: "new",
    reachWords: "The next invoice sent gets this number, and they count up from it. It can't go below a number already used.",
    keywords: "invoice number numbering start service autopilot" },
  { key: "autoApplyCredits", section: "billing", label: "Use credits automatically", area: "customers", role: "admin", reach: "new",
    reachWords: "Invoices sent from now on. Credit already used on an invoice stays where it is.",
    keywords: "credit balance apply" },
  { key: "salesTax", section: "billing", label: "Sales tax", area: "customers", role: "admin", reach: "new",
    reachWords: "New work orders and invoices. Ones already made keep the tax on their lines (each line can still be changed by hand).",
    keywords: "tax rate exempt taxable" },
  /* ── Late fees ── */
  { key: "lateFees", section: "lateFees", label: "Late fee steps", area: "customers", role: "admin", reach: "new",
    reachWords: "Invoices sent from now on. An invoice already sent keeps the steps it was sent with, so a customer is never charged a fee they weren't told about.",
    example: "Add a $15 step at 30 days today: invoices sent from today get it once they're 30 days old; last month's invoices don't.",
    keywords: "late fee penalty overdue past due interest" },
  { key: "lateFeeAutoCharge", section: "lateFees", label: "Charge late fees to autopay customers", area: "customers", role: "admin", reach: "open",
    reachWords: "Fees added from now on, on any invoice, including ones already sent. Only customers on autopay are charged.",
    example: "An autopay customer's card was declined in May. When June's late fee is added, the balance with the fee is charged to their card; if that fails too, it goes to the failed payments like any autopay charge.",
    keywords: "auto charge autocharge card on file autopay late fee charge" },
  /* ── Sending invoices ── */
  { key: "autoSend", section: "sending", label: "Send invoices automatically", area: "customers", role: "admin", reach: "open",
    reachWords: "Every customer on the company schedule, from the next send day, including draft invoices already waiting. Customers with their own schedule keep it.",
    keywords: "auto send schedule weekly monthly drafts" },
  { key: "newCustomerDelivery", section: "sending", label: "How new customers get invoices", area: "customers", role: "admin", reach: "new",
    reachWords: "New customers only, as they're added. Customers already set up keep the way they get invoices (change one on their page).",
    keywords: "delivery text email paper mail default new customer" },
  /* ── Estimates ── */
  { key: "estimateDeposit", section: "estimates", label: "Deposits on estimates", area: "customers", role: "admin", reach: "open",
    reachWords: "Estimates accepted from now on, including ones already sent and not yet answered, unless an estimate has its own deposit.",
    keywords: "deposit down payment prepayment accept" },
  { key: "startPackagesOnAccept", section: "estimates", label: "Start packages when accepted", area: "customers", role: "admin", reach: "open",
    reachWords: "Any estimate accepted from now on, including ones already sent.",
    keywords: "package start accept auto start add-ons" },
  { key: "estimateReminders", section: "estimates", label: "Reminders for unanswered estimates", area: "customers", role: "admin", reach: "open",
    reachWords: "Open estimates too: estimates already sent and not yet answered get reminders on the new timing.",
    keywords: "follow up reminder unanswered estimate" },
  { key: "bundleDiscount", section: "estimates", label: "Bundle discount", area: "customers", role: "admin", reach: "new",
    reachWords: "New estimates. Estimates already made keep the rule they were made under, so a customer's estimate never changes under them.",
    keywords: "bundle discount multiple services percent off" },
  /* ── Cards & autopay ── */
  { key: "requireCardOnFile", section: "cards", label: "Card on file before scheduling", area: "customers", role: "admin", reach: "open",
    reachWords: "Right away, for every work order on the waiting list, including ones already there. Customers and properties you've excused stay excused.",
    keywords: "card on file bank account required needs card autopay" },
  /* ── Scheduling ── */
  { key: "crewDay", section: "scheduling", label: "The crew's day", area: "customers", role: "admin", reach: "open",
    reachWords: "Arrival times on every route, worked out again with it. Each crew's usual start time is on the Crews page.",
    keywords: "load up loading lunch break start time work day arrival" },
  { key: "routeEnds", section: "scheduling", label: "Where routes start and end", area: "customers", role: "admin", reach: "new",
    reachWords: "New routes. A route already made keeps its start and end (either can be changed on that route).",
    keywords: "depot shop yard start address end address" },
  { key: "driveTimes", section: "scheduling", label: "Drive times", area: "customers", role: "admin", reach: "new",
    reachWords: "Routes worked out from now on (as they're saved or their start time changes).",
    keywords: "routing roads traffic osrm here tomtom map" },
  { key: "curbside", section: "scheduling", label: "Curbside arrival", area: "customers", role: "admin", reach: "new",
    reachWords: "New routes. Any one route can still be switched while you order it.",
    keywords: "curb side of the street u-turn" },
  { key: "learnDriveTimes", section: "scheduling", label: "Learn from our crews' drives", area: "customers", role: "admin", reach: "open",
    reachWords: "Right away: the coming routes take the correction (or go back to the drives as measured).",
    keywords: "learn learning arrived completed actual drive time traffic" },
  { key: "twoTechPercent", section: "scheduling", label: "Two techs on one stop", area: "customers", role: "admin", reach: "open",
    reachWords: "Right away: budgeted hours on routes and the waiting list are worked out with it.",
    keywords: "two techs crew size budgeted hours percent" },
  /* ── Customer messages ── */
  { key: "serviceTextsNeedAgreement", section: "messages", label: "Invoices and estimates by text need agreement", area: "customers", role: "admin", reach: "now",
    reachWords: "Every invoice, estimate, reminder and receipt sent from now on.",
    keywords: "consent agree text service invoice estimate sms tcpa" },
  { key: "offersByText", section: "messages", label: "Offers by text need agreement", area: "customers", role: "admin", reach: "now",
    reachWords: "Texts sent to several customers from now on.",
    keywords: "marketing offers consent bulk text promotion" },
  { key: "stopReply", section: "messages", label: "STOP confirmation", area: "customers", role: "admin", reach: "now",
    reachWords: "The next STOP reply. A STOP is always honoured, whether this is on or off.",
    keywords: "stop unsubscribe opt out reply" },
  { key: "afterHoursReply", section: "messages", label: "After-hours reply", area: "customers", role: "admin", reach: "now",
    reachWords: "Texts that come in from now on.",
    keywords: "auto reply office hours closed weekend" },
  { key: "missedCallText", section: "messages", label: "Missed-call text", area: "customers", role: "admin", reach: "now",
    reachWords: "Calls missed from now on.",
    keywords: "missed call voicemail text back" },
  { key: "textsNotify", section: "messages", label: "Who's told about new texts", area: "customers", role: "admin", reach: "now",
    reachWords: "The next text that comes in. Each person's quiet hours are set here too.",
    keywords: "notify notification inbox quiet hours" },
  /* ── Portal ── */
  { key: "portalCodes", section: "portal", label: "Sign in by text", area: "customers", role: "admin", reach: "now",
    reachWords: "The portal's sign-in page, straight away.",
    keywords: "portal login code sms sign in" },
  { key: "portalRequests", section: "portal", label: "Request a service", area: "customers", role: "manager", reach: "now",
    reachWords: "Every customer's portal, straight away. Requests already sent stay as they are.",
    keywords: "portal request service retreat guarantee prices waiting list" },
  /* ── Team ── */
  { key: "paySchedule", section: "team", label: "Pay schedule", area: "payroll", role: "owner", reach: "new",
    reachWords: "Pay periods from the next one. Periods already made don't change.",
    keywords: "payroll pay period weekly biweekly payday approvers" },
  { key: "clockLocation", section: "team", label: "Clocking in and out", area: "time", role: "admin", reach: "now",
    reachWords: "The next punch in the phone app.",
    keywords: "time clock gps location geofence job site punch" },
  { key: "timeOff", section: "team", label: "Time-off policies", area: "timeoff", role: "admin", reach: "new",
    reachWords: "Each policy says how time is earned or awarded. Changes count from the next award.",
    keywords: "pto vacation sick time off accrual", editedOn: "/time-off", noHistory: true },
] as const satisfies readonly DefaultSetting[];

export type DefaultKey = (typeof COMPANY_DEFAULTS)[number]["key"];
export const DEFAULT_KEYS = COMPANY_DEFAULTS.map((d) => d.key) as DefaultKey[];
export const defaultSetting = (key: string): DefaultSetting | undefined => (COMPANY_DEFAULTS as readonly DefaultSetting[]).find((d) => d.key === key);

/** What each setting's value looks like (as the server sends it). */
export type CompanyDefaultValues = {
  terms: number;
  nextInvoiceNumber: number;
  autoApplyCredits: boolean;
  salesTax: { taxEnabled: boolean; taxName: string; defaultTaxRate: number };
  lateFees: LateFeeSettings;
  lateFeeAutoCharge: boolean;
  autoSend: AutoSendSettings;
  newCustomerDelivery: NewCustomerDelivery;
  estimateDeposit: EstimateDepositSettings;
  startPackagesOnAccept: boolean;
  estimateReminders: EstimateReminderSettings;
  bundleDiscount: { minServices: number; percent: number } | null;
  requireCardOnFile: boolean;
  crewDay: DayPlan;
  routeEnds: { startAddress: string | null; endAddress: string | null };
  driveTimes: { routing: DispatchRouting; roadUrl: string | null };
  curbside: boolean;
  learnDriveTimes: boolean;
  twoTechPercent: number;
  serviceTextsNeedAgreement: boolean;
  offersByText: { needAgreement: boolean; inPortal: boolean };
  stopReply: { enabled: boolean; message: string };
  afterHoursReply: TextingChoices["autoReply"];
  missedCallText: { enabled: boolean; message: string };
  textsNotify: { employeeIds: string[]; names: string[] };
  portalCodes: boolean;
  portalRequests: PortalRequestOptions & { services: string[] };
  paySchedule: { frequency: PayFrequency | null; anchorDate: string | null; paydayOffsetDays: number; approvers: string[] };
  clockLocation: { clockIn: LocationPolicy; clockOut: LocationPolicy };
  timeOff: { policies: string[] };
};

const clip = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const hourWords = (h: number) => clockWords(`${String(h).padStart(2, "0")}:00`);

/** A setting's value in one plain line. */
export function describeDefault<K extends DefaultKey>(key: K, value: CompanyDefaultValues[K]): string {
  const v = value as never as CompanyDefaultValues[DefaultKey];
  switch (key) {
    case "terms": { const d = v as number; return d === 0 ? "Due on receipt" : `${termsLabel(d)}: due ${d} days after it's sent`; }
    case "nextInvoiceNumber": return `The next invoice is number ${v as number}`;
    case "autoApplyCredits": return v ? "On: a customer's credit is used on their invoices as they're sent" : "Off: credit waits until someone uses it";
    case "salesTax": { const t = v as CompanyDefaultValues["salesTax"]; return t.taxEnabled ? `On: ${t.taxName} at ${t.defaultTaxRate}% on taxable items` : "Off: no sales tax"; }
    case "lateFees": {
      const l = v as LateFeeSettings;
      if (!l.enabled || !l.rules.length) return "Off: no late fees";
      return `${l.rules.map(describeLateFeeRule).join("; ")}${l.emailCustomer ? ". The customer is emailed" : ""}`;
    }
    case "lateFeeAutoCharge": return v ? "On: when a fee is added, an autopay customer's balance is charged to their card or bank account on file" : "Off: late fees wait to be paid like the rest of the invoice";
    case "autoSend": {
      const a = v as AutoSendSettings;
      return a.enabled ? `${describeSchedule(a.schedule)} at ${hourWords(a.hour)}${a.invoiceWorkOrders ? ", invoicing finished work orders first" : ""}` : "Off: invoices are sent by hand";
    }
    case "newCustomerDelivery": return NEW_CUSTOMER_DELIVERY_LABELS[v as NewCustomerDelivery];
    case "estimateDeposit": {
      const d = v as EstimateDepositSettings;
      return d.requireFor === "none" || !d.value ? "None required" : `${DEPOSIT_FOR_LABELS[d.requireFor]}: ${describeDepositRule(d)}`;
    }
    case "startPackagesOnAccept": return v ? "On: an accepted package starts by itself" : "Off: the office clicks Start the Package";
    case "estimateReminders": {
      const r = v as EstimateReminderSettings;
      return r.enabled ? `On: first after ${plural(r.firstAfterDays, "day")}${r.max > 1 ? `, then every ${plural(r.everyDays, "day")}, up to ${r.max} in all` : ""}` : "Off";
    }
    case "bundleDiscount": { const b = v as CompanyDefaultValues["bundleDiscount"]; return b ? `${b.percent}% off for ${b.minServices} or more services` : "None"; }
    case "requireCardOnFile": return v ? "On: work orders wait as \"Needs card\" until a card or bank account is on file" : "Off: work can be scheduled without a card on file";
    case "crewDay": {
      const d = v as DayPlan;
      return `${d.loadMinutes ? `${d.loadMinutes} min loading up` : "No loading-up time"}; ${d.lunchMinutes ? `${d.lunchMinutes} min lunch after the stop that ends at or past ${clockWords(d.lunchAt)}` : "no lunch"}`;
    }
    case "routeEnds": {
      const r = v as CompanyDefaultValues["routeEnds"];
      if (!r.startAddress && !r.endAddress) return "The business address";
      return `Start: ${r.startAddress ?? "the business address"}. End: ${r.endAddress ?? "the business address"}`;
    }
    case "driveTimes": {
      const d = v as CompanyDefaultValues["driveTimes"];
      return d.routing === "estimate" ? "Estimates (nothing leaves Crewdesk)" : d.routing === "traffic" ? "Real roads with traffic" : `Real roads${d.roadUrl ? " (your own routing server)" : ""}`;
    }
    case "curbside": return v ? "On: new routes pull up on each stop's own side of the street" : "Off";
    case "learnDriveTimes": return v ? "On: drive times are corrected from the crews' own drives" : "Off: drives as measured";
    case "twoTechPercent": return `Two techs take ${v as number}% of one tech's time`;
    case "serviceTextsNeedAgreement": return v ? "On: by text only to customers who agreed" : "Off: by text to any customer set to get them that way (unless they replied STOP)";
    case "offersByText": {
      const o = v as CompanyDefaultValues["offersByText"];
      return o.needAgreement ? `On: offers go only to customers who agreed${o.inPortal ? "; the portal asks them" : ""}` : "Off: offers go to every customer who can be texted";
    }
    case "stopReply": case "missedCallText": { const t = v as { enabled: boolean; message: string }; return t.enabled ? `On: "${clip(t.message)}"` : "Off"; }
    case "afterHoursReply": {
      const a = v as TextingChoices["autoReply"];
      if (!a.enabled) return "Off";
      const open = TEXT_DAYS.filter((d) => a.hours[d]).length;
      return `On: answers outside office hours (open ${plural(open, "day")} a week)`;
    }
    case "textsNotify": { const n = v as CompanyDefaultValues["textsNotify"]; return n.names.length ? n.names.join(", ") : "Nobody picked, so the managers in Customers & billing are told"; }
    case "portalCodes": return v ? "On: customers can get their sign-in code by text" : "Off: sign-in codes go by email";
    case "portalRequests": {
      const p = v as CompanyDefaultValues["portalRequests"];
      return [p.services.length ? `${plural(p.services.length, "service")} to choose from` : "No services ticked (each request is a note)",
        p.showPrices ? "prices shown" : "no prices", p.retreatDays ? `${p.retreatDays}-day guarantee` : "no guarantee said",
        p.straightToWaitlist ? "plain requests go straight on the waiting list" : "every request waits for you"].join("; ");
    }
    case "paySchedule": {
      const p = v as CompanyDefaultValues["paySchedule"];
      if (!p.frequency) return "Not set up yet";
      return `${PAY_FREQUENCY_LABELS[p.frequency]}; payday ${p.paydayOffsetDays ? `${plural(p.paydayOffsetDays, "day")} after the period ends` : "the day the period ends"}${p.approvers.length ? `; approved by ${p.approvers.join(", ")}` : ""}`;
    }
    case "clockLocation": { const c = v as CompanyDefaultValues["clockLocation"]; return `Clock in: ${LOCATION_POLICY_LABELS[c.clockIn]}. Clock out: ${LOCATION_POLICY_LABELS[c.clockOut]}`; }
    case "timeOff": { const t = v as CompanyDefaultValues["timeOff"]; return t.policies.length ? `${plural(t.policies.length, "policy", "policies")}: ${t.policies.join(", ")}` : "No policies yet"; }
  }
  return "";
}

/**
 * Crewdesk's standard for a setting, made from the current value (so what goes back is only the switch: a turned-off
 * late fee keeps its steps for next time). Null: it has no standard (a number to carry on from, a schedule, a list).
 */
export function standardDefault<K extends DefaultKey>(key: K, current: CompanyDefaultValues[K]): { value: CompanyDefaultValues[K] } | null {
  const c = current as never as Record<string, unknown>;
  const out: Partial<{ [P in DefaultKey]: unknown }> = {
    terms: 0, autoApplyCredits: true, salesTax: { ...c, taxEnabled: false }, lateFees: { ...c, enabled: false }, lateFeeAutoCharge: false,
    autoSend: { ...c, enabled: false }, newCustomerDelivery: "auto", estimateDeposit: { ...c, requireFor: "none" }, startPackagesOnAccept: false,
    estimateReminders: { ...c, enabled: false }, bundleDiscount: null, requireCardOnFile: false, crewDay: NO_DAY_PLAN,
    routeEnds: { startAddress: null, endAddress: null }, driveTimes: { routing: "road", roadUrl: null }, curbside: true, learnDriveTimes: false, twoTechPercent: 60,
    serviceTextsNeedAgreement: false, offersByText: { needAgreement: false, inPortal: false }, stopReply: { ...c, enabled: false },
    afterHoursReply: { ...c, enabled: false }, missedCallText: { ...c, enabled: false }, textsNotify: { employeeIds: [], names: [] }, portalCodes: false,
    portalRequests: { ...c, showPrices: DEFAULT_PORTAL_REQUEST_OPTIONS.showPrices, retreatDays: DEFAULT_PORTAL_REQUEST_OPTIONS.retreatDays, straightToWaitlist: DEFAULT_PORTAL_REQUEST_OPTIONS.straightToWaitlist },
    clockLocation: { clockIn: "optional", clockOut: "optional" },
  };
  return key in out ? { value: out[key] as CompanyDefaultValues[K] } : null;
}

/** Whether a setting is at Crewdesk's standard (null: it has none). Only what the standard puts back is compared. */
export function isStandardDefault<K extends DefaultKey>(key: K, value: CompanyDefaultValues[K]): boolean | null {
  const std = standardDefault(key, value);
  return std ? sameValue(std.value, value) : null;
}

/** The same value, whatever order an object's fields come in. */
export function sameValue(a: unknown, b: unknown): boolean {
  return stableJson(a) === stableJson(b);
}
export function stableJson(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  return `{${Object.keys(v as object).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
}

/** Whether a setting matches the words someone typed in the search box (label, section, value, what it reaches, keywords). */
export function defaultMatches(d: DefaultSetting, words: string, summary = ""): boolean {
  const q = words.trim().toLowerCase();
  if (!q) return true;
  const section = DEFAULT_SECTIONS.find((s) => s.key === d.section)?.label ?? "";
  const hay = `${d.label} ${section} ${d.keywords} ${d.reachWords} ${summary}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}
