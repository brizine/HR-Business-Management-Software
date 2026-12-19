import { z } from "zod";

/**
 * Truck tablets. There's nothing to set up: the crew leader signs in on the truck's tablet the usual way (email,
 * password and, where their role needs it, the two-factor code), clocks in, and from then until they clock out the app
 * locks itself when left alone and opens again with their short PIN. A session reopened with a PIN (`via: "pin"`)
 * reaches everyday field work only; everything else (personal and pay details, documents, time-off requests, changing
 * the PIN, and anything an owner or admin does beyond field work) asks them to confirm with their two-factor code or
 * password first.
 */

/** 4 to 6 digits, and not one anyone would guess first (all one digit, or counting up or down). */
export const pinSchema = z.string().regex(/^\d{4,6}$/, "Use 4 to 6 digits").refine((p) => {
  const d = [...p].map(Number);
  const same = d.every((x) => x === d[0]);
  const up = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  const down = d.every((x, i) => i === 0 || x === d[i - 1] - 1);
  return !same && !up && !down;
}, "Pick a PIN that's harder to guess (not 1111 or 1234)");

/** Reopening with a PIN lasts a working day at most; clocking out ends it sooner. */
export const PIN_SESSION = "16h";
/** After confirming it's you, the fuller session lasts this long (the app keeps it in memory only). */
export const CONFIRMED_SESSION = "15m";
export const CONFIRMED_MINUTES = 15;

/** Everyday field work: any method. Paths are without the /api prefix; a path matches itself and anything under it. */
const FIELD = [
  "/auth/me", "/auth/logout", "/auth/logout-all",
  "/app-lock/status", "/app-lock/unlock", "/app-lock/confirm", "/app-lock/email-code",
  "/time/status", "/time/clock-in", "/time/clock-out", "/time/break", "/time/locations", "/time/pay-period",
  "/visits", "/work-orders", "/todos", "/shifts", "/holidays", "/availability", "/notifications",
  "/assets", "/inspections", "/fuel", "/spray-mixes", "/tank-calculator", "/product-labels", "/property-photos",
  "/lawn-picture", "/texting", "/training", "/wiki", "/custom-fields", "/employees/menus", "/field-notes",
  "/visit-forms", "/chemical-records", "/field", "/property-photos",
];
/**
 * Looked at, not changed: the weather in the top bar, your hours on the Time Clock, the schedule's time off and balances, the Tasks list's pay periods and
 * onboarding steps. (Changing or approving timesheets asks first.)
 */
const FIELD_READS = ["/company/forecast", "/time/entries", "/time/who-is-in", "/pay-periods", "/onboarding/tasks", "/onboarding/assigned", "/pto/calendar", "/pto/requests", "/pto/balances"];

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

/** Whether a session reopened with a PIN may make this request without confirming first. */
export function pinCanReach(method: string, url: string) {
  const [rawPath, query = ""] = url.split("?");
  const path = rawPath.replace(/^\/api(?=\/)/, "").replace(/\/+$/, "") || "/";
  if (FIELD.some((b) => under(path, b))) return true;
  const read = method === "GET" || method === "HEAD";
  if (read && FIELD_READS.some((b) => under(path, b))) return true;
  // Your own documents' names (Tasks counts the ones waiting for your signature); opening or signing one asks first.
  if (read && path === "/documents" && new URLSearchParams(query).get("mine") === "true") return true;
  return false;
}
