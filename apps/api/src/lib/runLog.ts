/**
 * Each time the live server starts and stops, kept in a small file in the home folder (~/crewdesk-runs.json, or
 * RUNS_FILE), so /api/health can show how often it restarts, from which build folder, and how each run ended.
 * A host that restarts or rebuilds the app often spends processor time on each start (SiteGround counts it).
 *
 * Only what kind of ending it was is kept (no error messages: those are in the startup log).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { folderPath } from "./paths";

type Run = { at: string; folder: string; pid: number; ended?: string; how?: string };
const KEEP = 40;
const file = () => folderPath(process.env.RUNS_FILE || "~/crewdesk-runs.json");
const startedAt = Date.now();
let why: string | null = null;

function read(): Run[] {
  try { const f = file(); return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as Run[]).filter((r) => r && typeof r.at === "string") : []; } catch { return []; }
}
function write(runs: Run[]) {
  try { writeFileSync(file(), JSON.stringify(runs.slice(-KEEP))); } catch { /* not writable: nothing to show */ }
}

/** The build folder the code runs from: SiteGround's .nodeapp/<build id>/app_source, else "local". */
export function buildFolder(appRoot: string) {
  return basename(dirname(appRoot)) && basename(appRoot) === "app_source" ? basename(dirname(appRoot)) : "local";
}

/** At start: a new run, and how this process ends is written into it when it does. */
export function recordStart(appRoot: string) {
  write([...read(), { at: new Date().toISOString(), folder: buildFolder(appRoot), pid: process.pid }]);
  process.on("SIGTERM", () => { why ??= "asked to stop (SIGTERM)"; });
  process.on("SIGINT", () => { why ??= "asked to stop (SIGINT)"; });
  process.on("exit", (code) => {
    const runs = read();
    const mine = [...runs].reverse().find((r) => r.pid === process.pid && !r.ended);
    if (!mine) return;
    mine.ended = new Date().toISOString();
    mine.how = why ?? (code === 0 ? "stopped" : `stopped with exit code ${code}`);
    write(runs);
  });
}
/** Before exiting on a crash: what kind of ending it was. */
export function recordCrash(kind: string) { why = `crashed (${kind})`; }

/** The latest runs, newest first: when each started, its build folder, how long it ran and how it ended. */
export function recentRuns(n = 12) {
  return read().slice(-n).reverse().map((r) => {
    const end = r.ended ? Date.parse(r.ended) : r.pid === process.pid ? Date.now() : null;
    return {
      at: r.at, folder: r.folder,
      upSeconds: end ? Math.round((end - Date.parse(r.at)) / 1000) : null,
      how: r.ended ? r.how ?? "stopped" : r.pid === process.pid && Math.abs(Date.parse(r.at) - startedAt) < 60_000 ? "running now" : "no record of stopping (killed, or the machine restarted)",
    };
  });
}
