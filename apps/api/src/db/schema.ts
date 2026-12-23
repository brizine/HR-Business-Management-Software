import { randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import type { ApplicationRecord, EmailDesign, JobSection, AutomationAction, AutomationDef, CancelEffects, CustomValues, InvoiceLayout, FormAnswers, FormChange, FormDef, FormSignature, FormSignatures, LateFeeRule, SendSchedule, TodoRule, BillingSettings, Bracket, Tier, AccountingSettings, AttendanceRules, HolidayRule, HolidayRules, NotificationLink, PtoTier, QuizQuestion, RoleAccess, FleetSettings, ReviewProgram, LawnArea, ServiceLawnArea, PropertyBuiltin, MeasureShape, MeasureImagerySettings, WeatherSettings, ChemicalNoticeSettings, TemplateDefaults, DriveModel, EnteredRate, EnteredAmount } from "@crewdesk/shared";
import {
  type AnyPgColumn,
  boolean,
  primaryKey,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid, serial,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const companyId = () =>
  uuid("company_id")
    .notNull()
    .references(() => companies.id, { onDelete: "cascade" });
/** Unambiguous characters (no 0/O, 1/I/L) so a code can be typed in by hand if a label is damaged. */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export function newAssetCode() {
  return Array.from({ length: 10 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const companies = pgTable("companies", {
  id: id(),
  name: text("name").notNull(),
  /**
   * The highest credit (CR-) and prepayment (PP-) number ever given out. A number is never used twice, even after
   * its record is deleted: the books may still hold entries under it.
   */
  creditNumberFloor: integer("credit_number_floor").notNull().default(0),
  prepaymentNumberFloor: integer("prepayment_number_floor").notNull().default(0),
  /**
   * The owner's switch for deleting (Settings → Recycle Bin). Off, nothing that is the owner's alone to delete can be
   * deleted. On until `deletingOffAt` (null: until the owner turns it off); `deletingAutoOff` is how the owner last
   * chose for it to turn itself off ("hour", "midnight" or "never").
   */
  deletingOn: boolean("deleting_on").notNull().default(false),
  deletingOffAt: timestamp("deleting_off_at", { withTimezone: true }),
  deletingAutoOff: text("deleting_auto_off").notNull().default("hour"),
  /** Who turned it on, and when. */
  deletingByName: text("deleting_by_name"),
  deletingSince: timestamp("deleting_since", { withTimezone: true }),
  /** Stripe connection (Settings → Integrations): publishable key, test or live, the webhook Crewdesk made. */
  stripe: jsonb("stripe").$type<{ publishableKey: string; mode: "test" | "live"; webhookEndpointId?: string | null; accountName?: string | null; connectedAt?: string; webhookEvents?: number }>(),
  /** Stripe secret key and webhook signing secret, encrypted. */
  stripeSecret: text("stripe_secret"),
  stripeWebhookSecret: text("stripe_webhook_secret"),
  /** Invoice numbering, terms and the printed footer (Settings → Billing); defaults apply when unset. */
  billing: jsonb("billing").$type<Partial<BillingSettings>>(),
  /** Which template goes out with invoices, estimates and receipts (Resources → Templates), and the review link. */
  templateDefaults: jsonb("template_defaults").$type<Partial<TemplateDefaults>>(),
  /** The secret part of the address the mail service reports deliveries and bounces to (made when an admin asks for it). */
  emailEventsToken: text("email_events_token").unique(),
  /** Reminders, the service summary page and review requests: the office's choices (see visitMessageOptions). */
  visitMessageOptions: jsonb("visit_message_options").$type<Partial<import("@crewdesk/shared").VisitMessageOptions>>(),
  /** Requests from the customer portal: the office's choices (see portalRequestOptions). */
  portalRequestOptions: jsonb("portal_request_options").$type<Partial<import("@crewdesk/shared").PortalRequestOptions>>(),
  /** The company's colour for emails made in the builder (its header band, new buttons). */
  emailBrandColor: text("email_brand_color"),
  /** Weather on chemical applications: automatic, manual or off. */
  weather: jsonb("weather").$type<Partial<WeatherSettings> & { links?: import("@crewdesk/shared").WeatherLink[] }>(),
  /** Chemical application records: the company's pesticide license number (on every record). */
  pesticideLicenseNo: text("pesticide_license_no"),
  /** The targets (weeds, pests, diseases) products are ticked from; null until first opened (then a starter list). */
  pestTargets: text("pest_targets").array(),
  /** Set on a test company: the real company it's a sandbox for (sample customers, test mode payments). */
  testOfCompanyId: uuid("test_of_company_id").references((): AnyPgColumn => companies.id, { onDelete: "cascade" }),
  timezone: text("timezone").notNull().default("America/Chicago"),
  /** "csv" exports timesheets only; "check" pushes to the Check payroll API. */
  payrollProvider: text("payroll_provider").notNull().default("csv"),
  payrollProviderCompanyId: text("payroll_provider_company_id"),
  weeklyOvertimeThreshold: doublePrecision("weekly_overtime_threshold").notNull().default(40),
  /** Texts cost money per message, so the owner turns them on for the company. */
  smsEnabled: boolean("sms_enabled").notNull().default(false),
  /**
   * Minutes an "estimate accepted" notice waits when the estimate asks for a card: a card or bank account saved in
   * that time goes in the same notice (0: it's sent at once, and the card is a notice of its own).
   */
  cardWaitMinutes: integer("card_wait_minutes").notNull().default(10),
  /** Lowest role that must use two-factor sign-in ("owner", "admin", "manager", "employee"), or "none". */
  twoFactorRequiredFor: text("two_factor_required_for").notNull().default("admin"),
  /** Employer details printed on tax forms. */
  legalName: text("legal_name"),
  ein: text("ein"),
  /** Bigcapital connection (see accounting.ts in @crewdesk/shared); the API key is kept encrypted, apart. */
  accounting: jsonb("accounting").$type<AccountingSettings>(),
  accountingKey: text("accounting_key"),
  /** Texting customers from the company's own number (Talkroute); the API key is encrypted in textingKey. */
  /** After-application customer notices (Chemical Tracking): on or off, and the wording. */
  chemicalNotices: jsonb("chemical_notices").$type<Partial<ChemicalNoticeSettings>>(),
  texting: jsonb("texting").$type<{
    provider: "talkroute"; fromNumber: string; connectedAt: string; accountName?: string | null; inboundSince?: string | null;
    /** The provider's id for "tell Crewdesk about new texts" (so it can be taken off again). */
    subscriptionId?: string | null;
    /** The same for calls and voicemails. */
    callSubscriptionId?: string | null; voicemailSubscriptionId?: string | null;
    /** When the provider last told Crewdesk about a text, and when Crewdesk last asked it for missed ones. */
    hookAt?: string | null; polledAt?: string | null;
  }>(),
  textingKey: text("texting_key"),
  /** What signs the provider's "new text" calls (encrypted), and the unguessable part of the address it calls. */
  textingHookSecret: text("texting_hook_secret"),
  textingHookToken: text("texting_hook_token").unique(),
  /** Who is told (phone and inbox) when a text comes in, and so can read and answer texts. Empty: Customers & billing managers. */
  textingNotifyIds: uuid("texting_notify_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
  /** The office's texting choices (after-hours reply, missed-call text) and how its long jobs are going. See shared/texting. */
  textingOptions: jsonb("texting_options").$type<import("@crewdesk/shared").TextingOptions>(),
  /** Dispatch: how drive times are measured, where routes start and end, and the business address located (lib/dispatch). */
  dispatchSettings: jsonb("dispatch_settings").$type<Partial<import("@crewdesk/shared").DispatchSettings>>(),
  /** Pre visit notifications: the daily send and sweep times, quiet hours (Settings → Pre visit notifications). */
  previsit: jsonb("previsit").$type<Partial<import("@crewdesk/shared").PrevisitSettings>>(),
  /** The key for the service that times drives with traffic (HERE or TomTom), encrypted. Which service is in dispatchSettings. */
  trafficKey: text("traffic_key"),
  /**
   * Customer replies to Crewdesk's emails, brought in through the mail service's inbound side (lib/emailReplies):
   * whether it's on, the domain the reply addresses are on, and whether the office inbox gets a copy.
   */
  emailReplies: jsonb("email_replies").$type<{
    on?: boolean; domain?: string | null; forward?: boolean; lastAt?: string | null;
    /** Emails written to the office address: whether the office mailbox's forwarded mail is taken in, and what happens to senders no customer has. */
    office?: boolean; officeUnknown?: "leave" | "hold"; officeLastAt?: string | null;
    /** The office mailbox's provider asking to confirm the forwarding (Gmail sends a code): shown on the settings screen until cleared. */
    officeNote?: { at: string; from: string; subject: string; text: string } | null;
    /** The same, newest first (a few: each mailbox that forwards here sends its own); `officeNote` is where one was kept before. */
    officeNotes?: { at: string; from: string; subject: string; text: string }[];
    /**
     * Until when an admin asked Crewdesk to watch for a confirmation (moving the office mailbox to another provider):
     * a provider other than Gmail is otherwise believed only before anything has been forwarded.
     */
    officeWatchUntil?: string | null;
    /**
     * Answers the office sends from its own mail app: kept when a copy reaches the "sent" address (a Bcc). `sentSalt`
     * makes a new address when the old one got out; `sentShown` notes an email that carried the address where its
     * recipient could see it (To or Cc instead of Bcc), for the settings screen.
     */
    sent?: boolean; sentSalt?: string | null; sentLastAt?: string | null; sentShown?: { at: string; to: string } | null;
  }>(),
  /** The unguessable part of the address the mail service calls with a received email. */
  emailRepliesToken: text("email_replies_token").unique(),
  /**
   * Automatic map codes: on, a property's Map Code comes from the outline its pin is in (map_codes). Off
   * (while the outlines are still being drawn), properties keep the codes typed on them.
   */
  mapCodesAuto: boolean("map_codes_auto").notNull().default(false),
  /** Trip charges (map_codes.trip_charge_cents) go on new work orders only while this is on. Off keeps the amounts, unused. */
  tripChargesOn: boolean("trip_charges_on").notNull().default(false),
  /** Grace periods, alerts and points for attendance (see attendance.ts in @crewdesk/shared). */
  attendanceRules: jsonb("attendance_rules").$type<AttendanceRules>(),
  /** The company's own edited copy of the user manual (Markdown); null = the standard docs/help-guide.md. */
  helpGuide: text("help_guide"),
  /** A fingerprint of the standard manual when the copy was last saved, to tell when the standard one changes. */
  helpGuideBase: text("help_guide_base"),
  /** Review program: when performance reviews are due, and reminders (see shared/reviewProgram). */
  reviewProgram: jsonb("review_program").$type<ReviewProgram>(),
  /** Maintenance reminder defaults (how far ahead, repeat while overdue). */
  fleetSettings: jsonb("fleet_settings").$type<FleetSettings>(),
  /** Who gets paid holidays and what working one pays (see HolidayRules in @crewdesk/shared). */
  holidayRules: jsonb("holiday_rules").$type<HolidayRules>(),
  /** Measure page: admins' own aerial photo sources, and when each automatically found photo appeared. */
  measureImagery: jsonb("measure_imagery").$type<MeasureImagerySettings>(),
  /** Access by area for each role (Settings → Layout Editor): { manager: { payroll: "admin" }, … }. */
  roleAccess: jsonb("role_access").$type<RoleAccess>().notNull().default({}),
  /** The business address on one line (printed on tax forms), kept in step with the boxes below. */
  address: text("address"),
  addressLine1: text("address_line1"),
  addressLine2: text("address_line2"),
  city: text("city"),
  state: text("state"),
  zip: text("zip"),
  /** Company logo in encrypted storage (see lib/storage); shown in the sidebar for everyone. */
  logoKey: text("logo_key"),
  logoUpdatedAt: timestamp("logo_updated_at", { withTimezone: true }),
  /** Contact details shown on Settings → Company info. */
  phone: text("phone"),
  email: text("email"),
  website: text("website"),
  /** The public website (Marketing → Website): requests on or off, open or waiting list, hours, towns served. See shared/website. */
  websiteSettings: jsonb("website_settings").$type<Partial<import("@crewdesk/shared").WebsiteSettings>>(),
  /** When the office first opened Lawn Tips: from then on the site shows the tips kept here, not its own three. */
  websiteTipsStartedAt: timestamp("website_tips_started_at", { withTimezone: true }),
  /** Collect W-4, I-9 and direct deposit in Crewdesk (off when a payroll provider collects them). */
  taxFormsInCrewdesk: boolean("tax_forms_in_crewdesk").notNull().default(true),
  /** Lowest role that can create wiki pages ("employee" = everyone). */
  wikiCreateMin: text("wiki_create_min").notNull().default("admin"),
  /** Location rule for clocking in / out: optional | required | geofence_flag | geofence_block */
  clockInLocation: text("clock_in_location").notNull().default("optional"),
  clockOutLocation: text("clock_out_location").notNull().default("optional"),
  /** Pay schedule (see payPeriods in @crewdesk/shared); null frequency = not set up. */
  payFrequency: text("pay_frequency"),
  payPeriodAnchor: date("pay_period_anchor"),
  paydayOffsetDays: integer("payday_offset_days").notNull().default(5),
  /** Page layouts from the owner's layout editor (see pageLayoutsUpdateSchema). */
  pageLayouts: jsonb("page_layouts").$type<Record<string, Record<string, string[]>>>().notNull().default({}),
  /** Choices for the Job title and Department menus, set by the owner (in their order). */
  jobTitles: jsonb("job_titles").$type<string[]>().notNull().default([]),
  departments: jsonb("departments").$type<string[]>().notNull().default([]),
  /** Other editable drop-down lists (see STORED_LISTS); a missing key means the default list. */
  menuLists: jsonb("menu_lists").$type<Record<string, string[]>>().notNull().default({}),
  /** New wording for fixed choices: { menu: { value: label } } (see LABEL_MENUS). */
  menuLabels: jsonb("menu_labels").$type<Record<string, Record<string, string>>>().notNull().default({}),
  createdAt: createdAt(),
});

export const employees = pgTable(
  "employees",
  {
    id: id(),
    companyId: companyId(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    email: text("email").notNull().unique(),
    phone: text("phone"),
    /** "Don't tell me about incoming texts between these times" (the company's time zone): { start: "21:00", end: "07:00" }. */
    textQuiet: jsonb("text_quiet").$type<{ start: string; end: string }>(),
    /** Dispatch capacity: budgeted hours they can take in a day and (when set) in a week; excluded people don't count toward a crew's. */
    dailyCapacityHours: doublePrecision("daily_capacity_hours").notNull().default(8),
    weeklyCapacityHours: doublePrecision("weekly_capacity_hours"),
    capacityExcluded: boolean("capacity_excluded").notNull().default(false),
    passwordHash: text("password_hash"),
    role: text("role").notNull().default("employee"),
    title: text("title"),
    department: text("department"),
    managerId: uuid("manager_id"),
    employmentType: text("employment_type").notNull().default("full_time"),
    payType: text("pay_type").notNull().default("hourly"),
    payRateCents: integer("pay_rate_cents").notNull().default(0),
    startDate: date("start_date"),
    status: text("status").notNull().default("active"),
    /** Profile photo in encrypted storage (see lib/storage); everyone in the company can see it. */
    photoKey: text("photo_key"),
    photoUpdatedAt: timestamp("photo_updated_at", { withTimezone: true }),
    /** Date of birth, home address and emergency contact: managers and up, and the person themselves, only. */
    dateOfBirth: date("date_of_birth"),
    addressLine1: text("address_line1"),
    addressLine2: text("address_line2"),
    city: text("city"),
    state: text("state"),
    zip: text("zip"),
    emergencyName: text("emergency_name"),
    emergencyRelationship: text("emergency_relationship"),
    emergencyPhone: text("emergency_phone"),
    /** Why someone was made inactive or terminated (managers and up only). Cleared when they're made active again. */
    statusReason: text("status_reason"),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }),
    statusChangedById: uuid("status_changed_by_id"),
    payrollProviderEmployeeId: text("payroll_provider_employee_id"),
    /** When the person agreed to receive texts; null means no texts. */
    smsOptInAt: timestamp("sms_opt_in_at", { withTimezone: true }),
    /** Secret for their calendar subscription link (phone app → Subscribe in Calendar); null until made. */
    calendarToken: text("calendar_token").unique(),
    /** When the latest invite email was sent; null if they were never invited. */
    invitedAt: timestamp("invited_at", { withTimezone: true }),
    /** Bumped to sign the person out of every device; sessions carry the version they were issued with. */
    tokenVersion: integer("token_version").notNull().default(0),
    /** In a test company: the real person this sign-in belongs to (reached by switching, never by password). */
    linkedEmployeeId: uuid("linked_employee_id").references((): AnyPgColumn => employees.id, { onDelete: "cascade" }),
    failedLoginCount: integer("failed_login_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    /** A short PIN for reopening the app on a truck tablet while on the clock (hashed), and its own failed-attempt lock. */
    pinHash: text("pin_hash"),
    pinFailures: integer("pin_failures").notNull().default(0),
    pinLockedUntil: timestamp("pin_locked_until", { withTimezone: true }),
    /** Authenticator-app secret, encrypted (see lib/crypto). Set once two-factor is turned on. */
    totpSecret: text("totp_secret"),
    /** Secret shown during setup, kept until the first code confirms it. */
    totpPendingSecret: text("totp_pending_secret"),
    totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
    /** Last accepted 30-second time step, so a code can't be replayed. */
    totpLastStep: integer("totp_last_step"),
    createdAt: createdAt(),
  },
  (t) => [index("employees_company_idx").on(t.companyId)],
);

export const documents = pgTable("documents", {
  id: id(),
  companyId: companyId(),
  /** Null for company-wide documents such as the handbook. */
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "cascade" }),
  /** Set when the document belongs to an asset (registration, insurance card, manual). */
  assetId: uuid("asset_id").references(() => assets.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category").notNull().default("general"),
  storageKey: text("storage_key").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  requiresSignature: boolean("requires_signature").notNull().default(false),
  signedAt: timestamp("signed_at", { withTimezone: true }),
  signedName: text("signed_name"),
  signedIp: text("signed_ip"),
  uploadedById: uuid("uploaded_by_id").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const timeEntries = pgTable(
  "time_entries",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    clockIn: timestamp("clock_in", { withTimezone: true }).notNull(),
    clockOut: timestamp("clock_out", { withTimezone: true }),
    clockInLat: doublePrecision("clock_in_lat"),
    clockInLng: doublePrecision("clock_in_lng"),
    clockOutLat: doublePrecision("clock_out_lat"),
    clockOutLng: doublePrecision("clock_out_lng"),
    /** Reported GPS accuracy (m), the nearest job site, its distance (m), and a flag if the punch broke the rules. */
    clockInAccuracy: doublePrecision("clock_in_accuracy"),
    clockOutAccuracy: doublePrecision("clock_out_accuracy"),
    clockInSiteId: uuid("clock_in_site_id"),
    clockOutSiteId: uuid("clock_out_site_id"),
    clockInDistance: doublePrecision("clock_in_distance"),
    clockOutDistance: doublePrecision("clock_out_distance"),
    /** "off_site" when a geofence_flag punch was away from every job site. */
    clockInFlag: text("clock_in_flag"),
    clockOutFlag: text("clock_out_flag"),
    note: text("note"),
    /** "lunch" when this punch ended for an unpaid lunch (the next punch is the return from lunch). */
    clockOutReason: text("clock_out_reason"),
    approvedById: uuid("approved_by_id").references(() => employees.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("time_entries_employee_idx").on(t.employeeId, t.clockIn)],
);

/** Paid breaks taken while on the clock: kept for the record, they don't change the hours. */
export const timeBreaks = pgTable(
  "time_breaks",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    timeEntryId: uuid("time_entry_id").notNull().references(() => timeEntries.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("time_breaks_entry_idx").on(t.timeEntryId)],
);

/** Where someone was while clocked in: the phone app records a point every few minutes. */
export const locationPings = pgTable(
  "location_pings",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    timeEntryId: uuid("time_entry_id").notNull().references(() => timeEntries.id, { onDelete: "cascade" }),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    accuracy: doublePrecision("accuracy"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("location_pings_employee_idx").on(t.employeeId, t.recordedAt)],
);

export const ptoPolicies = pgTable("pto_policies", {
  id: id(),
  companyId: companyId(),
  name: text("name").notNull(),
  /** Hours earned per hour worked (0 = none). */
  accrualRate: doublePrecision("accrual_rate").notNull().default(0),
  /** Hours given on each award date (see grantSchedule). */
  annualGrantHours: doublePrecision("annual_grant_hours").notNull().default(0),
  /** none | yearly_date | anniversary | monthly (see ptoAccrual in @crewdesk/shared). */
  grantSchedule: text("grant_schedule").notNull().default("none"),
  grantDate: text("grant_date"),
  grantDayOfMonth: integer("grant_day_of_month"),
  maxBalanceHours: doublePrecision("max_balance_hours"),
  /** Carryover limit: hours above this are removed when the policy year resets (null = no limit). */
  carryoverLimitHours: doublePrecision("carryover_limit_hours"),
  /** yearly_date (on carryoverDate, "MM-DD") | anniversary */
  carryoverReset: text("carryover_reset").notNull().default("yearly_date"),
  carryoverDate: text("carryover_date").notNull().default("01-01"),
  /** When the award / carryover settings last changed; dates before these are never applied retroactively. */
  grantRulesSince: timestamp("grant_rules_since", { withTimezone: true }).notNull().defaultNow(),
  carryoverRulesSince: timestamp("carryover_rules_since", { withTimezone: true }).notNull().defaultNow(),
  /** Higher accrual or awards after N years of service. */
  tiers: jsonb("tiers").$type<PtoTier[]>().notNull().default([]),
  createdAt: createdAt(),
});

/** Append-only ledger; an employee's balance is the sum of their rows. */
export const ptoLedger = pgTable("pto_ledger", {
  id: id(),
  companyId: companyId(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => ptoPolicies.id, { onDelete: "cascade" }),
  hours: doublePrecision("hours").notNull(),
  reason: text("reason").notNull(),
  requestId: uuid("request_id"),
  createdAt: createdAt(),
});

export const ptoRequests = pgTable("pto_requests", {
  id: id(),
  companyId: companyId(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => ptoPolicies.id, { onDelete: "cascade" }),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  hours: doublePrecision("hours").notNull(),
  reason: text("reason"),
  status: text("status").notNull().default("pending"),
  decidedById: uuid("decided_by_id").references(() => employees.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decisionNote: text("decision_note"),
  createdAt: createdAt(),
});

export const jobs = pgTable("jobs", {
  id: id(),
  companyId: companyId(),
  title: text("title").notNull(),
  department: text("department"),
  location: text("location"),
  description: text("description").notNull().default(""),
  payRange: text("pay_range"),
  /** open: switched on (listed on the website); closed or draft: switched off. */
  status: text("status").notNull().default("open"),
  /** The posting as built in the builder; null for a template written before it (its plain parts below stand in). */
  design: jsonb("design").$type<EmailDesign>(),
  /** The posting as the website shows it, drawn from the design when it's saved. */
  body: text("body"),
  /** The posting's parts under their own headings (Job Responsibilities, Qualifications…), after the opening words in `description`: how it was written before the builder. */
  sections: jsonb("sections").$type<JobSection[]>().notNull().default([]),
  /** The posting's last line. */
  closing: text("closing").notNull().default(""),
  /** The employment application's questions; null while it uses the standard ones. */
  application: jsonb("application").$type<FormDef>(),
  /** What the applicant agrees to by signing; null for the standard wording. */
  statement: text("statement"),
  /** The "next available position" line (the website's My Next Career button): one per company. */
  general: boolean("general").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("jobs_general_idx").on(t.companyId).where(sql`${t.general}`)]);

export const applicants = pgTable("applicants", {
  id: id(),
  companyId: companyId(),
  jobId: uuid("job_id")
    .notNull()
    .references(() => jobs.id, { onDelete: "cascade" }),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  notes: text("notes"),
  stage: text("stage").notNull().default("applied"),
  hiredEmployeeId: uuid("hired_employee_id").references(() => employees.id, { onDelete: "set null" }),
  /** Where it came from: website | careers | office. */
  source: text("source"),
  /** The signed application: the questions as asked, the answers, the signature and the statement signed. */
  application: jsonb("application").$type<ApplicationRecord>(),
  signedAt: timestamp("signed_at", { withTimezone: true }),
  signedIp: text("signed_ip"),
  /** The application as a PDF, in file storage. */
  pdfKey: text("pdf_key"),
  pdfBytes: integer("pdf_bytes"),
  createdAt: createdAt(),
}, (t) => [index("applicants_job_idx").on(t.jobId)]);

export interface OnboardingTaskTemplate {
  title: string;
  description?: string;
  assignee: "employee" | "manager" | "admin";
  dueInDays: number;
  /** "none" | "upload" | "sign". Templates saved before this existed use requiresDocument. */
  action?: "none" | "upload" | "sign" | "form";
  /** For "sign": the company document to sign. */
  documentId?: string | null;
  /** For "form": "w4" | "i9" | "direct_deposit" | "i9_section2" */
  formType?: string | null;
  requiresDocument?: boolean;
}

export const onboardingTemplates = pgTable("onboarding_templates", {
  id: id(),
  companyId: companyId(),
  name: text("name").notNull(),
  tasks: jsonb("tasks").$type<OnboardingTaskTemplate[]>().notNull(),
  createdAt: createdAt(),
});

export const onboardingTasks = pgTable("onboarding_tasks", {
  id: id(),
  companyId: companyId(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description"),
  assignee: text("assignee").notNull().default("employee"),
  requiresDocument: boolean("requires_document").notNull().default(false),
  /** "none" (check off), "upload" (done when they upload), "sign" (done when they sign documentId). */
  action: text("action").notNull().default("none"),
  /** The uploaded file, or the document to sign. */
  documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
  /** For "form" tasks: which tax form finishes it. */
  formType: text("form_type"),
  dueDate: date("due_date"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  completedById: uuid("completed_by_id").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const assets = pgTable(
  "assets",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    type: text("type").notNull(),
    make: text("make"),
    model: text("model"),
    year: integer("year"),
    vin: text("vin"),
    serialNumber: text("serial_number"),
    licensePlate: text("license_plate"),
    odometer: doublePrecision("odometer").notNull().default(0),
    engineHours: doublePrecision("engine_hours").notNull().default(0),
    status: text("status").notNull().default("active"),
    assignedEmployeeId: uuid("assigned_employee_id").references(() => employees.id, { onDelete: "set null" }),
    registrationExpires: date("registration_expires"),
    insuranceExpires: date("insurance_expires"),
    /** For total cost of ownership. */
    purchasePriceCents: integer("purchase_price_cents"),
    purchaseDate: date("purchase_date"),
    purchaseOdometer: doublePrecision("purchase_odometer"),
    purchaseHours: doublePrecision("purchase_hours"),
    /** Printed on the asset's QR label. Regenerating it retires old labels. */
    qrCode: text("qr_code").unique().$defaultFn(newAssetCode),
    /** Custom field values (custom_fields), by field id. */
    custom: jsonb("custom").$type<CustomValues>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("assets_company_idx").on(t.companyId)],
);

/**
 * A device's passcode (what unlocks a tablet), encrypted. It has its own table so that no listing of assets, on any
 * page, label or integration, can carry it: it is read only by the routes that show it to an owner or admin.
 */
export const assetPasscodes = pgTable("asset_passcodes", {
  assetId: uuid("asset_id").primaryKey().references(() => assets.id, { onDelete: "cascade" }),
  companyId: companyId(),
  secret: text("secret").notNull(),
  updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const meterReadings = pgTable("meter_readings", {
  id: id(),
  companyId: companyId(),
  assetId: uuid("asset_id")
    .notNull()
    .references(() => assets.id, { onDelete: "cascade" }),
  odometer: doublePrecision("odometer"),
  engineHours: doublePrecision("engine_hours"),
  recordedById: uuid("recorded_by_id").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/** Fuel log: one row per fill-up (gas, diesel, CNG, propane, DEF…). */
export const fuelEntries = pgTable(
  "fuel_entries",
  {
    id: id(),
    companyId: companyId(),
    assetId: uuid("asset_id").notNull().references(() => assets.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    fuelType: text("fuel_type").notNull(),
    /** Gallons (GGE for CNG). */
    quantity: doublePrecision("quantity").notNull(),
    totalCostCents: integer("total_cost_cents").notNull(),
    odometer: doublePrecision("odometer"),
    hours: doublePrecision("hours"),
    fullTank: boolean("full_tank").notNull().default(true),
    vendor: text("vendor"),
    notes: text("notes"),
    /** Receipt photo or PDF in storage. */
    receiptKey: text("receipt_key"),
    receiptMime: text("receipt_mime"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("fuel_entries_asset_idx").on(t.assetId, t.date)],
);

export const maintenanceSchedules = pgTable("maintenance_schedules", {
  id: id(),
  companyId: companyId(),
  assetId: uuid("asset_id")
    .notNull()
    .references(() => assets.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  intervalMiles: doublePrecision("interval_miles"),
  intervalHours: doublePrecision("interval_hours"),
  intervalDays: integer("interval_days"),
  lastServiceDate: date("last_service_date"),
  lastServiceOdometer: doublePrecision("last_service_odometer"),
  lastServiceHours: doublePrecision("last_service_hours"),
  /** Who looks after this service: gets its reminders, and repair orders made from it are assigned to them. */
  assignedToId: uuid("assigned_to_id").references(() => employees.id, { onDelete: "set null" }),
  /** Send the "due soon" reminder this far ahead (null = the company default, else 10% of the interval). */
  remindMilesBefore: doublePrecision("remind_miles_before"),
  remindHoursBefore: doublePrecision("remind_hours_before"),
  remindDaysBefore: integer("remind_days_before"),
  /** Notes for whoever does the service: parts, specs, where to take it… */
  notes: text("notes"),
  createdAt: createdAt(),
});

export const workOrders = pgTable("work_orders", {
  id: id(),
  companyId: companyId(),
  number: integer("number").notNull(),
  assetId: uuid("asset_id")
    .notNull()
    .references(() => assets.id, { onDelete: "cascade" }),
  scheduleId: uuid("schedule_id").references(() => maintenanceSchedules.id, { onDelete: "set null" }),
  inspectionId: uuid("inspection_id"),
  title: text("title").notNull(),
  description: text("description"),
  priority: text("priority").notNull().default("medium"),
  status: text("status").notNull().default("open"),
  assignedToId: uuid("assigned_to_id").references(() => employees.id, { onDelete: "set null" }),
  reportedById: uuid("reported_by_id").references(() => employees.id, { onDelete: "set null" }),
  dueDate: date("due_date"),
  /** Due when the asset's odometer / engine hours reach these (whichever comes first, with the date). */
  dueOdometer: doublePrecision("due_odometer"),
  dueHours: doublePrecision("due_hours"),
  laborHours: doublePrecision("labor_hours"),
  partsCostCents: integer("parts_cost_cents").notNull().default(0),
  laborCostCents: integer("labor_cost_cents").notNull().default(0),
  vendor: text("vendor"),
  resolutionNotes: text("resolution_notes"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  /** The asset's odometer / engine hours when it was completed (maintenance history). */
  completedOdometer: doublePrecision("completed_odometer"),
  completedHours: doublePrecision("completed_hours"),
  createdAt: createdAt(),
});

export interface InspectionItem {
  item: string;
  ok: boolean;
  note?: string;
}

export const inspections = pgTable("inspections", {
  id: id(),
  companyId: companyId(),
  assetId: uuid("asset_id")
    .notNull()
    .references(() => assets.id, { onDelete: "cascade" }),
  inspectorId: uuid("inspector_id").references(() => employees.id, { onDelete: "set null" }),
  odometer: doublePrecision("odometer"),
  engineHours: doublePrecision("engine_hours"),
  items: jsonb("items").$type<InspectionItem[]>().notNull(),
  passed: boolean("passed").notNull(),
  notes: text("notes"),
  createdAt: createdAt(),
});

export const payrollRuns = pgTable("payroll_runs", {
  id: id(),
  companyId: companyId(),
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  provider: text("provider").notNull(),
  status: text("status").notNull(),
  providerReference: text("provider_reference"),
  totals: jsonb("totals").$type<Record<string, number>>(),
  createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/**
 * Access levels by area that differ from a person's role (see permissions in @crewdesk/shared).
 * The "permissions" area holds "admin" for people allowed to manage everyone else's access.
 */
export const employeePermissions = pgTable(
  "employee_permissions",
  {
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    area: text("area").notNull(),
    level: text("level").notNull(),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.area] })],
);

/** Who is asked to approve each pay period once it ends. */
export const payPeriodApprovers = pgTable(
  "pay_period_approvers",
  {
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.employeeId] })],
);

/** A pay period that has ended, created by the scheduler, and its approval. */
export const payPeriods = pgTable(
  "pay_periods",
  {
    id: id(),
    companyId: companyId(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    payday: date("payday").notNull(),
    /**
     * pending | approved | removed. Removed is a pay period the owner deleted (one left over from testing, say): it
     * is on no list or count again. The row itself stays, hidden, so the daily check doesn't record the period again.
     */
    status: text("status").notNull().default("pending"),
    removedById: uuid("removed_by_id").references(() => employees.id, { onDelete: "set null" }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    approvedById: uuid("approved_by_id").references(() => employees.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvalNote: text("approval_note"),
    /** The payroll figures as they were when approved, so later changes (a raise, a corrected rate) don't alter them. */
    approvedLines: jsonb("approved_lines").$type<unknown[]>(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pay_periods_company_start_idx").on(t.companyId, t.periodStart)],
);

/** One-off pay on top of hours (bonus, commission, reimbursement, other), in the pay period its date falls in. */
export const extraPay = pgTable("extra_pay", {
  id: id(),
  companyId: companyId(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  date: date("date").notNull(),
  kind: text("kind").notNull(),
  amountCents: integer("amount_cents").notNull(),
  note: text("note"),
  createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/** Pay rate history: each raise or pay change, from the date it takes effect. employees.payRateCents mirrors today's rate. */
export const payRates = pgTable(
  "pay_rates",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    effectiveDate: date("effective_date").notNull(),
    payType: text("pay_type").notNull(),
    payRateCents: integer("pay_rate_cents").notNull(),
    note: text("note"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("pay_rates_employee_date_idx").on(t.employeeId, t.effectiveDate)],
);

/** Expo push tokens, one row per device. A device moves with whoever last signed in on it. */
export const pushTokens = pgTable(
  "push_tokens",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    platform: text("platform").notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("push_tokens_employee_idx").on(t.employeeId)],
);

/** In-app inbox. Every push is also stored here so web users see the same alerts. */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    link: jsonb("link").$type<NotificationLink>(),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_employee_idx").on(t.employeeId, t.createdAt)],
);

/** Dedupe keys for scheduled alerts so "oil change overdue" is sent once, not every hour. */
export const notificationLog = pgTable("notification_log", {
  key: text("key").primaryKey(),
  companyId: companyId(),
  createdAt: createdAt(),
});

export const shifts = pgTable(
  "shifts",
  {
    id: id(),
    companyId: companyId(),
    /** Null means an open shift any employee can claim. */
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    position: text("position"),
    location: text("location"),
    /** Vehicle or equipment the employee takes on this shift. */
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
    notes: text("notes"),
    /** Drafts are visible to managers only until the week is published. */
    status: text("status").notNull().default("draft"),
    dropRequestedAt: timestamp("drop_requested_at", { withTimezone: true }),
    dropReason: text("drop_reason"),
    createdAt: createdAt(),
  },
  (t) => [index("shifts_company_time_idx").on(t.companyId, t.startsAt), index("shifts_employee_idx").on(t.employeeId, t.startsAt)],
);

/** Per-person, per-category delivery choices. Missing rows mean the defaults. */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    companyId: companyId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    app: boolean("app").notNull().default(true),
    email: text("email").notNull().default("no_app"),
    sms: text("sms").notNull().default("never"),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.category] })],
);

/**
 * Who gets an office notification (OFFICE_NOTICES in @crewdesk/shared), when it isn't everyone it normally goes to:
 * only these people. No row: everyone it normally goes to.
 */
export const notificationAudiences = pgTable(
  "notification_audiences",
  {
    companyId: companyId(),
    kind: text("kind").notNull(),
    employeeIds: uuid("employee_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.kind] })],
);

/**
 * Office notices held for a moment (lib/heldNotices.ts): an accepted estimate that asks for a card waits a few
 * minutes so a card saved in that time goes in the same notice; a card saved on its own waits a minute so where it
 * went and their autopay answer are recorded first. `paymentMethodId` is unique: a card is told about once.
 */
export const heldNotices = pgTable(
  "held_notices",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    estimateId: uuid("estimate_id").references(() => estimates.id, { onDelete: "cascade" }),
    paymentMethodId: uuid("payment_method_id").references(() => customerPaymentMethods.id, { onDelete: "set null" }),
    /** Where the card was saved: "estimate", "card_link", "portal", "payment" (paying an invoice) or "online". */
    via: text("via"),
    invoiceId: uuid("invoice_id"),
    /** The estimate notice as it was when they accepted (title, body, who made the estimate); a card's estimate number. */
    data: jsonb("data").$type<{ title?: string; body?: string; createdById?: string | null; estimateNumber?: number | null }>(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("held_notices_method_idx").on(t.paymentMethodId), index("held_notices_due_idx").on(t.sentAt, t.dueAt), index("held_notices_customer_idx").on(t.customerId)],
);

/** Recurring times someone can't work (see AvailabilityRule in @crewdesk/shared). */
export const availability = pgTable(
  "availability",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** 0 = Sunday … 6 = Saturday */
    weekday: integer("weekday").notNull(),
    startTime: text("start_time"),
    endTime: text("end_time"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("availability_employee_idx").on(t.employeeId)],
);

/** Saved shift presets, e.g. "Morning crew 7:00–15:30, Driver, Truck 12". */
/** What was sent to Bigcapital (one per pay period / repair order), so nothing is posted twice. */
export const accountingPostings = pgTable(
  "accounting_postings",
  {
    id: id(),
    companyId: companyId(),
    /** payroll | work_order | invoice | payment | customer */
    kind: text("kind").notNull(),
    sourceId: uuid("source_id").notNull(),
    /** posted | failed | skipped (e.g. a sample customer outside the test company) */
    status: text("status").notNull(),
    /** Bigcapital's id for the journal / expense. */
    externalId: text("external_id"),
    amountCents: integer("amount_cents").notNull().default(0),
    error: text("error"),
    postedById: uuid("posted_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("accounting_postings_source_idx").on(t.companyId, t.kind, t.sourceId)],
);

/** Training courses (see training.ts in @crewdesk/shared). */
export const courses = pgTable("courses", {
  id: id(),
  companyId: companyId(),
  title: text("title").notNull(),
  description: text("description"),
  category: text("category"),
  published: boolean("published").notNull().default(false),
  passingScore: integer("passing_score").notNull().default(80),
  validityMonths: integer("validity_months"),
  dueDays: integer("due_days"),
  /** none | everyone | titles | departments */
  autoAssign: text("auto_assign").notNull().default("none"),
  autoAssignTo: jsonb("auto_assign_to").$type<string[]>().notNull().default([]),
  selfEnroll: boolean("self_enroll").notNull().default(true),
  createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const courseLessons = pgTable(
  "course_lessons",
  {
    id: id(),
    companyId: companyId(),
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    chapter: text("chapter"),
    title: text("title").notNull(),
    content: text("content").notNull().default(""),
    videoUrl: text("video_url"),
    quiz: jsonb("quiz").$type<QuizQuestion[]>().notNull().default([]),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("course_lessons_course_idx").on(t.courseId, t.position)],
);

/** Someone taking a course. A new one is made each time they're assigned it again (e.g. yearly). */
export const courseEnrollments = pgTable(
  "course_enrollments",
  {
    id: id(),
    companyId: companyId(),
    courseId: uuid("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    assignedById: uuid("assigned_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** manager | auto | self */
    source: text("source").notNull().default("manager"),
    dueDate: date("due_date"),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** Completion lasts until this day (course validity). */
    expiresAt: date("expires_at"),
  },
  (t) => [index("course_enrollments_employee_idx").on(t.employeeId), index("course_enrollments_course_idx").on(t.courseId)],
);

export const lessonProgress = pgTable(
  "lesson_progress",
  {
    id: id(),
    enrollmentId: uuid("enrollment_id").notNull().references(() => courseEnrollments.id, { onDelete: "cascade" }),
    lessonId: uuid("lesson_id").notNull().references(() => courseLessons.id, { onDelete: "cascade" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    quizScore: integer("quiz_score"),
    attempts: integer("attempts").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("lesson_progress_enrollment_lesson_idx").on(t.enrollmentId, t.lessonId)],
);

/** Days an owner/admin set by hand on the attendance calendar (e.g. called in sick, excused). */
export const attendanceOverrides = pgTable(
  "attendance_overrides",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    /** on_time | tardy | early_leave | no_show | sick | excused, or deleted (taken off attendance) */
    status: text("status").notNull(),
    note: text("note"),
    /** Points for this day instead of the usual amount. */
    points: doublePrecision("points"),
    setById: uuid("set_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("attendance_overrides_employee_date_idx").on(t.employeeId, t.date)],
);

/**
 * Performance reviews and disciplinary actions (Reviews & discipline). Drafts are managers-only;
 * shared ones the employee can see and acknowledge. See reviews.ts in @crewdesk/shared.
 */
export const employeeRecords = pgTable(
  "employee_records",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => employees.id, { onDelete: "set null" }),
    /** review | discipline */
    kind: text("kind").notNull(),
    /** Review type (annual, probation…) or disciplinary step (verbal_warning, written_warning…). */
    type: text("type").notNull(),
    date: date("date").notNull(),
    /** Reviews */
    periodStart: date("period_start"),
    periodEnd: date("period_end"),
    rating: integer("rating"),
    strengths: text("strengths"),
    improvements: text("improvements"),
    goals: text("goals"),
    /** Discipline */
    reason: text("reason"),
    incidentDate: date("incident_date"),
    expectations: text("expectations"),
    followUpDate: date("follow_up_date"),
    /** Review summary, or what happened. */
    summary: text("summary").notNull(),
    /** draft | shared | acknowledged */
    status: text("status").notNull().default("draft"),
    sharedAt: timestamp("shared_at", { withTimezone: true }),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    employeeComment: text("employee_comment"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("employee_records_employee_idx").on(t.employeeId)],
);

/** Paid holidays (Time off page). The rule gives each year's date; see holidays.ts in @crewdesk/shared. */
export const holidays = pgTable("holidays", {
  id: id(),
  companyId: companyId(),
  name: text("name").notNull(),
  rule: jsonb("rule").$type<HolidayRule>().notNull(),
  hours: doublePrecision("hours").notNull().default(8),
  /** nearest (weekend → Friday/Monday) | none */
  observe: text("observe").notNull().default("nearest"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const shiftTemplates = pgTable("shift_templates", {
  id: id(),
  companyId: companyId(),
  name: text("name").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  position: text("position"),
  location: text("location"),
  assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
  notes: text("notes"),
  createdAt: createdAt(),
});

/** One-time backup codes for two-factor sign-in, stored as SHA-256 hashes. */
export const recoveryCodes = pgTable("recovery_codes", {
  id: id(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/** Emailed one-time links: password resets and new-hire invites. Only a hash of the token is stored. */
export const passwordResets = pgTable("password_resets", {
  id: id(),
  /** "reset" or "invite" */
  purpose: text("purpose").notNull().default("reset"),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
});

/**
 * W-4, I-9 and direct deposit forms filled out in Crewdesk. The answers (which
 * include Social Security and bank account numbers) are encrypted; only the
 * employee and admins can open them, and every view is logged.
 * A newer form of the same type supersedes the old one; old ones are kept for
 * record retention (W-4: 4 years; I-9: 3 years after hire or 1 year after
 * leaving, whichever is later).
 */
export const taxForms = pgTable(
  "tax_forms",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    /** "submitted"; an I-9 becomes "completed" once an admin finishes Section 2. */
    status: text("status").notNull().default("submitted"),
    data: text("data").notNull(),
    /** Last 4 of SSN / account, for lists without decrypting. */
    summary: text("summary"),
    signedName: text("signed_name").notNull(),
    signedAt: timestamp("signed_at", { withTimezone: true }).notNull(),
    signedIp: text("signed_ip"),
    signedUserAgent: text("signed_user_agent"),
    /** I-9 Section 2 (employer), encrypted. */
    employerData: text("employer_data"),
    employerSignedName: text("employer_signed_name"),
    employerSignedAt: timestamp("employer_signed_at", { withTimezone: true }),
    employerSignedById: uuid("employer_signed_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** When an admin entered it into payroll (for manual payroll). */
    processedAt: timestamp("processed_at", { withTimezone: true }),
    processedById: uuid("processed_by_id").references(() => employees.id, { onDelete: "set null" }),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("tax_forms_employee_idx").on(t.employeeId, t.type)],
);

/** Who opened which sensitive record, and when. */
export const sensitiveAccessLog = pgTable("sensitive_access_log", {
  id: id(),
  companyId: companyId(),
  viewerId: uuid("viewer_id").references(() => employees.id, { onDelete: "set null" }),
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "cascade" }),
  taxFormId: uuid("tax_form_id").references(() => taxForms.id, { onDelete: "cascade" }),
  /** For a device passcode that was shown, set or removed. */
  assetId: uuid("asset_id").references(() => assets.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  ip: text("ip"),
  createdAt: createdAt(),
});

/** The office's notes about an employee. The employee is never shown them. */
export const employeeNotes = pgTable(
  "employee_notes",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorId: uuid("author_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    /** Set when its words are changed. */
    editedAt: timestamp("edited_at", { withTimezone: true }),
  },
  (t) => [index("employee_notes_employee_idx").on(t.employeeId)],
);

/**
 * Company wiki. viewMin/editMin are the lowest role that can see/edit the
 * page ("employee" = everyone). Deleted pages are kept (deletedAt) so they
 * can be recovered.
 */
export const wikiPages = pgTable(
  "wiki_pages",
  {
    id: id(),
    companyId: companyId(),
    parentId: uuid("parent_id"),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    viewMin: text("view_min").notNull().default("employee"),
    editMin: text("edit_min").notNull().default("admin"),
    pinned: boolean("pinned").notNull().default(false),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("wiki_pages_company_idx").on(t.companyId, t.parentId)],
);

/** Every saved version of a wiki page. */
export const wikiRevisions = pgTable(
  "wiki_revisions",
  {
    id: id(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => wikiPages.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    note: text("note"),
    editedById: uuid("edited_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("wiki_revisions_page_idx").on(t.pageId, t.createdAt)],
);

/** Places people may clock in/out: the yard, the shop, client properties. */
export const jobSites = pgTable("job_sites", {
  id: id(),
  companyId: companyId(),
  name: text("name").notNull(),
  address: text("address"),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  radiusMeters: integer("radius_meters").notNull().default(150),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

/** Spray Mix Calculator sheets (e.g. "Truck 2gal/1000ft" at 87.12 gal/acre). See computeMix in @crewdesk/shared. */
export const mixSheets = pgTable("mix_sheets", {
  id: id(),
  companyId: companyId(),
  name: text("name").notNull(),
  gallonsPerAcre: doublePrecision("gallons_per_acre").notNull(),
  defaultTankGallons: doublePrecision("default_tank_gallons").notNull(),
  notes: text("notes"),
  sortOrder: integer("sort_order").notNull().default(0),
  updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
});

export const mixProducts = pgTable("mix_products", {
  id: id(),
  sheetId: uuid("sheet_id")
    .notNull()
    .references(() => mixSheets.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  ratePerAcre: doublePrecision("rate_per_acre").notNull(),
  unit: text("unit").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** Products: chemicals and fertilizers, each listed once, for budgeting and chemical records. */
export const products = pgTable(
  "products",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    productType: text("product_type").notNull().default("other"),
    epaRegNo: text("epa_reg_no"),
    restrictedUse: boolean("restricted_use").notNull().default(false),
    signalWord: text("signal_word").notNull().default("none"),
    reiHours: doublePrecision("rei_hours"),
    /** What it's for (weeds, pests or diseases), ticked from the company's list: each record's target pest. */
    targets: text("targets").array().notNull().default(sql`'{}'::text[]`),
    /** Rates, costs and amounts used are kept in this unit (one of MIX_UNITS). */
    useUnit: text("use_unit").notNull(),
    purchaseUnitName: text("purchase_unit_name"),
    /** How many use units one purchase unit holds. */
    purchaseUnitSize: doublePrecision("purchase_unit_size"),
    labelMaxPer1000: doublePrecision("label_max_per_1000"),
    /** The label maximum as typed ("4 pt per acre"); labelMaxPer1000 is worked out from it. */
    labelMaxEntered: jsonb("label_max_entered").$type<EnteredRate>(),
    /** What one purchase unit holds, as typed ("2.5 gal"); purchaseUnitSize is worked out from it. */
    purchaseSizeEntered: jsonb("purchase_size_entered").$type<EnteredAmount>(),
    /** In the after-application notice (email, text or printed): watering-in, keep pets off … */
    customerNote: text("customer_note"),
    trackRecords: boolean("track_records").notNull().default(true),
    /** When the label requires a specific adjuvant or drift agent (ODAFF items 13–14), its name. */
    requiredAdjuvant: text("required_adjuvant"),
    requiredDriftAgent: text("required_drift_agent"),
    active: boolean("active").notNull().default(true),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("products_company_idx").on(t.companyId, t.name)],
);

/** Named application rates of a product (Low / Med / High, Round 1 …), per 1,000 sq ft in its use unit. */
export const productRates = pgTable(
  "product_rates",
  {
    id: id(),
    productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    amountPer1000: doublePrecision("amount_per_1000").notNull(),
    /** The rate as typed, per acre or per 1,000 sq ft ("2 pt per acre"); amountPer1000 is worked out from it. */
    entered: jsonb("entered").$type<EnteredRate>(),
    method: text("method").notNull().default("truck_spray"),
    carrierGalPer1000: doublePrecision("carrier_gal_per_1000"),
    /** The application method this rate is for (Chemical Tracking); its spray volume is the carrier. */
    applicationMethodId: uuid("application_method_id").references(() => applicationMethods.id, { onDelete: "set null" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("product_rates_product_idx").on(t.productId)],
);

/** What a product costs, from a date on; the latest on or before a day is the cost that day. */
export const productCosts = pgTable(
  "product_costs",
  {
    id: id(),
    productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    costPerPurchaseUnitCents: integer("cost_per_purchase_unit_cents").notNull(),
    vendor: text("vendor"),
    effectiveFrom: date("effective_from").notNull(),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("product_costs_product_idx").on(t.productId, t.effectiveFrom)],
);

/** Products a service applies, at one of their rates; budgets material and, on completion, what a visit used. */
export const serviceProducts = pgTable(
  "service_products",
  {
    id: id(),
    serviceTypeId: uuid("service_type_id").notNull().references(() => serviceTypes.id, { onDelete: "cascade" }),
    productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    productRateId: uuid("product_rate_id").notNull().references(() => productRates.id, { onDelete: "restrict" }),
    startDate: date("start_date"),
    endDate: date("end_date"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("service_products_service_idx").on(t.serviceTypeId), index("service_products_rate_idx").on(t.productRateId)],
);

/**
 * What a completed visit applied, with its cost saved at completion so reports never change when a
 * price does: the amount, the cost per use unit in force on the visit's day, and which cost that was.
 */
export const visitProducts = pgTable(
  "visit_products",
  {
    id: id(),
    companyId: companyId(),
    visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
    serviceTypeId: uuid("service_type_id").references(() => serviceTypes.id, { onDelete: "set null" }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    productRateId: uuid("product_rate_id").references(() => productRates.id, { onDelete: "set null" }),
    productCostId: uuid("product_cost_id").references(() => productCosts.id, { onDelete: "restrict" }),
    /** As they were at completion. */
    productName: text("product_name").notNull(),
    epaRegNo: text("epa_reg_no"),
    rateName: text("rate_name"),
    amountPer1000: doublePrecision("amount_per_1000").notNull(),
    areaSqFt: doublePrecision("area_sq_ft").notNull(),
    amount: doublePrecision("amount").notNull(),
    unit: text("unit").notNull(),
    /** Null when the product had no cost on that day. */
    costPerUseUnitCents: doublePrecision("cost_per_use_unit_cents"),
    costCents: integer("cost_cents"),
    costDate: date("cost_date").notNull(),
    /** How it was applied: one of Chemical Tracking's application methods (its spray volume, or dry). */
    applicationMethodId: uuid("application_method_id").references(() => applicationMethods.id, { onDelete: "set null" }),
    methodName: text("method_name"),
    carrierGalPer1000: doublePrecision("carrier_gal_per_1000"),
    /** The mix it was applied as part of (Chemical Tracking → Mixes), if any. */
    mixName: text("mix_name"),
    /** What it was applied to (TREATED_AREAS); null on rows saved before treated areas. */
    treatedArea: text("treated_area"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("visit_products_visit_idx").on(t.visitId), index("visit_products_company_product_idx").on(t.companyId, t.productId), index("visit_products_cost_idx").on(t.productCostId)],
);

/** Employees chosen by an admin to edit mix sheets (admins can always edit). */
export const mixEditors = pgTable(
  "mix_editors",
  {
    companyId: companyId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.employeeId] })],
);

/** Who changed what on a mix sheet: rates are doses, so every change is kept. */
export const mixChanges = pgTable(
  "mix_changes",
  {
    id: id(),
    companyId: companyId(),
    sheetId: uuid("sheet_id"),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
    summary: text("summary").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("mix_changes_sheet_idx").on(t.sheetId, t.createdAt)],
);

/** Property measurements from the Measure page: turf areas, cut-outs and lines traced on aerial photos. */
export const measurements = pgTable(
  "measurements",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    address: text("address"),
    notes: text("notes"),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    zoom: integer("zoom").notNull(),
    /** Which photo the shapes were traced on, e.g. "Oklahoma 2025 leaf-off (Feb–Mar 2025)". */
    imagery: text("imagery"),
    /** The pin on the house. */
    pinLat: doublePrecision("pin_lat"),
    pinLng: doublePrecision("pin_lng"),
    shapes: jsonb("shapes").$type<MeasureShape[]>().notNull(),
    /** Areas minus cut-outs, in square feet (kept for the list and sorting). */
    netSqFt: doublePrecision("net_sq_ft").notNull().default(0),
    /** Front- and back-yard areas minus cut-outs, in square feet (null until worked out for older rows). */
    frontSqFt: doublePrecision("front_sq_ft"),
    backSqFt: doublePrecision("back_sq_ft"),
    /** "office", or "customer" when they shaded it themselves on the website's instant estimate. */
    drawnBy: text("drawn_by").notNull().default("office"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("measurements_company_idx").on(t.companyId, t.updatedAt)],
);

/**
 * Oklahoma 911 address points (OKMaps) for the counties companies work in, kept locally so address search is
 * instant; refreshed about monthly. Public data, shared by all companies. `key` is addressKey() in @crewdesk/shared.
 */
export const addressPoints = pgTable(
  "address_points",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    county: text("county").notNull(),
    key: text("key").notNull(),
    fullAddress: text("full_address").notNull(),
    city: text("city"),
    zip: text("zip"),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
  },
  (t) => [index("address_points_key_idx").on(t.key.op("text_pattern_ops")), index("address_points_county_idx").on(t.county)],
);

/** When each county's address points were last downloaded. */
export const addressCounties = pgTable("address_counties", {
  county: text("county").primaryKey(),
  count: integer("count").notNull().default(0),
  loadedAt: timestamp("loaded_at", { withTimezone: true }),
  /** "loading" while downloading; the last error if it failed. */
  status: text("status"),
  error: text("error"),
});

/* ───────────── Customers and properties (customer system, Phase 1) ───────────── */

/** Tags for customers and properties: a managed list, so the same thing isn't tagged three ways. */
export const crmTags = pgTable(
  "crm_tags",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    color: text("color").notNull().default("gray"),
    description: text("description"),
    archived: boolean("archived").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("crm_tags_company_name_idx").on(t.companyId, sql`lower(${t.name})`)],
);

/** The cancellation drop-down: admins add, rename, reorder and retire reasons. */
export const cancellationReasons = pgTable(
  "cancellation_reasons",
  {
    id: id(),
    companyId: companyId(),
    label: text("label").notNull(),
    /** "customer" or "company" (e.g. non-payment). */
    initiatedBy: text("initiated_by").notNull().default("customer"),
    commentRequired: boolean("comment_required").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    retired: boolean("retired").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("cancellation_reasons_company_idx").on(t.companyId, t.sortOrder)],
);

export const customers = pgTable(
  "customers",
  {
    id: id(),
    companyId: companyId(),
    /** Customer number, per company (e.g. 1001). */
    number: integer("number").notNull(),
    kind: text("kind").notNull().default("residential"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    companyName: text("company_name"),
    email: text("email"),
    /** Bill to email: invoices, receipts and billing notices go here instead of `email` (blank: `email`). */
    billingEmail: text("billing_email"),
    phone: text("phone"),
    altPhone: text("alt_phone"),
    /** They replied STOP: no texts until they reply START. */
    textOptOutAt: timestamp("text_opt_out_at", { withTimezone: true }),
    /** Agreed to offers and news by text, and when (blank: hasn't). How they agreed is in customer_consents. A STOP reply clears it. */
    textOffersAt: timestamp("text_offers_at", { withTimezone: true }),
    /** When they agreed to texts about their own service (reminders, invoices, estimates); the record is in customer_consents. */
    textServiceAt: timestamp("text_service_at", { withTimezone: true }),
    billingStreet: text("billing_street"),
    billingCity: text("billing_city"),
    billingState: text("billing_state").notNull().default("OK"),
    billingZip: text("billing_zip"),
    /** Any of "email", "paper", "text". */
    delivery: text("delivery").array().notNull().default(sql`ARRAY['email']::text[]`),
    /** Preferred contact for messages that aren't an invoice or estimate: any of "text", "email", "call". Empty: it follows `delivery`. */
    preferredContact: text("preferred_contact").array().notNull().default(sql`'{}'::text[]`),
    source: text("source"),
    poRequired: boolean("po_required").notNull().default(false),
    /** Sales tax: exempt customers pay none (with their exemption certificate number); or their own rate. */
    taxExempt: boolean("tax_exempt").notNull().default(false),
    taxExemptNumber: text("tax_exempt_number"),
    taxRate: doublePrecision("tax_rate"),
    notes: text("notes"),
    /** "lead", "active" or "cancelled". */
    status: text("status").notNull().default("active"),
    tagIds: uuid("tag_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    /** Automations turned off for this customer (their page → Automations). */
    automationOffIds: uuid("automation_off_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    /** Made by the sample-customer button, so they can be removed in one go. */
    sample: boolean("sample").notNull().default(false),
    stripeCustomerId: text("stripe_customer_id"),
    bigcapitalCustomerId: integer("bigcapital_customer_id"),
    /** When they used the unsubscribe link in an email sent to many customers (invoices and receipts still go). */
    emailOptOutAt: timestamp("email_opt_out_at", { withTimezone: true }),
    /** Before a visit: "none", "text" (text ahead) or "call" (call ahead). */
    notifyBefore: text("notify_before").notNull().default("none"),
    /** Card on file not required for any of their properties: why, who, when. */
    cardExemptReason: text("card_exempt_reason"),
    cardExemptById: uuid("card_exempt_by_id"),
    cardExemptAt: timestamp("card_exempt_at", { withTimezone: true }),
    /** Charge their default card or bank account on file when an invoice is sent. */
    autopay: boolean("autopay").notNull().default(true),
    /**
     * How they usually pay (Main Info): autopay, card on file, online, check, cash or other. Autopay here keeps
     * `autopay` on; anything else keeps it off. Properties can choose their own.
     */
    preferredPayment: text("preferred_payment").notNull().default("autopay"),
    /** Mr., Mrs., Dr. ... (shown with their name on letters). */
    title: text("title"),
    county: text("county"),
    /** Defaults for their new invoices and estimates (like Homeworks' Discount % and Defaults box). */
    discountPercent: doublePrecision("discount_percent").notNull().default(0),
    invoiceNotes: text("invoice_notes"),
    /** Days to pay (blank: the company's usual terms). */
    termsDays: integer("terms_days"),
    /** Late fees: "default" (the company's), "none", or "custom" (lateFeeRules). */
    lateFeeMode: text("late_fee_mode").notNull().default("default"),
    lateFeeRules: jsonb("late_fee_rules").$type<LateFeeRule[]>(),
    /** Auto-sending invoices: "default" (the company's), "off", or "custom" (autoSendSchedule). */
    autoSendMode: text("auto_send_mode").notNull().default("default"),
    autoSendSchedule: jsonb("auto_send_schedule").$type<SendSchedule>(),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** Custom field values (custom_fields), by field id. */
    custom: jsonb("custom").$type<CustomValues>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("customers_company_number_idx").on(t.companyId, t.number),
    index("customers_company_status_idx").on(t.companyId, t.status),
    index("customers_tags_idx").using("gin", t.tagIds),
  ],
);

/** Extra people on an account (spouse, property manager, accounts payable), and who gets invoices. */
export const customerContacts = pgTable(
  "customer_contacts",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    relation: text("relation"),
    email: text("email"),
    /** Their cell phone (the number texts go to). */
    phone: text("phone"),
    otherPhone: text("other_phone"),
    getsInvoices: boolean("gets_invoices").notNull().default(false),
    /** Gets the customer's service notifications too (the reminder before a visit, On my way, and the rest), as the customer does. */
    notify: boolean("notify").notNull().default(false),
    /** When they agreed to texts about the service (null: no agreement on file). Changes are on the customer's consent record. */
    textServiceAt: timestamp("text_service_at", { withTimezone: true }),
    /** They replied STOP to a text: no more texts to them until they reply START. */
    textOptOutAt: timestamp("text_opt_out_at", { withTimezone: true }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("customer_contacts_customer_idx").on(t.customerId)],
);

export const properties = pgTable(
  "properties",
  {
    id: id(),
    companyId: companyId(),
    name: text("name"),
    /** Residential, Commercial, HOA… (the company's Property Types list). Filled from the bill-to's kind when it was added. */
    propertyType: text("property_type").default("Residential"),
    street: text("street").notNull(),
    city: text("city"),
    state: text("state").notNull().default("OK"),
    zip: text("zip"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    /** When the address was last looked up for a pin and not found (so the catch-up doesn't keep asking, and the property can say so). */
    pinLookupAt: timestamp("pin_lookup_at", { withTimezone: true }),
    /** Map Code (MC): the code of the outline (map_codes) the pin is inside, once automatic map codes are on; or typed by hand. */
    mapCode: text("map_code"),
    /** Typed by hand: automatic map codes leave it alone. */
    mapCodeManual: boolean("map_code_manual").notNull().default(false),
    lawnSqFt: doublePrecision("lawn_sq_ft"),
    frontSqFt: doublePrecision("front_sq_ft"),
    backSqFt: doublePrecision("back_sq_ft"),
    /** Measured area that is neither front nor back. */
    otherSqFt: doublePrecision("other_sq_ft"),
    /** The saved Property Measure the lawn size came from. */
    measurementId: uuid("measurement_id").references(() => measurements.id, { onDelete: "set null" }),
    gateCode: text("gate_code"),
    /** Sales tax rate where the property is (null: the customer's, else the company default). */
    taxRate: doublePrecision("tax_rate"),
    pets: text("pets"),
    /** "Always assign to …" (the crew or truck). */
    preferredCrewId: uuid("preferred_crew_id"),
    /** How this property pays (Property Info); blank: the same as its customer (Main Info). */
    preferredPayment: text("preferred_payment"),
    /** The card or bank account this property pays with (property managers paying from different accounts); blank: the customer's default. */
    paymentMethodId: uuid("payment_method_id").references((): AnyPgColumn => customerPaymentMethods.id, { onDelete: "set null" }),
    /** Where this property's invoices, receipts and billing notices are emailed (blank: the bill-to customer's bill to email, else their email). */
    billingEmail: text("billing_email"),
    /** Overrides the customer's: "none", "text" or "call". */
    notifyBefore: text("notify_before"),
    /**
     * Where to treat (PROPERTY_TREAT): the master for every service priced from the whole lawn here, unless the
     * customer's package, the package or the service says otherwise (resolveLawnArea). Null: the entire lawn.
     */
    lawnArea: text("lawn_area"),
    /** After a chemical application: "email", "text", "printed" or "none" (Chemical Tracking notices). */
    chemicalNotice: text("chemical_notice").notNull().default("none"),
    /** Card on file not required for this property: why, who, when. */
    cardExemptReason: text("card_exempt_reason"),
    cardExemptById: uuid("card_exempt_by_id"),
    cardExemptAt: timestamp("card_exempt_at", { withTimezone: true }),
    accessNotes: text("access_notes"),
    notes: text("notes"),
    /** "active" (being serviced), "lead" (not serviced yet: a lead's address, or one asked about) or "cancelled" (inactive). */
    status: text("status").notNull().default("active"),
    tagIds: uuid("tag_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    /** Automations turned off for this property (its page → Automations): ones about a work order, estimate, invoice, payment or to-do here. */
    automationOffIds: uuid("automation_off_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    sample: boolean("sample").notNull().default(false),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** Custom field values (custom_fields), by field id. */
    custom: jsonb("custom").$type<CustomValues>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("properties_company_status_idx").on(t.companyId, t.status),
    index("properties_company_map_code_idx").on(t.companyId, t.mapCode),
    index("properties_tags_idx").using("gin", t.tagIds),
  ],
);

/**
 * Map Codes (MC): the service area, drawn as outlines on the map by owners and admins. Each has a code
 * ("801"), a name ("Central Norman") and a colour. Outlines never overlap: one saved over a neighbour is
 * trimmed to the neighbour's edge. With automatic map codes on (companies.map_codes_auto), a property's
 * Map Code is the code of the outline its pin is inside.
 */
export const mapCodes = pgTable(
  "map_codes",
  {
    id: id(),
    companyId: companyId(),
    code: text("code").notNull(),
    name: text("name"),
    color: text("color").notNull(),
    /** Added as a line to every work order made for a property with this code (0: none). */
    tripChargeCents: integer("trip_charge_cents").notNull().default(0),
    /** Pieces → rings (the edge, then holes) → [lat, lng] corners. */
    outline: jsonb("outline").$type<import("@crewdesk/shared").MapOutline>().notNull(),
    createdById: uuid("created_by_id").references((): AnyPgColumn => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("map_codes_company_code_idx").on(t.companyId, sql`upper(${t.code})`)],
);

/**
 * Contacts on a property who aren't customers: tenants, an on-site manager, a neighbor with the key.
 * No account and no invoices; who to reach about the address. "Moved out" sets the end date and
 * keeps the record as history.
 */
export const propertyContacts = pgTable(
  "property_contacts",
  {
    id: id(),
    companyId: companyId(),
    propertyId: uuid("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    firstName: text("first_name"),
    lastName: text("last_name"),
    nickname: text("nickname"),
    /** First and last name together (the nickname when that's all there is), kept for lists and the search box. */
    name: text("name").notNull(),
    /** Contact type: "Tenant", "Property manager" … (the company's own list). */
    relation: text("relation").notNull().default("Tenant"),
    email: text("email"),
    homePhone: text("home_phone"),
    workPhone: text("work_phone"),
    cellPhone: text("cell_phone"),
    otherPhone: text("other_phone"),
    fax: text("fax"),
    /** The number to show first: cell, then home, work, other. */
    phone: text("phone"),
    /** "call", "text" or "email": how they'd rather be reached, and how notifications go to them. */
    formOfContact: text("form_of_contact"),
    birthday: date("birthday"),
    notes: text("notes"),
    /** Gets this property's service notifications (pre-visit and after a chemical application). */
    notify: boolean("notify").notNull().default(false),
    /** When they agreed to texts about the service (null: no agreement on file). Changes are on the bill-to's consent record. */
    textServiceAt: timestamp("text_service_at", { withTimezone: true }),
    /** They replied STOP to a text: no more texts until they reply START. */
    textOptOutAt: timestamp("text_opt_out_at", { withTimezone: true }),
    startDate: date("start_date"),
    /** The last day; null while current. */
    endDate: date("end_date"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("property_contacts_property_idx").on(t.propertyId), index("property_contacts_company_idx").on(t.companyId)],
);

/**
 * Which customers are on a property and as what: one current bill-to (who's invoiced) and any
 * residents. Ended assignments stay as history; a property's past invoices stay with the old customer.
 */
export const propertyAssignments = pgTable(
  "property_assignments",
  {
    id: id(),
    companyId: companyId(),
    propertyId: uuid("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    /** "bill_to" or "resident". */
    role: text("role").notNull(),
    startDate: date("start_date").notNull(),
    /** The last day; null while current. */
    endDate: date("end_date"),
    createdAt: createdAt(),
  },
  (t) => [
    index("property_assignments_property_idx").on(t.propertyId),
    index("property_assignments_customer_idx").on(t.customerId),
    uniqueIndex("property_assignments_one_bill_to_idx").on(t.propertyId).where(sql`${t.role} = 'bill_to' and ${t.endDate} is null`),
  ],
);

/** Each cancellation (and any reactivation) of a customer or property, for reports and win-back lists. */
export const cancellations = pgTable(
  "cancellations",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "cascade" }),
    reasonId: uuid("reason_id").references(() => cancellationReasons.id, { onDelete: "set null" }),
    /** The reason's wording at the time, in case it's renamed later. */
    reasonLabel: text("reason_label").notNull(),
    effectiveDate: date("effective_date").notNull(),
    comment: text("comment"),
    byId: uuid("by_id").references(() => employees.id, { onDelete: "set null" }),
    reactivatedAt: timestamp("reactivated_at", { withTimezone: true }),
    reactivatedById: uuid("reactivated_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** A package that was cancelled (on its own, or with its customer or property): the row is that package's reason. */
    propertyPackageId: uuid("property_package_id").references((): AnyPgColumn => propertyPackages.id, { onDelete: "cascade" }),
    /** What went with it (work orders, packages, autopay) and the money left on the account. Null on older rows and on a package's own. */
    effects: jsonb("effects").$type<CancelEffects>(),
    /** A cancelled customer's money left on the account: the office decided what to do with it (off the needs-attention list). */
    moneyHandledAt: timestamp("money_handled_at", { withTimezone: true }),
    moneyHandledById: uuid("money_handled_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("cancellations_company_idx").on(t.companyId, t.effectiveDate), index("cancellations_package_idx").on(t.propertyPackageId)],
);

/**
 * A card or bank account a customer saved with Stripe for later payments (the details stay at
 * Stripe; this keeps Stripe's id and what to show, e.g. "Visa ·· 4242, expires 04/28").
 */
export const customerPaymentMethods = pgTable(
  "customer_payment_methods",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    stripePaymentMethodId: text("stripe_payment_method_id").notNull(),
    /** "card" or "ach". */
    type: text("type").notNull(),
    brand: text("brand"),
    last4: text("last4"),
    expMonth: integer("exp_month"),
    expYear: integer("exp_year"),
    bankName: text("bank_name"),
    accountType: text("account_type"),
    isDefault: boolean("is_default").notNull().default(false),
    /** "customer" (portal) or "office". */
    addedBy: text("added_by").notNull().default("customer"),
    /** Its last charge didn't go through (when, and why); cleared when a later one does. */
    lastFailedAt: timestamp("last_failed_at", { withTimezone: true }),
    lastFailReason: text("last_fail_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("customer_payment_methods_stripe_idx").on(t.stripePaymentMethodId),
    index("customer_payment_methods_customer_idx").on(t.customerId),
  ],
);

/**
 * What a customer agreed to, and when they took it back: automatic payments ("autopay") and offers by text
 * ("text_offers"). One row each time, never changed: the proof if a charge or a text is questioned.
 */
export const customerConsents = pgTable(
  "customer_consents",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    /** Set when it's about one property's own way of paying. */
    propertyId: uuid("property_id").references((): AnyPgColumn => properties.id, { onDelete: "set null" }),
    /**
     * "autopay", "text_offers", "text_service", or "text_copy" (someone who called asked for a copy of one invoice or
     * estimate by text, at the number below).
     */
    kind: text("kind").notNull(),
    /** The number a text agreement was for (blank on older rows: the customer's own). */
    phone: text("phone"),
    /** Set when it was one of their contacts who agreed, not the customer. */
    customerContactId: uuid("customer_contact_id").references((): AnyPgColumn => customerContacts.id, { onDelete: "set null" }),
    propertyContactId: uuid("property_contact_id").references((): AnyPgColumn => propertyContacts.id, { onDelete: "set null" }),
    /** True: agreed (turned on). False: taken back (turned off). */
    granted: boolean("granted").notNull(),
    /** Where it happened: "portal", "estimate", "pay_link", "office", "text" (a STOP reply) or "crewdesk" (a rule of Crewdesk's own). */
    source: text("source").notNull(),
    /** The office person who recorded it (blank: the customer themselves, or Crewdesk). */
    byEmployeeId: uuid("by_employee_id").references(() => employees.id, { onDelete: "set null" }),
    /** The customer's own device, when they did it themselves. */
    ip: text("ip"),
    userAgent: text("user_agent"),
    /** The exact words they agreed to; for the office or Crewdesk, what was done. */
    wording: text("wording"),
    /** The card or bank account it was about ("Visa ·· 4242"). */
    method: text("method"),
    createdAt: createdAt(),
  },
  (t) => [index("customer_consents_customer_idx").on(t.customerId, t.kind, t.createdAt)],
);

/**
 * Invoice layouts (Resources → Templates → Invoice Layout): what the invoice shows, what it's called and how it
 * looks. Invoices print in the published `layout`; the editor works on `draft`, which nothing uses
 * until it's published. One per company for now (`isDefault`); the table allows more later.
 */
export const invoiceLayouts = pgTable(
  "invoice_layouts",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull().default("Invoice layout"),
    isDefault: boolean("is_default").notNull().default(true),
    /** What invoices print in. Null until the first Publish: Crewdesk's own layout until then. */
    layout: jsonb("layout").$type<InvoiceLayout>(),
    /** Changes being worked on in the editor. */
    draft: jsonb("draft").$type<InvoiceLayout>(),
    draftAt: timestamp("draft_at", { withTimezone: true }),
    draftById: uuid("draft_by_id").references(() => employees.id, { onDelete: "set null" }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedById: uuid("published_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("invoice_layouts_default_idx").on(t.companyId).where(sql`${t.isDefault}`)],
);

/** Every layout that was published, newest first, so an earlier one can be brought back. */
export const invoiceLayoutVersions = pgTable(
  "invoice_layout_versions",
  {
    id: id(),
    companyId: companyId(),
    layoutId: uuid("layout_id").notNull().references(() => invoiceLayouts.id, { onDelete: "cascade" }),
    layout: jsonb("layout").$type<InvoiceLayout>().notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
    publishedById: uuid("published_by_id").references(() => employees.id, { onDelete: "set null" }),
  },
  (t) => [index("invoice_layout_versions_layout_idx").on(t.layoutId, t.publishedAt)],
);

/** Each late fee step added to an invoice (once per step), and whether the office waived it. */
export const invoiceLateFees = pgTable(
  "invoice_late_fees",
  {
    id: id(),
    companyId: companyId(),
    invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
    days: integer("days").notNull(),
    amountCents: integer("amount_cents").notNull(),
    lineId: uuid("line_id").references(() => invoiceLines.id, { onDelete: "set null" }),
    waivedAt: timestamp("waived_at", { withTimezone: true }),
    waivedById: uuid("waived_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("invoice_late_fees_step_idx").on(t.invoiceId, t.days)],
);

/** Notes on a customer (like Homeworks' Call Notes): a call or a note, who wrote it, who was told, and any follow-up to-do. */
export const customerNotes = pgTable(
  "customer_notes",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    /** "call" or "note". */
    kind: text("kind").notNull().default("call"),
    body: text("body").notNull(),
    notifiedIds: uuid("notified_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    todoId: uuid("todo_id").references(() => todos.id, { onDelete: "set null" }),
    byId: uuid("by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("customer_notes_customer_idx").on(t.customerId, t.createdAt)],
);

/** Photos and documents on a customer (like Homeworks' Photos / Documents). */
export const customerFiles = pgTable(
  "customer_files",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    caption: text("caption"),
    uploadedById: uuid("uploaded_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("customer_files_customer_idx").on(t.customerId)],
);

/** An estimate (quote) for a customer, like Homeworks': numbered from 1000, sent with a link to accept online. */
export const estimates = pgTable(
  "estimates",
  {
    id: id(),
    companyId: companyId(),
    number: integer("number").notNull(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    title: text("title"),
    /** draft, sent (pending), accepted, declined, changes (changes requested). */
    status: text("status").notNull().default("draft"),
    issueDate: date("issue_date").notNull(),
    validUntil: date("valid_until"),
    requestedAt: timestamp("requested_at", { withTimezone: true }),
    poNumber: text("po_number"),
    discountPercent: doublePrecision("discount_percent").notNull().default(0),
    /** A discount typed as a dollar amount (in place of the percent). */
    discountAmountCents: integer("discount_amount_cents").notNull().default(0),
    /** The bundle rule it was made under (a percent off for this many different services or more); blank: none. */
    bundleMin: integer("bundle_min"),
    bundlePercent: doublePrecision("bundle_percent"),
    /** Sent on paper: waiting in the To mail pile, and when it went in the mail. */
    needsMailing: boolean("needs_mailing").notNull().default(false),
    mailedAt: timestamp("mailed_at", { withTimezone: true }),
    /** With the lines that count (optional ones ticked, or the customer's choice once answered). */
    subtotalCents: integer("subtotal_cents").notNull().default(0),
    discountCents: integer("discount_cents").notNull().default(0),
    taxCents: integer("tax_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull().default(0),
    terms: text("terms"),
    customerNotes: text("customer_notes"),
    internalNotes: text("internal_notes"),
    /** The link the customer opens to see and answer it. */
    token: text("token"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    emailedTo: text("emailed_to"),
    /** Texted to this number (the last time it was texted), and when. */
    textedTo: text("texted_to"),
    textedAt: timestamp("texted_at", { withTimezone: true }),
    /** How it went the last time it was sent ("email", "text", "link"); reminders go the same way. */
    sentVia: text("sent_via").array(),
    /** Reminders sent while nobody answered, and the last one's day. */
    remindersSent: integer("reminders_sent").notNull().default(0),
    lastRemindedOn: date("last_reminded_on"),
    viewedAt: timestamp("viewed_at", { withTimezone: true }),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    /** The name typed to accept, and any comment (why declined, what to change). */
    responseName: text("response_name"),
    responseComment: text("response_comment"),
    /** The device the customer answered from (online answers only). */
    responseIp: text("response_ip"),
    responseUserAgent: text("response_user_agent"),
    /** "customer" (online) or "office" (taken by phone, recorded by respondedById). */
    respondedBy: text("responded_by"),
    respondedById: uuid("responded_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** The optional lines the customer chose. */
    chosenLineIds: uuid("chosen_line_ids").array(),
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "set null" }),
    invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
    /** Its package started on the property (and its add-ons made into work orders), and when. */
    propertyPackageId: uuid("property_package_id").references((): AnyPgColumn => propertyPackages.id, { onDelete: "set null" }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    /** Sent as part of a prepay offer: Accept prepays with this discount ("percent" or "amount" in cents), or Pay As We Go. */
    prepayOfferId: uuid("prepay_offer_id").references((): AnyPgColumn => prepayOffers.id, { onDelete: "set null" }),
    prepayDiscountKind: text("prepay_discount_kind"),
    prepayDiscountValue: doublePrecision("prepay_discount_value"),
    /** How it looks (Resources → Estimate Layouts): opened from an email (and the PDF), and from a text. Blank: the company default. */
    layoutId: uuid("layout_id").references((): AnyPgColumn => estimateLayouts.id, { onDelete: "set null" }),
    textLayoutId: uuid("text_layout_id").references((): AnyPgColumn => estimateLayouts.id, { onDelete: "set null" }),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    custom: jsonb("custom").$type<CustomValues>().notNull().default({}),
    /** Deposit to accept: "default" (the company's rule), "none", or "custom" (depositKind/depositValue: cents or %). */
    depositMode: text("deposit_mode").notNull().default("default"),
    depositKind: text("deposit_kind"),
    depositValue: doublePrecision("deposit_value"),
    /** What the customer chose while paying the deposit; it's accepted with this once the deposit is paid. */
    pendingResponse: jsonb("pending_response").$type<{ selectedLineIds: string[]; name: string; comment: string | null; ip?: string | null; userAgent?: string | null }>(),
    /**
     * The website's instant estimate: priced for a lawn the customer shaded themselves. Nothing from it goes on the
     * waiting list until the office verifies the measurement (re-measures it, or looks over the shading and signs off).
     */
    customerMeasured: boolean("customer_measured").notNull().default(false),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verifiedById: uuid("verified_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** The lawn the customer shaded (square feet, after cut-outs), and the size the office checked it at. */
    shadedSqFt: doublePrecision("shaded_sq_ft"),
    verifiedSqFt: doublePrecision("verified_sq_ft"),
    /** The office's own measurement of the lawn, started from the customer's shading (Re-measure). */
    checkMeasurementId: uuid("check_measurement_id").references((): AnyPgColumn => measurements.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("estimates_company_number_idx").on(t.companyId, t.number),
    uniqueIndex("estimates_token_idx").on(t.token),
    index("estimates_customer_idx").on(t.customerId),
    index("estimates_company_status_idx").on(t.companyId, t.status),
  ],
);

export const estimateLines = pgTable(
  "estimate_lines",
  {
    id: id(),
    estimateId: uuid("estimate_id").notNull().references(() => estimates.id, { onDelete: "cascade" }),
    serviceTypeId: uuid("service_type_id").references(() => serviceTypes.id, { onDelete: "set null" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    quantity: doublePrecision("quantity").notNull().default(1),
    unitPriceCents: integer("unit_price_cents").notNull().default(0),
    /** The part of the lawn the line is for ("whole", "front", "back" or "custom" with its typed size). */
    lawnArea: text("lawn_area").$type<LawnArea>().notNull().default("whole"),
    lawnAreaSqFt: doublePrecision("lawn_area_sq_ft"),
    /** What it treats (TREATED_AREAS); work orders made from it keep it. */
    treatedArea: text("treated_area").notNull().default("lawn"),
    visits: integer("visits").notNull().default(1),
    taxRate: doublePrecision("tax_rate").notNull().default(0),
    incomeAccountCode: text("income_account_code").notNull().default("4000"),
    costCents: integer("cost_cents"),
    /** "Our cost" comes from the service's products (kept up to date while the estimate is open); false once typed in. */
    costAuto: boolean("cost_auto").notNull().default(false),
    budgetedHours: doublePrecision("budgeted_hours"),
    optional: boolean("optional").notNull().default(false),
    selected: boolean("selected").notNull().default(true),
    recommended: boolean("recommended").notNull().default(false),
    /** A package's round: always included (the customer can't untick it); accepted, it starts the package. */
    packageId: uuid("package_id").references((): AnyPgColumn => packages.id, { onDelete: "set null" }),
    packageRoundId: uuid("package_round_id").references((): AnyPgColumn => packageLines.id, { onDelete: "set null" }),
    /** Priced from the lawn the customer shaded, with the service's customer-measured price (the "Online price list"). */
    onlinePriced: boolean("online_priced").notNull().default(false),
    amountCents: integer("amount_cents").notNull().default(0),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("estimate_lines_estimate_idx").on(t.estimateId)],
);

/**
 * Prepay offers (Billing → Prepay Offers): next season's program sent to many customers at once, each as their own
 * estimate priced for their lawn; prepaying gets the discount and the tag.
 */
export const prepayOffers = pgTable(
  "prepay_offers",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    seasonYear: integer("season_year").notNull(),
    templateId: uuid("template_id").references((): AnyPgColumn => estimateTemplates.id, { onDelete: "set null" }),
    discountKind: text("discount_kind").notNull().default("percent"),
    discountValue: doublePrecision("discount_value").notNull(),
    deadline: date("deadline").notNull(),
    via: text("via").array().notNull(),
    tagName: text("tag_name").notNull(),
    emailSubject: text("email_subject").notNull(),
    emailBody: text("email_body").notNull(),
    textBody: text("text_body").notNull(),
    /** The email and text it's sent with (Resources → Templates); blank: Crewdesk's prepay offer ones (offers before templates: the words above). */
    emailTemplateId: uuid("email_template_id").references((): AnyPgColumn => templates.id, { onDelete: "set null" }),
    textTemplateId: uuid("text_template_id").references((): AnyPgColumn => templates.id, { onDelete: "set null" }),
    /** How it looks (Resources → Estimate Layouts): opened from an email (and the PDF), and from a text. Blank: the company default. */
    layoutId: uuid("layout_id").references((): AnyPgColumn => estimateLayouts.id, { onDelete: "set null" }),
    textLayoutId: uuid("text_layout_id").references((): AnyPgColumn => estimateLayouts.id, { onDelete: "set null" }),
    /** Who it was last sent to (the filter), and how the sending went. */
    recipients: jsonb("recipients").$type<{ tagIds: string[]; packageId?: string | null }>(),
    sendingAt: timestamp("sending_at", { withTimezone: true }),
    sentDoneAt: timestamp("sent_done_at", { withTimezone: true }),
    problems: jsonb("problems").$type<{ estimateId: string; customer: string; error: string }[]>().notNull().default([]),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("prepay_offers_company_idx").on(t.companyId)],
);

/** Estimate templates (Resources → Estimate Templates): a package and add-ons, ready to quote. */
export const estimateTemplates = pgTable(
  "estimate_templates",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    title: text("title"),
    packageId: uuid("package_id").references((): AnyPgColumn => packages.id, { onDelete: "set null" }),
    lines: jsonb("lines").$type<import("@crewdesk/shared").EstimateTemplateInput["lines"]>().notNull().default([]),
    customerNotes: text("customer_notes"),
    terms: text("terms"),
    validDays: integer("valid_days"),
    depositMode: text("deposit_mode").notNull().default("default"),
    depositKind: text("deposit_kind"),
    depositValue: doublePrecision("deposit_value"),
    /** How it looks (Resources → Estimate Layouts): opened from an email (and the PDF), and from a text. Blank: the company default. */
    layoutId: uuid("layout_id").references((): AnyPgColumn => estimateLayouts.id, { onDelete: "set null" }),
    textLayoutId: uuid("text_layout_id").references((): AnyPgColumn => estimateLayouts.id, { onDelete: "set null" }),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("estimate_templates_company_idx").on(t.companyId)],
);

/** Estimate layouts (Resources → Estimate Layouts): how an estimate's page and PDF look. See packages/shared/src/estimateLayout.ts. */
export const estimateLayouts = pgTable(
  "estimate_layouts",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    /** Its design (the email builder's rows and blocks, with the estimate's); older ones hold settings, opened as a design. */
    layout: jsonb("layout").$type<unknown>().notNull(),
    /** The company's default for estimates opened from an email (and PDFs), and for ones opened from a text. */
    isDefault: boolean("is_default").notNull().default(false),
    isTextDefault: boolean("is_text_default").notNull().default(false),
    /** The same, for the estimates a prepay offer makes (none ticked: they use the ones above). */
    isOfferDefault: boolean("is_offer_default").notNull().default(false),
    isOfferTextDefault: boolean("is_offer_text_default").notNull().default(false),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("estimate_layouts_company_idx").on(t.companyId)],
);

/** An email sent to many customers at once (the Customers list's Send menu). */
export const customerMessages = pgTable(
  "customer_messages",
  {
    id: id(),
    companyId: companyId(),
    channel: text("channel").notNull().default("email"),
    subject: text("subject").notNull(),
    /** With fill-in fields like {first_name}, filled in for each customer when sent. */
    body: text("body").notNull(),
    /** "sending", "sent" or "stopped". */
    status: text("status").notNull().default("sending"),
    /** Who it went to, in words (e.g. "Customers · Balance owed more than $0"). */
    audience: text("audience"),
    /**
     * "plain": plain text with {first_name} fields. "template": formatted, with {{TAGS}} like the
     * templates (a Resources → Documents document, or an email template sent with one).
     */
    format: text("format").notNull().default("plain"),
    /** A document being sent: which one, and its name and words when it was sent (for the PDF). */
    docId: uuid("doc_id"),
    docName: text("doc_name"),
    docContent: text("doc_content"),
    attachPdf: boolean("attach_pdf").notNull().default(false),
    /** The email template used as the cover note, when one was. */
    emailTemplateId: uuid("email_template_id"),
    byId: uuid("by_id").references(() => employees.id, { onDelete: "set null" }),
    /** Written to go later: when. Its status is "scheduled" until then. */
    sendAt: timestamp("send_at", { withTimezone: true }),
    /** Who it's for (MESSAGE_SEND_TO): the customers picked, the residents at the properties they pay for, or both. */
    sendTo: text("send_to").notNull().default("customers"),
    /** More than one person is on it, so it goes by the bulk email service. */
    bulk: boolean("bulk").notNull().default(false),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("customer_messages_company_idx").on(t.companyId, t.createdAt)],
);

/** One customer on a customer message: queued, sent, failed, or skipped (and why). */
export const customerMessageRecipients = pgTable(
  "customer_message_recipients",
  {
    id: id(),
    companyId: companyId(),
    messageId: uuid("message_id").notNull().references(() => customerMessages.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    /** The customer's name and address when it was sent. */
    name: text("name").notNull(),
    email: text("email"),
    /** "queued", "sending", "sent", "failed" or "skipped". */
    status: text("status").notNull().default("queued"),
    skipReason: text("skip_reason"),
    error: text("error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** What happened after it went. Delivered and bounced come from the mail service's reports; opened and clicked from the email itself. */
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    openCount: integer("open_count").notNull().default(0),
    clickedAt: timestamp("clicked_at", { withTimezone: true }),
    clickCount: integer("click_count").notNull().default(0),
    bouncedAt: timestamp("bounced_at", { withTimezone: true }),
    /** "hard", "soft" or "complaint" (BOUNCE_KIND_LABELS), and what the mail service said. */
    bounceKind: text("bounce_kind"),
    bounceDetail: text("bounce_detail"),
    /** They unsubscribed after this email. */
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
    /**
     * The email as this customer got it, kept with their other emails (customer_emails), when the message went to
     * them alone: it shows in their conversation in the Email inbox, and once on their timeline.
     */
    emailId: uuid("email_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("customer_message_recipients_message_idx").on(t.messageId, t.status),
    index("customer_message_recipients_customer_idx").on(t.customerId),
    index("customer_message_recipients_queue_idx").on(t.status, t.createdAt),
  ],
);

/** Every tag added or removed, by whom and how (hand, bulk, import, sample, automation): the feed for automations. */
export const tagEvents = pgTable(
  "tag_events",
  {
    id: id(),
    companyId: companyId(),
    tagId: uuid("tag_id").notNull().references(() => crmTags.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    source: text("source").notNull().default("hand"),
    byId: uuid("by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("tag_events_company_idx").on(t.companyId, t.createdAt)],
);

/* ───────────── Billing: price list, invoices, payments (customer system, Phase 1) ───────────── */

/** The services price list: flat, per 1,000 sq ft (with a minimum) or by lawn-size bracket. */
export const serviceTypes = pgTable(
  "service_types",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    /** "service" or "product" (something sold by the unit: a bag of mulch, ant bait…, chemical or not). */
    kind: text("kind").notNull().default("service"),
    /** A product's unit ("bag", "lb", "each"): its price is per one of these. */
    unit: text("unit"),
    description: text("description"),
    /** What customers read on the invoice or estimate line for this service (the name when empty). */
    invoiceDescription: text("invoice_description"),
    /** The part of the lawn its lines start on: "whole", "front" or "back" (each line can be changed). */
    defaultLawnArea: text("default_lawn_area").$type<ServiceLawnArea>().notNull().default("whole"),
    /** Customers can ask for it from "Request a Service" in their portal. */
    portalRequest: boolean("portal_request").notNull().default(false),
    /** "flat", "per_thousand" or "bracket". */
    pricing: text("pricing").notNull().default("flat"),
    priceCents: integer("price_cents").notNull().default(0),
    minimumCents: integer("minimum_cents").notNull().default(0),
    brackets: jsonb("brackets").$type<Bracket[]>().notNull().default([]),
    /** "tiered": volume-discount tiers after the minimum (the minimum covers lawns up to the first tier). */
    tiers: jsonb("tiers").$type<Tier[]>().notNull().default([]),
    /** "tiered": price in size bands of this many sq ft (null = exact price for every square foot). */
    bandSizeSqFt: integer("band_size_sq_ft"),
    /** "tiered": price each band at its start (0), middle (0.5) or end (1). */
    bandPricePoint: doublePrecision("band_price_point").notNull().default(0.5),
    /** "tiered": round to this many cents (50 = nearest $0.50). */
    roundToCents: integer("round_to_cents").notNull().default(50),
    /** "tiered": bigger lawns need a price typed in. */
    maxAutoSqFt: integer("max_auto_sq_ft"),
    /**
     * The instant estimate's price for a lawn the customer shaded themselves (before the office verifies it):
     * "same" as the regular price, the regular price plus or minus `onlinePercent`, or its "own" rate matrix.
     */
    onlinePricing: text("online_pricing").notNull().default("same"),
    onlinePercent: doublePrecision("online_percent").notNull().default(0),
    onlineMatrix: jsonb("online_matrix").$type<import("@crewdesk/shared").OnlineMatrix>(),
    /** Profit check: target revenue per man-hour, in cents. */
    targetCentsPerHour: integer("target_cents_per_hour"),
    /** The income account's code in the books (4000, 4100, 4200…), so it works in real and test books alike. */
    incomeAccountCode: text("income_account_code").notNull().default("4000"),
    /** Time estimate: setup minutes plus minutes per 1,000 sq ft. */
    setupMinutes: integer("setup_minutes"),
    minutesPer1000: doublePrecision("minutes_per_1000"),
    /** Homeworks' "This is Taxable": its lines get the sales tax rate once sales tax is on. */
    taxable: boolean("taxable").notNull().default(false),
    /** A chemical application: work orders with it get the weather recorded when completed. */
    chemical: boolean("chemical").notNull().default(false),
    /** Chemical records: where it's applied (ODAFF item 16), e.g. "Turf – front and back lawn". */
    applicationSite: text("application_site"),
    /** What its lines treat to start with: "lawn", "trees_shrubs" or "bare_ground" (TREATED_AREAS); each line can change it. */
    treatedArea: text("treated_area").notNull().default("lawn"),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("service_types_company_idx").on(t.companyId, t.sortOrder)],
);

export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    companyId: companyId(),
    /** Given when the invoice is first sent (drafts have none). */
    number: integer("number"),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "restrict" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    /** "draft", "sent", "partial", "paid" or "void". */
    status: text("status").notNull().default("draft"),
    issueDate: date("issue_date").notNull(),
    dueDate: date("due_date").notNull(),
    poNumber: text("po_number"),
    notes: text("notes"),
    discountKind: text("discount_kind").notNull().default("none"),
    discountValue: doublePrecision("discount_value").notNull().default(0),
    subtotalCents: integer("subtotal_cents").notNull().default(0),
    discountCents: integer("discount_cents").notNull().default(0),
    /** Sales tax: the lines' tax added up (after the discount), rounded once. */
    taxCents: integer("tax_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull().default(0),
    paidCents: integer("paid_cents").notNull().default(0),
    /** Customer credit used on it; what's owed is total − paid − credited. */
    creditedCents: integer("credited_cents").notNull().default(0),
    /** Waiting to be printed and mailed. */
    needsMailing: boolean("needs_mailing").notNull().default(false),
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    emailedTo: text("emailed_to"),
    /** Autopay tried the card or bank account on file and it didn't go through (why, and when). */
    autopayError: text("autopay_error"),
    /** The late fee rules it got when first sent (later rule changes don't touch it). */
    lateFeeRules: jsonb("late_fee_rules").$type<LateFeeRule[]>(),
    /** The day it was first sent (late fee days count from here). */
    sentOn: date("sent_on"),
    /** Sent by the auto-send schedule rather than by hand. */
    autoSentAt: timestamp("auto_sent_at", { withTimezone: true }),
    autopayFailedAt: timestamp("autopay_failed_at", { withTimezone: true }),
    /** "Retry the Payment" (automations): tries made so far, how many of them on a bank account, and the last one. */
    payRetries: integer("pay_retries").notNull().default(0),
    payBankRetries: integer("pay_bank_retries").notNull().default(0),
    payRetryAt: timestamp("pay_retry_at", { withTimezone: true }),
    /** The office marked its failed payment as dealt with: off the "needs attention" list until another one fails. */
    payFailHandledAt: timestamp("pay_fail_handled_at", { withTimezone: true }),
    payFailHandledById: uuid("pay_fail_handled_by_id").references(() => employees.id, { onDelete: "set null" }),
    mailedAt: timestamp("mailed_at", { withTimezone: true }),
    /** Delivered as the bill left on the customer's door at the service (printed with the route sheets), so it isn't mailed. */
    leftAtDoorOn: date("left_at_door_on"),
    /** For the online pay link (Phase 1 portal). */
    payToken: text("pay_token"),
    /** The pay link stops working after this (30 days from the last send); signing in to the portal still works. */
    payTokenExpiresAt: timestamp("pay_token_expires_at", { withTimezone: true }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    bigcapitalInvoiceId: text("bigcapital_invoice_id"),
    /**
     * Voided in a later month than its date: it stays in Bigcapital in its own month, and is cancelled there on the day
     * it was voided by a credit note on its income accounts (applied to it) and, for sales tax, a payment into 1045
     * with a journal out of Tax Payable. Their Bigcapital ids.
     */
    bigcapitalVoid: jsonb("bigcapital_void").$type<{ noteId?: string; applicationId?: string; paymentId?: string; journalId?: string }>(),
    /** A level billing agreement's invoice: which one, and which of its monthly invoices (none on its settle-up invoice). */
    levelAgreementId: uuid("level_agreement_id").references((): AnyPgColumn => levelBillingAgreements.id, { onDelete: "set null" }),
    levelIndex: integer("level_index"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** Custom field values (custom_fields), by field id. */
    custom: jsonb("custom").$type<CustomValues>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("invoices_company_number_idx").on(t.companyId, t.number),
    index("invoices_level_idx").on(t.levelAgreementId),
    index("invoices_company_status_idx").on(t.companyId, t.status),
    index("invoices_customer_idx").on(t.customerId),
    uniqueIndex("invoices_pay_token_idx").on(t.payToken),
  ],
);

export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: id(),
    invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
    serviceTypeId: uuid("service_type_id").references(() => serviceTypes.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    quantity: doublePrecision("quantity").notNull().default(1),
    unitPriceCents: integer("unit_price_cents").notNull(),
    amountCents: integer("amount_cents").notNull(),
    incomeAccountCode: text("income_account_code").notNull().default("4000"),
    /** Sales tax on the line, in percent (0 = not taxed). */
    taxRate: doublePrecision("tax_rate").notNull().default(0),
    /** A late fee Crewdesk added (not discounted or taxed). */
    isLateFee: boolean("is_late_fee").notNull().default(false),
    /** When the work was done (its work order's date); none on a line that isn't a service on a day. */
    serviceDate: date("service_date"),
    /** The part of the lawn the line is for ("whole", "front", "back" or "custom" with its typed size). */
    lawnArea: text("lawn_area").$type<LawnArea>().notNull().default("whole"),
    lawnAreaSqFt: doublePrecision("lawn_area_sq_ft"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("invoice_lines_invoice_idx").on(t.invoiceId)],
);

/** Payments against an invoice: cash and checks recorded by hand now; card and bank through the portal. */
/**
 * Every charge to a saved card or bank account that didn't go through (autopay, the office's Charge, an
 * automation's retry), and every bank payment that came back. The newest one on an unpaid invoice is what
 * the "needs attention" list shows; `retryable` false means the bank said not to try that card or account again.
 */
export const paymentFailures = pgTable(
  "payment_failures",
  {
    id: id(),
    companyId: companyId(),
    invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    /** The saved card or bank account (null: one typed in to pay online, or one removed since). */
    paymentMethodId: uuid("payment_method_id").references(() => customerPaymentMethods.id, { onDelete: "set null" }),
    /** "card" or "ach", and "Visa ·· 4242". */
    methodType: text("method_type").notNull(),
    methodLabel: text("method_label"),
    /** "autopay", "office" (Charge on the invoice, or Add Payment), "retry" (an automation) or "online" (the customer paying by bank). */
    source: text("source").notNull(),
    amountCents: integer("amount_cents").notNull().default(0),
    /** In plain words, and Stripe's own code for it. */
    reason: text("reason").notNull(),
    code: text("code"),
    retryable: boolean("retryable").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    index("payment_failures_invoice_idx").on(t.invoiceId, t.createdAt),
    index("payment_failures_company_idx").on(t.companyId, t.createdAt),
    index("payment_failures_method_idx").on(t.paymentMethodId, t.createdAt),
  ],
);

/**
 * A link a customer opens, with no sign-in, to put a card or bank account on file: sent by the office from the
 * customer's page ("Set up autopay"), or filled in for the "Add a card or bank account link" tag in an email or
 * text to one customer. Good for 30 days; the page shows only the company's and the customer's name.
 */
export const paymentSetupLinks = pgTable(
  "payment_setup_links",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    /** The property it's for, when it's for one: a card of its own is replaced by the new one. */
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    /** "autopay": the page asks whether to pay automatically. "card": it only saves the card or bank account. */
    purpose: text("purpose").notNull().default("autopay"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** The office person who made it (null: an automation's email or text did). */
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** When a card or bank account was last saved through it. */
    usedAt: timestamp("used_at", { withTimezone: true }),
    /** The Stripe setup this link last finished: each one's answer about automatic payments is applied once. */
    lastSetupId: text("last_setup_id"),
    /** For a bank account still to be confirmed: whether automatic payments use it once it is (what they pressed). */
    autopayWhenConfirmed: boolean("autopay_when_confirmed"),
    createdAt: createdAt(),
  },
  (t) => [index("payment_setup_links_customer_idx").on(t.customerId, t.purpose)],
);

export const invoicePayments = pgTable(
  "invoice_payments",
  {
    id: id(),
    companyId: companyId(),
    invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "restrict" }),
    amountCents: integer("amount_cents").notNull(),
    /** "cash", "check", "card", "ach" or "other". */
    method: text("method").notNull(),
    receivedOn: date("received_on").notNull(),
    reference: text("reference"),
    note: text("note"),
    /** "completed", "pending" (a bank payment clearing), "failed" or "void". */
    status: text("status").notNull().default("completed"),
    /**
     * Stripe PaymentIntent id (pi_…) for card and bank payments. A payment for several invoices at
     * once is one charge with a row here for each invoice (its share), all with the same id.
     */
    stripePaymentId: text("stripe_payment_id"),
    /** "Visa ·· 4242" or "Arvest checking ·· 6789". */
    methodDetail: text("method_detail"),
    feeCents: integer("fee_cents"),
    /** For "prepaid": the prepayment it came from. */
    prepaymentId: uuid("prepayment_id").references(() => prepayments.id, { onDelete: "restrict" }),
    /**
     * For "prepaid": the Bigcapital journal moving it out of 2400 Customer Prepayments into 1045 (the payment above
     * went into 1045, so 1045 nets to zero).
     */
    bigcapitalJournalId: text("bigcapital_journal_id"),
    /** For "prepaid", booked while prepayments counted as income when received: a credit note on income closing the invoice, and its application (redone). */
    bigcapitalCreditNoteId: text("bigcapital_credit_note_id"),
    bigcapitalApplicationId: text("bigcapital_application_id"),
    /** Refunded so far (refunds pending or done); what counts toward the invoice is amount − refunded. */
    refundedCents: integer("refunded_cents").notNull().default(0),
    bigcapitalPaymentId: text("bigcapital_payment_id"),
    recordedById: uuid("recorded_by_id").references(() => employees.id, { onDelete: "set null" }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    /** One payment taken in the Add Payment box: its parts on several invoices (and what was left on the account) share it. */
    batchId: uuid("batch_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("invoice_payments_invoice_idx").on(t.invoiceId),
    index("invoice_payments_batch_idx").on(t.batchId),
    index("invoice_payments_company_idx").on(t.companyId, t.receivedOn),
    uniqueIndex("invoice_payments_stripe_idx").on(t.stripePaymentId, t.invoiceId),
  ],
);

/**
 * Which Crewdesk row a record from another system became (the Service Autopilot migration: customers, properties,
 * packages, invoices, payments, credits). `source` names the system, `kind` the sort of record, `externalId` its id
 * there. An import that runs again finds its earlier work here instead of making it twice.
 */
export const importLinks = pgTable(
  "import_links",
  {
    id: id(),
    companyId: companyId(),
    source: text("source").notNull(),
    kind: text("kind").notNull(),
    externalId: text("external_id").notNull(),
    localId: uuid("local_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("import_links_external_idx").on(t.companyId, t.source, t.kind, t.externalId),
    index("import_links_local_idx").on(t.localId),
  ],
);

/** Which Bigcapital record a Crewdesk thing became, where the thing has no column of its own (e.g. price-list items). */
export const bigcapitalLinks = pgTable(
  "bigcapital_links",
  {
    id: id(),
    companyId: companyId(),
    /** "item" (a service type, or "custom" for custom lines). */
    kind: text("kind").notNull(),
    localKey: text("local_key").notNull(),
    externalId: text("external_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("bigcapital_links_key_idx").on(t.companyId, t.kind, t.localKey)],
);

/** One-time sign-in codes (and links) for the customer portal. Only hashes are kept. */
/**
 * Money a customer paid ahead (a season, some services, or any amount), with an optional discount.
 * Held in 2400 Customer Prepayments until it pays their invoices; each invoice it pays gets its share
 * of the discount (as a credit). What's left can stay for later invoices or be refunded.
 */
export const prepayments = pgTable(
  "prepayments",
  {
    id: id(),
    companyId: companyId(),
    /** PP-1, PP-2… per company. */
    number: integer("number").notNull(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "restrict" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    /** What it covers, as the customer sees it. */
    description: text("description").notNull(),
    lines: jsonb("lines").$type<{ serviceTypeId?: string | null; description: string; quantity: number; unitPriceCents: number }[]>().notNull().default([]),
    /** Value of what it covers; amount (what the customer pays) + discount. */
    coversCents: integer("covers_cents").notNull(),
    /** The income accounts it was for: [{ code: "4000", cents }], adding up to amountCents (the books hold it in 2400 and count income on the invoices). */
    income: jsonb("income").$type<{ code: string; cents: number }[]>().notNull().default([]),
    discountCents: integer("discount_cents").notNull().default(0),
    amountCents: integer("amount_cents").notNull(),
    /** "requested" (link sent), "pending" (bank payment clearing), "open" (paid), "closed" (rest refunded) or "void". */
    status: text("status").notNull(),
    /** How it was paid: "cash", "check", "other", "card" or "ach". */
    method: text("method"),
    methodDetail: text("method_detail"),
    reference: text("reference"),
    receivedOn: date("received_on"),
    note: text("note"),
    /** Pay its customer's open invoices too as soon as it's paid. */
    useNow: boolean("use_now").notNull().default(false),
    /** A deposit to accept this estimate (paying it accepts the estimate). */
    estimateId: uuid("estimate_id").references((): AnyPgColumn => estimates.id, { onDelete: "set null" }),
    /** Cash used on invoices, discount given on them, and refunded (kept up to date from what they come from). */
    appliedCents: integer("applied_cents").notNull().default(0),
    appliedDiscountCents: integer("applied_discount_cents").notNull().default(0),
    refundedCents: integer("refunded_cents").notNull().default(0),
    /** The customer cancelled: no more discount, and the discount given was taken back. */
    discountReversed: boolean("discount_reversed").notNull().default(false),
    stripePaymentId: text("stripe_payment_id"),
    feeCents: integer("fee_cents"),
    payToken: text("pay_token"),
    payTokenExpiresAt: timestamp("pay_token_expires_at", { withTimezone: true }),
    bigcapitalReceiptId: text("bigcapital_receipt_id"),
    bigcapitalRefundId: text("bigcapital_refund_id"),
    bigcapitalRefundCents: integer("bigcapital_refund_cents").notNull().default(0),
    /** Booked as income when received (Nov 22 to Dec 2026); redone into 2400. */
    bigcapitalAsIncome: boolean("bigcapital_as_income").notNull().default(false),
    /** Its Bigcapital journals hold it in 2400 Customer Prepayments until it pays invoices (anything else is redone). */
    bigcapitalIn2400: boolean("bigcapital_in_2400").notNull().default(false),
    /** Voided in a later month than it was received: its journal stays on its day, and this one takes the money back out of 2400 on the day it was voided. */
    bigcapitalVoidJournalId: text("bigcapital_void_journal_id"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    /**
     * What it pays for: only invoice lines for these services (empty: any), at these properties (empty: any; an older
     * one's `propertyId` still counts). Packages are kept for showing what was ticked.
     */
    serviceTypeIds: uuid("service_type_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    packageIds: uuid("package_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    propertyIds: uuid("property_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    /** Taken in the Add Payment box with invoice payments (what was left over), sharing their batch. */
    batchId: uuid("batch_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("prepayments_customer_idx").on(t.customerId),
    uniqueIndex("prepayments_number_idx").on(t.companyId, t.number),
    uniqueIndex("prepayments_stripe_idx").on(t.stripePaymentId),
    uniqueIndex("prepayments_token_idx").on(t.payToken),
  ],
);

/**
 * Each refund of a prepayment: through Stripe (to the card or bank account, from Crewdesk or Stripe's dashboard) or
 * paid back by the office (cash, a check). The prepayment's refundedCents is their total; each is its own entry in
 * Bigcapital on the day it was refunded.
 */
export const prepaymentRefunds = pgTable(
  "prepayment_refunds",
  {
    id: id(),
    companyId: companyId(),
    prepaymentId: uuid("prepayment_id").notNull().references(() => prepayments.id, { onDelete: "cascade" }),
    /** Stripe's refund id (re_…); empty when the office paid it back. */
    stripeRefundId: text("stripe_refund_id"),
    /** What it took off the prepayment (a refund in Stripe for more than was left counts only what was left). */
    amountCents: integer("amount_cents").notNull(),
    /** Stripe's status ("pending", "requires_action", "succeeded", "failed", "canceled"); "succeeded" when the office paid it back; "replaced" for one carried over from before refunds were kept one by one. */
    status: text("status").notNull(),
    refundedOn: date("refunded_on").notNull(),
    /** How the office paid it back ("Check 3105"). */
    reference: text("reference"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** Its journal in Bigcapital, and the amount it was made for. */
    bigcapitalJournalId: text("bigcapital_journal_id"),
    bigcapitalJournalCents: integer("bigcapital_journal_cents"),
    createdAt: createdAt(),
  },
  (t) => [index("prepayment_refunds_prepayment_idx").on(t.prepaymentId), uniqueIndex("prepayment_refunds_stripe_idx").on(t.stripeRefundId)],
);

/**
 * Credit given to a customer (a missed service, goodwill, a billing correction, a refund written
 * off…). It lowers what they owe once it's used on invoices; what isn't used yet stays on their
 * account. Optionally for one property's invoices only.
 */
export const customerCredits = pgTable(
  "customer_credits",
  {
    id: id(),
    companyId: companyId(),
    /** CR-1, CR-2… per company. */
    number: integer("number").notNull(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "restrict" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    amountCents: integer("amount_cents").notNull(),
    /** How much of it is used on invoices (kept up to date from credit_applications). */
    appliedCents: integer("applied_cents").notNull().default(0),
    reason: text("reason").notNull(),
    /** Shown to the customer. */
    description: text("description").notNull(),
    /** For the office only. */
    note: text("note"),
    issuedOn: date("issued_on").notNull(),
    /** "open" or "void". */
    status: text("status").notNull().default("open"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    /** The refund it writes off, when it came from "write it off" on a refund. */
    refundId: uuid("refund_id").references(() => paymentRefunds.id, { onDelete: "set null" }),
    /** A prepayment's discount on one invoice (only ever used with that prepayment). */
    prepaymentId: uuid("prepayment_id").references(() => prepayments.id, { onDelete: "cascade" }),
    bigcapitalCreditNoteId: text("bigcapital_credit_note_id"),
    /** Voided in a later month than its date: it stays in its month in the books and is reversed on the day it was voided, with an invoice the credit note is applied to. */
    bigcapitalVoid: jsonb("bigcapital_void").$type<{ invoiceId?: string; applicationId?: string }>(),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("customer_credits_customer_idx").on(t.customerId),
    uniqueIndex("customer_credits_number_idx").on(t.companyId, t.number),
  ],
);

/** Credit used on an invoice. Removing it (or voiding the invoice or the credit) puts it back on the account. */
export const creditApplications = pgTable(
  "credit_applications",
  {
    id: id(),
    companyId: companyId(),
    creditId: uuid("credit_id").notNull().references(() => customerCredits.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
    amountCents: integer("amount_cents").notNull(),
    appliedOn: date("applied_on").notNull(),
    /** Set when it's taken off the invoice; the row stays until Bigcapital has caught up. */
    removedAt: timestamp("removed_at", { withTimezone: true }),
    bigcapitalApplicationId: text("bigcapital_application_id"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("credit_applications_credit_idx").on(t.creditId), index("credit_applications_invoice_idx").on(t.invoiceId)],
);

/** Refunds of card and bank payments, made in Crewdesk or in Stripe's dashboard (kept in step with Stripe). */
export const paymentRefunds = pgTable(
  "payment_refunds",
  {
    id: id(),
    companyId: companyId(),
    paymentId: uuid("payment_id").notNull().references(() => invoicePayments.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: "cascade" }),
    /** Stripe refund id (re_…). */
    stripeRefundId: text("stripe_refund_id"),
    amountCents: integer("amount_cents").notNull(),
    /** Stripe's status: "pending", "requires_action", "succeeded", "failed" or "canceled". */
    status: text("status").notNull(),
    /** "requested_by_customer", "duplicate", "fraudulent" or another reason Stripe gives. */
    reason: text("reason"),
    note: text("note"),
    refundedOn: date("refunded_on").notNull(),
    /** Who refunded it in Crewdesk (empty when it was done in Stripe). */
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** When the customer was emailed about it. */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    /**
     * Each refund has its own entries in Bigcapital (cash and checks paid back by the office, and card and bank
     * refunds through Stripe): the journal on the day it was refunded, and the one on the payment's own day for the
     * part that was later refunded (the payment there is replaced by one for what was kept, so that day still shows
     * all that came in).
     */
    bigcapitalJournalId: text("bigcapital_journal_id"),
    bigcapitalInJournalId: text("bigcapital_in_journal_id"),
    /** The amount those two entries were made for (empty: its amount, for ones made before this was kept). */
    bigcapitalJournalCents: integer("bigcapital_journal_cents"),
    /** Its entries go through Accounts Receivable (anything posted before Dec 21, 2026 went through income and is redone). */
    bigcapitalToReceivable: boolean("bigcapital_to_receivable").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("payment_refunds_payment_idx").on(t.paymentId), uniqueIndex("payment_refunds_stripe_idx").on(t.stripeRefundId, t.paymentId)],
);

export const portalCodes = pgTable(
  "portal_codes",
  {
    id: id(),
    companyId: companyId(),
    /** The address the code was emailed to. Null on a code that was texted. */
    email: text("email"),
    /** The mobile number (E.164) a code was texted to, when the office lets customers sign in by text. */
    phone: text("phone"),
    codeHash: text("code_hash").notNull(),
    linkHash: text("link_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    usedAt: timestamp("used_at", { withTimezone: true }),
    /**
     * Set on a code that confirms a new email address (sent to `email`, the new one): the address the person was
     * signed in with when they asked. Null on an ordinary sign-in code, and only those sign anyone in.
     */
    changeFrom: text("change_from"),
    createdAt: createdAt(),
  },
  (t) => [index("portal_codes_email_idx").on(t.companyId, t.email), index("portal_codes_phone_idx").on(t.companyId, t.phone), uniqueIndex("portal_codes_link_idx").on(t.linkHash)],
);

/**
 * Custom fields (like Homeworks'): the company's own fields on customers, properties, work orders,
 * to-dos, invoices or equipment. Values live on each record (its "custom" column), by field id.
 */
export const customFields = pgTable(
  "custom_fields",
  {
    id: id(),
    companyId: companyId(),
    /** customer | property | workorder | todo | invoice | asset */
    appliesTo: text("applies_to").notNull(),
    name: text("name").notNull(),
    /** text | checkbox | date | decimal | integer | select */
    type: text("type").notNull(),
    /** The choices of a dropdown. */
    options: text("options").array().notNull().default(sql`'{}'::text[]`),
    defaultValue: text("default_value"),
    /** Copies the value from the same-named field on the record it's made for. */
    transferable: boolean("transferable").notNull().default(false),
    /** One of Crewdesk's own property fields (PROPERTY_BUILTIN_FIELDS): its values live in the property's column of that name. */
    builtin: text("builtin").$type<PropertyBuiltin>(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("custom_fields_company_idx").on(t.companyId, t.appliesTo),
    uniqueIndex("custom_fields_builtin_key").on(t.companyId, t.appliesTo, t.builtin).where(sql`${t.builtin} is not null`),
  ],
);

/** To-do categories (Homeworks' "To-do Category", with "Add New Category"). */
export const todoCategories = pgTable(
  "todo_categories",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("todo_categories_company_name_idx").on(t.companyId, t.name)],
);

/** Off-seasons (Homeworks' "Available Seasons"): a named stretch of the year that repeating series pause in. */
export const offSeasons = pgTable(
  "off_seasons",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    /** "MM-DD"; a start after the end runs over New Year. */
    startMd: text("start_md").notNull(),
    endMd: text("end_md").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("off_seasons_company_name_idx").on(t.companyId, t.name)],
);

/**
 * A repeating to-do series: its rule and how far ahead its to-dos have been made. Its id is the
 * to-dos' seriesId. Series ending on a date or never are made a year ahead and topped up by the
 * scheduler (lib/jobs); shiftDays is how far "this and later" edits moved the dates.
 */
export const todoSeries = pgTable(
  "todo_series",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    rule: jsonb("rule").$type<TodoRule>().notNull(),
    startDate: date("start_date").notNull(),
    shiftDays: integer("shift_days").notNull().default(0),
    offSeasonId: uuid("off_season_id").references(() => offSeasons.id, { onDelete: "set null" }),
    /** The rule's dates are made through this day (before any shift). */
    generatedThrough: date("generated_through").notNull(),
    /** "Delete this and later" (or nothing left to copy) stops it: nothing more is made. */
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    label: text("label").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("todo_series_company_idx").on(t.companyId)],
);

/**
 * To-dos (like Homeworks'): one-off or repeating jobs for the office or the crew. Each is for a day
 * (or several), optionally at a time, optionally tied to a customer and property or a free-text
 * location, with a category, budgeted hours, a crew and people (todo_assignees), and tracked work
 * time. A repeat makes one row per date, sharing a seriesId (todo_series).
 */
/**
 * A recurring work order series: how it repeats (the same rules as recurring to-dos, plus off-season months),
 * the details each new work order copies, and how far its work orders have been made. Its id is the work
 * orders' series_id. One with no end date is topped up a year ahead by the scheduler; a paused one makes no more
 * until it's resumed. Older series (made before this table) get a row the first time they're looked at.
 */
export const visitSeries = pgTable(
  "visit_series",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    rule: jsonb("rule").$type<TodoRule>().notNull(),
    offMonths: jsonb("off_months").$type<number[]>().notNull().default([]),
    startDate: date("start_date").notNull(),
    /** "This and later" moved the series by this many days: added to the rule's dates. */
    shiftDays: integer("shift_days").notNull().default(0),
    /** The rule's dates are made through this day (before the shift). */
    generatedThrough: date("generated_through").notNull(),
    template: jsonb("template").$type<import("@crewdesk/shared").VisitTemplate>().notNull(),
    /** "Every 2 weeks on Mon, Thu": what the work orders show. */
    label: text("label").notNull(),
    /** Days it doesn't work: dates the office picked, and the company's holidays; a visit that lands on one moves to the next working day, or is left out. */
    skipDates: jsonb("skip_dates").$type<string[]>().notNull().default([]),
    skipHolidays: boolean("skip_holidays").notNull().default(false),
    skipMove: boolean("skip_move").notNull().default(true),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    pausedFrom: date("paused_from"),
    /** Deleted from a work order on ("this and later"), or all made and ended: nothing more is made. */
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    /** Stopped because its customer or property was cancelled while it had more to come: it can be brought back. */
    cancellationId: uuid("cancellation_id").references((): AnyPgColumn => cancellations.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("visit_series_company_idx").on(t.companyId), index("visit_series_customer_idx").on(t.customerId)],
);

/**
 * Level billing agreements: the same amount billed every month, however many visits happen. It covers some
 * services, each priced for the whole term, spread over a number of monthly invoices. Work orders linked to it
 * (billing "level") don't invoice those services. Settled up when it ends or is cancelled.
 */
export const levelBillingAgreements = pgTable(
  "level_billing_agreements",
  {
    id: id(),
    companyId: companyId(),
    /** LB-1, LB-2… per company. */
    number: integer("number").notNull(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "restrict" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    /** The office's own reference code. */
    reference: text("reference"),
    /** On each invoice ("2027 Lawn Program"). */
    name: text("name").notNull(),
    /** The services it covers: planned visits, and the price for the whole term. */
    services: jsonb("services").$type<import("@crewdesk/shared").LevelService[]>().notNull(),
    discountCents: integer("discount_cents").notNull().default(0),
    firstBillDate: date("first_bill_date").notNull(),
    /** The day of the month invoices go out (from the first date; 31 = the month's last day). */
    billingDay: integer("billing_day").notNull(),
    invoiceCount: integer("invoice_count").notNull(),
    /** How many of its monthly invoices have been made (a voided one still counts; the rest even out). */
    billedCount: integer("billed_count").notNull().default(0),
    /** When the next one is due (after the last, when one more would be: extending carries on from it). */
    nextBillDate: date("next_bill_date").notNull(),
    autoCreate: boolean("auto_create").notNull().default(true),
    /** "active", "paused", "ended" (settled after its last invoice) or "cancelled". */
    status: text("status").notNull().default("active"),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** Settled up: how (a final invoice, a credit, or let go), for how much. */
    settledAt: timestamp("settled_at", { withTimezone: true }),
    settlement: jsonb("settlement").$type<{ kind: "invoice" | "credit" | "none"; amountCents: number; diffCents: number; invoiceId?: string; creditId?: string; note?: string | null; by: string | null }>(),
    /** Renewed from this one (the next term). */
    renewedFromId: uuid("renewed_from_id").references((): AnyPgColumn => levelBillingAgreements.id, { onDelete: "set null" }),
    notes: text("notes"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("level_agreements_company_number_idx").on(t.companyId, t.number),
    index("level_agreements_customer_idx").on(t.customerId),
    index("level_agreements_due_idx").on(t.status, t.nextBillDate),
  ],
);

export const todos = pgTable(
  "todos",
  {
    id: id(),
    companyId: companyId(),
    title: text("title").notNull(),
    notes: text("notes"),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    location: text("location"),
    color: text("color").notNull().default("#2563eb"),
    date: date("date").notNull(),
    /** The last day of a multi-day to-do (inclusive). */
    endDate: date("end_date"),
    /** "HH:MM" in the company's time zone. */
    startTime: text("start_time"),
    endTime: text("end_time"),
    budgetedHours: doublePrecision("budgeted_hours"),
    categoryId: uuid("category_id").references(() => todoCategories.id, { onDelete: "set null" }),
    crewId: uuid("crew_id").references(() => crews.id, { onDelete: "set null" }),
    seriesId: uuid("series_id"),
    /** How the series repeats ("none" for a single to-do; the rule's frequency for newer series). */
    repeat: text("repeat").notNull().default("none"),
    /** Work tracking: a running timer's start, and the time already tracked. */
    startedAt: timestamp("started_at", { withTimezone: true }),
    trackedSeconds: integer("tracked_seconds").notNull().default(0),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneById: uuid("done_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** Custom field values (custom_fields), by field id. */
    custom: jsonb("custom").$type<CustomValues>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("todos_company_date_idx").on(t.companyId, t.date),
    index("todos_series_idx").on(t.seriesId),
    index("todos_customer_idx").on(t.customerId),
    index("todos_property_idx").on(t.propertyId),
  ],
);

export const todoAssignees = pgTable(
  "todo_assignees",
  {
    todoId: uuid("todo_id").notNull().references(() => todos.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.todoId, t.employeeId] }), index("todo_assignees_employee_idx").on(t.employeeId)],
);

/** Notes for the dispatcher on a to-do (Homeworks' "Notes for the Dispatcher"), newest last. */
export const todoNotes = pgTable(
  "todo_notes",
  {
    id: id(),
    companyId: companyId(),
    todoId: uuid("todo_id").notNull().references(() => todos.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorId: uuid("author_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("todo_notes_todo_idx").on(t.todoId)],
);

/** Photos and documents on a to-do; the bytes are in encrypted file storage (lib/storage). */
export const todoFiles = pgTable(
  "todo_files",
  {
    id: id(),
    companyId: companyId(),
    todoId: uuid("todo_id").notNull().references(() => todos.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    caption: text("caption"),
    uploadedById: uuid("uploaded_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("todo_files_todo_idx").on(t.todoId)],
);

/**
 * Work orders (Homeworks calls them visits): a scheduled job at a customer's property. Stored as
 * "visits" because repair orders already use work_orders. No date = on the waitlist. A repeating
 * series makes one row per date up front, sharing a seriesId.
 */
export const visits = pgTable(
  "visits",
  {
    id: id(),
    companyId: companyId(),
    /** WO-1001, WO-1002… per company. */
    number: integer("number").notNull(),
    title: text("title").notNull(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    color: text("color").notNull().default("#2563eb"),
    location: text("location"),
    /** "invoice" or "none". */
    billing: text("billing").notNull().default("invoice"),
    /**
     * "service": ordinary work. "callback": a return visit to put right a service already done (no charge). It
     * names the work order it's for, and why.
     */
    kind: text("kind").notNull().default("service"),
    callbackOfId: uuid("callback_of_id").references((): AnyPgColumn => visits.id, { onDelete: "set null" }),
    callbackReason: text("callback_reason"),
    date: date("date"),
    endDate: date("end_date"),
    startTime: text("start_time"),
    endTime: text("end_time"),
    budgetedHours: doublePrecision("budgeted_hours"),
    totalCents: integer("total_cents").notNull().default(0),
    /**
     * open | on_site | completed | skipped | cancelled. Cancelled: it was still to come when its customer, property or
     * package was cancelled. It keeps everything (prices, notes, photos) but its date, and can be brought back.
     */
    status: text("status").notNull().default("open"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** The day it was scheduled for when it was cancelled (its date is taken off, so it leaves every schedule). */
    cancelledFromDate: date("cancelled_from_date"),
    /** The cancellation it went with (the customer's, the property's, or its package's own). */
    cancellationId: uuid("cancellation_id").references((): AnyPgColumn => cancellations.id, { onDelete: "set null" }),
    /**
     * "On my way": when the tech said they were heading here, and who. It counts for the day it was tapped:
     * a work order moved to another day can be tapped again.
     */
    onTheWayAt: timestamp("on_the_way_at", { withTimezone: true }),
    onTheWayById: uuid("on_the_way_by_id").references(() => employees.id, { onDelete: "set null" }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    /**
     * "Stop for now" (a started job left unfinished, to come back to): when it was stopped. It stays on_site while
     * stopped. `resumedAt`: when the stretch being worked now began (Start again); `workedBeforeMinutes`: the minutes
     * worked in the stretches before (shared visitWorkedMinutes). `pauseReason`: what the tech gave as the reason.
     */
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    resumedAt: timestamp("resumed_at", { withTimezone: true }),
    workedBeforeMinutes: doublePrecision("worked_before_minutes").notNull().default(0),
    pauseReason: text("pause_reason"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /**
     * The minutes this stop counts for in budgeted hours: Arrived to Completed, with side-by-side stops sorted out
     * (lib/stopTimes.ts). Null before it was worked out (then Arrived to Completed is used).
     */
    timedMinutes: doublePrecision("timed_minutes"),
    /**
     * The office corrected when it was started or finished (a tech forgot to tap Arrived, or tapped Completed hours
     * late): who, when and why, with the times as the phone first recorded them kept.
     */
    timesEditedAt: timestamp("times_edited_at", { withTimezone: true }),
    timesEditedById: uuid("times_edited_by_id").references(() => employees.id, { onDelete: "set null" }),
    timesNote: text("times_note"),
    recordedStartedAt: timestamp("recorded_started_at", { withTimezone: true }),
    recordedCompletedAt: timestamp("recorded_completed_at", { withTimezone: true }),
    /**
     * The plan as it stood when the crew tapped Arrived, kept to compare with what happened: when the route had it
     * arriving, its place in the route, the minutes on site it was given and the drive into it. Null when it wasn't on a route.
     */
    plannedArriveAt: timestamp("planned_arrive_at", { withTimezone: true }),
    plannedStop: integer("planned_stop"),
    plannedMinutes: integer("planned_minutes"),
    plannedDriveSeconds: integer("planned_drive_seconds"),
    /**
     * The same drive as it was measured, before anything learned from the crews' own drives was added (null: nothing
     * was), and how it was measured ("estimate", "road", "traffic"). What the learning compares the real drive with.
     */
    plannedBaseSeconds: integer("planned_base_seconds"),
    plannedMeasured: text("planned_measured"),
    /** Where the phone was when it was marked completed (when location was allowed). */
    completedLat: doublePrecision("completed_lat"),
    completedLng: doublePrecision("completed_lng"),
    completedAccuracy: doublePrecision("completed_accuracy"),
    skippedAt: timestamp("skipped_at", { withTimezone: true }),
    finishedById: uuid("finished_by_id").references(() => employees.id, { onDelete: "set null" }),
    skipReason: text("skip_reason"),
    /** For the crew. */
    notes: text("notes"),
    /** What the crew wrote when they finished. */
    completionNotes: text("completion_notes"),
    /** The link to its service summary page (no sign-in), made the first time a message needs it. */
    summaryToken: text("summary_token").unique(),
    /** Its bill was printed to hang on the door (with the route sheets, for a customer with no cell phone or email), and what it came to. */
    doorBillPrintedAt: timestamp("door_bill_printed_at", { withTimezone: true }),
    doorBillCents: integer("door_bill_cents"),
    seriesId: uuid("series_id"),
    /** From crm_tags (the company's one tag list). */
    tagIds: uuid("tag_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    /** The crew it went to (its members were copied to visit_assignees). */
    /** Waiting list window: eligible from (release date), due by, minimum days since the property's last service. */
    releaseOn: date("release_on"),
    dueBy: date("due_by"),
    minDaysAfterLast: integer("min_days_after_last"),
    /** Scheduled before it was eligible: why, who and when (the recorded override). */
    /**
     * Put on a day as pending dispatch: it's on the board for the office, but off the techs' phones and route
     * sheets, and nothing goes to the customer (no scheduled notice, no "before a work order" automation) until
     * it's confirmed (POST /dispatch/confirm), which may send the notice then.
     */
    pendingDispatch: boolean("pending_dispatch").notNull().default(false),
    /** The day the customer was told about (their pre visit notification went out for it); cleared when it moves. */
    notifiedFor: date("notified_for"),
    earlyReason: text("early_reason"),
    earlyById: uuid("early_by_id").references((): AnyPgColumn => employees.id, { onDelete: "set null" }),
    earlyAt: timestamp("early_at", { withTimezone: true }),
    /** "low", "normal" or "high". */
    priority: text("priority").notNull().default("normal"),
    /** Appointment window (HH:MM), e.g. after 13:00. */
    windowStart: text("window_start"),
    windowEnd: text("window_end"),
    /** On the waiting list since (set again when it's sent back), and why it was sent back. */
    waitingSince: timestamp("waiting_since", { withTimezone: true }),
    backReason: text("back_reason"),
    crewId: uuid("crew_id").references((): AnyPgColumn => crews.id, { onDelete: "set null" }),
    /** Made from a property's package: which one, and which of the package's rounds. */
    propertyPackageId: uuid("property_package_id").references((): AnyPgColumn => propertyPackages.id, { onDelete: "set null" }),
    packageRoundId: uuid("package_round_id").references((): AnyPgColumn => packageLines.id, { onDelete: "set null" }),
    /** "Every 6 weeks (not Dec, Jan, Feb)" for a series. */
    repeatLabel: text("repeat_label"),
    /** Made from an accepted estimate (an add-on of a package estimate). */
    estimateId: uuid("estimate_id").references((): AnyPgColumn => estimates.id, { onDelete: "set null" }),
    /** Billing "level": the level billing agreement whose services it does (those aren't invoiced from the work order). */
    levelAgreementId: uuid("level_agreement_id").references((): AnyPgColumn => levelBillingAgreements.id, { onDelete: "set null" }),
    invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** Custom field values (custom_fields), by field id. */
    custom: jsonb("custom").$type<CustomValues>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("visits_company_number_idx").on(t.companyId, t.number),
    index("visits_company_date_idx").on(t.companyId, t.date),
    index("visits_customer_idx").on(t.customerId),
    index("visits_property_idx").on(t.propertyId),
    index("visits_series_idx").on(t.seriesId),
    index("visits_callback_of_idx").on(t.callbackOfId),
    index("visits_invoice_idx").on(t.invoiceId),
    index("visits_property_package_idx").on(t.propertyPackageId),
    index("visits_cancelled_idx").on(t.customerId).where(sql`${t.status} = 'cancelled'`),
  ],
);

export const visitLines = pgTable(
  "visit_lines",
  {
    id: id(),
    visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
    serviceTypeId: uuid("service_type_id").references(() => serviceTypes.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    quantity: doublePrecision("quantity").notNull().default(1),
    budgetedHours: doublePrecision("budgeted_hours"),
    unitPriceCents: integer("unit_price_cents").notNull().default(0),
    amountCents: integer("amount_cents").notNull().default(0),
    /** Sales tax on the line, in percent (0 = not taxed). */
    taxRate: doublePrecision("tax_rate").notNull().default(0),
    /** The part of the lawn the line is for ("whole", "front", "back" or "custom" with its typed size). */
    lawnArea: text("lawn_area").$type<LawnArea>().notNull().default("whole"),
    lawnAreaSqFt: doublePrecision("lawn_area_sq_ft"),
    /**
     * Who decided the area (LawnAreaSource): "line" when somebody set it on this line, else the level it was inherited
     * from (property, package, service…), so a change there reaches this line while the work order hasn't started.
     * Null on lines saved before this (treated as inherited while they still match).
     */
    lawnAreaSource: text("lawn_area_source"),
    /** What it treats (TREATED_AREAS): its chemicals go on that area's record. */
    treatedArea: text("treated_area").notNull().default("lawn"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("visit_lines_visit_idx").on(t.visitId)],
);

export const visitAssignees = pgTable(
  "visit_assignees",
  {
    visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.visitId, t.employeeId] }), index("visit_assignees_employee_idx").on(t.employeeId)],
);

/** Crews (like Homeworks'): a named team with a lead, members and the truck they take. */
export const crews = pgTable(
  "crews",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    color: text("color").notNull().default("#2563eb"),
    leadId: uuid("lead_id").references(() => employees.id, { onDelete: "set null" }),
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
    notes: text("notes"),
    /** Hours a day it can work (for the waiting list's workload strip). */
    dailyHours: doublePrecision("daily_hours").notNull().default(8),
    /** When its day usually starts: "HH:MM" in the company's time zone. One day can have its own (crew_day_starts). */
    startTime: text("start_time").notNull().default("08:00"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index("crews_company_idx").on(t.companyId)],
);

export const crewMembers = pgTable(
  "crew_members",
  {
    crewId: uuid("crew_id").notNull().references(() => crews.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.crewId, t.employeeId] }), index("crew_members_employee_idx").on(t.employeeId)],
);

/**
 * Packages: a season program (like Service Autopilot's master packages). Its rounds (package_lines)
 * are price-list services, each with the window it's done in. A property is put on a package
 * (property_packages), which makes one waiting-list work order per round.
 */
export const packages = pgTable(
  "packages",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    description: text("description"),
    /** When the season ends and the package is renewed for the next one. */
    renewalDate: date("renewal_date"),
    /** When it was last renewed (its properties moved on to the next season). */
    renewedAt: timestamp("renewed_at", { withTimezone: true }),
    /**
     * Where every round of this package is treated (YARDS), whatever its service says: a back-yard package. Null:
     * each round goes by its service, then the property's master (resolveLawnArea).
     */
    lawnArea: text("lawn_area"),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("packages_company_idx").on(t.companyId)],
);

/** A package's rounds. (The table keeps its first name; `description` is the round's name.) */
export const packageLines = pgTable(
  "package_lines",
  {
    id: id(),
    packageId: uuid("package_id").notNull().references(() => packages.id, { onDelete: "cascade" }),
    serviceTypeId: uuid("service_type_id").references(() => serviceTypes.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    quantity: doublePrecision("quantity").notNull().default(1),
    /** The window: on the waiting list from the start, due by the end. (Null only on packages from before rounds had windows.) */
    startDate: date("start_date"),
    endDate: date("end_date"),
    /** At least this many days after the property's last service. */
    minDays: integer("min_days"),
    budgetedHours: doublePrecision("budgeted_hours"),
    /** Null: the service's price for the property's lawn. */
    unitPriceCents: integer("unit_price_cents"),
    /** For the crew: goes on the round's work order. */
    notes: text("notes"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("package_lines_package_idx").on(t.packageId)],
);

/** A package on a property: who's billed, how it renews, who does it, and whether it's running. */
export const propertyPackages = pgTable(
  "property_packages",
  {
    id: id(),
    companyId: companyId(),
    propertyId: uuid("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    /** The property's bill-to when it was added. */
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    packageId: uuid("package_id").references(() => packages.id, { onDelete: "set null" }),
    /** The package's name at the time, in case it's renamed or deleted. */
    packageName: text("package_name").notNull(),
    /** "auto", "call" or "none": what happens when the season ends. */
    renewal: text("renewal").notNull().default("auto"),
    crewId: uuid("crew_id").references(() => crews.id, { onDelete: "set null" }),
    /** "active", "paused", "cancelled", or "ended" (its season is over: renewed, or not). */
    status: text("status").notNull().default("active"),
    /** Its season ended and it's waiting on the office to call: renew it, or not. */
    callToRenew: boolean("call_to_renew").notNull().default(false),
    /** Last season's, when this one is its renewal. */
    renewedFromId: uuid("renewed_from_id").references((): AnyPgColumn => propertyPackages.id, { onDelete: "set null" }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    notes: text("notes"),
    /** Billed by this level billing agreement: its rounds' work orders are linked to it. */
    levelAgreementId: uuid("level_agreement_id").references((): AnyPgColumn => levelBillingAgreements.id, { onDelete: "set null" }),
    startedOn: date("started_on").notNull(),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** What it was when it was cancelled ("active", "paused" or "pending"): what it goes back to when it's brought back. */
    cancelledFrom: text("cancelled_from"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("property_packages_property_idx").on(t.propertyId),
    index("property_packages_package_idx").on(t.packageId),
    index("property_packages_company_idx").on(t.companyId, t.status),
  ],
);

/** What a property gets of each round: included or not, and its own quantity, rate and hours. */
export const propertyPackageRounds = pgTable(
  "property_package_rounds",
  {
    propertyPackageId: uuid("property_package_id").notNull().references(() => propertyPackages.id, { onDelete: "cascade" }),
    roundId: uuid("round_id").notNull().references(() => packageLines.id, { onDelete: "cascade" }),
    included: boolean("included").notNull().default(true),
    /**
     * Whether the renewal gets it, when that differs from this season (null: the same as `included`). True: skipped this
     * season only (Edit package), so next season's has it again. False: done this season, skipped from next season on.
     */
    renewsIncluded: boolean("renews_included"),
    quantity: doublePrecision("quantity").notNull().default(1),
    /** The regular price: what the round costs here, and what it renews at. */
    unitPriceCents: integer("unit_price_cents"),
    /** A temporary price for this season only (null: the regular price). It isn't carried into the renewal. */
    seasonPriceCents: integer("season_price_cents"),
    budgetedHours: doublePrecision("budgeted_hours"),
    /** What the round treats at this property (null: its service's). */
    treatedArea: text("treated_area"),
    /**
     * Which size the round is priced from and done on at this property (null: its service's own, usually the whole
     * lawn). "front" for a customer who has the front yard only; it carries into the round's work orders and renewals.
     */
    lawnArea: text("lawn_area"),
    /** The round's window for this property's season (the package's dates move on when it's renewed; these don't). */
    startDate: date("start_date"),
    endDate: date("end_date"),
  },
  (t) => [primaryKey({ columns: [t.propertyPackageId, t.roundId] })],
);

/**
 * One price change made for every property on a package at once (Resources → Packages → Change prices): what was
 * asked for, how much it changed, and the notice to the customers when one was sent with it.
 */
export const packagePriceRuns = pgTable(
  "package_price_runs",
  {
    id: id(),
    companyId: companyId(),
    packageId: uuid("package_id").references(() => packages.id, { onDelete: "set null" }),
    /** The package's name at the time. */
    packageName: text("package_name").notNull(),
    /** "permanent" (from now on), "renewal" (from next season) or "temporary" (this season only). */
    kind: text("kind").notNull(),
    /** "percent" or "amount", and how much: a percentage, or cents a round. */
    changeBy: text("change_by").notNull(),
    value: doublePrecision("value").notNull(),
    /** What prices were rounded to, in cents. */
    roundTo: integer("round_to").notNull().default(1),
    /** The rounds it was for, by name (null: every round). */
    roundNames: text("round_names").array(),
    properties: integer("properties").notNull().default(0),
    rounds: integer("rounds").notNull().default(0),
    workOrders: integer("work_orders").notNull().default(0),
    /** The notice's wording ({ subject, intro, outro, text }) when the customers were told; null when they weren't. */
    notice: jsonb("notice").$type<{ subject: string; intro: string; outro: string; text: string } | null>(),
    byId: uuid("by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("package_price_runs_idx").on(t.companyId, t.packageId, t.createdAt)],
);

/**
 * A notice about a price change, one per customer: what changed for them (kept as it was at the time), how it went
 * ("queued", "sending", "sent", "skipped": no way to reach them, or "failed") and where to.
 */
export const packagePriceNotices = pgTable(
  "package_price_notices",
  {
    id: id(),
    companyId: companyId(),
    runId: uuid("run_id").notNull().references(() => packagePriceRuns.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    /** Each property of theirs it changed: its address, the rounds with the price before and after, and the totals. */
    changes: jsonb("changes").$type<{ propertyId: string; address: string; rounds: { name: string; fromCents: number; toCents: number }[]; fromCents: number; toCents: number }[]>().notNull(),
    status: text("status").notNull().default("queued"),
    /** How it went ("by email at ...", "by text at ..."), or why it didn't. */
    detail: text("detail"),
    /** When its send was started (a restart can catch one mid-send). */
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("package_price_notices_run_idx").on(t.runId), index("package_price_notices_status_idx").on(t.status)],
);

/** Each change to a round's price on a property's package: for good ("permanent"), from next season ("renewal") or for this season ("temporary"). */
export const propertyPackagePriceChanges = pgTable(
  "property_package_price_changes",
  {
    id: id(),
    companyId: companyId(),
    propertyPackageId: uuid("property_package_id").notNull().references(() => propertyPackages.id, { onDelete: "cascade" }),
    roundId: uuid("round_id").references(() => packageLines.id, { onDelete: "set null" }),
    /** The round's name at the time. */
    roundName: text("round_name").notNull(),
    kind: text("kind").notNull(),
    /** What this season's price was, and what it became. */
    fromCents: integer("from_cents"),
    toCents: integer("to_cents"),
    /** The regular price (what it renews at) before and after; a temporary change leaves it as it was. */
    regularFromCents: integer("regular_from_cents"),
    regularToCents: integer("regular_to_cents"),
    /** The change for everyone on the package that it was part of (null: made on this property alone). */
    runId: uuid("run_id").references(() => packagePriceRuns.id, { onDelete: "set null" }),
    byId: uuid("by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("property_package_price_changes_idx").on(t.propertyPackageId, t.createdAt)],
);

/** Photos and documents on a work order; the bytes are in encrypted file storage (lib/storage). */
export const visitFiles = pgTable(
  "visit_files",
  {
    id: id(),
    companyId: companyId(),
    visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    caption: text("caption"),
    /** What the photo shows: "before", "after", "problem" or "proof" (PHOTO_LABELS); blank when nobody said. */
    label: text("label"),
    /** The id the phone gave the photo when it was taken. One photo per id on a work order, so a retried upload never makes a second. */
    clientId: text("client_id"),
    /** When the tech added it on the phone (it can go up hours later, once there's a signal). */
    takenAt: timestamp("taken_at", { withTimezone: true }),
    /** Where it was taken, from an app version that says so in its location permission. */
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    accuracyM: doublePrecision("accuracy_m"),
    uploadedById: uuid("uploaded_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("visit_files_visit_idx").on(t.visitId), uniqueIndex("visit_files_client_idx").on(t.visitId, t.clientId)],
);


/** Resources → Visit Forms: what the crew fills in on a work order (a checklist, a quality check…). */
export const visitForms = pgTable(
  "visit_forms",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    /** Its sections and questions, and whether it ends with a signature. */
    def: jsonb("def").$type<FormDef>().notNull(),
    /** Goes on every new work order unless it's taken off there. */
    autoAttach: boolean("auto_attach").notNull().default(false),
    /** Price-list services: a new work order with any of them gets this form. */
    serviceTypeIds: uuid("service_type_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("visit_forms_company_name_idx").on(t.companyId, sql`lower(${t.name})`)],
);

/**
 * A form on one work order: the work order's own copy of it, and what the crew answered. Until
 * it's submitted the copy follows the form; once submitted it stays as it was answered, even if
 * the form is changed or deleted later.
 */
export const visitFormEntries = pgTable(
  "visit_form_entries",
  {
    id: id(),
    companyId: companyId(),
    visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
    formId: uuid("form_id").references(() => visitForms.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    def: jsonb("def").$type<FormDef>().notNull(),
    answers: jsonb("answers").$type<FormAnswers>(),
    signature: jsonb("signature").$type<FormSignature>(),
    /** The signatures on its signature questions, by question. */
    signatures: jsonb("signatures").$type<FormSignatures>(),
    /** The flagged choices already acted on (a tag added, a to-do made), so each acts once. */
    flagged: jsonb("flagged").$type<string[]>(),
    /** When a copy was emailed to the customer, and to which address. */
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    emailedTo: text("emailed_to"),
    submittedById: uuid("submitted_by_id").references(() => employees.id, { onDelete: "set null" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    /** The last change after it was first submitted. */
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("visit_form_entries_visit_idx").on(t.visitId), index("visit_form_entries_form_idx").on(t.formId), uniqueIndex("visit_form_entries_visit_form_idx").on(t.visitId, t.formId)],
);

/** What happened to a form on a work order: submitted, changed (what changed), emailed to the customer. */
export const visitFormHistory = pgTable(
  "visit_form_history",
  {
    id: id(),
    companyId: companyId(),
    entryId: uuid("entry_id").notNull().references(() => visitFormEntries.id, { onDelete: "cascade" }),
    /** submitted | updated | emailed */
    action: text("action").notNull(),
    byId: uuid("by_id").references(() => employees.id, { onDelete: "set null" }),
    changes: jsonb("changes").$type<FormChange[]>(),
    detail: text("detail"),
    createdAt: createdAt(),
  },
  (t) => [index("visit_form_history_entry_idx").on(t.entryId, t.createdAt)],
);

/** Texts with customers: sent from the office or automations, and their replies. */
/**
 * One conversation by text: the company's number and one other number (a customer's, an
 * employee's, or one nobody's been matched to yet). Holds what the Text Messages list shows.
 */
export const textThreads = pgTable(
  "text_threads",
  {
    id: id(),
    companyId: companyId(),
    /** The other number (+1…). */
    phone: text("phone").notNull(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
    /** "open" or "done" (Homeworks' Open / Done); a new reply opens it again. */
    status: text("status").notNull().default("open"),
    /** Replies nobody has opened yet (or 1 after "Mark unread"). */
    unread: integer("unread").notNull().default(0),
    /** Whose conversation it is to answer (then only they are told about its texts). */
    assignedId: uuid("assigned_id").references(() => employees.id, { onDelete: "set null" }),
    /** When the after-hours reply or the missed-call text last went to this number (so neither repeats itself). */
    autoRepliedAt: timestamp("auto_replied_at", { withTimezone: true }),
    /**
     * When this number replied STOP (cleared by START). Kept for a number that isn't anyone's yet, and carried
     * onto the customer it's later filed under. Not kept for the team's own numbers.
     */
    optOutAt: timestamp("opt_out_at", { withTimezone: true }),
    lastAt: timestamp("last_at", { withTimezone: true }).notNull().defaultNow(),
    lastBody: text("last_body").notNull().default(""),
    lastDirection: text("last_direction").notNull().default("out"),
    lastStatus: text("last_status").notNull().default("sent"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("text_threads_phone_idx").on(t.companyId, t.phone), index("text_threads_last_idx").on(t.companyId, t.lastAt), index("text_threads_customer_idx").on(t.customerId)],
);

/** A send to many at once (Send Text Messages, or the Customers page): its texts go out a few a minute. */
export const textBatches = pgTable(
  "text_batches",
  {
    id: id(),
    companyId: companyId(),
    /** As written, tags and all; each text is filled in for its customer. */
    body: text("body").notNull(),
    /** Who it's to, in words ("Group: Spring specials", "12 customers"). */
    label: text("label").notNull().default(""),
    total: integer("total").notNull().default(0),
    /** People left out and why: [{ name, reason }]. */
    skipped: jsonb("skipped").$type<{ name: string; reason: string }[]>().notNull().default([]),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** An offer or promotion: it only goes to customers who agreed to offers by text. */
    offer: boolean("offer").notNull().default(false),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("text_batches_company_idx").on(t.companyId, t.createdAt)],
);

/** Named lists of customers and employees to text together (Homeworks' text message groups). */
export const textGroups = pgTable(
  "text_groups",
  { id: id(), companyId: companyId(), name: text("name").notNull(), createdAt: createdAt() },
  (t) => [uniqueIndex("text_groups_name_idx").on(t.companyId, sql`lower(${t.name})`)],
);
export const textGroupMembers = pgTable(
  "text_group_members",
  {
    id: id(),
    groupId: uuid("group_id").notNull().references(() => textGroups.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("text_group_members_customer_idx").on(t.groupId, t.customerId), uniqueIndex("text_group_members_employee_idx").on(t.groupId, t.employeeId)],
);

export const customerTexts = pgTable(
  "customer_texts",
  {
    id: id(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /** The conversation it's part of. */
    threadId: uuid("thread_id").references(() => textThreads.id, { onDelete: "cascade" }),
    /** Null for a reply from a number that isn't a customer's. */
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    /** A text to or from someone on the team. */
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
    /** The send-to-many it went out with, if any. */
    batchId: uuid("batch_id").references(() => textBatches.id, { onDelete: "set null" }),
    /** "out", "in", or "note" (the office's own note in the conversation: never sent). */
    direction: text("direction").notNull(),
    /** The customer's number (+1…). */
    phone: text("phone").notNull(),
    body: text("body").notNull(),
    /** Out: "scheduled" (to go at sendAt), "queued" (waiting its turn), "sending", "sent", "delivered" or "failed". In: "received". A note: "note". */
    status: text("status").notNull(),
    error: text("error"),
    providerId: text("provider_id"),
    /** "office", "automation", "test", "talkroute" (sent from Talkroute's own app), or "auto" (after-hours reply, missed-call text). */
    source: text("source").notNull().default("office"),
    sentById: uuid("sent_by_id").references(() => employees.id, { onDelete: "set null" }),
    readAt: timestamp("read_at", { withTimezone: true }),
    /** A text written to go later: when. */
    sendAt: timestamp("send_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("customer_texts_customer_idx").on(t.customerId, t.createdAt),
    index("customer_texts_company_idx").on(t.companyId, t.createdAt),
    index("customer_texts_phone_idx").on(t.companyId, t.phone),
    index("customer_texts_thread_idx").on(t.threadId, t.createdAt),
    index("customer_texts_status_idx").on(t.companyId, t.status),
    uniqueIndex("customer_texts_provider_idx").on(t.companyId, t.providerId),
  ],
);

/** A picture (or other file) on a text, kept encrypted like other uploads. */
export const textMedia = pgTable(
  "text_media",
  {
    id: id(),
    companyId: companyId(),
    textId: uuid("text_id").notNull().references(() => customerTexts.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("text_media_text_idx").on(t.textId)],
);

/** Short answers the office sends often ("On our way", "We'll call you back"), a click away under the message box. */
export const textQuickReplies = pgTable(
  "text_quick_replies",
  { id: id(), companyId: companyId(), title: text("title").notNull(), body: text("body").notNull(), createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }), createdAt: createdAt() },
  (t) => [index("text_quick_replies_company_idx").on(t.companyId)],
);

/** Calls and voicemails on the company's number, as the phone service reports them (shown on the customer's page). */
export const phoneCalls = pgTable(
  "phone_calls",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
    /** The other number (+1…). */
    phone: text("phone").notNull(),
    /** "call" or "voicemail". */
    kind: text("kind").notNull().default("call"),
    /** "in" or "out". */
    direction: text("direction").notNull().default("in"),
    /** "answered", "missed" or "hangup". */
    result: text("result").notNull().default("answered"),
    durationSeconds: integer("duration_seconds").notNull().default(0),
    callerName: text("caller_name"),
    /** A voicemail's words, when the phone service wrote them out. */
    transcript: text("transcript"),
    providerId: text("provider_id"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("phone_calls_customer_idx").on(t.customerId, t.at), index("phone_calls_company_idx").on(t.companyId, t.at), uniqueIndex("phone_calls_provider_idx").on(t.companyId, t.providerId)],
);

/**
 * Resources → Automations (like Homeworks'): an automation (one trigger, one action) or a sequence
 * (IF/ELSE blocks of timed actions, with stop conditions). See shared/automations.
 */
export const automations = pgTable(
  "automations",
  {
    id: id(),
    companyId: companyId(),
    /** A short number to find it by (Homeworks' Id). */
    number: integer("number").notNull(),
    /** "simple" or "sequence". */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    /** Labels for finding it (not customer tags). */
    labels: text("labels").array().notNull().default(sql`ARRAY[]::text[]`),
    enabled: boolean("enabled").notNull().default(false),
    /** When it was last turned on: only what happens after this starts it. */
    enabledAt: timestamp("enabled_at", { withTimezone: true }),
    /** Each action waits in Review until someone sends or skips it. */
    review: boolean("review").notNull().default(false),
    /** The trigger and action (simple), or the blocks, stops and stop actions (sequence). */
    def: jsonb("def").$type<AutomationDef>().notNull(),
    /** "homeworks:auto:<id>" / "homeworks:seq:<id>" when imported (so it isn't imported twice). */
    importedFrom: text("imported_from"),
    /** Imported: whether it was on in Homeworks (imports come in off; this is what "turn on what was on" goes by). */
    importedOn: boolean("imported_on"),
    /** Sequences: the hash of the password that protects it from being changed (null: not protected). */
    passwordHash: text("password_hash"),
    /** Crewdesk's own ready-made automation ("failed_payment"): every company gets one, switched off; it can be changed but not deleted. */
    systemKey: text("system_key"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("automations_company_idx").on(t.companyId, t.kind),
    uniqueIndex("automations_number_idx").on(t.companyId, t.number),
    uniqueIndex("automations_imported_idx").on(t.companyId, t.importedFrom),
    uniqueIndex("automations_system_idx").on(t.companyId, t.systemKey),
  ],
);

/** An automation running for one thing that happened (a customer, and the estimate, invoice, work order… it's about). */
export const automationRuns = pgTable(
  "automation_runs",
  {
    id: id(),
    companyId: companyId(),
    automationId: uuid("automation_id").notNull().references(() => automations.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    /** "visit", "todo", "maintenance", "estimate", "invoice", "payment", "customer" or "none", and its id. */
    subjectType: text("subject_type").notNull(),
    subjectId: uuid("subject_id"),
    /** The trigger that started it, and (sequences) the block that ran. */
    triggerKey: text("trigger_key").notNull(),
    blockIndex: integer("block_index"),
    /** One run per automation per thing that happened. */
    dedupeKey: text("dedupe_key").notNull(),
    /** When it happened: actions are timed from here. */
    triggeredAt: timestamp("triggered_at", { withTimezone: true }).notNull(),
    /** "running", "done", "stopped" or "skipped" (its conditions weren't met, or it's off for the customer). */
    status: text("status").notNull().default("running"),
    /** Why it stopped or was skipped. */
    reason: text("reason"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("automation_runs_dedupe_idx").on(t.automationId, t.dedupeKey),
    index("automation_runs_company_idx").on(t.companyId, t.createdAt),
    index("automation_runs_customer_idx").on(t.customerId, t.createdAt),
    index("automation_runs_status_idx").on(t.automationId, t.status),
  ],
);

/** Each action of a run: when it's due, and what happened (Automation History). */
export const automationSteps = pgTable(
  "automation_steps",
  {
    id: id(),
    companyId: companyId(),
    runId: uuid("run_id").notNull().references(() => automationRuns.id, { onDelete: "cascade" }),
    automationId: uuid("automation_id").notNull().references(() => automations.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    /** A short number for the history lists (Homeworks' ID column). */
    number: serial("number").notNull(),
    /** "action", or "stop" (a stop action, done when the sequence stops). */
    kind: text("kind").notNull().default("action"),
    /** Its place in the list, and the action as it was when queued. */
    idx: integer("idx").notNull().default(0),
    action: jsonb("action").$type<AutomationAction>().notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    /** "waiting", "review", "done", "skipped", "failed" or "stopped". */
    status: text("status").notNull().default("waiting"),
    /** What happened ("Emailed …", "No email address on file"…). */
    detail: text("detail"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    /** Sent (or skipped) from Review: by whom. */
    reviewedById: uuid("reviewed_by_id").references(() => employees.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("automation_steps_due_idx").on(t.status, t.dueAt),
    index("automation_steps_run_idx").on(t.runId, t.idx),
    index("automation_steps_company_idx").on(t.companyId, t.createdAt),
  ],
);

/** Things automations start on that leave no other trace: a card or bank account removed, a receipt sent, a payment declined. */
export const automationEvents = pgTable(
  "automation_events",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    /** "card_removed", "bank_removed", "receipt_sent", "payment_declined" or "payment_retry_declined" (an automation's retry: it starts nothing). */
    kind: text("kind").notNull(),
    /** The payment or invoice it's about. */
    subjectType: text("subject_type"),
    subjectId: uuid("subject_id"),
    createdAt: createdAt(),
  },
  (t) => [index("automation_events_company_idx").on(t.companyId, t.kind, t.createdAt)],
);

/** Every email the server hands to the mail service: who to, the subject, and whether it went (for Email deliverability). */
export const emailLog = pgTable(
  "email_log",
  {
    id: id(),
    /** Lower-cased recipient. */
    to: text("to").notNull(),
    subject: text("subject").notNull(),
    /** "sent" (the mail service took it) or "failed" (it refused it, with the error). */
    status: text("status").notNull(),
    error: text("error"),
    /** Customer emails (invoices, estimates, templates): whose, to whom, from which template. */
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    templateId: uuid("template_id"),
    /** The message as plain text (template emails only; never sign-in codes). */
    body: text("body"),
    /** Opens, from the tracking image in template emails (some mail apps load it on their own). */
    openedAt: timestamp("opened_at", { withTimezone: true }),
    lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }),
    openCount: integer("open_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("email_log_to_idx").on(t.to, t.createdAt), index("email_log_created_idx").on(t.createdAt), index("email_log_company_idx").on(t.companyId, t.createdAt)],
);

/**
 * An email a customer sent back: a reply to one of Crewdesk's emails (its reply address carries a code that says
 * which), or anything else written to a reply address. Kept whole: the part they wrote, the full text with the
 * quoted thread, the message as formatted, and its files (customer_email_files).
 */
export const customerEmails = pgTable(
  "customer_emails",
  {
    id: id(),
    companyId: companyId(),
    /** Null until it's known whose it is: no code in the address, and the sender matched nobody (or several). */
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    /** The email it answers, with what that was kept beside it (the log line itself is cleared after six months). */
    answersLogId: uuid("answers_log_id"),
    answersSubject: text("answers_subject"),
    answersSentAt: timestamp("answers_sent_at", { withTimezone: true }),
    /** Lower-cased sender. */
    fromEmail: text("from_email").notNull(),
    fromName: text("from_name"),
    toAddress: text("to_address"),
    subject: text("subject").notNull().default(""),
    /** Just what they wrote, when the mail service could tell it from the quoted thread. */
    reply: text("reply"),
    /** The whole message: as plain text, and as formatted (shown only after cleaning, in a closed frame). */
    text: text("text"),
    html: text("html"),
    /**
     * "in": the customer wrote it. "out": an answer the office sent from Crewdesk (Reply), kept the same way so both
     * sides of the conversation are on the timeline.
     */
    direction: text("direction").notNull().default("in"),
    /** Out: who it went to by name, who sent it, and the email it answers. */
    toName: text("to_name"),
    byId: uuid("by_id").references(() => employees.id, { onDelete: "set null" }),
    inReplyToId: uuid("in_reply_to_id").references((): AnyPgColumn => customerEmails.id, { onDelete: "set null" }),
    /** In: the email's own Message-ID and References headers, so an answer threads under it in the customer's mail app. */
    messageId: text("message_id"),
    refs: text("refs"),
    /**
     * In: "received", "auto" (an out-of-office or a bounce: kept, never shown on a timeline) or "spam". ("discarded",
     * set aside by the office and kept off the timeline, was folded into the Trash.) Out: "sending", then "sent" (one
     * that didn't go isn't kept).
     */
    status: text("status").notNull().default("received"),
    /** How the customer was found: "code" (the reply address), "sender" (their address) or "office" (picked by hand). */
    matchedBy: text("matched_by"),
    /**
     * In, how it reached Crewdesk when not through a reply address: "office" (written to the office address, whose
     * mailbox forwards its mail here) or "forward" (passed on by hand by the office or a staff member: byId says who).
     * Out: "mailapp" when the office sent it from its own mail app and a copy reached Crewdesk; "page" when it was sent
     * to this one customer with Email Customers (the envelope on their page), whose html is the email as Crewdesk made
     * it (null: written in Crewdesk with Reply or New email). "invoice", "estimate", "estimate-reminder", "automation",
     * "visit", "receipt", "refund", "late-fee", "prepay-link", "application", "visit-form", "statement", "card-link" or "price-change": an email Crewdesk made
     * and sent about their account (see SENT_KINDS in lib/emailReplies), kept as it went with its links switched off.
     */
    via: text("via"),
    /**
     * Out, one Crewdesk made and sent about their account: the invoice, estimate or work order ("visit") it's about
     * (for a link to it), what it's called or for ("Invoice 1042", an automation's name, "Prepayment PP-12"), who
     * else got a copy, and the files that went with it, by name (an invoice's PDF isn't kept a second time with
     * every email: it's on the invoice).
     */
    aboutType: text("about_type"),
    aboutId: uuid("about_id"),
    aboutLabel: text("about_label"),
    cc: text("cc"),
    attached: text("attached"),
    /** The mail service's id for it: the same email delivered twice is kept once. */
    providerId: text("provider_id"),
    readAt: timestamp("read_at", { withTimezone: true }),
    /** When a copy went to the office inbox. */
    forwardedAt: timestamp("forwarded_at", { withTimezone: true }),
    /**
     * Put in the Trash on the Emails page, and who by. It's gone from the inbox's lists and counts there, and nothing
     * else: it stays on the customer's timeline. Only an email in the Trash can be deleted for good.
     */
    trashedAt: timestamp("trashed_at", { withTimezone: true }),
    trashedById: uuid("trashed_by_id").references(() => employees.id, { onDelete: "set null" }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("customer_emails_customer_idx").on(t.customerId, t.receivedAt),
    index("customer_emails_company_idx").on(t.companyId, t.status, t.receivedAt),
    uniqueIndex("customer_emails_provider_idx").on(t.companyId, t.providerId),
    index("customer_emails_reply_idx").on(t.inReplyToId),
    index("customer_emails_message_idx").on(t.companyId, t.messageId),
  ],
);

/**
 * Mail the office mailbox forwarded that wasn't taken in (no customer has the sender's address, or it was a mailing):
 * who sent it and its subject only, kept a month, so the office can see why an email didn't show up.
 */
export const officeMailLeftOut = pgTable(
  "office_mail_left_out",
  {
    id: id(),
    companyId: companyId(),
    fromEmail: text("from_email").notNull(),
    fromName: text("from_name"),
    subject: text("subject").notNull().default(""),
    /**
     * "unknown" (no customer has that address), "list" (a mailing or an automatic message) or "spam". For mail the
     * office itself sent (a copy for keeping): "sent" (it went to nobody's customer), "sent-many" (to more than one
     * customer's address) or "sender" (the copy came from an address that isn't the office's or a staff member's).
     */
    why: text("why").notNull(),
    /** For mail the office sent: who it went to. */
    toEmail: text("to_email"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("office_mail_left_out_idx").on(t.companyId, t.at)],
);

/** A file that came with a customer's email (encrypted in storage like every upload). Pictures set inside the message carry a contentId. */
export const customerEmailFiles = pgTable(
  "customer_email_files",
  {
    id: id(),
    companyId: companyId(),
    emailId: uuid("email_id").notNull().references(() => customerEmails.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    contentId: text("content_id"),
    storageKey: text("storage_key").notNull(),
  },
  (t) => [index("customer_email_files_email_idx").on(t.emailId)],
);

/**
 * Lawn tips for the public website (Marketing → Website → Lawn Tips): the office's own words, the seasons each
 * tip is for and whether it shows. The site gives each a page at /lawn-tips/<slug>/.
 */
export const websiteTips = pgTable(
  "website_tips",
  {
    id: id(),
    companyId: companyId(),
    /** The tip's address on the site. */
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    /** A sentence or two: under the title on the Lawn Tips page, and what Google shows under the link. */
    summary: text("summary").notNull(),
    /** The tip as the site shows it: HTML drawn from the design when it's saved (or cleaned formatted text, for a tip with no design). */
    body: text("body").notNull(),
    /** The tip as built in the builder (rows, columns, blocks). Null for one written before the builder: its words open as blocks. */
    design: jsonb("design").$type<import("@crewdesk/shared").EmailDesign>(),
    /** Any of spring, summer, fall, winter; none is all year. */
    seasons: text("seasons").array().notNull().default(sql`'{}'::text[]`),
    /** The service the estimate form beside the tip is about (a WEBSITE_SERVICES key), if any. */
    service: text("service"),
    /** Where the tip sits in the list, top first: the office drags the tips into the order the website shows them in. */
    position: integer("position").notNull().default(0),
    published: boolean("published").notNull().default(true),
    /** On a tip the site came with: what the office was asked to check. Cleared when the tip is saved. */
    confirmNote: text("confirm_note"),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("website_tips_company_slug_key").on(t.companyId, t.slug)],
);

/** Saved views of a list (filters, columns, sort): shared with everyone, or one person's. */
export const savedViews = pgTable(
  "saved_views",
  {
    id: id(),
    companyId: companyId(),
    page: text("page").notNull(),
    name: text("name").notNull(),
    /** Null: shared with everyone. */
    ownerId: uuid("owner_id").references(() => employees.id, { onDelete: "cascade" }),
    config: jsonb("config").$type<{ filters: { key: string; value: string }[]; columns: string[]; sort: { key: string; dir: "asc" | "desc" } | null; /** Column widths in pixels, for columns that were dragged wider or narrower. */ widths?: Record<string, number> }>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("saved_views_company_page_idx").on(t.companyId, t.page)],
);

/** A saved view someone pinned to their own side menu (under Schedule). */
export const savedViewPins = pgTable(
  "saved_view_pins",
  {
    id: id(),
    viewId: uuid("view_id").notNull().references(() => savedViews.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("saved_view_pins_view_employee_key").on(t.viewId, t.employeeId), index("saved_view_pins_employee_idx").on(t.employeeId)],
);

/**
 * The weather on a completed chemical application (one per work order): automatic from the
 * National Weather Service, the office's entry for the day, or typed in for this one. `source` is
 * null while automatic is still waiting for the station to report (tries and the last error kept).
 */
export const visitWeather = pgTable(
  "visit_weather",
  {
    visitId: uuid("visit_id").primaryKey().references(() => visits.id, { onDelete: "cascade" }),
    companyId: companyId(),
    /** "auto", "day" or "office"; null until there's a reading. */
    source: text("source"),
    observedAt: timestamp("observed_at", { withTimezone: true }),
    windMph: doublePrecision("wind_mph"),
    windDeg: integer("wind_deg"),
    gustMph: doublePrecision("gust_mph"),
    tempF: doublePrecision("temp_f"),
    rainIn: doublePrecision("rain_in"),
    /** The weather station (automatic), e.g. "Norman, Max Westheimer Airport (KOUN)". */
    station: text("station"),
    note: text("note"),
    enteredById: uuid("entered_by_id").references(() => employees.id, { onDelete: "set null" }),
    tries: integer("tries").notNull().default(0),
    lastTryAt: timestamp("last_try_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("visit_weather_company_idx").on(t.companyId, t.source)],
);

/** The office's weather for a day (manual mode, or a fallback): applied to that day's applications. */
export const weatherDays = pgTable(
  "weather_days",
  {
    id: id(),
    companyId: companyId(),
    date: date("date").notNull(),
    windMph: doublePrecision("wind_mph").notNull(),
    windDeg: integer("wind_deg"),
    gustMph: doublePrecision("gust_mph"),
    tempF: doublePrecision("temp_f"),
    rainIn: doublePrecision("rain_in"),
    note: text("note"),
    enteredById: uuid("entered_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("weather_days_company_date_idx").on(t.companyId, t.date)],
);

/** A product's label (PDF or photo), kept by upload date so each record links the label in force that day (ODAFF item 19). */
export const productLabels = pgTable(
  "product_labels",
  {
    id: id(),
    companyId: companyId(),
    productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    caption: text("caption"),
    uploadedById: uuid("uploaded_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("product_labels_product_idx").on(t.productId, t.createdAt)],
);

/** An employee's pesticide applicator certification (ODAFF item 4). */
export const applicatorCerts = pgTable("applicator_certs", {
  employeeId: uuid("employee_id").primaryKey().references(() => employees.id, { onDelete: "cascade" }),
  companyId: companyId(),
  certNo: text("cert_no").notNull(),
  expiresOn: date("expires_on").notNull(),
  categories: text("categories"),
  updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A chemical application record, made when a work order applying tracked products is completed:
 * everything OAC 35:30-17-21(a) asks for, copied as it was that day. Never deleted: a reopened work
 * order voids its record (a new one is made when it's completed again); corrections are logged.
 */
export const applicationRecords = pgTable(
  "application_records",
  {
    id: id(),
    companyId: companyId(),
    /** Kept if the work order is later deleted (records outlive it). */
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "set null" }),
    visitNumber: integer("visit_number"),
    /** 3: the company. */
    companyName: text("company_name").notNull(),
    companyAddress: text("company_address"),
    companyLicenseNo: text("company_license_no"),
    /** 4: the certified applicator who made it. */
    applicatorId: uuid("applicator_id").references(() => employees.id, { onDelete: "set null" }),
    applicatorName: text("applicator_name").notNull(),
    applicatorCertNo: text("applicator_cert_no"),
    applicatorCertExpires: date("applicator_cert_expires"),
    /** 5: for whom. 6: where (street address). */
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    customerName: text("customer_name").notNull(),
    customerAddress: text("customer_address"),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    siteAddress: text("site_address"),
    /** 7: date. 1: start and stop. */
    appliedOn: date("applied_on").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    /** 16: site. 17: area. 10: tank mix used (gallons; null when nothing was mixed). */
    site: text("site"),
    /** What was treated (TREATED_AREAS): a work order makes one record per treated area. Null on records from before. */
    treatedArea: text("treated_area"),
    areaSqFt: doublePrecision("area_sq_ft"),
    tankMixGal: doublePrecision("tank_mix_gal"),
    /** Where the phone was at completion, when location was allowed. */
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    /** What's missing or wrong, for the office to fix (empty = complete). */
    issues: jsonb("issues").$type<string[]>().notNull().default([]),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("application_records_company_date_idx").on(t.companyId, t.appliedOn), index("application_records_visit_idx").on(t.visitId)],
);

/** Each product on a record: 2 amount, 8 rate, 9 dilution, 11 trade name, 12 EPA #, 13–14 adjuvants, 15 target, 18 REI, 19 label. */
export const applicationRecordProducts = pgTable(
  "application_record_products",
  {
    id: id(),
    recordId: uuid("record_id").notNull().references(() => applicationRecords.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    tradeName: text("trade_name").notNull(),
    epaRegNo: text("epa_reg_no"),
    productType: text("product_type"),
    restrictedUse: boolean("restricted_use").notNull().default(false),
    rateName: text("rate_name"),
    ratePer1000: doublePrecision("rate_per_1000").notNull(),
    unit: text("unit").notNull(),
    /** Product per gallon of spray; null for products applied dry. */
    dilutionPerGal: doublePrecision("dilution_per_gal"),
    carrierGalPer1000: doublePrecision("carrier_gal_per_1000"),
    amount: doublePrecision("amount").notNull(),
    targets: text("targets"),
    reiHours: doublePrecision("rei_hours"),
    labelId: uuid("label_id").references(() => productLabels.id, { onDelete: "set null" }),
    /** How it was applied, e.g. "Truck 2gal/1000ft" or "Spreader (not mixed)". */
    methodName: text("method_name"),
    /** The mix it was part of, if any. */
    mixName: text("mix_name"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("application_record_products_record_idx").on(t.recordId)],
);

/** Corrections to a record: who changed what, from what, and why. */
export const applicationRecordChanges = pgTable(
  "application_record_changes",
  {
    id: id(),
    recordId: uuid("record_id").notNull().references(() => applicationRecords.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
    field: text("field").notNull(),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    reason: text("reason").notNull(),
    /** Order within the record's log (changes saved together share a time). */
    seq: integer("seq").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("application_record_changes_record_idx").on(t.recordId, t.seq)],
);

/**
 * How products are applied (Chemical Tracking): Truck 2 gal / 1,000, Backpack 1 gal / 1,000, a
 * spreader … Kept apart from the Spray Mix Calculator so only Chemical Tracking users change rates.
 */
export const applicationMethods = pgTable(
  "application_methods",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    /** Gallons of spray per 1,000 sq ft; null for products applied dry (not mixed). */
    galPer1000: doublePrecision("gal_per_1000"),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("application_methods_company_idx").on(t.companyId, t.sortOrder)],
);

/** People an admin lets into Chemical Tracking (admins always can). */
export const chemicalAccess = pgTable("chemical_access", {
  employeeId: uuid("employee_id").primaryKey().references(() => employees.id, { onDelete: "cascade" }),
  companyId: companyId(),
  addedById: uuid("added_by_id").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/**
 * After-application notices to customers: one per chemical record, sent the way the property
 * chooses (email, text) or queued to print. Kept with what was sent, for the record.
 */
export const chemicalNotices = pgTable(
  "chemical_notices",
  {
    id: id(),
    companyId: companyId(),
    recordId: uuid("record_id").notNull().references(() => applicationRecords.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    /** "email", "text" or "printed"; "call" for a property contact the office phones. */
    channel: text("channel").notNull(),
    /** "sending", "sent", "failed", "skipped", "to_print" or "printed". */
    status: text("status").notNull(),
    to: text("to"),
    /** Who it went to when that isn't the customer: a contact on the property ("Tina Tenant (tenant)"). */
    recipient: text("recipient"),
    subject: text("subject"),
    body: text("body").notNull(),
    /** Why it failed or was skipped. */
    detail: text("detail"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    printedAt: timestamp("printed_at", { withTimezone: true }),
    sentById: uuid("sent_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("chemical_notices_company_idx").on(t.companyId, t.createdAt), index("chemical_notices_record_idx").on(t.recordId)],
);

/**
 * Mixes (Chemical Tracking): products that go in one tank together, each at its rate, applied one
 * way. A tech adds the whole mix in one tap instead of each product; the record still lists every
 * product (with the mix's name).
 */
export const chemicalMixes = pgTable(
  "chemical_mixes",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    applicationMethodId: uuid("application_method_id").references(() => applicationMethods.id, { onDelete: "set null" }),
    notes: text("notes"),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("chemical_mixes_company_idx").on(t.companyId, t.sortOrder)],
);

export const chemicalMixItems = pgTable(
  "chemical_mix_items",
  {
    id: id(),
    mixId: uuid("mix_id").notNull().references(() => chemicalMixes.id, { onDelete: "cascade" }),
    productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    /** Per 1,000 sq ft, in the product's unit. */
    ratePer1000: doublePrecision("rate_per_1000").notNull(),
    /** The rate as typed, per acre or per 1,000 sq ft; ratePer1000 is worked out from it. */
    entered: jsonb("entered").$type<EnteredRate>(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("chemical_mix_items_mix_idx").on(t.mixId)],
);

/** Mixes a service applies (alongside its single products), with optional dates like products. */
export const serviceMixes = pgTable(
  "service_mixes",
  {
    id: id(),
    serviceTypeId: uuid("service_type_id").notNull().references(() => serviceTypes.id, { onDelete: "cascade" }),
    mixId: uuid("mix_id").notNull().references(() => chemicalMixes.id, { onDelete: "restrict" }),
    startDate: date("start_date"),
    endDate: date("end_date"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("service_mixes_service_idx").on(t.serviceTypeId), index("service_mixes_mix_idx").on(t.mixId)],
);

/**
 * Message templates (Resources → Templates): emails (formatted) and texts with merge tags like
 * {{CUSTOMER_FIRST_NAME}}. `systemKey` marks Crewdesk's own invoice, estimate and receipt
 * templates: changeable and resettable, not deletable.
 */
export const templates = pgTable(
  "templates",
  {
    id: id(),
    companyId: companyId(),
    /** "email" or "text". */
    channel: text("channel").notNull(),
    /** "customer" or "internal" (to your team). */
    audience: text("audience").notNull().default("customer"),
    name: text("name").notNull(),
    subject: text("subject"),
    /** Email: cleaned HTML. Text: plain text. */
    body: text("body").notNull(),
    /** Email made in the builder: its rows, columns and blocks (`body` is that design as email HTML). */
    design: jsonb("design").$type<import("@crewdesk/shared").EmailDesign>(),
    systemKey: text("system_key"),
    /** Brought in from another system, e.g. "homeworks:592671" (so importing twice doesn't double up). */
    importedFrom: text("imported_from"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("templates_company_idx").on(t.companyId, t.channel),
    uniqueIndex("templates_company_system_idx").on(t.companyId, t.systemKey),
    uniqueIndex("templates_company_imported_idx").on(t.companyId, t.importedFrom),
  ],
);

/**
 * Resources → Documents (like Homeworks' Documents): letters, contracts and proposals with
 * fill-ins such as {{CUSTOMER_NAME}}, emailed or printed for chosen customers. (Team → Documents,
 * the `documents` table, is employees' paperwork; this is separate.) Document templates are the
 * starting points.
 */
export const marketingDocTemplates = pgTable(
  "marketing_doc_templates",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    /** Cleaned HTML. */
    content: text("content").notNull(),
    /** Brought in from another system, e.g. "homeworks:2885" (so importing twice doesn't double up). */
    importedFrom: text("imported_from"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("marketing_doc_templates_company_idx").on(t.companyId),
    uniqueIndex("marketing_doc_templates_imported_idx").on(t.companyId, t.importedFrom),
  ],
);

export const marketingDocs = pgTable(
  "marketing_docs",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    /** Cleaned HTML. */
    content: text("content").notNull(),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("marketing_docs_company_idx").on(t.companyId)],
);

/** What happened to a document: created, updated, emailed, printed (who and when). */
export const marketingDocHistory = pgTable(
  "marketing_doc_history",
  {
    id: id(),
    companyId: companyId(),
    docId: uuid("doc_id").notNull().references(() => marketingDocs.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    detail: jsonb("detail").$type<import("@crewdesk/shared").DocHistoryDetail>(),
    byId: uuid("by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("marketing_doc_history_doc_idx").on(t.docId, t.createdAt)],
);

/**
 * Saved rows for the email template builder: a row kept by name (a header, a footer) and used in
 * many templates. Changing one changes every template that uses it.
 */
export const emailSavedRows = pgTable(
  "email_saved_rows",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    row: jsonb("row").$type<import("@crewdesk/shared").Row>().notNull(),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("email_saved_rows_company_idx").on(t.companyId)],
);

/** Pictures uploaded in the email template builder, served to whoever opens the email. */
export const emailImages = pgTable(
  "email_images",
  {
    id: id(),
    companyId: companyId(),
    key: text("key").notNull(),
    contentType: text("content_type").notNull(),
    bytes: integer("bytes").notNull(),
    /** How big the picture is, in pixels (as it's shown: a phone photo turned on its side counts turned). A web page needs it. */
    width: integer("width"),
    height: integer("height"),
    name: text("name"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("email_images_company_idx").on(t.companyId, t.createdAt)],
);

/**
 * Dispatch: a route is an ordered set of stops that one crew (or set of people) does in a day. Its
 * start, end and start time are saved with it, so anyone who opens it sees the same route.
 */
export const dispatchRoutes = pgTable(
  "dispatch_routes",
  {
    id: id(),
    companyId: companyId(),
    date: date("date").notNull(),
    crewId: uuid("crew_id").references(() => crews.id, { onDelete: "set null" }),
    /** "company" | "crew" | "employee" | "custom" | "none" (an open end), with where that was when it was saved. */
    startKind: text("start_kind").notNull().default("company"),
    startLabel: text("start_label"),
    startLat: doublePrecision("start_lat"),
    startLng: doublePrecision("start_lng"),
    endKind: text("end_kind").notNull().default("company"),
    endLabel: text("end_label"),
    endLat: doublePrecision("end_lat"),
    endLng: doublePrecision("end_lng"),
    /** "HH:MM" in the company's time zone. */
    startTime: text("start_time").notNull().default("08:00"),
    /** The first stop holds its place when the route is optimized or reversed. */
    pinnedFirst: boolean("pinned_first").notNull().default(false),
    /** Planned so the truck pulls up on each stop's side of the street (road routing only). */
    curbside: boolean("curbside").notNull().default(false),
    totalMeters: doublePrecision("total_meters"),
    totalDriveSeconds: integer("total_drive_seconds"),
    /** The drive from the last stop back to the end. */
    endMeters: doublePrecision("end_meters"),
    endSeconds: integer("end_seconds"),
    /** "road" (from a routing server), "traffic" (real roads timed for the route's day and hours) or "estimate". */
    measured: text("measured"),
    /** How much of the drive time is traffic, for a route timed with traffic (null otherwise). */
    trafficSeconds: integer("traffic_seconds"),
    /** How much of the drive time was added (or taken off) from what the crews' own drives have shown (null: nothing was). */
    learnedSeconds: integer("learned_seconds"),
    /** The drive back to the end as it was measured, before that correction (null: nothing was added). */
    endBaseSeconds: integer("end_base_seconds"),
    /** The line to draw, as [lat, lng] points (road routes only). */
    geometry: jsonb("geometry").$type<[number, number][]>(),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index("dispatch_routes_company_date_idx").on(t.companyId, t.date)],
);

/**
 * A truck's change for one day: a different vehicle, and/or who rides it that day (the first is the lead), with a
 * note for the board. Anyone listed here rides this truck that day and comes off their usual one; the next day is
 * back to usual on its own. A day with no row is the truck's usual vehicle and people.
 */
export const truckDays = pgTable(
  "truck_days",
  {
    id: id(),
    companyId: companyId(),
    crewId: uuid("crew_id").notNull().references(() => crews.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    /** The vehicle is changed that day (assetId: the one it takes; null: none). */
    vehicleSet: boolean("vehicle_set").notNull().default(false),
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
    /** Who rides is changed that day (employeeIds, the lead first; empty: nobody). */
    peopleSet: boolean("people_set").notNull().default(false),
    employeeIds: uuid("employee_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    note: text("note"),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("truck_days_crew_date_idx").on(t.crewId, t.date), index("truck_days_company_date_idx").on(t.companyId, t.date)],
);

/** A crew's start time on one day, when it isn't the crew's usual start. The crew's route for the day carries the same time. */
export const crewDayStarts = pgTable(
  "crew_day_starts",
  {
    id: id(),
    companyId: companyId(),
    crewId: uuid("crew_id").notNull().references(() => crews.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    /** "HH:MM" in the company's time zone. */
    startTime: text("start_time").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("crew_day_starts_crew_date_idx").on(t.crewId, t.date), index("crew_day_starts_company_date_idx").on(t.companyId, t.date)],
);

/** How many times a company asked its traffic service in a month ("YYYY-MM"), to hold it under the limit it set. */
export const trafficUsage = pgTable(
  "traffic_usage",
  {
    id: id(),
    companyId: companyId(),
    month: text("month").notNull(),
    lookups: integer("lookups").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("traffic_usage_company_month_idx").on(t.companyId, t.month)],
);

/**
 * What a company's own drives have shown, for one way of measuring ("estimate", "road", "traffic"): how much longer
 * getting from one stop to the next takes than the measured drive, by weekday and time of day. Worked out again
 * each night from the last weeks of Arrived and Completed taps (lib/driveLearning.ts).
 */
export const driveLearning = pgTable(
  "drive_learning",
  {
    id: id(),
    companyId: companyId(),
    method: text("method").notNull(),
    model: jsonb("model").$type<DriveModel>().notNull(),
    fittedAt: timestamp("fitted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("drive_learning_company_method_idx").on(t.companyId, t.method)],
);

/** One stop on a route: a work order or a to-do (each can be on one route). `stopOrder` only sorts; stops are numbered 1…n when shown. */
export const dispatchStops = pgTable(
  "dispatch_stops",
  {
    id: id(),
    routeId: uuid("route_id").notNull().references(() => dispatchRoutes.id, { onDelete: "cascade" }),
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "cascade" }),
    todoId: uuid("todo_id").references(() => todos.id, { onDelete: "cascade" }),
    stopOrder: integer("stop_order").notNull(),
    /** The drive into this stop (null for a stop with no location, or the first stop of a route with no start). */
    driveSeconds: integer("drive_seconds"),
    driveMeters: doublePrecision("drive_meters"),
    /** The drive as it was measured, before anything learned from the crews' own drives was added (null: nothing was). */
    baseSeconds: integer("base_seconds"),
    /** A locked stop keeps its place when the route is optimized. */
    locked: boolean("locked").notNull().default(false),
  },
  (t) => [
    index("dispatch_stops_route_idx").on(t.routeId),
    uniqueIndex("dispatch_stops_visit_idx").on(t.visitId),
    uniqueIndex("dispatch_stops_todo_idx").on(t.todoId),
  ],
);

/** Dispatch notes on a work order: short messages between the office and the field. Never edited or deleted. (To-dos have todo_notes.) */
export const visitDispatchNotes = pgTable(
  "visit_dispatch_notes",
  {
    id: id(),
    companyId: companyId(),
    visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorId: uuid("author_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("visit_dispatch_notes_visit_idx").on(t.visitId)],
);

/**
 * A pre visit notification to a customer: queued when the daily send (or a move, or Send now) decides they should
 * hear, sent when the clock allows (outside quiet hours), with what happened kept for the board's panel.
 */
export const previsitNotices = pgTable(
  "previsit_notices",
  {
    id: id(),
    companyId: companyId(),
    visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
    /** scheduled, moved, request (moved at the customer's request) or put_off (back to the waiting list). */
    change: text("change").notNull(),
    vars: jsonb("vars").$type<Record<string, string>>(),
    /** The day it tells them about (null for put_off). */
    forDate: date("for_date"),
    queuedAt: timestamp("queued_at", { withTimezone: true }).notNull().defaultNow(),
    queuedBy: uuid("queued_by").references(() => employees.id, { onDelete: "set null" }),
    /** How it was queued: auto (the daily send), sweep, now (Send now), move (a day change), same_day. */
    source: text("source").notNull().default("auto"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentBy: uuid("sent_by").references(() => employees.id, { onDelete: "set null" }),
    /** Sent inside quiet hours by an admin's say-so. */
    override: boolean("override").notNull().default(false),
    /** text, email, call (the office phones), none (no way to reach them) or skipped. */
    result: jsonb("result").$type<{ texted: number; emailed: number; call: boolean; notTexted: number; notEmailed: number; pref: string | null }>(),
    skipped: text("skipped"),
  },
  (t) => [index("previsit_notices_visit_idx").on(t.visitId), index("previsit_notices_due_idx").on(t.companyId, t.sentAt)],
);

/** One day's pre visit notifications: when the daily send and the sweep ran, and whether the office is holding it. */
export const previsitDays = pgTable(
  "previsit_days",
  {
    companyId: companyId(),
    date: date("date").notNull(),
    autoAt: timestamp("auto_at", { withTimezone: true }),
    sweepAt: timestamp("sweep_at", { withTimezone: true }),
    heldUntil: timestamp("held_until", { withTimezone: true }),
    heldBy: uuid("held_by").references(() => employees.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.date] })],
);

/** Shapes drawn on the dispatch map (territories, neighbourhoods), shared by the whole company. */
export const mapAreas = pgTable(
  "map_areas",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    color: text("color").notNull().default("#2563eb"),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Corners as [lat, lng]. */
    points: jsonb("points").$type<[number, number][]>().notNull(),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("map_areas_company_idx").on(t.companyId)],
);

/**
 * Notes for the tech, shown when they tap Arrived on a work order (and on it while they're there).
 * One is for a single work order, or for a package on a property: all its work orders (Master), or
 * only those for some of its services. Start and end dates make one temporary.
 */
export const techNotes = pgTable(
  "tech_notes",
  {
    id: id(),
    companyId: companyId(),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "cascade" }),
    /** "visit": that work order. "package": every work order from the property's package. "service": those for `serviceTypeIds`. "round": those for `packageRoundIds`. */
    scope: text("scope").notNull(),
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "cascade" }),
    propertyPackageId: uuid("property_package_id").references(() => propertyPackages.id, { onDelete: "cascade" }),
    serviceTypeIds: uuid("service_type_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    /** "round": the package's rounds it's for (Edit package → Notes for the tech: "Only these services"). */
    packageRoundIds: uuid("package_round_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    body: text("body").notNull(),
    /** Shown only from and through these days (either may be blank). */
    startDate: date("start_date"),
    endDate: date("end_date"),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    updatedById: uuid("updated_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("tech_notes_visit_idx").on(t.visitId), index("tech_notes_package_idx").on(t.propertyPackageId), index("tech_notes_company_idx").on(t.companyId)],
);

/** Who tapped "Got it" on a note for the tech, on which work order, and when. */
export const techNoteViews = pgTable(
  "tech_note_views",
  {
    noteId: uuid("note_id").notNull().references(() => techNotes.id, { onDelete: "cascade" }),
    visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.noteId, t.visitId, t.employeeId] }), index("tech_note_views_visit_idx").on(t.visitId)],
);

/**
 * Notes from the field: what a tech tells the office from a stop (lib: shared/fieldNotes). Office-only: nothing a
 * customer sees reads this table. "property" notes are about every visit there; the office reads one first and can
 * then put it in the property's notes.
 */
export const fieldNotes = pgTable(
  "field_notes",
  {
    id: id(),
    companyId: companyId(),
    /** The stop it was written on. */
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "set null" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    /** "visit": about this visit. "property": about every visit at the property. */
    scope: text("scope").notNull().default("visit"),
    body: text("body").notNull(),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedById: uuid("reviewed_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** When the office put it in the property's notes. */
    sharedAt: timestamp("shared_at", { withTimezone: true }),
  },
  (t) => [index("field_notes_company_idx").on(t.companyId, t.reviewedAt, t.createdAt), index("field_notes_visit_idx").on(t.visitId), index("field_notes_property_idx").on(t.propertyId)],
);

/* ───────────── Claude (and other AI assistants) connected with OAuth ───────────── */

/**
 * Apps that connect to Crewdesk with OAuth (Claude's custom connector). Each registers itself first
 * (dynamic client registration) with the addresses to send people back to; only Claude's own addresses
 * and this computer (Claude Code) are taken. `secretHash`: for an app that registered with a secret.
 */
export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUris: text("redirect_uris").array().notNull(),
  /** "none" (a public app, proven by PKCE), "client_secret_post" or "client_secret_basic". */
  authMethod: text("auth_method").notNull().default("none"),
  secretHash: text("secret_hash"),
  createdAt: createdAt(),
});

/** One-time codes from the Allow page, swapped for tokens within a few minutes. Only a hash is kept. */
export const oauthCodes = pgTable(
  "oauth_codes",
  {
    codeHash: text("code_hash").primaryKey(),
    clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    scope: text("scope").notNull(),
    resource: text("resource"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    /** The connection it was swapped for: disconnected if the code is ever used again. */
    connectionId: uuid("connection_id"),
    createdAt: createdAt(),
  },
  (t) => [index("oauth_codes_expires_idx").on(t.expiresAt)],
);

/**
 * A person's connected app (Claude): its current tokens (only hashes), the person's sign-in version when
 * connected (signing out everywhere disconnects it), when it was last used, and when it was disconnected.
 */
export const oauthConnections = pgTable(
  "oauth_connections",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    clientId: text("client_id").references(() => oauthClients.id, { onDelete: "set null" }),
    clientName: text("client_name").notNull(),
    scope: text("scope").notNull(),
    accessHash: text("access_hash").notNull(),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
    refreshHash: text("refresh_hash").notNull(),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }).notNull(),
    tokenVersion: integer("token_version").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedById: uuid("revoked_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("oauth_connections_access_idx").on(t.accessHash),
    uniqueIndex("oauth_connections_refresh_idx").on(t.refreshHash),
    index("oauth_connections_employee_idx").on(t.employeeId),
    index("oauth_connections_company_idx").on(t.companyId),
  ],
);

/** What a connected app did, one row per tool it used ("Brian via Claude: looked up customers matching Smith"). */
export const aiActivity = pgTable(
  "ai_activity",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").references(() => oauthConnections.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
    ok: boolean("ok").notNull(),
    /** A word or two on what came back ("12 customers", or the error). */
    summary: text("summary"),
    createdAt: createdAt(),
  },
  (t) => [index("ai_activity_company_idx").on(t.companyId, t.createdAt), index("ai_activity_connection_idx").on(t.connectionId)],
);

/* ───────────── The open API: keys and webhooks ───────────── */

/**
 * API keys for other software. A key acts as the admin who made it, narrowed to its scopes; it stops
 * working when revoked, when it expires, or when that person loses admin access or leaves. Only a hash
 * of the key is kept (and its first characters, so people can tell keys apart).
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: id(),
    companyId: companyId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    scopes: text("scopes").array().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedById: uuid("revoked_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("api_keys_hash_idx").on(t.keyHash), index("api_keys_company_idx").on(t.companyId)],
);

/** Every change made with an API key (reads only update the key's "last used"). */
export const apiActivity = pgTable(
  "api_activity",
  {
    id: id(),
    companyId: companyId(),
    keyId: uuid("key_id").notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
    method: text("method").notNull(),
    path: text("path").notNull(),
    status: integer("status").notNull(),
    summary: text("summary"),
    createdAt: createdAt(),
  },
  (t) => [index("api_activity_company_idx").on(t.companyId, t.createdAt)],
);

/** Where to send events (webhooks out): an https address, the events wanted, and the secret deliveries are signed with (encrypted). */
export const webhookSubscriptions = pgTable(
  "webhook_subscriptions",
  {
    id: id(),
    companyId: companyId(),
    url: text("url").notNull(),
    description: text("description"),
    events: text("events").array().notNull(),
    secret: text("secret").notNull(),
    active: boolean("active").notNull().default(true),
    /** Made by a person in Settings, or through the API (Zapier and the like) with this key. */
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    keyId: uuid("key_id").references(() => apiKeys.id, { onDelete: "cascade" }),
    lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
    lastStatus: integer("last_status"),
    /** Deliveries have been failing since (cleared by a success); turned off after 3 days of failures. */
    failingSince: timestamp("failing_since", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("webhook_subscriptions_company_idx").on(t.companyId)],
);

/** One event for one subscription: what was sent, how it went, and when to try again. */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: id(),
    companyId: companyId(),
    subscriptionId: uuid("subscription_id").notNull().references(() => webhookSubscriptions.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    /** What the event is about, so it's sent once ("customer:<id>:created"). */
    eventKey: text("event_key").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** "pending", "delivered" or "failed" (gave up). */
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastStatus: integer("last_status"),
    lastError: text("last_error"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("webhook_deliveries_event_idx").on(t.subscriptionId, t.eventKey),
    index("webhook_deliveries_due_idx").on(t.status, t.nextAttemptAt),
    index("webhook_deliveries_subscription_idx").on(t.subscriptionId, t.createdAt),
  ],
);

/** How far each company's events have been looked for (the next look starts a little before). */
export const webhookScans = pgTable("webhook_scans", {
  companyId: uuid("company_id").primaryKey().references(() => companies.id, { onDelete: "cascade" }),
  scannedThrough: timestamp("scanned_through", { withTimezone: true }).notNull(),
});

/**
 * A request sent from the company's public website: saved at step one of the form (name, address, phone),
 * with step two (email, services, yard, anything else) added to the same row. A request makes a lead with
 * its property, or is attached to the customer whose phone it came from. One that looks like a program's
 * work is held ("spam") with no customer made, until someone in the office lets it through or deletes it.
 */
/**
 * Offers on the customer portal's Home: a service put in front of the customers who don't have it yet, for a few
 * weeks, at the price for their own lawn. Off until switched on.
 */
export const portalOffers = pgTable(
  "portal_offers",
  {
    id: id(),
    companyId: companyId(),
    /** The headline on the card, and a sentence under it. */
    title: text("title").notNull(),
    blurb: text("blurb"),
    serviceTypeId: uuid("service_type_id").notNull().references(() => serviceTypes.id, { onDelete: "cascade" }),
    /** The first and last day it shows. */
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    /** "waitlist": a customer's Add it goes straight onto the waiting list. "approval": it waits for the office. */
    mode: text("mode").notNull().default("approval"),
    /** "none", "amount" (discountValue is cents off) or "percent" (a whole percent off). */
    discountKind: text("discount_kind").notNull().default("none"),
    discountValue: integer("discount_value").notNull().default(0),
    /** The discount's own last day (blank: as long as the offer shows). */
    discountUntil: date("discount_until"),
    /** Who sees it, narrowed: properties with any of these tags, in any of these Map Codes, on any of these packages. */
    tagIds: uuid("tag_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    mapCodes: text("map_codes").array().notNull().default(sql`ARRAY[]::text[]`),
    packageIds: uuid("package_ids").array().notNull().default(sql`ARRAY[]::uuid[]`),
    createdById: uuid("created_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("portal_offers_company_idx").on(t.companyId, t.endsOn)],
);

/** An offer shown on a customer's Home for one of their properties (once each): how many saw it. */
export const portalOfferViews = pgTable(
  "portal_offer_views",
  {
    id: id(),
    companyId: companyId(),
    offerId: uuid("offer_id").notNull().references(() => portalOffers.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("portal_offer_views_once_idx").on(t.offerId, t.propertyId)],
);

export const websiteRequests = pgTable(
  "website_requests",
  {
    id: id(),
    companyId: companyId(),
    /** "estimate", or "waitlist" when the site was on its waiting list. */
    kind: text("kind").notNull().default("estimate"),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    email: text("email"),
    street: text("street").notNull(),
    city: text("city"),
    zip: text("zip"),
    services: text("services").array().notNull().default(sql`ARRAY[]::text[]`),
    /** "front" or "whole". */
    yard: text("yard"),
    message: text("message"),
    /** They agreed to texts about the request: when, and the words beside the box they ticked. */
    textConsent: boolean("text_consent").notNull().default(false),
    textConsentAt: timestamp("text_consent_at", { withTimezone: true }),
    textConsentWording: text("text_consent_wording"),
    /** The page it was sent from, the site that brought them, and an ad's campaign tags. */
    page: text("page"),
    referrer: text("referrer"),
    campaign: text("campaign"),
    /** "new", "answered" or "spam" (held: no customer was made). */
    status: text("status").notNull().default("new"),
    spamReason: text("spam_reason"),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    answeredById: uuid("answered_by_id").references(() => employees.id, { onDelete: "set null" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    /** The phone was already a customer's, so the request went to them and no lead was made. */
    matchedExisting: boolean("matched_existing").notNull().default(false),
    /** Another customer who already has the email given at step two (the office may want to merge them by hand). */
    emailMatchCustomerId: uuid("email_match_customer_id").references(() => customers.id, { onDelete: "set null" }),
    /** The note on the customer's timeline that says what they asked for. */
    noteId: uuid("note_id").references(() => customerNotes.id, { onDelete: "set null" }),
    /** When step two arrived. */
    detailsAt: timestamp("details_at", { withTimezone: true }),
    /** What step two has to show (kept hashed). */
    tokenHash: text("token_hash").notNull(),
    /** From the portal: the services they ticked, of the ones the office offers there. */
    serviceTypeIds: jsonb("service_type_ids").$type<string[]>().notNull().default([]),
    /** From the portal: "on or after" this day (blank: as soon as possible). */
    preferredDate: date("preferred_date"),
    /** From the portal: the finished work order they say something isn't right with (a re-treat). */
    retreatVisitId: uuid("retreat_visit_id").references((): AnyPgColumn => visits.id, { onDelete: "set null" }),
    /** The work order the request became. */
    visitId: uuid("visit_id").references((): AnyPgColumn => visits.id, { onDelete: "set null" }),
    /** Photos sent with it, kept with the customer's photos and documents. */
    photos: jsonb("photos").$type<{ id: string; name: string }[]>().notNull().default([]),
    /** The price the portal showed them for what they ticked (blank: none was shown). */
    priceCents: integer("price_cents"),
    /**
     * From an offer on the portal's Home: the offer, the service's price they were shown with the discount taken
     * off (before any trip charge; blank when no price was shown), and what the discount took off.
     */
    offerId: uuid("offer_id").references(() => portalOffers.id, { onDelete: "set null" }),
    offerPriceCents: integer("offer_price_cents"),
    offerDiscountCents: integer("offer_discount_cents"),
    /** An instant estimate: the estimate it made, the customer's own shading, and a customer who already has this phone (the office may want to move it to them). */
    estimateId: uuid("estimate_id").references((): AnyPgColumn => estimates.id, { onDelete: "set null" }),
    measurementId: uuid("measurement_id").references((): AnyPgColumn => measurements.id, { onDelete: "set null" }),
    phoneMatchCustomerId: uuid("phone_match_customer_id").references(() => customers.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("website_requests_company_idx").on(t.companyId, t.createdAt),
    index("website_requests_phone_idx").on(t.companyId, t.phone),
    // An offer is added once for a property.
    uniqueIndex("website_requests_offer_idx").on(t.offerId, t.propertyId).where(sql`${t.offerId} is not null`),
  ],
);

/**
 * A review request sent to a customer: one per customer per season, with the link that counts their clicks.
 * (Whether they went on to leave a review isn't known: the review site doesn't say.)
 */
export const reviewRequests = pgTable(
  "review_requests",
  {
    id: id(),
    companyId: companyId(),
    customerId: uuid("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    /** The work order it followed, and the automation that sent it. */
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "set null" }),
    automationId: uuid("automation_id").references(() => automations.id, { onDelete: "set null" }),
    /** The calendar year it was asked in (reviewSeason). */
    season: text("season").notNull(),
    token: text("token").notNull().unique(),
    byText: boolean("by_text").notNull().default(false),
    byEmail: boolean("by_email").notNull().default(false),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    clickedAt: timestamp("clicked_at", { withTimezone: true }),
    clickCount: integer("click_count").notNull().default(0),
  },
  (t) => [uniqueIndex("review_requests_once_idx").on(t.companyId, t.customerId, t.season), index("review_requests_sent_idx").on(t.companyId, t.sentAt)],
);

/**
 * An address the mail service said doesn't work (a hard bounce) or whose owner marked an email as spam: emails to
 * a list skip it until the office clears it (after fixing the address, say).
 */
export const emailBounces = pgTable(
  "email_bounces",
  {
    id: id(),
    companyId: companyId(),
    /** Lower case. */
    email: text("email").notNull(),
    /** "hard" or "complaint". */
    kind: text("kind").notNull().default("hard"),
    detail: text("detail"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("email_bounces_address_idx").on(t.companyId, t.email)],
);

/**
 * Close Out Day: a day the office has gone through and closed (every work order done, skipped or moved; times
 * checked; the day's work invoiced or left for later). One row per company per day, with the numbers as they stood.
 */
export const dayCloseouts = pgTable(
  "day_closeouts",
  {
    id: id(),
    companyId: companyId(),
    date: date("date").notNull(),
    closedById: uuid("closed_by_id").references(() => employees.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
    note: text("note"),
    /** The day as it stood when it was closed. */
    summary: jsonb("summary").$type<import("@crewdesk/shared").CloseoutCounts>().notNull(),
  },
  (t) => [uniqueIndex("day_closeouts_day_idx").on(t.companyId, t.date)],
);

/**
 * Settings → Company Defaults: each change to a company-wide default, whoever made it and wherever (the Company
 * Defaults page, the dispatch board, Payroll, a Put back). The value before and after, as the page shows it.
 */
export const settingsChanges = pgTable(
  "settings_changes",
  {
    id: id(),
    companyId: companyId(),
    /** The setting's key (see COMPANY_DEFAULTS). */
    key: text("key").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    changedById: uuid("changed_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** Where it was changed: "Company Defaults", "Put back", "Dispatch board", "Payroll", … */
    via: text("via").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("settings_changes_company_idx").on(t.companyId, t.at)],
);

/**
 * Notification settings for everyone with a role (Settings → Notifications, admins): by category, or by one
 * notification (`key` is a category or a notification's own key). A person's own setting comes first; then their
 * role's; then Crewdesk's standard.
 */
export const roleNotificationPreferences = pgTable(
  "role_notification_preferences",
  {
    companyId: companyId(),
    role: text("role").notNull(),
    key: text("key").notNull(),
    app: boolean("app").notNull().default(true),
    email: text("email").notNull().default("no_app"),
    sms: text("sms").notNull().default("never"),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.role, t.key] })],
);

/**
 * Stop actions sent from the phone app (Arrived, Completed, Skip, a note for the office), each with the id the phone
 * gave it. A phone without signal keeps them and sends them later; one whose answer was lost on the way back sends
 * it again, and the id says it was already done, so nothing happens twice.
 */
export const fieldActions = pgTable(
  "field_actions",
  {
    id: id(),
    companyId: companyId(),
    clientId: text("client_id").notNull(),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "cascade" }),
    /** "arrive", "complete", "skip", "note" or "form". */
    kind: text("kind").notNull(),
    /** When it was tapped on the phone, and when it reached Crewdesk. */
    tappedAt: timestamp("tapped_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("field_actions_client_idx").on(t.companyId, t.clientId)],
);

/**
 * Backups and their checks (Settings → Backups): each nightly (or Back up now) database backup, each copy of the
 * uploaded files and of the code to the second cloud, and each test restore. Not a company's own data: the backup is
 * of the whole database.
 */
export const backupRuns = pgTable(
  "backup_runs",
  {
    id: id(),
    /** "backup", "files", "code" or "restore_test". */
    kind: text("kind").notNull(),
    /** "nightly" or "manual" (Back up now). */
    trigger: text("trigger").notNull().default("nightly"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** null while it runs. */
    ok: boolean("ok"),
    bytes: doublePrecision("bytes"),
    /** The backup file's name (crewdesk-<when>.dump.enc), or the code version copied. */
    name: text("name"),
    /** What it found, a line each ("⚠" first on a warning). */
    notes: jsonb("notes").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** Numbers kept for the next run to compare with (row counts, the code version, the md5). */
    facts: jsonb("facts").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    error: text("error"),
  },
  (t) => [index("backup_runs_kind_started_idx").on(t.kind, t.startedAt)],
);

/** Uploaded files already copied to the second cloud (by their key in the files bucket, with its version tag then). */
export const offsiteFiles = pgTable("offsite_files", {
  key: text("key").primaryKey(),
  tag: text("tag").notNull(),
  bytes: doublePrecision("bytes").notNull().default(0),
  copiedAt: timestamp("copied_at", { withTimezone: true }).notNull().defaultNow(),
});

/** What a recycle-bin entry holds, enough to put it all back. Table and column names are the database's own. */
export interface BinPayload {
  /** The rows that were deleted: the item itself and everything the database deleted with it. */
  tables: { table: string; rows: Record<string, unknown>[] }[];
  /** Links the database cleared on rows that stayed (ON DELETE SET NULL), set again when the item is put back. */
  unlinks: { table: string; column: string; ids: string[]; value: string }[];
  /** Rows the delete itself made (a day marked "deleted"), taken away again when the item is put back. */
  remove?: { table: string; match: Record<string, string> }[];
  /**
   * Fields the delete changed on a row that stayed, set back when the item is put back. With `onlyIf`, only while
   * the row still has these values: it is as the delete left it, and nobody has changed it since.
   */
  revert?: { table: string; id: string; set: Record<string, unknown>; onlyIf?: Record<string, unknown> }[];
  /**
   * Lists of ids (a uuid[] column) on rows that stayed, which the delete took the item's id out of: put back into
   * each list that doesn't have it again.
   */
  relist?: { table: string; column: string; ids: string[]; value: string }[];
}

/**
 * The recycle bin: what was deleted, as it was, so the owner can put it back. Only the owner sees it. An entry stays
 * until the owner deletes it for good; nothing empties the bin by itself.
 */
export const recycleBin = pgTable(
  "recycle_bin",
  {
    id: id(),
    companyId: companyId(),
    /** What kind of thing it was (BIN_KINDS in the shared package), for the list's filter. */
    kind: text("kind").notNull(),
    /** What it was, in words: "Clock punch: Tina Tech". */
    label: text("label").notNull(),
    /** More about it: the date, the amount, what went with it. */
    detail: text("detail"),
    deletedById: uuid("deleted_by_id").references(() => employees.id, { onDelete: "set null" }),
    /** Kept as text too, in case that person is later removed. */
    deletedByName: text("deleted_by_name"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }).notNull().defaultNow(),
    /** How many rows it holds. */
    rows: integer("rows").notNull().default(0),
    payload: jsonb("payload").$type<BinPayload>().notNull(),
  },
  (t) => [index("recycle_bin_company_idx").on(t.companyId, t.deletedAt)],
);

