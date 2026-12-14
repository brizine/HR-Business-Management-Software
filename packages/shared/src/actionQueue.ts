import { photoUploadOutcome, type PhotoUploadOutcome } from "./photoQueue";

/**
 * Stop actions waiting on a phone for a signal (stage 5 of the app plan): Arrived, Completed (with its notes and
 * chemicals), Skip, a note for the office and a visit form. Each is kept on the phone with an id made there and the
 * moment it was tapped, and sent when there's a signal; the server keeps the id, so one sent twice happens once, and
 * the tapped time is when it's recorded. This is the part that decides what to send next and what each answer
 * means, kept apart from the phone so it can be tested; the app supplies where the list is saved and how one is sent.
 */
export type StopActionKind = "arrive" | "pause" | "complete" | "skip" | "note" | "form";
export const STOP_ACTION_WORDS: Record<StopActionKind, string> = { arrive: "Arrived", pause: "Stopped for now", complete: "Completed", skip: "Skipped", note: "Note for the office", form: "Visit form" };

export interface QueuedAction {
  /** Made on the phone when it was tapped; sent as the action's clientId. */
  id: string;
  visitId: string;
  kind: StopActionKind;
  /** When it was tapped (sent as `at`). */
  at: string;
  method: "POST" | "PUT";
  /** Where it goes, e.g. "/visits/<id>/complete". */
  path: string;
  /** What it says (the notes, the chemicals, the form's answers). */
  body: Record<string, unknown>;
  /** What the stop shows while it waits: "Completed", "Gate check (visit form)". */
  label: string;
  /** Who tapped it: only sent while they're the one signed in (a truck tablet can change hands). */
  by?: string;
  /** Photos (by the phone's ids) that must go up first: a form's photo answers. */
  needsPhotos?: string[];
  tries: number;
  /** Why the server won't take it (the office finished the stop first, say). Kept on the phone until the tech removes it. */
  refused?: string | null;
}

export type ActionOutcome = PhotoUploadOutcome;
/** What an answer means: no answer or signed out is no signal; 408, 429 and 5xx try again later; any other no is a refusal. */
export const actionOutcome = photoUploadOutcome;

/** Adds an action to the list (once: the same id twice is the same action). */
export function enqueueAction(queue: QueuedAction[], a: Omit<QueuedAction, "tries" | "refused">): QueuedAction[] {
  return queue.some((q) => q.id === a.id) ? queue : [...queue, { ...a, tries: 0, refused: null }];
}

/** What's sent: the action's own words, with its id and when it was tapped. */
export const actionPayload = (a: QueuedAction) => ({ ...a.body, clientId: a.id, at: a.at });

/**
 * One pass, oldest first. A stop's actions go in order: while one of them can't go yet (its photos are still
 * waiting, or the server asked to try again later), the same stop's later ones wait behind it, so a Completed never
 * goes before the form it needs. A refused one stays, marked with why, and the rest carry on. No signal stops the
 * pass. The list is saved after every change, so closing the app half way loses nothing and repeats nothing.
 */
export async function drainActionQueue(
  queue: QueuedAction[],
  send: (a: QueuedAction) => Promise<ActionOutcome>,
  save: (next: QueuedAction[]) => Promise<void>,
  photosWaiting: (ids: string[]) => boolean = () => false,
  /** Whether this one can go now (it's the signed-in person's); one that can't simply waits, holding nothing. */
  canSend: (a: QueuedAction) => boolean = () => true,
): Promise<{ queue: QueuedAction[]; sent: QueuedAction[]; stopped: "done" | "offline" }> {
  let list = queue;
  const sent: QueuedAction[] = [];
  const held = new Set<string>();
  for (const a of queue) {
    if (a.refused || !canSend(a)) continue;
    if (held.has(a.visitId)) continue;
    if (a.needsPhotos?.length && photosWaiting(a.needsPhotos)) { held.add(a.visitId); continue; }
    let r: ActionOutcome;
    try { r = await send(a); } catch (e) { r = { ok: false, kind: "offline", message: (e as Error)?.message ?? "No signal" }; }
    if (r.ok) {
      list = list.filter((q) => q.id !== a.id);
      await save(list);
      sent.push(a);
      continue;
    }
    list = list.map((q) => (q.id === a.id ? { ...q, tries: q.tries + 1, refused: r.kind === "refused" ? r.message : null } : q));
    await save(list);
    if (r.kind === "offline") return { queue: list, sent, stopped: "offline" };
    if (r.kind === "retry") held.add(a.visitId);
  }
  return { queue: list, sent, stopped: "done" };
}

/**
 * A stop as the phone shows it with its waiting actions on top: Arrived makes an open stop "on site" (or starts a
 * stopped one again), Stop for now stops it, Completed and Skip finish it. `waiting` names what hasn't gone yet;
 * `refused` what the server wouldn't take.
 */
export function stopWithQueue<T extends { id: string; status: string; startedAt?: string | null; pausedAt?: string | null; resumedAt?: string | null; workedBeforeMinutes?: number | null }>(stop: T, queue: QueuedAction[]) {
  const mine = queue.filter((q) => q.visitId === stop.id);
  const live = mine.filter((q) => !q.refused);
  let status = stop.status;
  let startedAt = stop.startedAt ?? null;
  let pausedAt = stop.pausedAt ?? null;
  let resumedAt = stop.resumedAt ?? null;
  let workedBeforeMinutes = stop.workedBeforeMinutes ?? 0;
  for (const q of live) {
    if (q.kind === "arrive" && status === "open") { status = "on_site"; startedAt = q.at; resumedAt = null; }
    else if (q.kind === "arrive" && status === "on_site" && pausedAt) resumedAt = Date.parse(q.at) > Date.parse(pausedAt) ? q.at : pausedAt;
    if (q.kind === "arrive") pausedAt = null;
    if (q.kind === "pause" && status === "on_site" && !pausedAt) {
      // The time worked up to the tap counts; the time it stands stopped doesn't.
      const from = resumedAt ?? startedAt;
      pausedAt = from && Date.parse(q.at) < Date.parse(from) ? from : q.at;
      if (from) workedBeforeMinutes += Math.max(0, Date.parse(pausedAt) - Date.parse(from)) / 60_000;
    }
    if (q.kind === "complete") { status = "completed"; pausedAt = null; }
    if (q.kind === "skip") { status = "skipped"; pausedAt = null; }
  }
  return {
    ...stop, status, startedAt, pausedAt, resumedAt, workedBeforeMinutes,
    waiting: live.map((q) => q.label),
    refused: mine.filter((q) => !!q.refused).map((q) => ({ id: q.id, label: q.label, why: q.refused as string })),
  };
}

/** How many actions are waiting and how many were refused, for everything or for one stop. */
export function actionQueueCounts(queue: QueuedAction[], visitId?: string) {
  const mine = visitId ? queue.filter((q) => q.visitId === visitId) : queue;
  return { waiting: mine.filter((q) => !q.refused).length, refused: mine.filter((q) => !!q.refused).length };
}
