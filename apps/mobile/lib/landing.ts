import { router } from "expo-router";
import { clockNow, refreshClock } from "./clock";

/**
 * Where the app opens after signing in (or starting with a saved sign-in): the Time Clock when you're clocked out (or
 * out to lunch), Today when you're on the clock. Asked once per sign-in, not each time a tab is opened; switching into
 * or out of the test company isn't a sign-in.
 */
let pending = false;
export const landAfterSignIn = () => { pending = true; };

export async function land() {
  if (!pending) return;
  pending = false;
  await refreshClock();
  const kind = clockNow()?.state.kind;
  if (kind === "out" || kind === "lunch") router.navigate("/clock" as never);
}
