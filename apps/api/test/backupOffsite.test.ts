/**
 * Backups' second copy and checks (Settings → Backups): each backup is listed by pg_restore before it's locked, copied
 * to the second cloud with its fingerprint (daily, plus weekly on Sundays, monthly on the 1st and yearly on January 1),
 * and a copy that comes back different is a problem the office is told about. A test restore puts the dump into a
 * scratch database and counts its rows. Uploaded files and the deployed code are copied too. No good backup for a day
 * tells the office once. The owner can back up now; admins see how it went.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, desc, eq, sql } from "drizzle-orm";
import { backupTiers } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { backupRuns, notifications } from "../src/db/schema";
import { generateBackupKeys, runBackup } from "../src/lib/backup";
import { backupRunning, backupStatus, copyCodeOffsite, copyFilesOffsite, countsMatch, explainCopyError, muchSmaller, setBackupAlertCompanies, watchBackups, withDatabase } from "../src/lib/backupChecks";
import { flushNotifications, setPushTransport } from "../src/lib/notify";
import { describeOffsiteKey, firstCopyTarget, md5Of, offsiteSettings, offsiteTarget, setFirstCopyTarget, setOffsiteTarget, tagMatches, type CopyTarget } from "../src/lib/offsite";

let app: FastifyInstance;
let dir: string;
const suffix = Date.now();
const email = (n: string) => `${n}-${suffix}@backups.test`;
const T: Record<string, string> = {};
let companyId = "";
/** pg_dump newer than the database server (a CI runner's tools): its dump can't be restored into that server. */
let olderServer = false;
let ownerId = "";
const keys = generateBackupKeys();

/** A pretend second cloud: keeps what it's sent, and answers with the file's MD5 (or a wrong one when told to). */
type FakeCloud = CopyTarget & { files: Map<string, Buffer>; wrongTag: boolean };
function fakeCloud(): FakeCloud {
  const files = new Map<string, Buffer>();
  const cloud: FakeCloud = {
    label: "Backblaze B2",
    files,
    wrongTag: false,
    async put(key: string, body: Buffer | { path: string; size: number }, md5: Buffer) {
      const data = Buffer.isBuffer(body) ? body : await readFile(body.path);
      expect(md5Of(data).equals(md5)).toBe(true);
      files.set(key, data);
      return { etag: cloud.wrongTag ? "0".repeat(32) : md5.toString("hex") };
    },
  };
  return cloud;
}

async function call(method: string, url: string, who: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${T[who]}` } });
  let body: any = null;
  try { body = res.json(); } catch { body = null; }
  return { status: res.statusCode, body };
}
const lastRunOf = async (kind: string) => (await db.select().from(backupRuns).where(eq(backupRuns.kind, kind)).orderBy(desc(backupRuns.startedAt)).limit(1))[0];
const alertsFor = async (employeeId: string) => db.select().from(notifications).where(and(eq(notifications.employeeId, employeeId), eq(notifications.category, "system")));

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  dir = await mkdtemp(join(tmpdir(), "crewdesk-offsite-"));
  process.env.BACKUP_DIR = dir;
  process.env.BACKUP_PUBLIC_KEY = keys.publicKey;
  process.env.RESTORE_TEST_DATABASE = `crewdesk_rt_${suffix}`;
  delete process.env.S3_BUCKET;
  app = await buildApp({ logger: false });
  const s = (await app.inject({ method: "POST", url: "/auth/signup", payload: { companyName: "Backup Co", firstName: "Pat", lastName: "Owner", email: email("owner"), password: "password123" } })).json();
  T.owner = s.token;
  await call("PUT", "/auth/policy", "owner", { twoFactorRequiredFor: "none" });
  const me = (await call("GET", "/auth/me", "owner")).body;
  companyId = me.user.companyId;
  ownerId = me.user.id;
  for (const [who, role] of [["admin", "admin"], ["tech", "employee"]] as const) {
    await call("POST", "/employees", "owner", { firstName: who, lastName: "Person", email: email(who), password: "password123", role });
    T[who] = (await app.inject({ method: "POST", url: "/auth/login", payload: { email: email(who), password: "password123" } })).json().token;
  }
  const client = Number(/(\d+)\./.exec(execFileSync(process.env.PG_DUMP_PATH ?? "pg_dump", ["--version"]).toString())?.[1] ?? 0);
  const server = Math.floor(Number(((await db.execute(sql`show server_version_num`)).rows[0] as { server_version_num: string }).server_version_num) / 10000);
  olderServer = client > server;
  // Alerts here go to this company only (other test files' companies aren't disturbed).
  setBackupAlertCompanies(async () => [companyId]);
});

afterAll(async () => {
  setOffsiteTarget(undefined);
  for (const k of ["BACKUP_DIR", "BACKUP_PUBLIC_KEY", "RESTORE_TEST_DATABASE"]) delete process.env[k];
  await rm(dir, { recursive: true, force: true });
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("the second cloud", () => {
  it("is set up from the five OFFSITE_S3 settings, as pasted", () => {
    expect(offsiteSettings({})).toBeNull();
    const s = offsiteSettings({
      OFFSITE_S3_ENDPOINT: " s3.us-east-005.backblazeb2.com/ ", OFFSITE_S3_BUCKET: " prospray-crewdesk-backups ",
      OFFSITE_S3_ACCESS_KEY_ID: "key-id\n", OFFSITE_S3_SECRET_ACCESS_KEY: " secret ",
    });
    expect(s).toMatchObject({ endpoint: "https://s3.us-east-005.backblazeb2.com", region: "us-east-005", bucket: "prospray-crewdesk-backups", accessKeyId: "key-id", label: "Backblaze B2" });
    expect(offsiteSettings({ OFFSITE_S3_ENDPOINT: "https://s3.us-east-005.backblazeb2.com", OFFSITE_S3_BUCKET: "b" })).toBeNull();
  });

  it("says what the key looks like, without showing it, when it isn't a Backblaze keyID and applicationKey", () => {
    const keyId = "005" + "0a1b2c3d4e5f" + "0000000001"; // 25, like a keyID
    const appKey = "K005" + "AbCdEfGhIj".repeat(2) + "1234567"; // 31, like an applicationKey
    const shape = (id: string, secret = appKey) => describeOffsiteKey(offsiteSettings({
      OFFSITE_S3_ENDPOINT: "s3.us-east-005.backblazeb2.com", OFFSITE_S3_BUCKET: "b", OFFSITE_S3_ACCESS_KEY_ID: id, OFFSITE_S3_SECRET_ACCESS_KEY: secret,
    }));
    expect(shape(keyId)).toEqual({ ok: true, text: "Key ID is 25 characters, as a Backblaze keyID should be." });
    // Quotes and invisible characters a paste brings along are taken off.
    expect(shape(`"${keyId}"`)?.ok).toBe(true);
    expect(shape(`\u200B${keyId}`)?.ok).toBe(true);
    expect(offsiteSettings({ OFFSITE_S3_ENDPOINT: "s3.us-east-005.backblazeb2.com", OFFSITE_S3_BUCKET: "b", OFFSITE_S3_ACCESS_KEY_ID: ` '${keyId}' `, OFFSITE_S3_SECRET_ACCESS_KEY: appKey })?.accessKeyId).toBe(keyId);
    expect(shape("a1b2c3d4e5f6")).toMatchObject({ ok: false, text: expect.stringMatching(/12 characters: that's the master application key's ID/) });
    expect(shape("crewdesk-server")).toMatchObject({ ok: false, text: expect.stringMatching(/isn't a keyID.*key's name/) });
    expect(shape(appKey, keyId)).toMatchObject({ ok: false, text: expect.stringMatching(/looks like the applicationKey/) });
    expect(shape(keyId, keyId)).toMatchObject({ ok: false, text: expect.stringMatching(/are the same/) });
    expect(shape(keyId, "0051a2b3c4d5e6f0000000009")).toMatchObject({ ok: false, text: expect.stringMatching(/SECRET_ACCESS_KEY looks like a keyID/) });
    expect(shape("005 0a1b2c3d4e0a1b2c3d4e0001")).toMatchObject({ ok: false, text: expect.stringMatching(/spaces/) });
    expect(shape(keyId + "00")).toMatchObject({ ok: false, text: expect.stringMatching(/27 characters; a Backblaze keyID is 25/) });
    // Neither key ever appears in what's said.
    for (const id of ["a1b2c3d4e5f6", "crewdesk-server", appKey, keyId]) expect(JSON.stringify(shape(id, appKey))).not.toContain(appKey.slice(4));
    expect(describeOffsiteKey(null)).toBeNull();
  });

  it("keeps a copy daily, weekly on Sundays, monthly on the 1st and yearly on January 1", () => {
    expect(backupTiers(new Date("2026-12-17T08:05:00Z"))).toEqual(["daily"]);
    expect(backupTiers(new Date("2026-12-20T08:05:00Z"))).toEqual(["daily", "weekly"]);
    expect(backupTiers(new Date("2026-12-01T08:05:00Z"))).toEqual(["daily", "monthly"]);
    expect(backupTiers(new Date("2027-01-01T08:05:00Z"))).toEqual(["daily", "monthly", "yearly"]);
    expect(tagMatches("ab".repeat(16), Buffer.from("ab".repeat(16), "hex"))).toBe("match");
    expect(tagMatches("cd".repeat(16), Buffer.from("ab".repeat(16), "hex"))).toBe("mismatch");
    expect(tagMatches("abc-2", Buffer.from("ab".repeat(16), "hex"))).toBe("unknown");
  });

  it("a backup is listed before it's locked, kept, and copied to the second cloud with its fingerprint", async () => {
    const cloud = fakeCloud();
    setOffsiteTarget(cloud);
    const sunday = new Date("2026-12-20T08:05:00Z");
    const r = await runBackup({ now: sunday });
    expect(r.problems).toEqual([]);
    const local = await readFile(r.location);
    expect(local.subarray(0, 7).toString()).toBe("CDBAK2\n");
    expect([...cloud.files.keys()].sort()).toEqual([`backups/daily/${r.name}`, `backups/weekly/${r.name}`]);
    expect(cloud.files.get(`backups/daily/${r.name}`)!.equals(local)).toBe(true);
    // The plain dump never stays on disk.
    await expect(readFile(join(dir, r.name.replace(/\.enc$/, "")))).rejects.toThrow();
    const run = await lastRunOf("backup");
    expect(run).toMatchObject({ ok: true, name: r.name, trigger: "nightly" });
    expect(run.notes.join(" ")).toMatch(/pg_restore lists \d+ tables/);
    expect(run.notes.join(" ")).toMatch(/Backblaze B2: copied and fingerprint matched/);
    expect(run.notes.join(" ")).toMatch(/keeps it in: daily, weekly/);
  }, 60_000);

  it("a copy that comes back different is a problem, and the owner and admins are told", async () => {
    const cloud = fakeCloud();
    cloud.wrongTag = true;
    setOffsiteTarget(cloud);
    const r = await runBackup({ now: new Date("2026-12-17T08:05:00Z") });
    expect(r.problems.join(" ")).toMatch(/Backblaze B2 \(daily\): .*isn't the file sent/);
    const run = await lastRunOf("backup");
    expect(run.ok).toBe(false);
    await flushNotifications();
    const told = await alertsFor(ownerId);
    expect(told.some((n) => /something needs a look/.test(n.title) && /isn't the file sent/.test(n.body))).toBe(true);
    expect(told[0].link).toEqual({ screen: "backups" });
  }, 60_000);

  it("much smaller than the last good backup is worth a look", () => {
    expect(muchSmaller(4_000_000, 10_000_000)).toMatch(/less than half the last one/);
    expect(muchSmaller(6_000_000, 10_000_000)).toBeNull();
    expect(muchSmaller(10, 50_000)).toBeNull();
  });
});

describe("test restores", () => {
  it("restores the dump into a scratch database, counts its rows, and deletes it again", async () => {
    setOffsiteTarget(null);
    await runBackup({ now: new Date("2026-12-17T08:10:00Z"), restoreTest: true });
    const t = await lastRunOf("restore_test");
    if (olderServer) {
      // Production runs the same PostgreSQL on both sides; here the failure is recorded, said plainly, and told.
      expect(t.ok).toBe(false);
      expect(t.error).toMatch(/pg_restore failed/);
    } else {
      expect(t.ok, JSON.stringify(t)).toBe(true);
      expect(t.notes.join(" ")).toMatch(/Row counts match the live database/);
    }
    const left = await db.execute(sql`select 1 from pg_database where datname = ${process.env.RESTORE_TEST_DATABASE!}`);
    expect(left.rows.length).toBe(0);
  }, 120_000);

  it("counts that don't match say which table", () => {
    expect(countsMatch({ customers: 1000, visits: 50 }, { customers: 998, visits: 50 })).toEqual([]);
    expect(countsMatch({ customers: 1000, visits: 50 }, { customers: 700, visits: 50 })).toEqual(["customers: 700 restored, 1,000 live"]);
    expect(countsMatch({ invoices: 3 }, {})).toEqual(["invoices: missing from the restore"]);
    expect(withDatabase("postgres://u:p@db.example:25060/crewdesk?sslmode=require", "scratch")).toBe("postgres://u:p@db.example:25060/scratch?sslmode=require");
  });
});

describe("uploaded files and the code", () => {
  it("copies new and changed files to files/, once", async () => {
    const cloud = fakeCloud();
    const store = new Map([[`co-${suffix}/a.bin`, Buffer.from("aaa")], [`co-${suffix}/b.bin`, Buffer.from("bbbb")]]);
    const tags = new Map([[`co-${suffix}/a.bin`, "t1"], [`co-${suffix}/b.bin`, "t1"]]);
    const source = {
      list: async () => [...store.keys()].map((key) => ({ key, size: store.get(key)!.length, tag: tags.get(key)! })),
      get: async (key: string) => store.get(key)!,
    };
    expect(await copyFilesOffsite("nightly", source, cloud)).toMatchObject({ copied: 2, failed: 0, waiting: 0 });
    expect(cloud.files.get(`files/co-${suffix}/b.bin`)?.toString()).toBe("bbbb");
    expect(await copyFilesOffsite("nightly", source, cloud)).toMatchObject({ copied: 0 });
    store.set(`co-${suffix}/a.bin`, Buffer.from("changed"));
    tags.set(`co-${suffix}/a.bin`, "t2");
    expect(await copyFilesOffsite("nightly", source, cloud)).toMatchObject({ copied: 1 });
    expect(cloud.files.get(`files/co-${suffix}/a.bin`)?.toString()).toBe("changed");
    expect((await lastRunOf("files")).notes[0]).toMatch(/Copied 1 new or changed file/);
    // Not set up: nothing to do.
    expect(await copyFilesOffsite("nightly", source, null)).toBeNull();
  });

  it("the second cloud's key is write-only, so its copies are checked by fingerprint, never read back", () => {
    const keys = ["OFFSITE_S3_ENDPOINT", "OFFSITE_S3_BUCKET", "OFFSITE_S3_ACCESS_KEY_ID", "OFFSITE_S3_SECRET_ACCESS_KEY", "S3_BUCKET", "S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    try {
      Object.assign(process.env, {
        OFFSITE_S3_ENDPOINT: "s3.us-east-005.backblazeb2.com", OFFSITE_S3_BUCKET: "b", OFFSITE_S3_ACCESS_KEY_ID: "0050a1b2c3d4e5f0000000001", OFFSITE_S3_SECRET_ACCESS_KEY: "K005xxxxxxxxxxxxxxxxxxxxxxxxxxx",
        S3_BUCKET: "files", S3_ENDPOINT: "https://example.r2.cloudflarestorage.com", S3_ACCESS_KEY_ID: "a", S3_SECRET_ACCESS_KEY: "b",
      });
      setOffsiteTarget(undefined);
      setFirstCopyTarget(undefined);
      const second = offsiteTarget();
      expect(second?.label).toBe("Backblaze B2");
      expect(second?.head).toBeUndefined();
      expect(typeof firstCopyTarget()?.head).toBe("function");
    } finally {
      for (const k of keys) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
      setOffsiteTarget(undefined);
      setFirstCopyTarget(undefined);
    }
  });

  it("an answer with no reason given says its HTTP status", () => {
    const bare = (status: number) => Object.assign(new Error("UnknownError"), { name: String(status), $metadata: { httpStatusCode: status } });
    expect(explainCopyError(bare(403))).toBe("Refused with no reason given (HTTP 403) (check the key is for this bucket and allowed to write to it)");
    expect(explainCopyError(bare(500))).toBe("Failed with no reason given (HTTP 500)");
    expect(explainCopyError(bare(403), "S3")).toMatch(/^Refused with no reason given \(HTTP 403\)/);
  });

  it("a key the cloud refuses says which setting to check, and nothing is called copied", async () => {
    expect(explainCopyError(Object.assign(new Error("Malformed Access Key Id"), { name: "InvalidAccessKeyId" }))).toMatch(/OFFSITE_S3_ACCESS_KEY_ID is the key's keyID/);
    expect(explainCopyError(new Error("The request signature we calculated does not match"))).toBe("The request signature we calculated does not match");
    expect(explainCopyError(Object.assign(new Error("Signature mismatch"), { name: "SignatureDoesNotMatch" }))).toMatch(/OFFSITE_S3_SECRET_ACCESS_KEY/);
    expect(explainCopyError(Object.assign(new Error("Bucket missing"), { name: "NoSuchBucket" }))).toMatch(/OFFSITE_S3_BUCKET/);
    const refusing: CopyTarget = { label: "Backblaze B2", put: async () => { throw Object.assign(new Error("Malformed Access Key Id"), { name: "InvalidAccessKeyId" }); } };
    const source = { list: async () => [{ key: `co-${suffix}/x.bin`, size: 1, tag: "t" }], get: async () => Buffer.from("x") };
    expect(await copyFilesOffsite("manual", source, refusing)).toMatchObject({ copied: 0, failed: 1 });
    const r = await lastRunOf("files");
    expect(r.ok).toBe(false);
    expect(r.notes.join(" ")).not.toMatch(/Nothing new to copy/);
    expect(r.error).toMatch(/keyID/);
  });

  it("copies the deployed code each time it changes", async () => {
    const cloud = fakeCloud();
    const sha = (n: number) => String(n).repeat(40).slice(0, 40);
    let current = sha(1);
    const urls: string[] = [];
    const fetcher = (async (url: string) => {
      urls.push(url);
      if (url.includes("api.github.com")) return new Response(JSON.stringify({ sha: current }), { status: 200 });
      return new Response(Buffer.from(`code at ${current}`), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await copyCodeOffsite("nightly", fetcher, cloud)).toEqual({ copied: true, sha: sha(1) });
    expect(urls[0]).toMatch(/\/commits\/production$/);
    const [key] = [...cloud.files.keys()];
    expect(key).toMatch(/^code\/crewdesk-\d{4}-\d{2}-\d{2}-1111111\.tar\.gz$/);
    expect(await copyCodeOffsite("nightly", fetcher, cloud)).toEqual({ copied: false, sha: sha(1) });
    current = sha(2);
    expect(await copyCodeOffsite("nightly", fetcher, cloud)).toEqual({ copied: true, sha: sha(2) });
    expect(cloud.files.size).toBe(2);
    const failing = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    expect(await copyCodeOffsite("nightly", failing, cloud)).toBeNull();
    expect((await lastRunOf("code")).error).toMatch(/private repository/);
  });
});

describe("watching and the Backups page", () => {
  it("no good backup for over a day tells the office, once that day", async () => {
    const later = new Date(Date.now() + 5 * 86_400_000);
    expect(await watchBackups(later)).toBe("late");
    expect(await watchBackups(later)).toBe("late");
    await flushNotifications();
    const late = (await alertsFor(ownerId)).filter((n) => /No backup in over a day/.test(n.title));
    expect(late).toHaveLength(1);
    expect(await watchBackups(new Date())).toBe("ok");
  });

  it("the headline goes by the newest backup and test restore, not a failure a good one followed", async () => {
    const at = (min: number) => new Date(Date.now() + min * 60_000);
    const run = (kind: string, ok: boolean, min: number) => ({ kind, trigger: "test-headline", ok, startedAt: at(min), finishedAt: at(min), notes: ok ? [] : ["⚠ Backblaze B2 (daily): UnknownError"] });
    try {
      await db.insert(backupRuns).values([run("backup", false, 1), run("restore_test", true, 1), run("backup", true, 2)]);
      expect((await backupStatus()).state).toBe("ok");
      await db.insert(backupRuns).values(run("backup", false, 3));
      expect((await backupStatus()).state).toBe("problem");
      await db.insert(backupRuns).values([run("backup", true, 4), run("restore_test", false, 4)]);
      expect((await backupStatus()).state).toBe("problem");
      await db.insert(backupRuns).values(run("restore_test", true, 5));
      expect((await backupStatus()).state).toBe("ok");
    } finally {
      // These runs are dated ahead; the next tests read the newest real ones.
      await db.delete(backupRuns).where(eq(backupRuns.trigger, "test-headline"));
    }
  });

  it("admins see how backups went; only the owner can back up now", async () => {
    expect((await call("GET", "/backups", "tech")).status).toBe(403);
    const s = (await call("GET", "/backups", "admin")).body;
    expect(s.setUp).toMatchObject({ encrypted: true, firstCopy: "the server's folder", publicKey: keys.publicKey });
    expect(s.lastBackup.kind).toBe("backup");
    expect(s.lastRestoreTest.ok).toBe(!olderServer);
    expect(s.runs.length).toBeGreaterThan(0);
    expect(s.keepDays.daily).toBe(31);
    expect((await call("POST", "/backups/run", "admin", {})).status).toBe(403);
    setOffsiteTarget(null);
    const started = await call("POST", "/backups/run", "owner", {});
    expect(started.body).toEqual({ started: true });
    expect(backupRunning()).not.toBeNull();
    expect((await call("POST", "/backups/run", "owner", {})).status).toBe(409);
    for (let i = 0; i < 120 && backupRunning(); i++) await new Promise((r) => setTimeout(r, 250));
    expect(backupRunning()).toBeNull();
    expect((await lastRunOf("backup")).trigger).toBe("manual");
  }, 60_000);
});
