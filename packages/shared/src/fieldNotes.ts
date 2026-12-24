import { z } from "./zodCompat";

/**
 * Notes from the field: what a tech tells the office from a stop. Only the office reads them; they never go to the
 * customer (the notes typed at Completed are the ones a customer's summary can carry). A note is about this visit,
 * or about every visit at the property: the office reads it first, and can then put it in the property's notes,
 * which techs see on every stop there.
 */
export const FIELD_NOTE_SCOPES = ["visit", "property"] as const;
export type FieldNoteScope = (typeof FIELD_NOTE_SCOPES)[number];
export const FIELD_NOTE_SCOPE_LABELS: Record<FieldNoteScope, string> = { visit: "This visit", property: "Every visit here" };

export const fieldNoteSchema = z.object({
  body: z.string().trim().min(1, "Type the note").max(2000),
  scope: z.enum(FIELD_NOTE_SCOPES).default("visit"),
});
export type FieldNoteInput = z.infer<typeof fieldNoteSchema>;

/** A note as the office's list and the work order show it. */
export interface FieldNoteView {
  id: string; body: string; scope: FieldNoteScope; by: string | null; at: string;
  reviewedAt: string | null; reviewedBy: string | null;
  /** When the office put it in the property's notes (what techs see on every stop there). */
  sharedAt: string | null;
  visit: { id: string; number: number; title: string; date: string | null } | null;
  property: { id: string; address: string } | null;
  customer: { id: string; name: string } | null;
}
