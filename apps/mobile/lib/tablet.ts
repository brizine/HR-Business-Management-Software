import { useCallback, useEffect, useState } from "react";
import { store } from "./store";

/** This device as a truck tablet: its name and the token the office's server gave it (kept after signing out). */
export interface TruckTablet { id: string; name: string; token: string }

const KEY = "crewdesk.truckTablet";
const listeners = new Set<() => void>();

export async function loadTablet(): Promise<TruckTablet | null> {
  try {
    const raw = await store.getItemAsync(KEY);
    return raw ? (JSON.parse(raw) as TruckTablet) : null;
  } catch { return null; }
}

export async function saveTablet(t: TruckTablet | null) {
  if (t) await store.setItemAsync(KEY, JSON.stringify(t));
  else await store.deleteItemAsync(KEY);
  listeners.forEach((l) => l());
}

/** Whether this device is a truck tablet (null until known), kept up to date when it's set up or stopped. */
export function useTablet() {
  const [tablet, setTablet] = useState<TruckTablet | null | undefined>(undefined);
  const load = useCallback(() => { loadTablet().then(setTablet); }, []);
  useEffect(() => {
    load();
    listeners.add(load);
    return () => { listeners.delete(load); };
  }, [load]);
  return tablet;
}
