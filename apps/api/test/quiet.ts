/**
 * Quiet hours (8 PM to 8 AM unless a company sets its own) put half a day from the clock, so tests that send
 * customers a notice pass whatever hour they run at. Kept clear of the daily send (3:00 PM) and the sweep
 * (7:30 PM), which a company's settings won't let fall inside quiet hours.
 *
 *   await call("PUT", "/previsit/settings", "owner", { quiet: quietFarFromNow() });
 */
export function quietFarFromNow(timeZone = "America/Chicago") {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()).split(":").map(Number);
  const clear = (start: number) => start + 10 < 1440 && ![15 * 60, 19 * 60 + 30].some((t) => t >= start && t <= start + 10);
  let start = (h * 60 + m + 12 * 60) % 1440;
  while (!clear(start)) start = (start + 30) % 1440;
  const hhmm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
  return { start: hhmm(start), end: hhmm(start + 10) };
}
