/**
 * Moving servers (docs/deploy-digitalocean.md): the timers run in one copy only, uploaded files move to a bucket
 * gradually, Crewdesk can be read-only while the last backup is made, backups are made nightly without a host cron,
 * and a managed database's own certificate is checked.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app";
import { eq } from "drizzle-orm";
import { db, pgConfig, pool } from "../src/db";
import { backupRuns } from "../src/db/schema";
import { backupTime, nightlyBackup, nightlyDue } from "../src/lib/backup";
import { leaderState, whenLeader } from "../src/lib/leader";
import { copyUploadsToBucket, LocalStore, MovingStore } from "../src/lib/storage";
import { s3Settings } from "../src/lib/s3";

let app: FastifyInstance;
let dir = "";

beforeAll(async () => {
  app = await buildApp({ logger: false });
  dir = await mkdtemp(join(tmpdir(), "crewdesk-move-"));
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await rm(dir, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (ok()) return true;
  return ok();
};

/** A bucket in memory, answering "no such file" the way S3 and R2 do. */
function fakeBucket() {
  const files = new Map<string, Buffer>();
  const noSuchKey = () => Object.assign(new Error("The specified key does not exist."), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });
  return {
    files,
    async put(key: string, data: Buffer) { files.set(key, data); },
    async get(key: string) { const f = files.get(key); if (!f) throw noSuchKey(); return f; },
    async remove(key: string) { files.delete(key); },
    async has(key: string) { return files.has(key); },
  };
}

describe("moving servers", () => {
  it("runs the timers in one copy only; the waiting copy takes over when the first stops", async () => {
    let first = 0, second = 0;
    const stopFirst = whenLeader(() => { first++; }, { retryMs: 100, onLost: () => {} });
    expect(await until(() => first === 1)).toBe(true);
    expect(leaderState()).toBe("running");
    const stopSecond = whenLeader(() => { second++; }, { retryMs: 100, onLost: () => {} });
    await wait(500);
    expect(second).toBe(0);
    await stopFirst();
    expect(await until(() => second === 1)).toBe(true);
    expect(first).toBe(1);
    await stopSecond();
  });

  it("moves uploaded files to the bucket: new ones go there, old ones are read from the folder and copied up", async () => {
    const folder = join(dir, "uploads");
    await mkdir(join(folder, "docs", "co1"), { recursive: true });
    await writeFile(join(folder, "docs", "co1", "a.bin"), "old file a");
    await writeFile(join(folder, "docs", "co1", "b.bin"), "old file b");
    await writeFile(join(folder, "logo.bin"), "old logo");
    const bucket = fakeBucket();
    const store = new MovingStore(bucket, new LocalStore(folder));
    await store.put("docs/co1/new.bin", Buffer.from("new file"));
    expect(bucket.files.get("docs/co1/new.bin")?.toString()).toBe("new file");
    // Read from the folder, and copied up on the way.
    expect((await store.get("docs/co1/a.bin")).toString()).toBe("old file a");
    expect(bucket.files.has("docs/co1/a.bin")).toBe(true);
    await expect(store.get("docs/co1/none.bin")).rejects.toThrow();
    // The rest copied in the background; copying again finds them all there.
    const p = copyUploadsToBucket(store);
    expect(await until(() => !p.running)).toBe(true);
    expect(p).toMatchObject({ total: 3, copied: 2, already: 1, failed: 0, error: null });
    expect(bucket.files.get("logo.bin")?.toString()).toBe("old logo");
    // Once finished, asking again shows that result instead of starting over, so the person waiting sees it's done.
    expect(copyUploadsToBucket(store)).toMatchObject({ running: false, total: 3, copied: 2, already: 1, failed: 0 });
    expect(copyUploadsToBucket(store)).toBe(p);
    // "again" copies once more: everything is there already.
    const again = copyUploadsToBucket(store, { again: true });
    expect(again).not.toBe(p);
    expect(await until(() => !again.running)).toBe(true);
    expect(again).toMatchObject({ total: 3, copied: 0, already: 3 });
    // A file deleted in Crewdesk goes from both.
    await store.remove("docs/co1/b.bin");
    expect(bucket.files.has("docs/co1/b.bin")).toBe(false);
    await expect(readFile(join(folder, "docs", "co1", "b.bin"))).rejects.toThrow();
    // Copying needs both places.
    expect(() => copyUploadsToBucket(new LocalStore(folder))).toThrow(/S3_BUCKET/);
  });

  it("takes the bucket settings as pasted: spaces trimmed, the bucket's name off the end of Cloudflare's address", () => {
    const env = {
      S3_BUCKET: " crewdesk-files ",
      S3_ENDPOINT: " https://abc123.r2.cloudflarestorage.com/crewdesk-files/ ",
      S3_ACCESS_KEY_ID: " key-id\n",
      S3_SECRET_ACCESS_KEY: "secret ",
    };
    expect(s3Settings(env)).toEqual({
      region: "auto",
      endpoint: "https://abc123.r2.cloudflarestorage.com",
      credentials: { accessKeyId: "key-id", secretAccessKey: "secret" },
    });
    expect(s3Settings({ ...env, S3_ENDPOINT: "https://abc123.r2.cloudflarestorage.com" }).endpoint).toBe("https://abc123.r2.cloudflarestorage.com");
    expect(s3Settings({ S3_BUCKET: "b", S3_REGION: "us-east-1" })).toMatchObject({ region: "us-east-1", endpoint: undefined });
  });

  it("copy-uploads needs the jobs secret, and says what's missing when the bucket isn't set up", async () => {
    const old = process.env.JOBS_SECRET;
    process.env.JOBS_SECRET = "move-test-secret";
    try {
      expect((await app.inject({ method: "POST", url: "/jobs/copy-uploads" })).statusCode).toBe(404);
      const res = await app.inject({ method: "POST", url: "/jobs/copy-uploads?again=1", headers: { "x-jobs-secret": "move-test-secret" } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error ?? res.body).toMatch(/S3_BUCKET/);
    } finally {
      if (old === undefined) delete process.env.JOBS_SECRET;
      else process.env.JOBS_SECRET = old;
    }
  });

  it("is read-only while moving: looking works, changes get 'back shortly', the backup still runs", async () => {
    process.env.MAINTENANCE = "on";
    try {
      const health = await app.inject({ method: "GET", url: "/health" });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ ok: true, maintenance: true });
      const login = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "nobody@move.test", password: "x" } });
      expect(login.statusCode).toBe(503);
      expect(login.json()).toMatchObject({ code: "maintenance" });
      expect(login.headers["retry-after"]).toBe("600");
      // The jobs secret still decides the backup (a wrong one: not found), not the move.
      const backup = await app.inject({ method: "POST", url: "/jobs/backup", headers: { "x-jobs-secret": "wrong" } });
      expect(backup.statusCode).toBe(404);
    } finally {
      delete process.env.MAINTENANCE;
    }
    const after = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "nobody@move.test", password: "x" } });
    expect(after.statusCode).not.toBe(503);
    const health = (await app.inject({ method: "GET", url: "/health" })).json();
    expect(health.maintenance).toBeUndefined();
    expect(health).toHaveProperty("timers");
    expect(health).toHaveProperty("files");
  });

  it("makes the nightly backup itself: due from its hour until a good one is made, and a daytime one doesn't put it off", async () => {
    const saved = { key: process.env.BACKUP_PUBLIC_KEY, dirSetting: process.env.BACKUP_DIR, hour: process.env.BACKUP_HOUR_UTC, bucket: process.env.S3_BUCKET };
    const at = (iso: string) => new Date(iso);
    const ran = (iso: string, ok: boolean) =>
      db.insert(backupRuns).values({ kind: "backup", trigger: ok ? "manual" : "nightly", startedAt: at(iso), finishedAt: at(iso), ok, notes: [] });
    try {
      delete process.env.S3_BUCKET;
      delete process.env.BACKUP_PUBLIC_KEY;
      delete process.env.BACKUP_HOUR_UTC;
      expect(await nightlyBackup(at("2026-12-15T08:20:00Z"))).toBe("not set up");
      process.env.BACKUP_PUBLIC_KEY = "set";
      process.env.BACKUP_DIR = join(dir, "backups");
      await mkdir(process.env.BACKUP_DIR, { recursive: true });
      await db.delete(backupRuns).where(eq(backupRuns.kind, "backup"));
      // When it last fell due: today at 8 UTC (about 2 AM in Oklahoma), or yesterday's before then.
      expect(nightlyDue(at("2026-12-15T08:20:00Z")).toISOString()).toBe("2026-12-15T08:00:00.000Z");
      expect(nightlyDue(at("2026-12-15T07:59:00Z")).toISOString()).toBe("2026-12-14T08:00:00.000Z");
      // Back up now in the afternoon covers that day...
      await ran("2026-12-14T19:26:00Z", true);
      expect(await nightlyBackup(at("2026-12-14T21:00:00Z"))).toBe("done");
      expect(await nightlyBackup(at("2026-12-15T07:50:00Z"))).toBe("done");
      // ...but not the next night's (it used to: it was under 20 hours old, and the night was skipped). A try that
      // failed at 8:05 is tried again 2 hours later, not every 10 minutes.
      await ran("2026-12-15T08:05:00Z", false);
      expect(await nightlyBackup(at("2026-12-15T08:20:00Z"))).toBe("tried");
      expect(await nightlyBackup(at("2026-12-15T10:00:00Z"))).toBe("tried");
      // A good one made later in the morning (the server asleep at 2 AM, say) covers the day, whatever the hour.
      await ran("2026-12-15T13:10:00Z", true);
      expect(await nightlyBackup(at("2026-12-15T13:20:00Z"))).toBe("done");
      expect(await nightlyBackup(at("2026-12-16T07:50:00Z"))).toBe("done");
      // Another hour, from BACKUP_HOUR_UTC.
      process.env.BACKUP_HOUR_UTC = "14";
      expect(nightlyDue(at("2026-12-15T13:20:00Z")).toISOString()).toBe("2026-12-14T14:00:00.000Z");
      expect(await nightlyBackup(at("2026-12-15T13:20:00Z"))).toBe("done");
    } finally {
      await db.delete(backupRuns).where(eq(backupRuns.kind, "backup"));
      for (const [k, v] of [["BACKUP_PUBLIC_KEY", saved.key], ["BACKUP_DIR", saved.dirSetting], ["BACKUP_HOUR_UTC", saved.hour], ["S3_BUCKET", saved.bucket]] as const) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
    expect(backupTime("crewdesk-2026-12-14T08-15-03.dump.enc")?.toISOString()).toBe("2026-12-14T08:15:03.000Z");
    expect(backupTime("something-else.enc")).toBeNull();
  });

  it("checks a managed database's own certificate when it's given", () => {
    const url = "postgres://doadmin:pw@db-x.ondigitalocean.com:25060/crewdesk?sslmode=require";
    const saved = process.env.DATABASE_CA_CERT;
    try {
      delete process.env.DATABASE_CA_CERT;
      expect(pgConfig(url)).toEqual({ connectionString: url });
      process.env.DATABASE_CA_CERT = "-----BEGIN CERTIFICATE-----\\nMIIabc\\n-----END CERTIFICATE-----";
      const c = pgConfig(url);
      expect(c.connectionString).toBe("postgres://doadmin:pw@db-x.ondigitalocean.com:25060/crewdesk");
      expect(c.ssl).toEqual({ ca: "-----BEGIN CERTIFICATE-----\nMIIabc\n-----END CERTIFICATE-----", rejectUnauthorized: true });
    } finally {
      if (saved === undefined) delete process.env.DATABASE_CA_CERT; else process.env.DATABASE_CA_CERT = saved;
    }
  });
});
