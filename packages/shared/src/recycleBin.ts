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
} as const;
export type BinKind = keyof typeof BIN_KINDS;
export const binKindLabel = (kind: string) => (BIN_KINDS as Record<string, string>)[kind] ?? "Other";

/** Deleting for good: the ticked entries, or everything (optionally everything of one kind). */
export const binPurgeSchema = z.union([
  z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) }),
  z.object({ all: z.literal(true), kind: z.string().trim().min(1).max(60).optional() }),
]);
