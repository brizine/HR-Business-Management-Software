import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { actionOutcome, actionPayload, drainActionQueue, enqueueAction, type ActionOutcome, type QueuedAction, type StopActionKind } from "@crewdesk/shared";
import { API_URL, authHeaders, loadToken } from "./api";
import { readSaved, writeSaved } from "./offline-store";
import { photosStillWaiting, sendWaitingPhotos } from "./photo-queue";

/**
 * Stop actions that wait on the phone for a signal (stage 5): Arrived, Completed (notes and chemicals), Skip, a note
 * for the office and a visit form. Every one is put on a list saved on the phone first, then sent; with a signal it
 * goes at once, as before, and without one it goes by itself later (when the app comes back to the front, once a
 * minute while anything waits, and when another is added). Each carries an id made here and when it was tapped, so
 * the server records it at that time and never twice. Photos go first, so a form's photos are there before the form.
 *
 * Only the signed-in person's actions are sent: on a truck tablet that changes hands, the next person's sign-in
 * never sends the last one's. What to send next is decided by shared code (drainActionQueue), which has its own tests.
 */

let queue: QueuedAction[] = [];
let ready: Promise<void> | null = null;
let draining: Promise<void> | null = null;
let me: string | null = null;
/** The server's answers, for the screen that's waiting on one (Arrived's notes for the stop, a form's new state). */
const replies = new Map<string, unknown>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const KEY = "action-queue";
const makeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;

async function persist(next: QueuedAction[]) {
  queue = next;
  changed();
  await writeSaved(KEY, next);
}

function load(): Promise<void> {
  ready ??= (async () => {
    const saved = await readSaved<QueuedAction[]>(KEY);
    queue = Array.isArray(saved) ? saved.filter((a) => a && typeof a.id === "string" && typeof a.visitId === "string" && typeof a.path === "string") : [];
    changed();
  })();
  return ready;
}

/** Sends one action. A weak signal can leave a request hanging: after 30 seconds it counts as no signal. */
async function send(a: QueuedAction): Promise<ActionOutcome> {
  await loadToken();
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 30_000);
  try {
    const res = await fetch(API_URL + a.path, {
      method: a.method, headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(actionPayload(a)), signal: stop.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) { replies.set(a.id, data); return { ok: true }; }
    return actionOutcome(res.status, typeof data?.error === "string" ? data.error : "");
  } catch (e) {
    return actionOutcome(null, (e as Error)?.message ?? "");
  } finally {
    clearTimeout(timer);
  }
}

/** One pass over what's waiting (photos first). Only one runs at a time; actions added meanwhile go on the next pass. */
export function sendWaitingActions(): Promise<void> {
  draining ??= (async () => {
    await load();
    if (!me || !queue.some((a) => !a.refused && a.by === me)) return;
    await sendWaitingPhotos().catch(() => {});
    for (let pass = 0; pass < 5; pass++) {
      const snapshot = queue;
      const known = new Set(snapshot.map((a) => a.id));
      const r = await drainActionQueue(snapshot, send, (next) => persist([...next, ...queue.filter((a) => !known.has(a.id))]), photosStillWaiting, (a) => a.by === me);
      if (r.stopped === "offline" || !queue.some((a) => !known.has(a.id) && !a.refused && a.by === me)) return;
    }
  })().catch(() => {}).finally(() => { draining = null; });
  return draining;
}

export interface StopAction {
  visitId: string;
  kind: StopActionKind;
  method?: "POST" | "PUT";
  path: string;
  body?: Record<string, unknown>;
  label: string;
  needsPhotos?: string[];
}

/**
 * Does a stop action: kept on the phone, then sent. "sent": it went (with the server's answer); "waiting": no signal,
 * it goes by itself later; "refused": the server said no (and why). It's kept on the phone only while waiting.
 */
export async function doStopAction<T = unknown>(by: string, a: StopAction): Promise<{ state: "sent"; reply: T } | { state: "waiting" } | { state: "refused"; why: string }> {
  await load();
  const id = makeId();
  await persist(enqueueAction(queue, { id, by, visitId: a.visitId, kind: a.kind, at: new Date().toISOString(), method: a.method ?? "POST", path: a.path, body: a.body ?? {}, label: a.label, needsPhotos: a.needsPhotos }));
  me = by;
  await sendWaitingActions();
  // A pass that was already running when this was added may have ended before reaching it.
  if (queue.some((q) => q.id === id && !q.refused && q.tries === 0)) await sendWaitingActions();
  const left = queue.find((q) => q.id === id);
  if (!left) { const reply = replies.get(id) as T; replies.delete(id); return { state: "sent", reply }; }
  if (left.refused) {
    // Said no straight away (with a signal): nothing to keep on the phone; the screen says why.
    await persist(queue.filter((q) => q.id !== id));
    return { state: "refused", why: left.refused };
  }
  return { state: "waiting" };
}

/** Takes an action off the list for good (one the server refused, or one the tech no longer wants sent). */
export async function dropAction(id: string) {
  await load();
  await persist(queue.filter((a) => a.id !== id));
}

/** Tries a refused action again (the office reopened the stop, say). */
export async function retryAction(id: string) {
  await load();
  await persist(queue.map((a) => (a.id === id ? { ...a, refused: null } : a)));
  await sendWaitingActions();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => queue;

/** The signed-in person's actions still on this phone, for the screens that show them. */
export function useActionQueue(by: string | null | undefined): QueuedAction[] {
  useEffect(() => { load().catch(() => {}); }, []);
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return by ? all.filter((a) => a.by === by) : [];
}

/**
 * Keeps the list moving while the app is open: on sign-in, each time it comes back to the front, and once a minute
 * while anything of the signed-in person's waits. Mounted once, at the top of the app.
 */
export function useActionQueueRunner(by: string | null | undefined) {
  useEffect(() => {
    me = by ?? null;
    if (!by) return;
    sendWaitingActions();
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") sendWaitingActions(); });
    const timer = setInterval(() => { if (queue.some((a) => !a.refused && a.by === by)) sendWaitingActions(); }, 60_000);
    return () => { sub.remove(); clearInterval(timer); };
  }, [by]);
}
