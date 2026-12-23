import { z } from "zod";

/**
 * The kinds of thing the recycle bin holds, with the words the Recycle Bin page shows. A kind the page doesn't know
 * (added by a newer server) reads as "Other".
 */
export const BIN_KINDS = {
  punch: "Clock punch",
  attendance_day: "Attendance day",
  extra_pay: "Extra pay",
  pay_period: "Pay period",
  work_order: "Work order",
  todo: "To-do",
  package: "Package",
  customer: "Customer",
  property: "Property",
  invoice: "Invoice",
  payment: "Payment",
  credit: "Credit",
  prepayment: "Prepayment",
  employee: "Employee",
  asset: "Fleet",
  repair_order: "Repair order",
  inspection: "Inspection",
  applicant: "Applicant",
  text_thread: "Text conversation",
  email: "Email",
  note: "Note",
  shift: "Shift",
  file: "File or photo",
  document: "Document",
  estimate: "Estimate",
  contact: "Property contact",
  fuel: "Fuel fill-up",
  measurement: "Measurement",
  template: "Template",
  automation: "Automation",
  price_list: "Service or chemical",
  setup: "Set-up item",
  training: "Training",
  website: "Website or offer",
  review: "Employee review",
  pay_rate: "Pay rate",
} as const;
export type BinKind = keyof typeof BIN_KINDS;
export const binKindLabel = (kind: string) => (BIN_KINDS as Record<string, string>)[kind] ?? "Other";

/** Deleting for good: the ticked entries, or everything (optionally everything of one kind). */
export const binPurgeSchema = z.union([
  z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) }),
  z.object({ all: z.literal(true), kind: z.string().trim().min(1).max(60).optional() }),
]);

/**
 * The owner's switch for deleting. While it is off, nothing that is the owner's alone to delete can be deleted, and
 * the buttons for it are hidden: Crewdesk looks and works as usual. The owner turns it on when something needs
 * deleting; by default it turns itself off again.
 */
export const DELETING_AUTO_OFF = ["hour", "midnight", "never"] as const;
export type DeletingAutoOff = (typeof DELETING_AUTO_OFF)[number];
export const DELETING_AUTO_OFF_LABELS: Record<DeletingAutoOff, string> = { hour: "After 1 hour", midnight: "At midnight", never: "Not by itself" };
export const deletingSwitchSchema = z.object({ on: z.boolean(), autoOff: z.enum(DELETING_AUTO_OFF).optional() });
/** Whether deleting is on right now: switched on, and not past the time it turns itself off. */
export const deletingIsOn = (s: { deletingOn?: boolean | null; deletingOffAt?: string | Date | null } | null | undefined, now: Date = new Date()) =>
  !!s?.deletingOn && (!s.deletingOffAt || new Date(s.deletingOffAt).getTime() > now.getTime());
/** What a refused delete says while the switch is off. */
export const DELETING_OFF = "Deleting is switched off. Turn it on under Settings → Recycle Bin, then delete this.";
