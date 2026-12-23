"use client";
import { useCallback, useEffect, useState, useRef } from "react";
import { api } from "./api";

/** Fetches `path` on mount (and when it changes); `reload` refetches. */
export function useApi<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  // The newest request wins: when the path changes (another page of a list, say) before the old request answers,
  // the old answer is dropped rather than shown over the new one.
  const latest = useRef(0);

  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++latest.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (n !== latest.current) return;
      setData(d);
      setError(null);
    } catch (e) {
      if (n !== latest.current) return;
      setError((e as Error).message);
    } finally {
      if (n === latest.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { data, error, loading, reload, setData };
}

/** Wraps an async action with busy/error state for buttons and forms. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}

/**
 * Opens a page's add form when it's reached from the top bar's "+ New" menu (`?new=1`), then tidies
 * the address. Also works when already on the page (the menu fires "crewdesk:new"). `kinds`: other
 * forms the page opens the same way (`?new=lead`), handed to `open`.
 */
export function useNewForm(open: (kind: string) => void, kinds: string[] = []) {
  useEffect(() => {
    const check = () => {
      const url = new URL(window.location.href);
      const kind = url.searchParams.get("new") ?? "";
      if (kind !== "1" && !kinds.includes(kind)) return;
      open(kind);
      url.searchParams.delete("new");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    };
    check();
    window.addEventListener("crewdesk:new", check);
    return () => window.removeEventListener("crewdesk:new", check);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Whether the page is on a phone-sized screen (620 pixels wide or less), kept up to date as it turns or resizes. */
export function usePhoneScreen() {
  const query = "(max-width: 620px)";
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const q = window.matchMedia(query);
    const on = () => setPhone(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return phone;
}
