/**
 * Processor time: repeating jobs never run two copies at once, the host's cron only steps in when the app's own
 * timer has stalled, and /health shows what used the most (the host's monthly CPU allowance).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { pool } from "../src/db";
import { runScheduledChecks } from "../src/lib/jobs";
import { cpuReport, laps, measure, resetCpuMeter, single } from "../src/lib/cpuMeter";

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({ logger: false });
});
afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("CPU meter", () => {
  it("runs one copy of a repeating job at a time and counts the turns it skipped", async () => {
    resetCpuMeter();
    let release!: () => void;
    let runs = 0;
    const job = single("test job", async () => { runs++; await new Promise<void>((r) => { release = r; }); return "done"; });
    const first = job();
    expect(job.isRunning()).toBe(true);
    expect(await job()).toBeUndefined();
    expect(await job()).toBeUndefined();
    release();
    expect(await first).toBe("done");
    expect(runs).toBe(1);
    // Free again once it finished.
    const again = job();
    release();
    expect(await again).toBe("done");
    expect(runs).toBe(2);
    const report = cpuReport();
    expect(report.skipped["test job"]).toBe(2);
    expect(report.jobs.find((j) => j.name === "test job")?.runs).toBe(2);
  });

  it("times named steps and checkpoints", async () => {
    resetCpuMeter();
    await measure("busy step", () => { let x = 0; for (let i = 0; i < 2e6; i++) x += i; return x; });
    const lap = laps();
    lap("first lap");
    lap("second lap");
    const names = cpuReport().jobs.map((j) => j.name);
    expect(names).toEqual(expect.arrayContaining(["busy step", "first lap", "second lap"]));
    expect(cpuReport().jobs.find((j) => j.name === "busy step")!.runs).toBe(1);
  });

  it("never runs the 5-minute checks twice at once, and the cron only steps in when they haven't run lately", async () => {
    resetCpuMeter();
    const now = new Date();
    const [a, b] = await Promise.all([runScheduledChecks(now), runScheduledChecks(now)]);
    expect(a.skipped).toBeUndefined();
    expect(b).toEqual({ sent: 0, skipped: "running" });
    // Just ran: the host's cron leaves it.
    expect(await runScheduledChecks(now, { ifStalled: true })).toEqual({ sent: 0, skipped: "recent" });
    const report = cpuReport(100);
    expect(report.skipped["5-minute checks"]).toBe(1);
    expect(report.jobs.map((j) => j.name)).toEqual(expect.arrayContaining(["5-minute checks (all)", "checks: late fees", "checks: automations"]));
  });

  it("the cron route skips while the app's own timer is keeping up, and runs when forced", async () => {
    process.env.JOBS_SECRET = "s3cret-for-cpu-tests";
    const headers = { "x-jobs-secret": "s3cret-for-cpu-tests" };
    await runScheduledChecks(new Date());
    const skipped = await app.inject({ method: "POST", url: "/jobs/run", headers });
    expect(skipped.statusCode).toBe(200);
    expect(skipped.json()).toMatchObject({ sent: 0, skipped: "recent" });
    const forced = await app.inject({ method: "POST", url: "/jobs/run?force=1", headers });
    expect(forced.statusCode).toBe(200);
    expect(forced.json().skipped).toBeUndefined();
    delete process.env.JOBS_SECRET;
  });

  it("shows the totals and the busiest requests on /health, with no customer data", async () => {
    resetCpuMeter();
    for (let i = 0; i < 3; i++) await app.inject({ method: "GET", url: "/website/info/none" });
    // A request is counted once it has finished, so the first look at /health shows in the second.
    await app.inject({ method: "GET", url: "/health" });
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.load).toMatchObject({ upSeconds: expect.any(Number), cpuSeconds: expect.any(Number), cpuPerHour: expect.any(Number), memoryMb: expect.any(Number) });
    // Requests are named by their route pattern, never by the address asked for.
    const names: string[] = body.load.requests.map((r: { name: string }) => r.name);
    expect(names.some((n) => n.includes("/none"))).toBe(false);
    expect(names).toContain("GET /health");
  });
});

describe("the live server's runs", () => {
  it("names SiteGround's build folder, and lists runs newest first with how each ended", async () => {
    const { buildFolder, recentRuns } = await import("../src/lib/runLog");
    expect(buildFolder("/home/u/www/x/.nodeapp/1797193435-abc12/app_source")).toBe("1797193435-abc12");
    expect(buildFolder("/home/user/crewdesk")).toBe("local");
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const f = join(mkdtempSync(join(tmpdir(), "runs-")), "runs.json");
    writeFileSync(f, JSON.stringify([
      { at: "2026-12-13T21:57:00.000Z", folder: "a", pid: 1, ended: "2026-12-13T22:01:00.000Z", how: "asked to stop (SIGTERM)" },
      { at: "2026-12-13T22:01:05.000Z", folder: "a", pid: 2 },
    ]));
    process.env.RUNS_FILE = f;
    const runs = recentRuns();
    delete process.env.RUNS_FILE;
    expect(runs.map((r) => r.how)).toEqual(["no record of stopping (killed, or the machine restarted)", "asked to stop (SIGTERM)"]);
    expect(runs[1].upSeconds).toBe(240);
  });
});

describe("keep-alive", () => {
  it("answers the keep-alive's ping with next to no work", async () => {
    const res = await app.inject({ method: "GET", url: "/ping" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("ok");
  });
});
