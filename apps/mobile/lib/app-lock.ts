import { useEffect, useSyncExternalStore } from "react";
import { AppState, Dimensions, Platform } from "react-native";
import * as Device from "expo-device";
import { pinCheckHash } from "@crewdesk/shared";
import { ApiError, api, saveToken, setConfirmedSession } from "./api";
import { clockNow, refreshClock } from "./clock";
import { store } from "./store";

/**
 * Truck tablets. Nothing to set up: any tablet running Crewdesk is treated as a truck's tablet (an admin can switch
 * that off for one, like an office iPad). Whoever runs the truck signs in the usual way and clocks in; from then until
 * they clock out, the app locks when it's been left alone for the company's lock time (Attendance rules, 5 minutes to
 * start) and opens again with their PIN. Once they've clocked out, clocking out signs them out, and a tablet left
 * signed in with nobody on the clock signs out after half an hour, so the next start is the usual sign-in.
 */

export interface LockStatus {
  hasPin: boolean;
  onTheClock: boolean;
  confirmWith: "app" | "email" | "password";
  emailHint: string;
  lockMinutes: number;
  reopenedWithPin: boolean;
}

const OFF_KEY = "crewdesk.truckTabletOff";
const ACTIVE_KEY = "crewdesk.lastActive";
const PIN_CHECK_KEY = "crewdesk.pinCheck";
/** Signed in with nobody on the clock: sign out after this long left alone (never sooner than the lock time). */
const IDLE_SIGN_OUT_MINUTES = 30;
/** With no signal, how many wrong PINs before the tablet goes back to the usual sign-in. */
const OFFLINE_TRIES = 5;

/**
 * A tablet: an iPad (by its model, so it counts even while the App Store version shows iPads an iPhone-sized window),
 * an Android tablet, or (the browser preview) a screen whose short side is at least 600 points.
 */
export function isTabletSized() {
  if (Platform.OS === "ios" && /^iPad/.test(Device.modelId ?? "")) return true;
  if (Platform.OS !== "web" && Device.deviceType === Device.DeviceType.TABLET) return true;
  const { width, height } = Dimensions.get(Platform.OS === "web" ? "window" : "screen");
  return Math.min(width, height) >= 600;
}

interface State { tablet: boolean; off: boolean; locked: boolean; status: LockStatus | null; notice: string | null }
let state: State = { tablet: isTabletSized(), off: false, locked: false, status: null, notice: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

store.getItemAsync(OFF_KEY).then((v) => set({ off: v === "1" }), () => {});
Dimensions.addEventListener?.("change", () => set({ tablet: isTabletSized() }));

export function useAppLock() {
  return useSyncExternalStore(subscribe, () => state);
}

/** Whether this device acts as a truck tablet (a tablet, not switched off here). */
export const isTruckTablet = () => state.tablet && !state.off;
export function useTruckTablet() {
  const s = useAppLock();
  return s.tablet && !s.off;
}

/** An admin switching truck-tablet behaviour off (or back on) for this one device. */
export async function setTruckTabletOff(off: boolean) {
  if (off) await store.setItemAsync(OFF_KEY, "1");
  else await store.deleteItemAsync(OFF_KEY);
  set({ off, locked: off ? false : state.locked });
}

/** The lock status as last heard (outside React). */
export const lockStatusNow = () => state.status;

export async function refreshLockStatus() {
  try { set({ status: await api<LockStatus>("/app-lock/status", { quiet: true }) }); } catch { /* no signal: keep what we had */ }
}

// ---- When the app was last used ----

// 0 until known: on starting the app it comes from storage (when the app was last used), on signing in it's now.
let lastActive = 0;
let saved = 0;
/** Someone touched the screen (or the app just went to the background): the lock time counts from now. */
export function markActive() {
  if (state.locked) return;
  lastActive = Date.now();
  if (lastActive - saved > 20_000) { saved = lastActive; store.setItemAsync(ACTIVE_KEY, String(lastActive)).catch(() => {}); }
}
async function loadLastActive() {
  const v = Number(await store.getItemAsync(ACTIVE_KEY).catch(() => null));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** The sign-in screen's message after the tablet sent someone back to it ("You've clocked out…") goes once someone signs in. */
export function clearSignInNotice() {
  if (state.notice) set({ notice: null });
}

/**
 * Decides, after the app was left alone, whether to lock it (on the clock), sign out (nobody on the clock for a long
 * while) or leave it. `idleMinutes` is how long it was left.
 */
async function check(idleMinutes: number, signOut: (notice?: string) => void) {
  if (!isTruckTablet() || state.locked) return;
  const lockAfter = state.status?.lockMinutes ?? 5;
  if (idleMinutes < lockAfter) return;
  await refreshClock();
  const clock = clockNow();
  // Not known (no signal since the app started): lock, and let the PIN screen sort it out.
  const on = !clock || clock.state.kind !== "out";
  if (on) { setConfirmedSession(null); set({ locked: true }); refreshLockStatus(); return; }
  if (idleMinutes >= Math.max(lockAfter, IDLE_SIGN_OUT_MINUTES)) signOut("You weren't on the clock, so the tablet signed you out. Sign in to start your day.");
}

/**
 * Runs the truck-tablet lock while someone is signed in: on starting the app with a saved sign-in, on coming back to
 * the front, and every half minute for a tablet left open and untouched.
 */
export function useAppLockWatcher(signedIn: string | null, signOut: (notice?: string) => void) {
  useEffect(() => {
    if (!signedIn) { set({ locked: false, status: null }); return; }
    let away: number | null = null;
    refreshLockStatus();
    // Started with a saved sign-in: how long since it was last used (a fresh sign-in has just marked it).
    // Nothing stored yet (the first start with this version): count it as just used.
    loadLastActive().then((at) => {
      const since = Math.max(lastActive, at) || Date.now();
      lastActive = since;
      check((Date.now() - since) / 60_000, signOut);
    });
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background" || s === "inactive") {
        if (away === null) { markActive(); away = Date.now(); store.setItemAsync(ACTIVE_KEY, String(lastActive)).catch(() => {}); }
      } else if (s === "active") {
        const from = away ?? lastActive;
        away = null;
        check((Date.now() - from) / 60_000, signOut);
      }
    });
    const tick = setInterval(() => { if (away === null) check((Date.now() - lastActive) / 60_000, signOut); }, 30_000);
    return () => { sub.remove(); clearInterval(tick); };
  }, [signedIn]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---- Opening it again ----

interface PinCheck { employeeId: string; salt: string; hash: string; at: number; misses: number }
const PIN_CHECK_HOURS = 16;

/** Keeps a salted, hashed copy of the PIN that just worked, so it can be checked with no signal later today. */
async function rememberPin(employeeId: string, pin: string) {
  const salt = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const check: PinCheck = { employeeId, salt, hash: pinCheckHash(salt, pin), at: Date.now(), misses: 0 };
  await store.setItemAsync(PIN_CHECK_KEY, JSON.stringify(check)).catch(() => {});
}
async function loadPinCheck(employeeId: string): Promise<PinCheck | null> {
  try {
    const c = JSON.parse((await store.getItemAsync(PIN_CHECK_KEY)) ?? "null") as PinCheck | null;
    return c && c.employeeId === employeeId && Date.now() - c.at < PIN_CHECK_HOURS * 3_600_000 ? c : null;
  } catch { return null; }
}
export async function forgetPinCheck() {
  await store.deleteItemAsync(PIN_CHECK_KEY).catch(() => {});
}

/** Whether a PIN can be checked here with no signal (it worked here earlier today). */
export async function canCheckOffline(employeeId: string) {
  return !!(await loadPinCheck(employeeId));
}

export type UnlockResult = { ok: true } | { ok: false; error: string; code?: string };

const unlocked = () => { setConfirmedSession(null); set({ locked: false }); saved = 0; markActive(); refreshLockStatus(); };

/**
 * Opens the locked app with a PIN (or a password). With a signal the server checks it and hands back the session;
 * with none, a PIN that worked here earlier today is checked on the tablet. Codes the screen acts on: "clocked_out"
 * and "pin_locked" (back to the usual sign-in), "no_pin" (ask for the password).
 */
export async function unlock(employeeId: string, entry: { pin?: string; password?: string }): Promise<UnlockResult> {
  try {
    const r = await api<{ token: string }>("/app-lock/unlock", { body: entry, quiet: true });
    await saveToken(r.token);
    if (entry.pin) await rememberPin(employeeId, entry.pin);
    unlocked();
    return { ok: true };
  } catch (e) {
    const code = (e as { code?: string }).code;
    // An answer from the server: pass it on. (A fetch that never got there has no code and isn't an ApiError.)
    if (e instanceof ApiError) return { ok: false, error: e.message, code };
    if (!entry.pin) return { ok: false, error: "No signal, so your password can't be checked. Try again when you have one." };
    const c = await loadPinCheck(employeeId);
    if (!c) return { ok: false, error: "No signal, so your PIN can't be checked. Try again when you have one." };
    if (pinCheckHash(c.salt, entry.pin) === c.hash) {
      await store.setItemAsync(PIN_CHECK_KEY, JSON.stringify({ ...c, misses: 0 })).catch(() => {});
      unlocked();
      return { ok: true };
    }
    const misses = c.misses + 1;
    if (misses >= OFFLINE_TRIES) { await forgetPinCheck(); return { ok: false, error: "Too many wrong PINs.", code: "pin_locked" }; }
    await store.setItemAsync(PIN_CHECK_KEY, JSON.stringify({ ...c, misses })).catch(() => {});
    return { ok: false, error: `That PIN didn't match. ${OFFLINE_TRIES - misses} ${OFFLINE_TRIES - misses === 1 ? "try" : "tries"} left.`, code: "wrong_pin" };
  }
}

/** Signing out (by hand or by the tablet): unlock, forget the PIN check, and leave a message for the sign-in screen. */
export async function leaveTablet(notice?: string) {
  await forgetPinCheck();
  setConfirmedSession(null);
  set({ locked: false, status: null, notice: notice ?? null });
}
