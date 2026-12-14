import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { fieldActions } from "../db/schema";
import type { Tx } from "./crm";

/**
 * Stop actions from a phone that may have been without signal (stage 5 of the app plan). The phone keeps each action
 * with an id it made and the moment it was tapped, and sends it when it can. Here: the id says whether it's already
 * been done (an answer lost on the way back makes the phone send it again), and the tapped time is when it happened.
 */
export const fieldActionMeta = z.object({
  /** The id the phone gave this action. */
  clientId: z.string().regex(/^[\w-]{8,64}$/).optional(),
  /** When it was tapped on the phone. */
  at: z.string().datetime({ offset: true }).optional(),
});
export type FieldActionMeta = z.infer<typeof fieldActionMeta>;
export type FieldActionKind = "arrive" | "pause" | "complete" | "skip" | "note" | "form";

/** Kept from the phone's clock: never in the future, and at most a week back (a phone's clock can be wrong). */
export const OLDEST_ACTION_MS = 7 * 86_400_000;
export function actionTime(at: string | undefined, now = new Date()): Date {
  if (!at) return now;
  const t = Date.parse(at);
  if (!Number.isFinite(t) || t > now.getTime()) return now;
  return new Date(Math.max(t, now.getTime() - OLDEST_ACTION_MS));
}

/** Whether the phone already sent this one (and it was done). */
export async function alreadyDone(companyId: string, clientId: string | undefined) {
  if (!clientId) return false;
  const [row] = await db.select({ id: fieldActions.id }).from(fieldActions).where(and(eq(fieldActions.companyId, companyId), eq(fieldActions.clientId, clientId)));
  return !!row;
}

/** Notes that it's done, with the action itself (in its transaction, so both happen or neither). */
export async function recordAction(tx: Tx | typeof db, o: { companyId: string; meta: FieldActionMeta; employeeId: string; visitId: string; kind: FieldActionKind; tappedAt: Date }) {
  if (!o.meta.clientId) return;
  await tx.insert(fieldActions).values({ companyId: o.companyId, clientId: o.meta.clientId, employeeId: o.employeeId, visitId: o.visitId, kind: o.kind, tappedAt: o.tappedAt })
    .onConflictDoNothing();
}
