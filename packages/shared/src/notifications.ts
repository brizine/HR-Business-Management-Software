import { z } from "./zodCompat";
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
  | { screen: "field-notes" }
  /** Settings → Backups. */
  | { screen: "backups" };

export const NOTIFICATION_CATEGORIES = ["pto", "time", "schedule", "fleet", "documents", "onboarding", "hiring", "payroll", "wiki", "reviews", "training", "todos", "workorders", "estimates", "customers", "texts", "billing", "packages", "system"] as const;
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
  system: { label: "Backups", description: "A backup that's late, failed, or couldn't be checked" },
  payroll: { label: "Payroll & tax forms", description: "Pay periods to approve, and new or updated W-4s and direct deposit details to enter in payroll" },
};

/**
 * Each notification Crewdesk sends, inside its category: what it's called in Notification settings, and who gets it.
 * A person can set one on its own; otherwise it follows its category's setting.
 */
export const NOTIFICATION_KINDS = {
  // Time off
  "pto.request": { category: "pto", label: "Time-off requests to approve", description: "Someone asks for time off (or a manager asks for them). Sent to the people who approve it." },
  "pto.requested_for_you": { category: "pto", label: "Time off asked for you", description: "A manager entered a time-off request on your behalf." },
  "pto.decision": { category: "pto", label: "Your request approved or denied", description: "The answer to your time-off request." },
  "pto.award": { category: "pto", label: "Time-off hours added", description: "Hours your time-off policy gives you on its award dates." },
  // Time clock & attendance
  "time.still_clocked_in": { category: "time", label: "Still clocked in?", description: "You've been clocked in a long time and may have forgotten to clock out." },
  "time.forgot_clock_out": { category: "time", label: "Someone may have forgotten to clock out", description: "Sent to time clock managers when a person has been clocked in too long." },
  "time.you_not_clocked_in": { category: "time", label: "You haven't clocked in", description: "Your shift has started and you haven't clocked in." },
  "time.not_clocked_in": { category: "time", label: "Someone hasn't clocked in", description: "Sent to time clock managers when a person's shift has started without them clocking in." },
  "time.off_site": { category: "time", label: "Clocked in or out away from a job site", description: "Sent to time clock admins when a punch is flagged as away from every job site." },
  "time.attendance_points": { category: "time", label: "Attendance points reached", description: "Sent to managers when a person reaches one of the attendance point levels." },
  // Schedule
  "schedule.posted": { category: "schedule", label: "Your schedule is posted", description: "The week's schedule with your shifts is published." },
  "schedule.my_shifts": { category: "schedule", label: "Changes to your shifts", description: "A shift added, changed or removed, or you taken off one." },
  "schedule.shift_reminder": { category: "schedule", label: "Shift reminder", description: "A reminder before your shift starts." },
  "schedule.open_shift": { category: "schedule", label: "Open shifts available", description: "Shifts anyone can pick up." },
  "schedule.open_shift_taken": { category: "schedule", label: "Someone picked up an open shift", description: "Sent to schedule managers." },
  "schedule.drop_decision": { category: "schedule", label: "Your shift drop approved or denied", description: "The answer to your request to drop a shift." },
  "schedule.availability": { category: "schedule", label: "Someone changed their availability", description: "Sent to schedule managers." },
  // Fleet & equipment
  "fleet.repair_new": { category: "fleet", label: "New repair orders", description: "A repair order is opened (critical ones say so). Sent to fleet managers." },
  "fleet.repair_assigned": { category: "fleet", label: "Repair orders given to you", description: "A repair order is assigned to you." },
  "fleet.repair_done": { category: "fleet", label: "Repair orders finished", description: "A repair order is marked complete." },
  "fleet.repair_due": { category: "fleet", label: "Repair orders coming due", description: "A repair order's due date is near or here." },
  "fleet.inspection_failed": { category: "fleet", label: "Failed inspections", description: "A vehicle or piece of equipment fails its inspection." },
  "fleet.maintenance_due": { category: "fleet", label: "Maintenance due", description: "Scheduled maintenance is due soon or overdue." },
  "fleet.renewal": { category: "fleet", label: "Registrations and renewals", description: "A registration, insurance or other renewal expires soon or has expired." },
  // Documents
  "documents.sign": { category: "documents", label: "Documents to sign", description: "A document is waiting for your signature." },
  // Onboarding
  "onboarding.assigned": { category: "onboarding", label: "Onboarding tasks for you", description: "Your new-hire checklist, or tasks for a new hire given to you." },
  "onboarding.tasks_due": { category: "onboarding", label: "Onboarding tasks due or overdue", description: "A morning summary of onboarding tasks due today or overdue." },
  "onboarding.paperwork": { category: "onboarding", label: "Onboarding paperwork finished", description: "A new hire finished their paperwork." },
  "onboarding.complete": { category: "onboarding", label: "Someone fully onboarded", description: "Every onboarding task for a new hire is done." },
  // Hiring
  "hiring.applicant": { category: "hiring", label: "New applicants", description: "Someone applies for a job." },
  // Payroll & tax forms
  "payroll.ready": { category: "payroll", label: "Pay periods to approve", description: "A pay period is ready for your approval." },
  "payroll.approved": { category: "payroll", label: "Pay periods approved", description: "A pay period is approved." },
  "payroll.reopened": { category: "payroll", label: "Pay periods reopened", description: "An approved pay period needs approval again." },
  "payroll.tax_forms": { category: "payroll", label: "New or updated tax forms", description: "A W-4, direct deposit form or I-9 to enter in payroll or check. Sent to payroll admins." },
  // Company wiki
  "wiki.page": { category: "wiki", label: "Important wiki pages", description: "A page flagged as important is published or updated." },
  // Reviews & discipline
  "reviews.shared": { category: "reviews", label: "Reviews and write-ups shared with you", description: "A review or disciplinary action is shared with you." },
  "reviews.acknowledged": { category: "reviews", label: "Your reviews acknowledged", description: "Someone acknowledges a review or write-up you wrote." },
  "reviews.due": { category: "reviews", label: "Reviews due", description: "A review your review program calls for is due soon or overdue." },
  // Training
  "training.assigned": { category: "training", label: "Training assigned to you", description: "A course is assigned to you." },
  "training.due_soon": { category: "training", label: "Training due soon", description: "A reminder before a course is due." },
  "training.overdue": { category: "training", label: "Your training overdue", description: "A course you were given is past its due date." },
  "training.overdue_assigned": { category: "training", label: "Training you assigned is overdue", description: "Someone you gave a course to hasn't finished it by its due date." },
  "training.expiring": { category: "training", label: "Training expiring", description: "A course you finished expires soon and will need retaking." },
  "training.retake": { category: "training", label: "Time to retake training", description: "A course expired and is assigned to you again." },
  "training.finished": { category: "training", label: "Someone finished a course", description: "Sent to the person who assigned it." },
  // To-dos
  "todos.assigned": { category: "todos", label: "To-dos given to you", description: "A to-do is given to you (by someone, a visit form or an automation)." },
  "todos.today": { category: "todos", label: "To-dos due today", description: "A morning reminder of your to-dos due that day." },
  "todos.note": { category: "todos", label: "Notes on your to-dos", description: "Someone adds a note to a to-do you're on." },
  "todos.automation": { category: "todos", label: "Automation alerts about to-dos", description: "An automation's \"Push Notification Reminder\" step about a to-do." },
  // Work orders
  "workorders.assigned": { category: "workorders", label: "Work orders given to you", description: "A work order is given to you." },
  "workorders.today": { category: "workorders", label: "Work orders today", description: "A morning reminder of the work orders scheduled for you that day." },
  "workorders.field_note": { category: "workorders", label: "Notes from the field", description: "A tech sends the office a note from a stop. Sent to the office." },
  "workorders.automation": { category: "workorders", label: "Automation alerts about work orders", description: "An automation's \"Push Notification Reminder\" step about a work order." },
  // Estimates
  "estimates.response": { category: "estimates", label: "Customers answering estimates", description: "A customer accepts or declines an estimate, or asks for changes." },
  "estimates.reminders": { category: "estimates", label: "Estimate reminders sent", description: "A summary of the reminders sent for unanswered estimates." },
  "estimates.package_failed": { category: "estimates", label: "A package couldn't start", description: "An accepted estimate's package couldn't start by itself." },
  // Customer notes & emails
  "customers.note": { category: "customers", label: "Notes flagged for you", description: "A call note or note on a customer that someone flags for you." },
  "customers.email": { category: "customers", label: "Emails from customers", description: "A customer's email comes into Crewdesk." },
  "customers.portal_message": { category: "customers", label: "Messages from the portal", description: "A customer sends a message from their portal." },
  "customers.portal_request": { category: "customers", label: "Service requests from the portal", description: "A customer asks for a service, or says something isn't right, in their portal." },
  "customers.website_request": { category: "customers", label: "Requests from your website", description: "Someone fills in a form on your website." },
  "customers.portal_account": { category: "customers", label: "Customers changing their details", description: "A customer changes their phone, address or email in the portal." },
  "customers.portal_offer": { category: "customers", label: "Portal offers taken", description: "A customer adds an offer from their portal." },
  "customers.automation": { category: "customers", label: "Automation alerts about customers", description: "An automation's \"Push Notification Reminder\" step about a customer or estimate." },
  // Text messages
  "texts.incoming": { category: "texts", label: "Incoming texts", description: "A text comes in to the company's number (for the people picked to answer texts)." },
  "texts.assigned": { category: "texts", label: "Text conversations given to you", description: "Someone gives you a text conversation." },
  // Billing
  "billing.auto_send": { category: "billing", label: "Invoices sent automatically", description: "What auto-send sent, and anything it couldn't." },
  "billing.late_fees": { category: "billing", label: "Late fees added", description: "A summary of late fees added to invoices." },
  "billing.level_billing": { category: "billing", label: "Level billing invoices made", description: "A summary of the level billing invoices made." },
  "billing.card_added": { category: "billing", label: "Cards and bank accounts added", description: "A customer saves a card or bank account (on an estimate, a card link, the portal or while paying). One saved just after accepting an estimate goes in the estimate's notice." },
  // Package renewals
  "packages.renewal": { category: "packages", label: "Packages to renew", description: "A package is coming up for renewal, or its renewal date has passed." },
  // Backups
  "system.backups": { category: "system", label: "Backup problems", description: "No backup in over a day, a backup or its second-cloud copy failed, a backup much smaller than the one before, or a test restore that didn't match." },
} as const satisfies Record<string, { category: NotificationCategory; label: string; description: string }>;
export type NotificationKind = keyof typeof NOTIFICATION_KINDS;

/**
 * Office notifications: what customers and the business do, told to a group of the office. Each can go to
 * everyone it normally goes to (`normally`), or only the people picked in Settings → Notifications → Who gets
 * office notifications. Those picked must have at least `min` in Customers & billing, so nobody is told about
 * customers they can't open.
 */
export const OFFICE_NOTICES = {
  "estimates.response": { normally: "Managers in Customers & billing, and whoever made the estimate", min: "manager" },
  "estimates.package_failed": { normally: "Managers in Customers & billing", min: "manager" },
  "estimates.reminders": { normally: "Managers in Customers & billing", min: "manager" },
  "billing.card_added": { normally: "Managers in Customers & billing", min: "manager" },
  "customers.website_request": { normally: "Managers in Customers & billing", min: "manager" },
  "customers.portal_message": { normally: "Managers in Customers & billing", min: "manager" },
  "customers.portal_request": { normally: "Managers in Customers & billing", min: "manager" },
  "customers.portal_account": { normally: "Managers in Customers & billing", min: "manager" },
  "customers.portal_offer": { normally: "Managers in Customers & billing", min: "manager" },
  "customers.email": { normally: "Managers in Customers & billing", min: "manager" },
  "workorders.field_note": { normally: "Managers in Customers & billing (not the tech who wrote it)", min: "manager" },
  "billing.auto_send": { normally: "Managers in Customers & billing", min: "manager" },
  "billing.late_fees": { normally: "Managers in Customers & billing", min: "manager" },
  "billing.level_billing": { normally: "Managers in Customers & billing", min: "manager" },
  "packages.renewal": { normally: "Admins in Customers & billing", min: "admin" },
  "system.backups": { normally: "The owner and admins in Customers & billing", min: "admin" },
} as const satisfies Partial<Record<NotificationKind, { normally: string; min: "manager" | "admin" }>>;
export type OfficeNoticeKind = keyof typeof OFFICE_NOTICES;
export const OFFICE_NOTICE_KINDS = Object.keys(OFFICE_NOTICES) as OfficeNoticeKind[];
export const isOfficeNotice = (kind: string): kind is OfficeNoticeKind => kind in OFFICE_NOTICES;

/** Who gets one office notification: everyone it normally goes to, or only the people picked. */
export const noticeAudienceSchema = z.object({
  kind: z.enum(OFFICE_NOTICE_KINDS as [OfficeNoticeKind, ...OfficeNoticeKind[]]),
  mode: z.enum(["normal", "chosen"]),
  employeeIds: z.array(z.string().guid()).max(100).default([]),
}).refine((v) => v.mode === "normal" || v.employeeIds.length > 0, { message: "Pick at least one person, or choose Everyone it normally goes to", path: ["employeeIds"] });
export type NoticeAudienceInput = z.infer<typeof noticeAudienceSchema>;

/** How long an accepted estimate's notice waits for a card (minutes). */
export const CARD_WAIT_CHOICES = [0, 5, 10, 15, 30] as const;
export const cardWaitSchema = z.object({ minutes: z.number().int().min(0).max(60) });
export const NOTIFICATION_KIND_KEYS = Object.keys(NOTIFICATION_KINDS) as NotificationKind[];
/** The notifications in one category, in the order they're listed. */
export const kindsIn = (category: NotificationCategory) => NOTIFICATION_KIND_KEYS.filter((k) => NOTIFICATION_KINDS[k].category === category);
export const categoryOfKind = (kind: NotificationKind): NotificationCategory => NOTIFICATION_KINDS[kind].category;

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
  /**
   * Where the setting comes from: set here (for this person, or for this role on a role's page), the person's
   * role, or Crewdesk's standard.
   */
  source?: "here" | "role" | "standard";
}

/**
 * One notification: set here on its own, set on its own for the person's role, or (source "category") the same as
 * its category's row, which it follows.
 */
export interface NotificationKindPreference {
  kind: NotificationKind;
  app: boolean;
  email: DeliveryMode;
  sms: DeliveryMode;
  source: "here" | "role" | "category";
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
    case "backups": return "/settings/backups";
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
