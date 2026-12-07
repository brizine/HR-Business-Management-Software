/**
 * Where a notification leads. Each client maps these to its own routes, so
 * the same notification opens the right screen on web and mobile.
 */
export type NotificationLink =
  | { screen: "pto" }
  | { screen: "time" }
  | { screen: "schedule" }
  | { screen: "tasks" }
  | { screen: "documents" }
  | { screen: "onboarding" }
  | { screen: "hiring" }
  | { screen: "tax-forms" }
  | { screen: "wiki"; id: string }
  | { screen: "asset"; id: string }
  | { screen: "work-order"; id: string; assetId: string }
  | { screen: "pay-period"; id: string }
  | { screen: "reviews"; id: string }
  /** A review the program says is due: opens a new review for them. */
  | { screen: "review-due"; employeeId: string; reviewType: string }
  | { screen: "attendance"; employeeId: string }
  | { screen: "training"; courseId: string }
  | { screen: "todos"; id?: string }
  | { screen: "workorder"; id: string }
  | { screen: "estimate"; id: string }
  | { screen: "customer"; id: string }
  | { screen: "invoices" }
  | { screen: "texts"; threadId?: string }
  | { screen: "automations" }
  | { screen: "packages"; id?: string }
  /** Emails customers sent that still need a customer picked. */
  | { screen: "email-replies"; id?: string }
  /** Requests sent from the company's website (Marketing → Website). */
  | { screen: "website-requests" }
  /** Notes techs sent the office from a stop. */
  | { screen: "field-notes" };

export const NOTIFICATION_CATEGORIES = ["pto", "time", "schedule", "fleet", "documents", "onboarding", "hiring", "payroll", "wiki", "reviews", "training", "todos", "workorders", "estimates", "customers", "texts", "billing", "packages"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/** Expo push tokens look like ExponentPushToken[xxxx] or ExpoPushToken[xxxx]. */
export const EXPO_PUSH_TOKEN_RE = /^Expo(nent)?PushToken\[[^\]]+\]$/;

export const NOTIFICATION_CATEGORY_INFO: Record<NotificationCategory, { label: string; description: string }> = {
  pto: { label: "Time off", description: "Requests to approve and decisions on yours" },
  time: { label: "Time clock & attendance", description: "Forgotten clock-outs, people who haven't clocked in for their shift, and attendance point levels reached" },
  schedule: { label: "Schedule", description: "Published schedules, shift changes, open shifts, reminders" },
  fleet: { label: "Fleet & equipment", description: "Repair orders, failed inspections, maintenance due, expiring registrations" },
  documents: { label: "Documents", description: "Documents waiting for your signature" },
  onboarding: { label: "Onboarding", description: "Your new-hire checklist" },
  hiring: { label: "Hiring", description: "New job applicants" },
  wiki: { label: "Company wiki", description: "Pages your company flags as important when they're published or updated" },
  training: { label: "Training", description: "Courses assigned to you, reminders before they're due or expire, and (for managers) completions" },
  reviews: { label: "Reviews & discipline", description: "Reviews and disciplinary actions shared with you, and when one you wrote is acknowledged" },
  workorders: { label: "Work orders", description: "Work orders given to you, and a reminder the morning they're scheduled" },
  todos: { label: "To-dos", description: "To-dos given to you, and a reminder the morning they're due" },
  estimates: { label: "Estimates", description: "Customers accepting or declining an estimate, or asking for changes" },
  customers: { label: "Customer notes & emails", description: "Call notes and notes on a customer that someone flags for you, and emails customers send back (when replies come into Crewdesk)" },
  texts: { label: "Text messages", description: "Texts that come in to the company's number (for the people picked under Settings → Integrations → Texting)" },
  billing: { label: "Billing", description: "Invoices sent automatically, and late fees added" },
  packages: { label: "Package renewals", description: "Packages coming up for renewal (30 days ahead), and renewal dates that pass before they're renewed" },
  payroll: { label: "Payroll & tax forms", description: "Pay periods to approve, and new or updated W-4s and direct deposit details to enter in payroll" },
};

/**
 * Email/text delivery per category: never, only when the person has no
 * phone with the app signed in ("no_app"), or always.
 */
export const DELIVERY_MODES = ["never", "no_app", "always"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export interface NotificationPreference {
  category: NotificationCategory;
  /** In-app inbox and push notifications. */
  app: boolean;
  email: DeliveryMode;
  sms: DeliveryMode;
}

/** What a person gets before they change anything: app on, email if they don't use the app, no texts. */
export function defaultPreference(category: NotificationCategory): NotificationPreference {
  return { category, app: true, email: "no_app", sms: "never" };
}

/** Maps a notification's link to a page in the web app (also used for links in emails and texts). */
export function webPathFor(link: NotificationLink | null | undefined): string | null {
  switch (link?.screen) {
    case "pto": return "/time-off";
    case "time": return "/time";
    case "schedule": return "/schedule";
    case "tasks": return "/work-orders?mine=true";
    case "documents": return "/documents";
    case "onboarding": return "/onboarding";
    case "hiring": return "/hiring";
    case "tax-forms": return "/tax-forms";
    case "wiki": return `/wiki/${link.id}`;
    case "asset": return `/fleet/${link.id}`;
    case "work-order": return `/work-orders?highlight=${link.id}`;
    case "pay-period": return `/pay-periods/${link.id}`;
    case "reviews": return `/reviews?open=${link.id}`;
    case "review-due": return `/reviews?new=review&employee=${link.employeeId}&type=${link.reviewType}`;
    case "attendance": return `/attendance?employee=${link.employeeId}`;
    case "training": return `/training/${link.courseId}`;
    case "todos": return link.id ? `/todos/${link.id}` : "/todos";
    case "workorder": return `/visits/${link.id}`;
    case "estimate": return `/estimates/${link.id}`;
    case "customer": return `/customers/${link.id}`;
    case "invoices": return "/invoices";
    case "texts": return link.threadId ? `/texts?thread=${link.threadId}` : "/texts";
    case "automations": return "/automations";
    case "packages": return link.id ? `/price-list?renew=${link.id}#packages` : "/price-list#packages";
    case "email-replies": return link.id ? `/email-replies?open=${link.id}` : "/email-replies";
    case "website-requests": return "/marketing";
    case "field-notes": return "/field-notes";
    default: return null;
  }
}

/**
 * Best-effort conversion of a typed phone number to E.164 for texting.
 * Ten-digit numbers are assumed to be US/Canada. Returns null if it can't tell.
 */
export function toE164(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}
