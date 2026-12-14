import { useEffect, useState, useSyncExternalStore } from "react";
import { Alert, AppState, Linking } from "react-native";
import * as Location from "expo-location";
import { clockDuration, hoursLabel, usesGeofence, type ClockState, type LocationPolicy } from "@crewdesk/shared";
import { api } from "./api";

/** What the server says about your clock (see GET /time/status). */
export interface ClockStatus {
  openEntry: { id: string; clockIn: string } | null;
  openBreak: { id: string; startedAt: string } | null;
  state: ClockState;
  usual: { lunchMinutes: number; breakMinutes: number };
  locationPolicy?: { clockIn: LocationPolicy; clockOut: LocationPolicy };
}

// One copy for the whole app: the top bar's status and the Time Clock screen show the same thing, and a punch on
// one refreshes the other.
let current: ClockStatus | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** The clock as last heard from the server (null until asked, or with no signal since the app started). */
export const clockNow = () => current;

/** Forgets the clock (signing out), so the next person's isn't confused with it. */
export function forgetClock() {
  current = null;
  changed();
}

/** Asks the server where you are on the clock now. */
export async function refreshClock() {
  try {
    const s = await api<ClockStatus>("/time/status");
    // A server from before lunch and breaks: only the open punch.
    current = s.state ? s : { ...s, openBreak: null, usual: { lunchMinutes: 0, breakMinutes: 0 }, state: s.openEntry ? { kind: "in", since: s.openEntry.clockIn, dayStart: s.openEntry.clockIn, hoursToday: 0 } : { kind: "out", since: null, dayStart: null, hoursToday: 0 } };
    changed();
  } catch { /* signed out, or no signal: keep what was shown */ }
}

/** Your clock, kept fresh: on first use, every minute, and when the app comes back to the front. Re-renders every 30 s for the times. */
export function useClockStatus() {
  const status = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => current);
  const [, tick] = useState(0);
  useEffect(() => {
    refreshClock();
    const poll = setInterval(refreshClock, 60_000);
    const clock = setInterval(() => tick((n) => n + 1), 30_000);
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") refreshClock(); });
    return () => { clearInterval(poll); clearInterval(clock); sub.remove(); };
  }, []);
  return status;
}

/** "Clocked in", "On lunch", "On break" or "Clocked out", how long, and whether it's past the usual length. */
export function clockWords(s: ClockStatus | null, now = new Date()) {
  const state = s?.state ?? { kind: "out" as const, since: null, dayStart: null, hoursToday: 0 };
  const ran = state.since ? Math.floor((now.getTime() - new Date(state.since).getTime()) / 60_000) : 0;
  const usual = state.kind === "lunch" ? s?.usual.lunchMinutes ?? 0 : state.kind === "break" ? s?.usual.breakMinutes ?? 0 : 0;
  const hours = state.hoursToday;
  return {
    kind: state.kind,
    label: state.kind === "in" ? "Clocked in" : state.kind === "lunch" ? "On lunch" : state.kind === "break" ? "On break" : "Clocked out",
    time: state.kind === "in" ? hoursLabel(hours) : state.since ? clockDuration(state.since, now) : "",
    over: usual > 0 && ran > usual,
    usual,
    hoursToday: hours,
  };
}

/**
 * One GPS fix for a punch (the 5-minute points while clocked in are separate, in lib/location). Uses high accuracy
 * when the company checks job sites. Returns {} if location is off or denied; the server decides whether that's allowed.
 */
export async function currentPosition(rule: LocationPolicy) {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== "granted") return {};
    const pos = await Location.getCurrentPositionAsync({ accuracy: usesGeofence(rule) ? Location.Accuracy.High : Location.Accuracy.Balanced });
    return { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? undefined };
  } catch {
    return {};
  }
}

export const locationOffAlert = (message: string) =>
  Alert.alert("Location needed", message, [
    { text: "Not now", style: "cancel" },
    { text: "Open Settings", onPress: () => Linking.openSettings() },
  ]);

/** Paid breaks: no location needed, and the hours don't change. */
export async function takeBreak(kind: "start" | "end") {
  await api(`/time/break/${kind}`, { method: "POST" });
  await refreshClock();
}
