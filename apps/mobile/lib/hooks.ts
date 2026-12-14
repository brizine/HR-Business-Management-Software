import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { api } from "./api";
import { noSignal, readSaved, writeSaved } from "./offline-store";

/**
 * Loads `path` whenever the screen gains focus, so data is fresh after navigating back. `quiet` doesn't ask to confirm
 * it's you on a truck tablet (for things shown in passing).
 */
export function useApi<T = any>(path: string | null, opts: { quiet?: boolean } = {}) {
  const quiet = !!opts.quiet;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path, { quiet }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path, quiet]);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  return { data, error, loading, reload };
}

/**
 * Like useApi, and keeps the answer on the phone: with no signal it shows the copy kept last time, with `savedAt`
 * saying when that was. `saveKey` names the copy (include who's signed in: a tablet can change hands).
 */
export function useSavedApi<T = any>(path: string | null, saveKey: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      const fresh = await api<T>(path);
      setData(fresh); setError(null); setSavedAt(null);
      if (saveKey) await writeSaved(saveKey, { at: new Date().toISOString(), data: fresh });
    } catch (e) {
      const kept = saveKey && noSignal(e) ? await readSaved<{ at: string; data: T }>(saveKey) : null;
      if (kept) { setData(kept.data); setSavedAt(kept.at); setError(null); }
      else setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path, saveKey]);

  useFocusEffect(useCallback(() => { reload(); }, [reload]));
  return { data, error, loading, reload, savedAt };
}
