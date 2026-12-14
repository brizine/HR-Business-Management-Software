import { store as SecureStore } from "@/lib/store";

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:4000";
/** The website, for links like "forgot password" (the API lives at <site>/api in production). */
export const WEB_URL = API_URL.replace(/\/api\/?$/, "");
const TOKEN_KEY = "crewdesk.token";
let token: string | null = null;

/** Headers for loading protected files directly, e.g. an <Image> of an employee photo. */
export const authHeaders = (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});

let tokenLoaded: Promise<string | null> | null = null;
/** Reads the saved session once; every request waits for it, so a screen opened straight from a link or notification isn't "not signed in". */
export function loadToken() {
  tokenLoaded ??= SecureStore.getItemAsync(TOKEN_KEY).then((t) => (token = t), () => (token = null));
  return tokenLoaded;
}

export async function saveToken(t: string | null) {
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

/**
 * `token` overrides the stored session (for the short-lived two-factor sign-in tokens); `tablet` sends a truck tablet's
 * token instead of any session (the tablet's "who's using it" screen).
 */
export async function api<T = any>(path: string, init: { method?: string; body?: unknown; token?: string; tablet?: string } = {}): Promise<T> {
  if (!init.token && !init.tablet) await loadToken();
  const auth = init.tablet ? null : init.token ?? token;
  const isForm = init.body instanceof FormData;
  const res = await fetch(API_URL + path, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: {
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...(init.tablet ? { "x-tablet-token": init.tablet } : {}),
      ...(init.body && !isForm ? { "Content-Type": "application/json" } : {}),
    },
    body: isForm ? (init.body as FormData) : init.body ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !init.token && !init.tablet && token && !path.startsWith("/auth/login")) onSessionEnded?.();
    throw new ApiError(data.error ?? `Request failed (${res.status})`, data.code);
  }
  return res.json();
}

export const fmtDate = (d: string | null | undefined) => (d ? new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString() : "—");
export const fmtTime = (d: string) => new Date(d).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
