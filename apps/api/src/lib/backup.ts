import { spawn } from "node:child_process";
import {
  constants,
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, open, readdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import pg from "pg";
import { DATABASE_URL, pgConfig } from "../db";
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { backupTiers } from "@crewdesk/shared";
import { folderPath } from "./paths";
import { s3Settings } from "./s3";
import { backupAlert, backupRunning, copyChecked, copyCodeOffsite, copyFilesOffsite, countRows, explainCopyError, finishRun, lastBackupAttempt, lastGoodAt, listDump, markRunning, restoreTestDue, sizeDrop, startRun, testRestore, type Trigger } from "./backupChecks";
import { firstCopyTarget, md5OfFile, offsiteTarget } from "./offsite";

/**
 * Encrypted database backups.
 *
 * Each backup gets a fresh AES-256-GCM key, derived for one public key
 * (BACKUP_PUBLIC_KEY). The server only ever has the public key, so it can make
 * backups but can't read them; only whoever holds the private key (kept
 * offline) can. A stolen backup, or a stolen server, doesn't expose the data in
 * old backups.
 *
 * Keys are X25519 (the public key is 60 characters, short enough for any host's
 * settings form). Older RSA keys still work.
 *
 * X25519 file: "CDBAK2\n" | one-time public key (32) | iv (12) | ciphertext | tag (16)
 *   AES key = HKDF-SHA256(X25519(one-time private, recipient public), salt = one-time public | recipient public)
 * RSA file:    "CDBAK1\n" | key length (uint16) | RSA-OAEP-wrapped key | iv (12) | ciphertext | tag (16)
 */

const MAGIC = Buffer.from("CDBAK1\n");
const MAGIC2 = Buffer.from("CDBAK2\n");
const TAG_LEN = 16;
const INFO = Buffer.from("crewdesk-backup-v2");
/** The DER header in front of a raw 32-byte X25519 public key (SubjectPublicKeyInfo). */
const X25519_SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex");

const rawX25519 = (key: KeyObject) => key.export({ type: "spki", format: "der" }).subarray(-32);
const x25519FromRaw = (raw: Buffer) => createPublicKey({ key: Buffer.concat([X25519_SPKI_PREFIX, raw]), format: "der", type: "spki" });
const deriveKey = (shared: Buffer, oneTime: Buffer, recipient: Buffer) => Buffer.from(hkdfSync("sha256", shared, Buffer.concat([oneTime, recipient]), INFO, 32));

/** A new X25519 key pair. The public key is one short base64 line, easy to paste into a host's settings. */
export function generateBackupKeys(passphrase?: string) {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return {
    publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateKeyPem: privateKey
      .export({ type: "pkcs8", format: "pem", ...(passphrase ? { cipher: "aes-256-cbc", passphrase } : {}) })
      .toString(),
  };
}

export function loadPublicKey(base64 = process.env.BACKUP_PUBLIC_KEY) {
  if (!base64) throw new Error("BACKUP_PUBLIC_KEY isn't set. Run `pnpm backup:keygen` and add the public key to the server's settings.");
  const key = createPublicKey({ key: Buffer.from(base64.trim(), "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "x25519" && key.asymmetricKeyType !== "rsa") throw new Error("BACKUP_PUBLIC_KEY must be an X25519 (or RSA) public key. Make one with `node scripts/backup-keygen.mjs`.");
  return key;
}

const wrapKey = (publicKey: KeyObject, key: Buffer) =>
  publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);

/** Encrypts a stream into `outPath`. */
export async function encryptStreamToFile(input: NodeJS.ReadableStream, outPath: string, publicKey: KeyObject) {
  const iv = randomBytes(12);
  let key: Buffer;
  let head: Buffer;
  if (publicKey.asymmetricKeyType === "x25519") {
    const oneTime = generateKeyPairSync("x25519");
    const oneTimeRaw = rawX25519(oneTime.publicKey);
    key = deriveKey(diffieHellman({ privateKey: oneTime.privateKey, publicKey }), oneTimeRaw, rawX25519(publicKey));
    head = Buffer.concat([MAGIC2, oneTimeRaw, iv]);
  } else {
    key = randomBytes(32);
    const wrapped = wrapKey(publicKey, key);
    const len = Buffer.alloc(2);
    len.writeUInt16BE(wrapped.length);
    head = Buffer.concat([MAGIC, len, wrapped, iv]);
  }
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const out = createWriteStream(outPath, { mode: 0o600 });
  out.write(head);
  // Append the GCM tag once all the data has gone through.
  const withTag = new Transform({
    transform(chunk, _enc, cb) {
      cb(null, chunk);
    },
    flush(cb) {
      cb(null, cipher.getAuthTag());
    },
  });
  await pipeline(input, cipher, withTag, out);
}

/** Decrypts a backup file with the private key (run on your own computer, not the server). */
export async function decryptFileToFile(inPath: string, outPath: string, privateKeyPem: string, passphrase?: string) {
  const privateKey = createPrivateKey({ key: privateKeyPem, passphrase });
  const { size } = await stat(inPath);
  const fh = await open(inPath, "r");
  try {
    const magic = Buffer.alloc(MAGIC.length);
    await fh.read(magic, 0, magic.length, 0);
    let key: Buffer;
    let iv: Buffer;
    let start: number;
    if (magic.equals(MAGIC2)) {
      const rest = Buffer.alloc(32 + 12);
      await fh.read(rest, 0, rest.length, magic.length);
      const oneTimeRaw = rest.subarray(0, 32);
      const recipient = createPublicKey(privateKey);
      if (recipient.asymmetricKeyType !== "x25519") throw new Error("This backup needs the newer (X25519) private key");
      key = deriveKey(diffieHellman({ privateKey, publicKey: x25519FromRaw(oneTimeRaw) }), oneTimeRaw, rawX25519(recipient));
      iv = rest.subarray(32);
      start = magic.length + rest.length;
    } else if (magic.equals(MAGIC)) {
      const len = Buffer.alloc(2);
      await fh.read(len, 0, 2, magic.length);
      const wrappedLen = len.readUInt16BE(0);
      const rest = Buffer.alloc(wrappedLen + 12);
      await fh.read(rest, 0, rest.length, magic.length + 2);
      key = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, rest.subarray(0, wrappedLen));
      iv = rest.subarray(wrappedLen);
      start = magic.length + 2 + rest.length;
    } else {
      throw new Error("Not a Crewdesk backup file");
    }
    const tag = Buffer.alloc(TAG_LEN);
    await fh.read(tag, 0, TAG_LEN, size - TAG_LEN);

    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    // The tag is checked at the end; a tampered or truncated file throws and the partial output is removed.
    await pipeline(createReadStream(inPath, { start, end: size - TAG_LEN - 1 }), decipher, createWriteStream(outPath, { mode: 0o600 })).catch(
      async (err) => {
        await rm(outPath, { force: true });
        throw new Error(`Backup couldn't be decrypted (wrong key, or the file is damaged): ${err.message}`);
      },
    );
  } finally {
    await fh.close();
  }
}

/** Runs pg_dump (custom format, already compressed) and returns its output stream. */
function dumpDatabase() {
  const child = spawn(process.env.PG_DUMP_PATH ?? "pg_dump", ["--format=custom", "--no-owner", "--no-privileges", DATABASE_URL], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  const done = new Promise<void>((res, rej) => {
    child.on("error", (err) => rej(new Error(`Couldn't run pg_dump (${err.message}). Set PG_DUMP_PATH if it isn't on the PATH.`)));
    child.on("close", (code) => (code === 0 ? res() : rej(new Error(`pg_dump failed: ${stderr.trim()}`))));
  });
  return { stream: child.stdout, done };
}

const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, "-").slice(0, 19);
const BACKUP_RE = /^crewdesk-.*\.dump\.enc$/;

/**
 * Makes an encrypted backup and its copies, checking each step:
 *  1. pg_dump writes the dump to the server's disk for a moment, and pg_restore lists it (Crewdesk's tables must be in it);
 *  2. once every 4 weeks (or when asked), the dump is restored into a scratch database and its rows counted;
 *  3. it's encrypted with the public key and the plain dump is deleted;
 *  4. the first copy goes to the files bucket (S3_BUCKET, newest BACKUP_KEEP kept, default 30) or BACKUP_DIR, read back;
 *  5. the second copy goes to the second cloud (OFFSITE_S3_*), into backups/daily/ and, on Sundays, the 1st of the month
 *     and January 1, backups/weekly/, monthly/ and yearly/ too, each answered with the file's fingerprint.
 * A copy that fails, or a backup much smaller than the last, is recorded and tells the office; the backup only fails
 * when no copy was made at all.
 */
export async function runBackup(o: { trigger?: Trigger; now?: Date; restoreTest?: boolean } = {}) {
  const trigger = o.trigger ?? "nightly";
  const now = o.now ?? new Date();
  const publicKey = loadPublicKey();
  const dir = folderPath(process.env.BACKUP_DIR ?? "./backups");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const name = `crewdesk-${stamp(now)}.dump.enc`;
  const path = join(dir, name);
  const plain = join(dir, name.replace(/\.enc$/, ""));
  const runId = await startRun("backup", trigger, name);
  const notes: string[] = [];
  const problems: string[] = [];
  const facts: Record<string, unknown> = {};
  try {
    // 1. The dump, listed before it's locked away.
    const dump = dumpDatabase();
    await Promise.all([pipeline(dump.stream, createWriteStream(plain, { mode: 0o600 })), dump.done]);
    const listed = await listDump(plain);
    if (listed.missing.length) throw new Error(`The dump doesn't list ${listed.missing.join(", ")}: it isn't a whole backup`);
    notes.push(`Checked: pg_restore lists ${listed.tables} tables with their rows.`);
    facts.tables = listed.tables;
    // 2. The test restore, when it's due.
    const test = !!o.restoreTest;
    const live = test ? await countRows() : null;
    // 3. Locked with the public key.
    await encryptStreamToFile(createReadStream(plain), path, publicKey);
    if (test && live) {
      const t = await testRestore(plain, live, trigger, name);
      notes.push(t.ok ? "Test restore: rows matched the live database." : "⚠ Test restore didn't pass (see Test restores).");
    }
  } catch (err) {
    await rm(path, { force: true });
    await finishRun(runId, { ok: false, notes, error: (err as Error).message });
    await backupAlert(`failed:${now.toISOString().slice(0, 10)}`, "Backup failed", `Last night's backup failed: ${(err as Error).message}. Open Settings → Backups.`);
    throw err;
  } finally {
    await rm(plain, { force: true });
  }

  const { size } = await stat(path);
  const md5 = await md5OfFile(path);
  facts.bytes = size;
  facts.md5 = md5.toString("hex");
  const smaller = await sizeDrop(size);
  if (smaller) problems.push(smaller);
  const keep = Number(process.env.BACKUP_KEEP ?? 30);
  let location = path;
  let pruned = 0;
  let copies = 0;

  // 4. The first copy: the files bucket, read back; else the server's folder.
  const first = firstCopyTarget();
  if (first) {
    try {
      const how = await copyChecked(first, `backups/${name}`, { path, size }, md5);
      notes.push(`${first.label}: copied and ${how}.`);
      location = `s3://${bucketName()}/backups/${name}`;
      copies++;
      try {
        const s3 = bucketClient();
        const Bucket = bucketName();
        const listed = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: "backups/" }));
        const old = (listed.Contents ?? []).map((x) => x.Key!).filter((k) => BACKUP_RE.test(k.slice(8))).sort().reverse().slice(keep);
        for (const Key of old) await s3.send(new DeleteObjectCommand({ Bucket, Key }));
        pruned = old.length;
      } catch (err) {
        notes.push(`Older copies weren't cleared this time (${(err as Error).message}).`);
      }
    } catch (err) {
      problems.push(`⚠ ${first.label}: ${explainCopyError(err, "S3")}`);
    }
  } else {
    copies++;
    const old = (await readdir(dir)).filter((f) => BACKUP_RE.test(f)).sort().reverse().slice(keep);
    for (const f of old) await rm(join(dir, f));
    pruned = old.length;
    notes.push(`Kept in the server's folder (${dir}).`);
  }

  // 5. The second copy, in another company's cloud.
  const second = offsiteTarget();
  if (second) {
    const done: string[] = [];
    for (const tier of backupTiers(now)) {
      try {
        const how = await copyChecked(second, `backups/${tier}/${name}`, { path, size }, md5);
        done.push(tier);
        if (done.length === 1) notes.push(`${second.label}: copied and ${how}.`);
      } catch (err) {
        problems.push(`⚠ ${second.label} (${tier}): ${explainCopyError(err)}`);
      }
    }
    if (done.length) { copies++; notes.push(`${second.label} keeps it in: ${done.join(", ")}.`); }
    facts.tiers = done;
  } else {
    notes.push("No second cloud set up yet (OFFSITE_S3_*).");
  }
  if (first) await rm(path, { force: true });

  if (!copies) {
    const error = problems.join(" ");
    await finishRun(runId, { ok: false, bytes: size, notes, facts, error });
    await backupAlert(`failed:${now.toISOString().slice(0, 10)}`, "Backup failed", `Last night's backup was made but no copy of it could be stored: ${error} Open Settings → Backups.`);
    throw new Error(`No copy of the backup could be stored: ${error}`);
  }
  await finishRun(runId, { ok: problems.length === 0, bytes: size, notes: [...notes, ...problems], facts, error: problems.length ? problems.join(" ") : null });
  if (problems.length) {
    await backupAlert(`problem:${now.toISOString().slice(0, 10)}`, "Backup made, but something needs a look", `${problems.map((p) => p.replace(/^⚠ /, "")).join(" ")} Open Settings → Backups.`);
  }
  return { name, bytes: size, location, pruned, problems };
}

/** The bucket's client (S3_BUCKET, S3_ENDPOINT and its keys: Cloudflare R2 or any S3-compatible store). */
function bucketClient() {
  return new S3Client(s3Settings());
}
const bucketName = () => (process.env.S3_BUCKET ?? "").trim();

/** The backups kept, newest first (their names: crewdesk-<when>.dump.enc), from the bucket or BACKUP_DIR. */
export async function listBackups(): Promise<string[]> {
  if (process.env.S3_BUCKET) {
    const names: string[] = [];
    let ContinuationToken: string | undefined;
    do {
      const page = await bucketClient().send(new ListObjectsV2Command({ Bucket: bucketName(), Prefix: "backups/", ContinuationToken }));
      for (const o of page.Contents ?? []) if (o.Key && BACKUP_RE.test(o.Key.slice(8))) names.push(o.Key.slice(8));
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
    return names.sort().reverse();
  }
  const dir = folderPath(process.env.BACKUP_DIR ?? "./backups");
  return (await readdir(dir).catch(() => [] as string[])).filter((f) => BACKUP_RE.test(f)).sort().reverse();
}

/** When a backup was made, from its name (crewdesk-2026-12-14T08-15-00.dump.enc), or null. */
export function backupTime(name: string): Date | null {
  const m = /^crewdesk-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(name);
  return m ? new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : null;
}

/** Copies a kept backup (by name) to a local file. */
export async function fetchBackup(name: string, toPath: string) {
  if (!BACKUP_RE.test(name)) throw new Error(`Not a Crewdesk backup name: ${name}`);
  if (process.env.S3_BUCKET) {
    const res = await bucketClient().send(new GetObjectCommand({ Bucket: bucketName(), Key: `backups/${name}` }));
    await pipeline(res.Body as Readable, createWriteStream(toPath, { mode: 0o600 }));
    return;
  }
  await copyFile(join(folderPath(process.env.BACKUP_DIR ?? "./backups"), name), toPath);
}

/** When the nightly backup last fell due: today at BACKUP_HOUR_UTC (default 8, about 2 AM in Oklahoma), or yesterday's if that hour hasn't come yet. */
export function nightlyDue(now = new Date()) {
  const due = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), Number(process.env.BACKUP_HOUR_UTC ?? 8)));
  if (due.getTime() > now.getTime()) due.setUTCDate(due.getUTCDate() - 1);
  return due;
}

/** A nightly try that failed is tried again this long after, not every 10 minutes. */
const RETRY_MS = 2 * 3_600_000;

/**
 * The nightly backup, made by the app itself (no host cron needed). It falls due each night at BACKUP_HOUR_UTC and is
 * made at the first check from then on that finds no good backup since: so a backup made during the day (Back up now)
 * doesn't put off the next night's, and a night the server was asleep (SiteGround stops it when nobody's using it) is
 * made up as soon as it's running again. Only when backups are set up (BACKUP_PUBLIC_KEY). Returns what it did.
 */
export async function nightlyBackup(now = new Date()): Promise<"made" | "not set up" | "done" | "tried" | "running"> {
  if (!process.env.BACKUP_PUBLIC_KEY) return "not set up";
  if (backupRunning()) return "running";
  const due = nightlyDue(now);
  const good = await lastGoodAt();
  if (good && good.getTime() >= due.getTime()) return "done";
  const tried = await lastBackupAttempt();
  if (tried && tried.getTime() >= due.getTime() && now.getTime() - tried.getTime() < RETRY_MS) return "tried";
  await backupAll("nightly", { now });
  return "made";
}

/**
 * The backup and the copies that go with it: the database (runBackup, with its checks), then uploaded files and the
 * code to the second cloud. One at a time; the nightly job and Back up now both come here.
 */
export async function backupAll(trigger: Trigger, o: { now?: Date; restoreTest?: boolean } = {}) {
  if (backupRunning()) throw new Error("A backup is already running");
  markRunning("backup");
  try {
    // The nightly one test-restores every 4 weeks; Back up now when asked.
    const restoreTest = o.restoreTest ?? (trigger === "nightly" && (await restoreTestDue(o.now)));
    const r = await runBackup({ trigger, now: o.now, restoreTest });
    markRunning("files");
    await copyFilesOffsite(trigger).catch((err) => console.error("Copying files to the second cloud failed:", err));
    markRunning("code");
    await copyCodeOffsite(trigger).catch((err) => console.error("Copying the code to the second cloud failed:", err));
    return r;
  } finally {
    markRunning(null);
  }
}

/**
 * Puts a backup's decrypted dump into the database at `url` (pg_restore). The database must be empty first
 * (clearDatabase): every table then comes from the backup. Used once when moving to a new server, or after a disaster.
 */
export async function restoreDump(dumpPath: string, url = DATABASE_URL) {
  const child = spawn(process.env.PG_RESTORE_PATH ?? "pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "-d", url, dumpPath], {
    stdio: ["ignore", "inherit", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  await new Promise<void>((res, rej) => {
    child.on("error", (err) => rej(new Error(`Couldn't run pg_restore (${err.message}). Set PG_RESTORE_PATH if it isn't on the PATH.`)));
    child.on("close", (code) => (code === 0 ? res() : rej(new Error(`pg_restore failed: ${stderr.trim()}`))));
  });
}

/** How many companies the database holds (0 when it has no Crewdesk tables yet): a restore over real data asks first. */
export async function companiesIn(url = DATABASE_URL) {
  const c = new pg.Client(pgConfig(url));
  await c.connect();
  try {
    const { rows } = await c.query<{ n: string }>("SELECT CASE WHEN to_regclass('public.companies') IS NULL THEN 0 ELSE (SELECT count(*) FROM companies) END AS n");
    return Number(rows[0].n);
  } finally {
    await c.end();
  }
}

/** Empties the database for a restore: Crewdesk's tables (schema public) and its record of updates (schema drizzle). */
export async function clearDatabase(url = DATABASE_URL) {
  const c = new pg.Client(pgConfig(url));
  await c.connect();
  try {
    await c.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  } finally {
    await c.end();
  }
}
