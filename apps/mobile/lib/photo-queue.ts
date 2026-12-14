import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { drainPhotoQueue, enqueuePhoto, photoUploadOutcome, type PhotoLabel, type PhotoUploadOutcome, type QueuedPhoto } from "@crewdesk/shared";
import { API_URL, authHeaders, loadToken } from "./api";

/**
 * Work order photos that wait on the phone for a signal.
 *
 * Every photo a tech adds is first copied into the app's own folder and put on a list saved beside it, then sent.
 * With a signal it goes up at once, as before. Without one it stays on the phone and goes up by itself the next
 * time the app is open with a signal: when the app comes back to the front, once a minute while anything is
 * waiting, and when another photo is added. Each photo carries an id made here; the server keeps one photo per id,
 * so a photo whose answer was lost on the way back is never added twice. Nothing uploads while the app is closed.
 *
 * What to send next and what each answer means is decided by shared code (drainPhotoQueue), which has its own tests;
 * this file is the part that touches the phone: its files and its network.
 */

let queue: QueuedPhoto[] = [];
let ready: Promise<void> | null = null;
let draining: Promise<void> | null = null;
const dropped = new Set<string>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

const folder = () => {
  const d = new Directory(Paths.document, "photo-queue");
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
};
const listFile = () => new File(folder(), "queue.json");
/** The copy's name carries what's needed to put the photo back on the list if the list itself is ever unreadable. */
const copyName = (id: string, visitId: string, label: PhotoLabel | null) => `${id}~${visitId}~${label ?? "none"}.jpg`;
const makeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;

async function persist(next: QueuedPhoto[]) {
  queue = next;
  changed();
  const f = listFile();
  if (!f.exists) f.create({ intermediates: true, overwrite: true });
  await f.write(JSON.stringify(next));
}

/** Reads the saved list once. An unreadable list is rebuilt from the copies still in the folder. */
function load(): Promise<void> {
  ready ??= (async () => {
    try {
      const f = listFile();
      const saved = f.exists ? JSON.parse(await f.text()) : [];
      queue = Array.isArray(saved) ? saved.filter((p) => p && typeof p.id === "string" && typeof p.visitId === "string" && typeof p.file === "string") : [];
    } catch {
      queue = [];
      try {
        for (const entry of folder().list()) {
          const m = entry instanceof File ? /^([\w-]+)~([0-9a-f-]{36})~(\w+)\.jpg$/i.exec(entry.uri.split("/").pop() ?? "") : null;
          if (m) queue = enqueuePhoto(queue, { id: m[1], visitId: m[2], file: entry.uri, name: `photo-${m[1]}.jpg`, label: (m[3] === "none" ? null : m[3]) as PhotoLabel | null, takenAt: "" });
        }
      } catch { /* nothing to recover */ }
    }
    changed();
  })();
  return ready;
}

/** Sends one photo: the fields first (the server reads what comes before the file), then the file. */
async function upload(p: QueuedPhoto): Promise<PhotoUploadOutcome> {
  await loadToken();
  const fd = new FormData();
  fd.append("clientId", p.id);
  if (p.label) fd.append("label", p.label);
  if (p.caption) fd.append("caption", p.caption.slice(0, 300));
  if (p.takenAt) fd.append("takenAt", p.takenAt);
  if (p.spot) {
    fd.append("lat", String(p.spot.lat));
    fd.append("lng", String(p.spot.lng));
    if (p.spot.accuracy != null) fd.append("accuracy", String(Math.round(p.spot.accuracy)));
  }
  fd.append("file", { uri: p.file, name: p.name, type: "image/jpeg" } as unknown as Blob);
  // A weak signal can leave a request hanging: after a minute it counts as no signal, and the photo waits.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 60_000);
  try {
    const res = await fetch(`${API_URL}/visits/${p.visitId}/files`, { method: "POST", headers: authHeaders(), body: fd, signal: stop.signal });
    if (res.ok) return { ok: true };
    const data = await res.json().catch(() => ({}));
    return photoUploadOutcome(res.status, typeof data?.error === "string" ? data.error : "");
  } catch (e) {
    return photoUploadOutcome(null, (e as Error)?.message ?? "");
  } finally {
    clearTimeout(timer);
  }
}

const removeCopy = (p: QueuedPhoto) => { try { const f = new File(p.file); if (f.exists) f.delete(); } catch { /* left for the system to clear */ } };

/** One pass over what's waiting. Only one runs at a time; photos added meanwhile are kept and sent on the next pass. */
export function sendWaitingPhotos(): Promise<void> {
  draining ??= (async () => {
    await load();
    for (let pass = 0; pass < 5; pass++) {
      const snapshot = queue;
      if (!snapshot.some((p) => !p.refused)) return;
      const known = new Set(snapshot.map((p) => p.id));
      // The shared code works on the list as it was when the pass began: photos added since, or taken off by the
      // tech, are put back in or left out each time it saves.
      const r = await drainPhotoQueue(snapshot, upload, (next) => persist([...next.filter((p) => !dropped.has(p.id)), ...queue.filter((p) => !known.has(p.id))]), removeCopy);
      if (r.stopped === "offline" || !queue.some((p) => !known.has(p.id) && !p.refused)) return;
    }
  })().catch(() => {}).finally(() => { draining = null; });
  return draining;
}

/**
 * Adds photos to a work order. Each is copied into the app's folder and listed, then sent. Says how many went up
 * now and how many are waiting for a signal. If the phone won't keep a copy (no room, say), throws: the caller
 * then sends the photo straight away, the old way.
 */
export async function addPhotos(visitId: string, uris: string[], o: { label: PhotoLabel | null; spot?: QueuedPhoto["spot"]; caption?: string | null }): Promise<{ sent: number; waiting: number; refused: string | null; ids: string[] }> {
  await load();
  const ids: string[] = [];
  const takenAt = new Date().toISOString();
  try {
    for (const [i, uri] of uris.entries()) {
      const id = makeId();
      const copy = new File(folder(), copyName(id, visitId, o.label));
      await new File(uri).copy(copy);
      ids.push(id);
      await persist(enqueuePhoto(queue, { id, visitId, file: copy.uri, name: `photo-${Date.now()}-${i + 1}.jpg`, label: o.label, takenAt, spot: o.spot ?? null, caption: o.caption ?? null }));
    }
  } catch (e) {
    // Couldn't keep them all: take this batch back off the list, so the caller's straight-away upload isn't doubled.
    const mine = queue.filter((p) => ids.includes(p.id));
    ids.forEach((id) => dropped.add(id));
    queue = queue.filter((p) => !ids.includes(p.id));
    changed();
    mine.forEach(removeCopy);
    try { await persist(queue); } catch { /* the list is rebuilt from the folder if it can't be saved */ }
    throw e;
  }
  await sendWaitingPhotos();
  // A pass that was already running when these were added may have ended before reaching them.
  if (queue.some((p) => ids.includes(p.id) && !p.refused && p.tries === 0)) await sendWaitingPhotos();
  const left = queue.filter((p) => ids.includes(p.id));
  return { sent: ids.length - left.length, waiting: left.filter((p) => !p.refused).length, refused: left.find((p) => p.refused)?.refused ?? null, ids };
}

/** Whether any of these photos (by the phone's ids) is still waiting to go up. A refused one isn't: it won't go by itself. */
export function photosStillWaiting(ids: string[]) {
  return queue.some((p) => ids.includes(p.id) && !p.refused);
}

/** The phone's copy of a photo still waiting (to show it before it's gone up). */
export function waitingPhotoFile(id: string) {
  return queue.find((p) => p.id === id)?.file ?? null;
}

/** Takes a photo off the list for good (one the server refused, or one the tech no longer wants sent). */
export async function dropPhoto(id: string) {
  await load();
  const p = queue.find((x) => x.id === id);
  if (!p) return;
  dropped.add(id);
  await persist(queue.filter((x) => x.id !== id));
  removeCopy(p);
}

/** Tries a refused photo again (the office made room on the work order, say). */
export async function retryPhoto(id: string) {
  await load();
  await persist(queue.map((p) => (p.id === id ? { ...p, refused: null } : p)));
  await sendWaitingPhotos();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => queue;

/** The photos still on this phone, for the screens that say so. */
export function usePhotoQueue(): QueuedPhoto[] {
  useEffect(() => { load().catch(() => {}); }, []);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * Keeps the queue moving while the app is open: when it starts, each time it comes back to the front, and once a
 * minute while anything is waiting. Mounted once, at the top of the app.
 */
export function usePhotoQueueRunner(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) return;
    sendWaitingPhotos();
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") sendWaitingPhotos(); });
    const timer = setInterval(() => { if (queue.some((p) => !p.refused)) sendWaitingPhotos(); }, 60_000);
    return () => { sub.remove(); clearInterval(timer); };
  }, [signedIn]);
}
