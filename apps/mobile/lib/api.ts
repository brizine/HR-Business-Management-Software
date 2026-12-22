import { store as SecureStore } from "@/lib/store";

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:4000";
/** The website, for links like "forgot password" (the API lives at <site>/api in production). */
export const WEB_URL = API_URL.replace(/\/api\/?$/, "");
const TOKEN_KEY = "crewdesk.token";
let token: string | null = null;

/**
 * After confirming it's you on a truck tablet reopened with a PIN: a fuller session for a few minutes, kept in memory
 * only (gone when the app locks again or restarts). Requests use it while it lasts.
 */
let confirmed: { token: string; until: number } | null = null;
export function setConfirmedSession(t: string | null, minutes = 15) {
  confirmed = t ? { token: t, until: Date.now() + minutes * 60_000 } : null;
}
const sessionToken = () => (confirmed && Date.now() < confirmed.until - 30_000 ? confirmed.token : token);

/** Headers for loading protected files directly, e.g. an <Image> of an employee photo. */
export const authHeaders = (): Record<string, string> => {
  const t = sessionToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
};

let tokenLoaded: Promise<string | null> | null = null;
/** Reads the saved session once; every request waits for it, so a screen opened straight from a link or notification isn't "not signed in". */
export function loadToken() {
  tokenLoaded ??= SecureStore.getItemAsync(TOKEN_KEY).then((t) => (token = t), () => (token = null));
  return tokenLoaded;
}

export async function saveToken(t: string | null) {
  // A fuller session confirmed earlier belongs to the sign-in being replaced (switching into or out of the test
  // company, say): kept, it would go on answering for the other company for the rest of its 15 minutes.
  if (t !== token) confirmed = null;
  token = t;
  tokenLoaded = Promise.resolve(t);
  if (t) await SecureStore.setItemAsync(TOKEN_KEY, t);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

/** `code` identifies specific problems the screen can help with (e.g. "location_required"). */
export class ApiError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
  }
}

let onSessionEnded: (() => void) | null = null;

/** Called when the API says the stored session is no longer valid (e.g. signed out everywhere). */
export function setSessionEndedHandler(fn: (() => void) | null) {
  onSessionEnded = fn;
}

let onConfirmNeeded: (() => Promise<boolean>) | null = null;

/**
 * Called when the server wants you to confirm it's you (a truck tablet reopened with a PIN, opening something beyond
 * field work). Resolves true once confirmed, so the request is tried again.
 */
export function setConfirmNeededHandler(fn: (() => Promise<boolean>) | null) {
  onConfirmNeeded = fn;
}

/**
 * `token` overrides the stored session (for the short-lived two-factor sign-in tokens); `quiet` leaves a "confirm it's
 * you" answer as an error instead of asking (for things loaded in the background, like your photo on More).
 */
export async function api<T = any>(path: string, init: { method?: string; body?: unknown; token?: string; quiet?: boolean } = {}): Promise<T> {
  if (!init.token) await loadToken();
  const auth = init.token ?? sessionToken();
  const isForm = init.body instanceof FormData;
  const res = await fetch(API_URL + path, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: {
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...(init.body && !isForm ? { "Content-Type": "application/json" } : {}),
    },
    body: isForm ? (init.body as FormData) : init.body ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !init.token && token && !path.startsWith("/auth/login")) onSessionEnded?.();
    if (res.status === 403 && data.code === "confirm_needed" && !init.token && !init.quiet && onConfirmNeeded && (await onConfirmNeeded())) {
      return api<T>(path, { ...init, quiet: true });
    }
    throw new ApiError(data.error ?? `Request failed (${res.status})`, data.code);
  }
  return res.json();
}

export const fmtDate = (d: string | null | undefined) => (d ? new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString() : "—");
export const fmtTime = (d: string) => new Date(d).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
