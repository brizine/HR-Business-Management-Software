import type { PhotoLabel } from "./visits";

/**
 * Work order photos waiting on a phone for a signal. A photo taken with no signal is kept on the phone and goes up
 * by itself later; this is the part that decides what to send next and what to do with each answer, kept apart from
 * the phone so it can be tested. The phone app supplies where the list is saved and how one photo is sent.
 */
export interface QueuedPhoto {
  /** Made on the phone when the photo is taken. The server keeps one photo per id, so a retry never makes a second. */
  id: string;
  visitId: string;
  /** Where the phone keeps its copy until it's sent. */
  file: string;
  name: string;
  label: PhotoLabel | null;
  /** When the tech added it on the phone (it may go up hours later). */
  takenAt: string;
  /** Words to keep with it: a visit form's photo carries its question. */
  caption?: string | null;
  /** Where it was taken, when the phone was allowed to say. */
  spot?: { lat: number; lng: number; accuracy?: number } | null;
  tries: number;
  /** Why the server won't take it (the work order is gone, it has too many photos). It isn't tried again by itself. */
  refused?: string | null;
}

export type PhotoUploadOutcome =
  | { ok: true }
  /** No signal, or signed out: nothing else will go either, so the pass stops. */
  | { ok: false; kind: "offline"; message: string }
  /** The server had a problem: try this one again later, and carry on with the rest. */
  | { ok: false; kind: "retry"; message: string }
  /** The server said no to this photo: keep it for the tech to see, and carry on with the rest. */
  | { ok: false; kind: "refused"; message: string };

/** What an upload's answer means. `status` is null when the request never got an answer. */
export function photoUploadOutcome(status: number | null, message = ""): PhotoUploadOutcome {
  if (status == null) return { ok: false, kind: "offline", message: message || "No signal" };
  if (status >= 200 && status < 300) return { ok: true };
  if (status === 401) return { ok: false, kind: "offline", message: "Signed out" };
  if (status === 408 || status === 429 || status >= 500) return { ok: false, kind: "retry", message: message || `The server answered ${status}` };
  return { ok: false, kind: "refused", message: message || `The server answered ${status}` };
}

/** Adds a photo to the list (once: the same id twice is the same photo). */
export function enqueuePhoto(queue: QueuedPhoto[], p: Omit<QueuedPhoto, "tries" | "refused">): QueuedPhoto[] {
  return queue.some((q) => q.id === p.id) ? queue : [...queue, { ...p, tries: 0, refused: null }];
}

/**
 * One pass: sends the waiting photos oldest first. A sent photo leaves the list (and `sent` is told, to delete the
 * phone's copy). No signal stops the pass. A refused photo stays, marked with why. The list is saved after every
 * change, so closing the app half way loses nothing and repeats nothing.
 */
export async function drainPhotoQueue(
  queue: QueuedPhoto[],
  upload: (p: QueuedPhoto) => Promise<PhotoUploadOutcome>,
  save: (next: QueuedPhoto[]) => Promise<void>,
  sent?: (p: QueuedPhoto) => Promise<void> | void,
): Promise<{ queue: QueuedPhoto[]; sent: number; stopped: "done" | "offline" }> {
  let list = queue;
  let count = 0;
  for (const p of queue) {
    if (p.refused) continue;
    let r: PhotoUploadOutcome;
    try { r = await upload(p); } catch (e) { r = { ok: false, kind: "offline", message: (e as Error)?.message ?? "No signal" }; }
    if (r.ok) {
      list = list.filter((q) => q.id !== p.id);
      await save(list);
      try { await sent?.(p); } catch { /* the copy can be cleaned up later */ }
      count++;
      continue;
    }
    list = list.map((q) => (q.id === p.id ? { ...q, tries: q.tries + 1, refused: r.kind === "refused" ? r.message : null } : q));
    await save(list);
    if (r.kind === "offline") return { queue: list, sent: count, stopped: "offline" };
  }
  return { queue: list, sent: count, stopped: "done" };
}

/** How many photos are waiting to go up and how many the server refused, for everything or for one work order. */
export function photoQueueCounts(queue: QueuedPhoto[], visitId?: string) {
  const mine = visitId ? queue.filter((q) => q.visitId === visitId) : queue;
  return { waiting: mine.filter((q) => !q.refused).length, refused: mine.filter((q) => !!q.refused).length };
}

/** "3.2 km", "450 m": how far a photo was taken from the property's pin. */
export function distanceWords(meters: number) {
  return meters >= 1000 ? `${(meters / 1000).toFixed(meters >= 10_000 ? 0 : 1)} km` : `${Math.round(meters / 10) * 10 || Math.round(meters)} m`;
}
/** A photo taken further than this from the property's pin is pointed out to the office. */
export const PHOTO_FAR_METERS = 300;
/** The app version whose permission wording says photos record where they were taken. Earlier versions never send it. */
export const PHOTO_LOCATION_FROM_VERSION = "1.2.0";
/** Whether an installed app version ("1.1.0") is at or past another. */
export function versionAtLeast(version: string | null | undefined, min: string) {
  if (!version) return false;
  const a = version.split(".").map((n) => parseInt(n, 10) || 0), b = min.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const x = a[i] ?? 0, y = b[i] ?? 0; if (x !== y) return x > y; }
  return true;
}
