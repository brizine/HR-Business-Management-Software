import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { BACKUP_LATE_HOURS, OFFSITE_KEEP_DAYS, RESTORE_TEST_EVERY_DAYS, type BackupRunKind, type BackupRunView, type BackupStatus } from "@crewdesk/shared";
import { DATABASE_URL, db, pgConfig } from "../db";
import { backupRuns, companies, notificationLog, offsiteFiles } from "../db/schema";
import { notify, staffWithRole } from "./notify";
import { describeOffsiteKey, firstCopyTarget, md5Of, md5OfFile, offsiteSettings, offsiteTarget, tagMatches, type CopyTarget } from "./offsite";
import { folderPath } from "./paths";
import { s3Settings } from "./s3";
import { blobStore } from "./storage";

/**
 * The checks around the nightly backup, and the copies that go with it (Settings → Backups):
 *  - each backup's dump is listed by pg_restore before it's locked, so a broken dump is caught the night it's made;
 *  - each copy is read back (the files bucket) or answered with the file's MD5 (the second cloud);
 *  - once every 4 weeks, that night's dump is restored into a scratch database and its rows counted against the live
 *    ones, then the scratch database is deleted;
 *  - uploaded files and the code (as it's deployed) are copied to the second cloud;
 *  - a late, failed, much smaller or unchecked backup tells the people picked for "Backup problems".
 */

// ── Runs ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type Trigger = "nightly" | "manual";

export async function startRun(kind: BackupRunKind, trigger: Trigger, name: string | null = null) {
  const [r] = await db.insert(backupRuns).values({ kind, trigger, name }).returning({ id: backupRuns.id });
  return r.id;
}
export async function finishRun(id: string, r: { ok: boolean; bytes?: number | null; name?: string | null; notes?: string[]; facts?: Record<string, unknown>; error?: string | null }) {
  await db.update(backupRuns).set({
    ok: r.ok, finishedAt: new Date(), ...(r.bytes !== undefined ? { bytes: r.bytes } : {}), ...(r.name !== undefined ? { name: r.name } : {}),
    notes: r.notes ?? [], facts: r.facts ?? {}, error: r.error ?? null,
  }).where(eq(backupRuns.id, id));
}
const lastRun = async (kind: BackupRunKind, okOnly = false) =>
  (await db.select().from(backupRuns).where(and(eq(backupRuns.kind, kind), okOnly ? eq(backupRuns.ok, true) : undefined)).orderBy(desc(backupRuns.startedAt)).limit(1))[0] ?? null;

/** When the last backup was started (any result). */
export const lastBackupAttempt = async () => (await lastRun("backup"))?.startedAt ?? null;

const view = (r: typeof backupRuns.$inferSelect): BackupRunView => ({
  id: r.id, kind: r.kind as BackupRunKind, trigger: r.trigger === "manual" ? "manual" : "nightly",
  startedAt: r.startedAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null, ok: r.ok, bytes: r.bytes, name: r.name, notes: r.notes, error: r.error,
});

/**
 * A store's error, with which setting to check when it's about the key or the bucket (as Backblaze and Cloudflare
 * word them). `settings` is the group the store's settings start with: OFFSITE_S3 for the second cloud, S3 for R2.
 * For the second cloud's key, it also says what the key Crewdesk has looks like (never the key itself).
 */
export function explainCopyError(err: unknown, settings: "OFFSITE_S3" | "S3" = "OFFSITE_S3") {
  let msg = err instanceof Error ? err.message : String(err);
  // An answer with no body (a refused HEAD, say) reaches us as "UnknownError": say its HTTP status instead.
  const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
  if ((msg === "UnknownError" || !msg) && status) msg = `${status === 403 ? "Refused" : status === 404 ? "Not found" : "Failed"} with no reason given (HTTP ${status})`;
  const name = (err as { name?: string; Code?: string })?.name ?? (err as { Code?: string })?.Code ?? "";
  const both = `${name} ${msg}${status === 403 ? " Forbidden" : ""}`;
  const b2 = settings === "OFFSITE_S3";
  const keyError = /Malformed Access Key|InvalidAccessKeyId|InvalidKeyId/i.test(both);
  const hint = keyError ? `check ${settings}_ACCESS_KEY_ID is ${b2 ? "the key's keyID (not its name or applicationKey)" : "the token's Access Key ID"}`
    : /SignatureDoesNotMatch|InvalidSignature/i.test(both) ? `check ${settings}_SECRET_ACCESS_KEY is ${b2 ? "the key's applicationKey" : "the token's Secret Access Key"}`
    : /NoSuchBucket/i.test(both) ? `check ${settings}_BUCKET is the bucket's exact name`
    : /AccessDenied|Forbidden|unauthorized/i.test(both) ? "check the key is for this bucket and allowed to write to it"
    : null;
  const shape = b2 && hint ? describeOffsiteKey() : null;
  return hint ? `${msg} (${hint}${shape && !shape.ok ? `. ${shape.text}` : ""})` : msg;
}

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

// ── Alerts ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Tells each company's people about a backup problem (the "Backup problems" notification: the owner and admins in
 * Customers & billing, or the people picked for it), once per `key`. Not test companies.
 */
export async function backupAlert(key: string, title: string, body: string) {
  for (const companyId of await alertCompanies()) {
    const [logged] = await db.insert(notificationLog).values({ key: `backup:${key}:${companyId}`, companyId }).onConflictDoNothing().returning();
    if (!logged) continue;
    notify(companyId, await staffWithRole(companyId, "admin", "customers"), { kind: "system.backups", title, body, link: { screen: "backups" } });
  }
}
const day = (d: Date) => d.toISOString().slice(0, 10);

// ── The dump: listed, counted, test-restored ──────────────────────────────────────────────────────────────────

function run(cmd: string, args: string[]) {
  return new Promise<string>((res, rej) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => rej(new Error(`Couldn't run ${cmd} (${e.message})`)));
    child.on("close", (code) => (code === 0 ? res(out) : rej(new Error(`${cmd} failed: ${err.trim().slice(0, 500)}`))));
  });
}

/** What pg_restore lists in a dump: how many tables have data, and whether Crewdesk's main ones are there. */
export async function listDump(path: string) {
  const out = await run(process.env.PG_RESTORE_PATH ?? "pg_restore", ["--list", path]);
  const tables = [...out.matchAll(/TABLE DATA public (\S+)/g)].map((m) => m[1]);
  const missing = ["companies", "employees", "customers"].filter((t) => !tables.includes(t));
  return { tables: tables.length, missing };
}

/** Tables whose rows a test restore counts against the live database. */
export const COUNTED_TABLES = ["companies", "employees", "customers", "properties", "visits", "invoices", "invoice_payments", "estimates", "time_entries"];

export async function countRows(url = DATABASE_URL) {
  const c = new pg.Client(pgConfig(url));
  await c.connect();
  try {
    const out: Record<string, number> = {};
    for (const t of COUNTED_TABLES) {
      const { rows } = await c.query<{ n: string | null }>(`SELECT CASE WHEN to_regclass('public.${t}') IS NULL THEN NULL ELSE (SELECT count(*) FROM public.${t}) END AS n`);
      if (rows[0].n !== null) out[t] = Number(rows[0].n);
    }
    return out;
  } finally {
    await c.end();
  }
}

/** The same server's address for another database (the scratch one a test restore uses). */
export function withDatabase(url: string, name: string) {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

/** Close enough: the dump was made a moment before the live rows were counted, so a few may have come or gone. */
export function countsMatch(live: Record<string, number>, restored: Record<string, number>) {
  const off: string[] = [];
  for (const [t, n] of Object.entries(live)) {
    const r = restored[t];
    if (r === undefined) { off.push(`${t}: missing from the restore`); continue; }
    if (Math.abs(n - r) > Math.max(5, Math.ceil(n * 0.01))) off.push(`${t}: ${r.toLocaleString()} restored, ${n.toLocaleString()} live`);
  }
  return off;
}

export async function restoreTestDue(now = new Date()) {
  const last = await lastRun("restore_test");
  return !last || now.getTime() - last.startedAt.getTime() > RESTORE_TEST_EVERY_DAYS * 86_400_000 - 6 * 3_600_000;
}

/**
 * Restores a dump into a scratch database next to the live one, counts its rows against `live`, and deletes the
 * scratch database again. Recorded as its own run; a failure tells the office.
 */
export async function testRestore(dumpPath: string, live: Record<string, number>, trigger: Trigger, name: string) {
  const id = await startRun("restore_test", trigger, name);
  const scratch = process.env.RESTORE_TEST_DATABASE?.trim() || "crewdesk_restore_test";
  const liveName = decodeURIComponent(new URL(DATABASE_URL).pathname.slice(1));
  if (scratch === liveName) throw new Error("RESTORE_TEST_DATABASE can't be the live database");
  const admin = new pg.Client(pgConfig(DATABASE_URL));
  const drop = async () => { await admin.query(`DROP DATABASE IF EXISTS "${scratch.replace(/"/g, "")}" WITH (FORCE)`); };
  const started = Date.now();
  try {
    await admin.connect();
    await drop();
    try {
      await admin.query(`CREATE DATABASE "${scratch.replace(/"/g, "")}"`);
    } catch (err) {
      throw new Error(`Crewdesk's database login couldn't make a scratch database to restore into (${(err as Error).message}). Give it permission to create databases, or set RESTORE_TEST_DATABASE.`);
    }
    const { restoreDump } = await import("./backup");
    await restoreDump(dumpPath, withDatabase(DATABASE_URL, scratch));
    const restored = await countRows(withDatabase(DATABASE_URL, scratch));
    const off = countsMatch(live, restored);
    const total = Object.values(restored).reduce((a, b) => a + b, 0);
    const notes = [`Restored ${name} into a scratch database in ${Math.round((Date.now() - started) / 1000)} s and counted ${total.toLocaleString()} rows in ${Object.keys(restored).length} main tables.`];
    if (off.length) {
      notes.push(...off.map((o) => `⚠ ${o}`));
      await finishRun(id, { ok: false, notes, facts: { live, restored }, error: "The restored rows don't match the live database" });
      await backupAlert(`restore:${day(new Date())}`, "Backup test restore didn't match", `Last night's test restore of ${name} came back with different row counts: ${off.join("; ")}. Open Settings → Backups.`);
      return { ok: false as const, notes };
    }
    notes.push("Row counts match the live database. The scratch database was deleted.");
    await finishRun(id, { ok: true, notes, facts: { live, restored } });
    return { ok: true as const, notes };
  } catch (err) {
    const msg = (err as Error).message;
    await finishRun(id, { ok: false, notes: [], error: msg });
    await backupAlert(`restore:${day(new Date())}`, "Backup test restore failed", `The monthly test restore of ${name} failed: ${msg}. Open Settings → Backups.`);
    return { ok: false as const, notes: [msg] };
  } finally {
    await drop().catch(() => {});
    await admin.end().catch(() => {});
  }
}

// ── Copies of a backup file ───────────────────────────────────────────────────────────────────────────────────

/** Puts a file on a target and checks the stored copy is the one sent. Returns a line for the run's notes. */
export async function copyChecked(target: CopyTarget, key: string, file: { path: string; size: number }, md5: Buffer) {
  const { etag } = await target.put(key, file, md5);
  if (target.head) {
    const h = await target.head(key);
    if (!h) throw new Error(`${target.label} doesn't show ${key} after copying it`);
    if (h.size !== file.size) throw new Error(`${target.label} holds ${key} at ${h.size} bytes, not ${file.size}`);
    if (tagMatches(h.etag, md5) === "mismatch") throw new Error(`${target.label}'s copy of ${key} isn't the file sent`);
    return "read back and matched";
  }
  const m = tagMatches(etag, md5);
  if (m === "mismatch") throw new Error(`${target.label}'s copy of ${key} isn't the file sent`);
  return m === "match" ? "fingerprint matched" : "accepted with its fingerprint";
}

/** Half the size of the last good backup or less is worth a look (something big deleted?). Tiny ones aren't compared. */
export function muchSmaller(bytes: number, previous: number | null | undefined) {
  if (!previous || previous < 100_000) return null;
  return bytes < previous * 0.5 ? `⚠ ${mb(bytes)}, less than half the last one (${mb(previous)}). Check nothing big was deleted.` : null;
}
export async function sizeDrop(bytes: number) {
  return muchSmaller(bytes, (await lastRun("backup", true))?.bytes);
}

/** Who a backup alert goes to (the companies told): every company that isn't a test copy. Tests narrow it. */
let alertCompanies: () => Promise<string[]> = async () => (await db.select({ id: companies.id }).from(companies).where(isNull(companies.testOfCompanyId))).map((c) => c.id);
export function setBackupAlertCompanies(f: () => Promise<string[]>) {
  alertCompanies = f;
}

// ── Uploaded files and the code, to the second cloud ──────────────────────────────────────────────────────────

export type FileSource = { list(): Promise<{ key: string; size: number; tag: string }[]>; get(key: string): Promise<Buffer> };

/** The uploaded files as stored (still encrypted with ENCRYPTION_KEY): in the files bucket, or the server's folder. */
export function uploadsSource(): FileSource {
  const bucket = process.env.S3_BUCKET?.trim();
  return {
    async list() {
      if (bucket) {
        const client = new S3Client(s3Settings());
        const out: { key: string; size: number; tag: string }[] = [];
        let ContinuationToken: string | undefined;
        do {
          const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken }));
          for (const o of page.Contents ?? []) if (o.Key && !o.Key.startsWith("backups/") && !o.Key.endsWith("/")) out.push({ key: o.Key, size: Number(o.Size ?? 0), tag: (o.ETag ?? "").replace(/"/g, "") });
          ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
        } while (ContinuationToken);
        return out;
      }
      const root = folderPath(process.env.UPLOAD_DIR ?? "./uploads");
      const out: { key: string; size: number; tag: string }[] = [];
      const walk = async (dir: string, prefix: string) => {
        for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
          if (e.isDirectory()) await walk(join(dir, e.name), `${prefix}${e.name}/`);
          else if (e.isFile()) { const s = await stat(join(dir, e.name)); out.push({ key: `${prefix}${e.name}`, size: s.size, tag: `${s.size}-${Math.round(s.mtimeMs)}` }); }
        }
      };
      await walk(root, "");
      return out;
    },
    get: (key) => blobStore.get(key),
  };
}

/** Each night at most this much is copied, so the first copy of everything spreads over a few nights. */
const FILES_PER_NIGHT = { count: 3000, bytes: 3e9 };

/** Copies uploaded files that are new (or changed) since the last copy to the second cloud, under files/. */
export async function copyFilesOffsite(trigger: Trigger, source: FileSource = uploadsSource(), target = offsiteTarget()) {
  if (!target) return null;
  const id = await startRun("files", trigger);
  try {
    const all = await source.list();
    const known = new Map((await db.select({ key: offsiteFiles.key, tag: offsiteFiles.tag }).from(offsiteFiles)).map((f) => [f.key, f.tag]));
    const todo = all.filter((f) => known.get(f.key) !== f.tag);
    let copied = 0, bytes = 0, failed = 0;
    let firstError: string | null = null;
    for (const f of todo) {
      if (copied >= FILES_PER_NIGHT.count || bytes >= FILES_PER_NIGHT.bytes) break;
      try {
        const data = await source.get(f.key);
        const md5 = md5Of(data);
        const { etag } = await target.put(`files/${f.key}`, data, md5);
        if (tagMatches(etag, md5) === "mismatch") throw new Error(`${target.label}'s copy isn't the file sent`);
        await db.insert(offsiteFiles).values({ key: f.key, tag: f.tag, bytes: data.length })
          .onConflictDoUpdate({ target: offsiteFiles.key, set: { tag: f.tag, bytes: data.length, copiedAt: new Date() } });
        copied++;
        bytes += data.length;
      } catch (err) {
        failed++;
        firstError ??= `${f.key}: ${explainCopyError(err)}`;
      }
    }
    const waiting = todo.length - copied - failed;
    const notes = [
      ...(copied ? [`Copied ${copied.toLocaleString()} new or changed file${copied === 1 ? "" : "s"} (${mb(bytes)}) to ${target.label}.`]
        : failed ? [] : [`Nothing new to copy: all ${all.length.toLocaleString()} files were already there.`]),
      ...(waiting > 0 ? [`${waiting.toLocaleString()} more to copy on the next nights.`] : []),
      ...(failed ? [`⚠ ${failed} couldn't be copied; they're tried again tomorrow.`] : []),
    ];
    await finishRun(id, { ok: failed === 0, bytes, notes, facts: { copied, failed, waiting, total: all.length }, error: firstError });
    return { copied, failed, waiting };
  } catch (err) {
    await finishRun(id, { ok: false, notes: [], error: (err as Error).message });
    return null;
  }
}

/** The code's home (owner/name on GitHub) and the branch that's deployed. */
const codeRepo = () => process.env.CODE_REPO?.trim() || "brizine/HR-Business-Management-Software";
const codeBranch = () => process.env.CODE_BRANCH?.trim() || "production";

/**
 * Copies the code as deployed (the production branch, as a .tar.gz from GitHub) to the second cloud under code/,
 * each time it changes. The full history stays on GitHub; this is so Crewdesk can be rebuilt without it.
 */
export async function copyCodeOffsite(trigger: Trigger, fetcher: typeof fetch = fetch, target = offsiteTarget()) {
  if (!target) return null;
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "crewdesk-backup" };
  let sha: string;
  try {
    const res = await fetcher(`https://api.github.com/repos/${codeRepo()}/commits/${codeBranch()}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(res.status === 404 ? "GitHub didn't find the code (a private repository needs a token)" : `GitHub answered ${res.status}`);
    sha = String(((await res.json()) as { sha?: string }).sha ?? "");
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("GitHub didn't say which version is deployed");
  } catch (err) {
    const id = await startRun("code", trigger);
    await finishRun(id, { ok: false, error: (err as Error).message });
    return null;
  }
  const prev = await lastRun("code", true);
  if (prev && (prev.facts as { sha?: string }).sha === sha) return { copied: false, sha };
  const id = await startRun("code", trigger, sha.slice(0, 7));
  const dir = folderPath(process.env.BACKUP_DIR ?? "./backups");
  const path = join(dir, `code-${sha.slice(0, 7)}.tar.gz`);
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const res = await fetcher(`https://codeload.github.com/${codeRepo()}/tar.gz/${sha}`, { headers: { "User-Agent": "crewdesk-backup" }, signal: AbortSignal.timeout(300_000) });
    if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status} for the code's archive`);
    await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), createWriteStream(path, { mode: 0o600 }));
    const { size } = await stat(path);
    const md5 = await md5OfFile(path);
    const key = `code/crewdesk-${day(new Date())}-${sha.slice(0, 7)}.tar.gz`;
    const how = await copyChecked(target, key, { path, size }, md5);
    await finishRun(id, { ok: true, bytes: size, notes: [`Copied the deployed code (version ${sha.slice(0, 7)}, ${mb(size)}) to ${target.label}: ${how}.`], facts: { sha, key } });
    return { copied: true, sha };
  } catch (err) {
    await finishRun(id, { ok: false, error: explainCopyError(err), facts: { sha } });
    return null;
  } finally {
    await rm(path, { force: true });
  }
}

// ── Watching ──────────────────────────────────────────────────────────────────────────────────────────────────

/** When the newest good backup was made: from the runs, else (backups made before they were recorded) the files. */
export async function lastGoodAt(): Promise<Date | null> {
  const r = await lastRun("backup", true);
  if (r) return r.finishedAt ?? r.startedAt;
  const { listBackups, backupTime } = await import("./backup");
  const newest = (await listBackups().catch(() => []))[0];
  return newest ? backupTime(newest) : null;
}

// ── Bigcapital (its droplet backs it up and reports here each night: ops/bigcapital-backup) ───────────────────

/** Crewdesk expects Bigcapital's nightly reports once the token they're checked with is set. */
export const bigcapitalExpected = () => !!process.env.BIGCAPITAL_BACKUP_TOKEN?.trim();

export type BigcapitalReport = {
  trigger: "nightly" | "manual"; ok: boolean; bytes: number; name?: string | null; notes: string[]; tiers: string[]; error?: string | null;
};

/** One night's report from the Bigcapital droplet: kept in the backup history; a failure tells the office. */
export async function recordBigcapitalReport(r: BigcapitalReport, now = new Date()) {
  const error = r.ok ? null : (r.error?.trim() || "The backup failed").slice(0, 1000);
  const [row] = await db.insert(backupRuns).values({
    kind: "bigcapital", trigger: r.trigger, startedAt: now, finishedAt: now, ok: r.ok, bytes: r.bytes > 0 ? r.bytes : null,
    name: r.name?.slice(0, 200) ?? null, notes: r.notes.slice(0, 20).map((n) => n.slice(0, 500)), facts: { tiers: r.tiers.slice(0, 5) }, error,
  }).returning();
  if (!r.ok) {
    await backupAlert(`bigcapital:${day(now)}`, "Bigcapital backup failed",
      `Bigcapital's backup (accounting) didn't work: ${error}. Open Settings → Backups to see what it found.`);
  }
  return row;
}

/** When Bigcapital last backed up well, whether it ever reported, and whether it's overdue. */
async function bigcapitalState(now: Date) {
  const good = await lastRun("bigcapital", true);
  const latest = await lastRun("bigcapital");
  const goodAt = good ? good.finishedAt ?? good.startedAt : null;
  // Overdue counts from the last good night, or (none yet) from the first report: setting the token raises no alarm
  // before the droplet has reported at all, and a first night that failed is a failure, not "late".
  const first = goodAt ? null : (await db.select({ at: backupRuns.startedAt }).from(backupRuns).where(eq(backupRuns.kind, "bigcapital")).orderBy(backupRuns.startedAt).limit(1))[0]?.at ?? null;
  const since = goodAt ?? first;
  const late = bigcapitalExpected() && !!since && now.getTime() - since.getTime() > BACKUP_LATE_HOURS * 3_600_000;
  return { latest, goodAt, late };
}

async function watchBigcapital(now: Date) {
  if (!bigcapitalExpected()) return;
  const { goodAt, late } = await bigcapitalState(now);
  if (!late) return;
  await backupAlert(`bigcapital-late:${day(now)}`, "No Bigcapital backup in over a day",
    goodAt ? `Bigcapital's last good backup was ${Math.floor((now.getTime() - goodAt.getTime()) / 3_600_000)} hours ago (${goodAt.toISOString().slice(0, 16).replace("T", " ")} UTC). Its droplet may be down, or its nightly job stopped. Open Settings → Backups.`
      : "Bigcapital's droplet hasn't sent a good backup yet. Open Settings → Backups to see what it reported.");
}

/** The newest good backup as of the last watch (every 10 minutes), for /api/health: no extra work to show it. */
let seenGoodAt: Date | null | undefined;
export const lastGoodSeen = () => (seenGoodAt === undefined ? undefined : seenGoodAt?.toISOString() ?? null);

/** Every 10 minutes: no good backup for 26 hours tells the office (once a day). */
export async function watchBackups(now = new Date(), upSeconds = process.uptime()) {
  await watchBigcapital(now);
  if (!process.env.BACKUP_PUBLIC_KEY) return "not set up";
  if (!running) await closeStaleRuns(now);
  const at = await lastGoodAt();
  seenGoodAt = at;
  const hours = at ? (now.getTime() - at.getTime()) / 3_600_000 : upSeconds / 3600;
  if (hours <= BACKUP_LATE_HOURS) return "ok";
  await backupAlert(`late:${day(now)}`, "No backup in over a day",
    at ? `Crewdesk's last good backup was ${Math.floor(hours)} hours ago (${at.toISOString().slice(0, 16).replace("T", " ")} UTC). Open Settings → Backups to see why, and try Back up now.`
      : "Crewdesk hasn't made a backup yet. Open Settings → Backups and try Back up now.");
  return "late";
}

// ── Status ────────────────────────────────────────────────────────────────────────────────────────────────────

let running: BackupRunKind | null = null;
export const backupRunning = () => running;
export function markRunning(kind: BackupRunKind | null) {
  running = kind;
}

export async function backupStatus(now = new Date()): Promise<BackupStatus> {
  const encrypted = !!process.env.BACKUP_PUBLIC_KEY;
  const second = offsiteSettings();
  const runs = await db.select().from(backupRuns).orderBy(desc(backupRuns.startedAt)).limit(40);
  const lastBackup = runs.find((r) => r.kind === "backup") ?? null;
  const lastTest = runs.find((r) => r.kind === "restore_test") ?? (await lastRun("restore_test"));
  const goodAt = encrypted ? await lastGoodAt() : null;
  const hours = goodAt ? (now.getTime() - goodAt.getTime()) / 3_600_000 : null;
  const [copied] = await db.select({ n: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${offsiteFiles.bytes}), 0)::float` }).from(offsiteFiles);
  // Only the newest finished backup and test restore count: a failure that a later good one followed is history.
  const newestBackup = runs.find((r) => r.kind === "backup" && r.ok !== null);
  const big = await bigcapitalState(now);
  const bigProblem = bigcapitalExpected() && (big.late || big.latest?.ok === false);
  const problem = newestBackup?.ok === false || lastTest?.ok === false || bigProblem;
  const state: BackupStatus["state"] = !encrypted ? "not set up" : hours === null || hours > BACKUP_LATE_HOURS ? "late" : problem ? "problem" : "ok";
  const ago = hours === null ? "" : hours < 1 ? "less than an hour ago" : hours < 48 ? `${Math.round(hours)} hour${Math.round(hours) === 1 ? "" : "s"} ago` : `${Math.round(hours / 24)} days ago`;
  const headline = state === "not set up" ? "Encrypted backups aren't set up on this server (BACKUP_PUBLIC_KEY)."
    : state === "late" ? (goodAt ? `No good backup for ${ago}.` : "No backup has been made yet.")
    : state === "problem" ? (bigProblem && newestBackup?.ok !== false && lastTest?.ok !== false ? `Crewdesk backed up ${ago}, but Bigcapital's backup needs a look below.` : `Last good backup ${ago}, but something needs a look below.`)
    : `Backed up ${ago}${second ? `, with copies in Cloudflare R2 and ${second.label}` : ""}.`;
  const nextTest = lastTest ? new Date(lastTest.startedAt.getTime() + RESTORE_TEST_EVERY_DAYS * 86_400_000).toISOString().slice(0, 10) : null;
  return {
    setUp: { encrypted, firstCopy: process.env.S3_BUCKET ? "Cloudflare R2" : "the server's folder", secondCloud: !!second, secondCloudBucket: second?.bucket ?? null, secondCloudKey: describeOffsiteKey(second), publicKey: process.env.BACKUP_PUBLIC_KEY?.trim() || null },
    state, headline,
    lastBackup: lastBackup ? view(lastBackup) : null,
    lastGoodAt: goodAt?.toISOString() ?? null,
    lastRestoreTest: lastTest ? view(lastTest) : null,
    nextRestoreTest: nextTest,
    files: { copied: copied?.n ?? 0, bytes: copied?.bytes ?? 0, lastRun: (() => { const r = runs.find((x) => x.kind === "files"); return r ? view(r) : null; })() },
    code: { lastRun: (() => { const r = runs.find((x) => x.kind === "code"); return r ? view(r) : null; })() },
    bigcapital: { expected: bigcapitalExpected(), lastRun: big.latest ? view(big.latest) : null, lastGoodAt: big.goodAt?.toISOString() ?? null, late: big.late },
    running,
    runs: runs.slice(0, 20).map(view),
    hourUtc: Number(process.env.BACKUP_HOUR_UTC ?? 8),
    keepDays: OFFSITE_KEEP_DAYS,
  };
}

/** Runs not finished three hours after they started (the server restarted mid-backup) are shown as stopped. */
export async function closeStaleRuns(now = new Date()) {
  await db.update(backupRuns).set({ ok: false, finishedAt: now, error: "Stopped part way (the server restarted)" })
    .where(and(isNull(backupRuns.ok), lt(backupRuns.startedAt, new Date(now.getTime() - 3 * 3_600_000))));
}
