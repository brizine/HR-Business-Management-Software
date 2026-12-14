import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { ApiError } from "./api";

/**
 * What the app keeps on the phone so it works without signal: the day's stops, each stop's chemicals step and
 * forms, and the stop actions waiting to be sent. Small JSON files in the app's own folder (the browser preview
 * keeps them in localStorage). Reading never throws: anything unreadable is simply not there.
 */
const web = Platform.OS === "web";
const folder = () => {
  const d = new Directory(Paths.document, "offline");
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
};
const safe = (key: string) => key.replace(/[^\w.-]/g, "_");

export async function readSaved<T>(key: string): Promise<T | null> {
  try {
    if (web) { const s = localStorage.getItem(`offline:${key}`); return s ? (JSON.parse(s) as T) : null; }
    const f = new File(folder(), `${safe(key)}.json`);
    return f.exists ? (JSON.parse(await f.text()) as T) : null;
  } catch { return null; }
}

export async function writeSaved(key: string, value: unknown) {
  try {
    if (web) { localStorage.setItem(`offline:${key}`, JSON.stringify(value)); return; }
    const f = new File(folder(), `${safe(key)}.json`);
    if (!f.exists) f.create({ intermediates: true, overwrite: true });
    await f.write(JSON.stringify(value));
  } catch { /* the phone is full, say: it just isn't kept */ }
}

/** A request that never got an answer (no signal, or the network gave up), as against the server saying no. */
export const noSignal = (e: unknown) => !(e instanceof ApiError);
