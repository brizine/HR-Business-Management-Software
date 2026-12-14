import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { api } from "./api";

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
