/**
 * Bigcapital's nightly backup (ops/bigcapital-backup): the droplet's scripts and Crewdesk's side of them.
 *
 * - upload.mjs encrypts in Crewdesk's own format (Crewdesk's decrypt opens it), signs its uploads the way AWS's own
 *   signer does, and picks the same folders as Crewdesk's backups;
 * - backup.sh, run here with a pretend `docker` (a pretend MySQL inside), a pretend Backblaze and the real Crewdesk:
 *   the dump's checked, encrypted, copied with its fingerprint, the plain dump deleted, and the night reported;
 * - a dump that didn't finish, or failed, is reported as a failure and nothing is copied;
 * - Crewdesk takes reports only with the token, shows the last night on Settings → Backups, and tells the office when
 *   a night fails or none has come for over a day.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createHash, createHmac } from "node:crypto";
import { execFile } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { promisify } from "node:util";
import { and, desc, eq } from "drizzle-orm";
import { SignatureV4 } from "@smithy/signature-v4";
import { backupTiers as sharedTiers } from "@crewdesk/shared";
import { buildApp } from "../src/app";
import { db, pool } from "../src/db";
import { backupRuns, notifications } from "../src/db/schema";
import { decryptFileToFile, generateBackupKeys } from "../src/lib/backup";
import { backupStatus, setBackupAlertCompanies, watchBackups } from "../src/lib/backupChecks";
import { flushNotifications, setPushTransport } from "../src/lib/notify";

const run = promisify(execFile);
const OPS = resolve(__dirname, "../../../ops/bigcapital-backup");
const suffix = Date.now();
const keys = generateBackupKeys();
let app: FastifyInstance;
let crewdeskUrl = "";
/** The droplet's upload script (plain .mjs, no types). */
let up: any; // eslint-disable-line @typescript-eslint/no-explicit-any
let dir = "";
let companyId = "";
let ownerId = "";
const TOKEN = "t".repeat(64);

/** A pretend Backblaze: keeps each PUT (checking its MD5 and body hash), answers with the MD5 as the ETag. */
const cloud = { puts: new Map<string, { body: Buffer; headers: http.IncomingHttpHeaders }>(), refuse: false };
let cloudServer: http.Server;
let cloudUrl = "";

const alertsFor = async (employeeId: string) => db.select().from(notifications).where(and(eq(notifications.employeeId, employeeId), eq(notifications.category, "system")));
const lastBig = async () => (await db.select().from(backupRuns).where(eq(backupRuns.kind, "bigcapital")).orderBy(desc(backupRuns.startedAt)).limit(1))[0];

/** The pretend `docker`: ps lists Bigcapital's containers; exec runs the script with a pretend MySQL; run runs node here. */
const DOCKER = `#!/bin/bash
case "$1" in
  ps) echo "bigcapital-webapp bigcapital/webapp:latest"; echo "bigcapital-mysql bigcapital/mysql:latest" ;;
  exec)
    [ "$2" = "bigcapital-mysql" ] || { echo "no such container $2" >&2; exit 9; }
    exec env PATH="$FAKE_MYSQL_BIN:$PATH" MYSQL_ROOT_PASSWORD=rootpw sh -c "$5" ;;
  run)
    while [ $# -gt 0 ] && [ "$1" != "$NODE_IMAGE" ]; do shift; done
    shift; exec "$@" ;;
esac
`;
/** Inside the pretend MySQL: the client lists two databases; the dump tool records its arguments and prints FAKE_DUMP. */
const MYSQL = `#!/bin/sh
printf 'bigcapital_system\\nbigcapital_tenant_abc\\n'
`;
const MYSQLDUMP = `#!/bin/sh
echo "$MYSQL_PWD $*" > "$FAKE_ARGS"
[ -n "$FAKE_DUMP_FAIL" ] && { echo "Access denied for user 'root'" >&2; exit 2; }
cat "$FAKE_DUMP"
`;
const DUMP_OK = [
  "-- MySQL dump 10.13",
  "CREATE DATABASE /*!32312 IF NOT EXISTS*/ `bigcapital_system`;",
  "CREATE TABLE `users` (`id` int);",
  "CREATE DATABASE /*!32312 IF NOT EXISTS*/ `bigcapital_tenant_abc`;",
  "CREATE TABLE `accounts` (`id` int);",
  "CREATE TABLE `invoices` (`id` int);",
  "-- Dump completed on 2026-12-18  9:30:01",
].join("\n");

async function runBackup(extraEnv: Record<string, string> = {}) {
  const env = {
    ...process.env,
    PATH: `${join(dir, "bin")}:${process.env.PATH}`,
    BACKUP_HOME: join(dir, "home"), BACKUP_DATA: join(dir, "data"), NODE_IMAGE: "node:22-alpine",
    FAKE_MYSQL_BIN: join(dir, "mysqlbin"), FAKE_DUMP: join(dir, "dump.sql"), FAKE_ARGS: join(dir, "args.txt"),
    TRIGGER: "manual", ...extraEnv,
  };
  try {
    const r = await run("bash", [join(OPS, "backup.sh")], { env, timeout: 60_000 });
    return { code: 0, out: r.stdout + r.stderr };
  } catch (err) {
    const e = err as { code: number; stdout: string; stderr: string };
    return { code: e.code, out: e.stdout + e.stderr };
  }
}

beforeAll(async () => {
  setPushTransport({ send: async (m) => m.map(() => ({ status: "ok" as const, id: "x" })) });
  up = await import(pathToFileURL(join(OPS, "upload.mjs")).href);
  process.env.BIGCAPITAL_BACKUP_TOKEN = TOKEN;
  dir = await mkdtemp(join(tmpdir(), "bigcapital-backup-"));
  for (const d of ["bin", "home", "data", "mysqlbin"]) await mkdir(join(dir, d));
  for (const [path, body] of [[join(dir, "bin", "docker"), DOCKER], [join(dir, "mysqlbin", "mysql"), MYSQL], [join(dir, "mysqlbin", "mysqldump"), MYSQLDUMP]]) {
    await writeFile(path, body);
    await chmod(path, 0o755);
  }
  await copyFile(join(OPS, "upload.mjs"), join(dir, "home", "upload.mjs"));

  cloudServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const md5 = createHash("md5").update(body).digest();
      if (cloud.refuse) {
        res.writeHead(403).end("<Error><Code>AccessDenied</Code><Message>not entitled</Message></Error>");
        return;
      }
      expect(req.method).toBe("PUT");
      expect(req.headers["content-md5"]).toBe(md5.toString("base64"));
      expect(req.headers["x-amz-content-sha256"]).toBe(createHash("sha256").update(body).digest("hex"));
      expect(req.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=0050a1b2c3d4e5f0000000001\/\d{8}\/us-east-005\/s3\/aws4_request, SignedHeaders=content-md5;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
      cloud.puts.set(req.url!, { body, headers: req.headers });
      res.writeHead(200, { etag: `"${md5.toString("hex")}"` }).end();
    });
  });
  await new Promise<void>((r) => cloudServer.listen(0, "127.0.0.1", r));
  cloudUrl = `http://127.0.0.1:${(cloudServer.address() as AddressInfo).port}`;

  app = await buildApp({ logger: false, prefix: "/api" });
  const s = (await app.inject({ method: "POST", url: "/api/auth/signup", payload: { companyName: "Books Co", firstName: "Pat", lastName: "Owner", email: `owner-${suffix}@bigcapital.test`, password: "password123" } })).json();
  const me = (await app.inject({ method: "GET", url: "/api/auth/me", headers: { authorization: `Bearer ${s.token}` } })).json();
  companyId = me.user.companyId;
  ownerId = me.user.id;
  setBackupAlertCompanies(async () => [companyId]);
  await app.listen({ port: 0, host: "127.0.0.1" });
  crewdeskUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

  await writeFile(join(dir, "home", "backup.env"), [
    `OFFSITE_S3_ENDPOINT=${cloudUrl}`, "OFFSITE_S3_REGION=us-east-005", "OFFSITE_S3_BUCKET=prospray-crewdesk-backups",
    "OFFSITE_S3_ACCESS_KEY_ID=0050a1b2c3d4e5f0000000001", "OFFSITE_S3_SECRET_ACCESS_KEY=K005xxxxxxxxxxxxxxxxxxxxxxxxxxx",
    `BACKUP_PUBLIC_KEY=${keys.publicKey}`, `CREWDESK_URL=${crewdeskUrl}`, `CREWDESK_REPORT_TOKEN=${TOKEN}`, "KEEP_LOCAL=2", "",
  ].join("\n"));
});

afterAll(async () => {
  delete process.env.BIGCAPITAL_BACKUP_TOKEN;
  await new Promise((r) => cloudServer.close(r));
  await rm(dir, { recursive: true, force: true });
  await app.close();
  await flushNotifications();
  await pool.end();
});

describe("upload.mjs", () => {
  it("signs an upload exactly as AWS's own signer does", async () => {
    class Sha256 {
      private h;
      constructor(secret?: string | Uint8Array) { this.h = secret ? createHmac("sha256", Buffer.from(secret)) : createHash("sha256"); }
      update(d: string | Uint8Array) { this.h.update(typeof d === "string" ? d : Buffer.from(d)); }
      async digest() { return new Uint8Array(this.h.digest()); }
      reset() {}
    }
    const settings = { endpoint: "https://s3.us-east-005.backblazeb2.com", region: "us-east-005", bucket: "prospray-crewdesk-backups", accessKeyId: "0050a1b2c3d4e5f0000000001", secretAccessKey: "K005abcdefghijklmnopqrstuvwxyz1" };
    const key = "backups/daily/bigcapital-2026-12-18T09-30-00.sql.gz.enc";
    const body = Buffer.from("encrypted bytes");
    const bodyHash = createHash("sha256").update(body).digest("hex");
    const now = new Date("2026-12-18T09:30:05Z");
    const extra = { "content-md5": createHash("md5").update(body).digest("base64"), "content-type": "application/octet-stream" };
    const mine = up.signPut(settings, key, bodyHash, extra, now);
    const signer = new SignatureV4({ service: "s3", region: settings.region, credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey }, sha256: Sha256 as never, uriEscapePath: false, applyChecksum: false });
    const theirs = await signer.sign({
      method: "PUT", protocol: "https:", hostname: "s3.us-east-005.backblazeb2.com", path: `/${settings.bucket}/${key}`, query: {},
      headers: { host: "s3.us-east-005.backblazeb2.com", ...extra, "x-amz-content-sha256": bodyHash }, body,
    } as never, { signingDate: now });
    expect(mine.url).toBe(`https://s3.us-east-005.backblazeb2.com/${settings.bucket}/${key}`);
    expect(mine.headers.authorization).toBe((theirs as unknown as { headers: Record<string, string> }).headers.authorization);
  });

  it("encrypts in Crewdesk's format, so Crewdesk's decrypt and the same private key open it", async () => {
    const plain = gzipSync(Buffer.from(DUMP_OK));
    const enc = up.encryptBuffer(plain, up.loadPublicKey(keys.publicKey));
    expect(enc.subarray(0, 7).toString()).toBe("CDBAK2\n");
    await writeFile(join(dir, "x.enc"), enc);
    await decryptFileToFile(join(dir, "x.enc"), join(dir, "x.sql.gz"), keys.privateKeyPem);
    expect((await readFile(join(dir, "x.sql.gz"))).equals(plain)).toBe(true);
    expect(() => up.loadPublicKey("bm90IGEga2V5")).toThrow();
  });

  it("puts each night in the same folders as Crewdesk's backups", () => {
    for (const d of ["2026-12-18T09:30:00Z", "2026-12-20T09:30:00Z", "2027-01-01T09:30:00Z", "2027-02-01T09:30:00Z"]) {
      expect(up.backupTiers(new Date(d))).toEqual(sharedTiers(new Date(d)));
    }
    expect(() => up.offsiteSettings({ OFFSITE_S3_BUCKET: "b" })).toThrow(/OFFSITE_S3_ENDPOINT, OFFSITE_S3_ACCESS_KEY_ID, OFFSITE_S3_SECRET_ACCESS_KEY, OFFSITE_S3_REGION/);
  });
});

describe("backup.sh on the droplet", () => {
  it("dumps every Bigcapital database, checks it, encrypts, copies it with its fingerprint, and reports the night", async () => {
    await writeFile(join(dir, "dump.sql"), DUMP_OK);
    const r = await runBackup();
    expect(r.out).toMatch(/Dump OK: 2 databases with 3 tables/);
    expect(r.code).toBe(0);
    // The dump ran as root with the container's own password, one consistent snapshot of both databases.
    const args = await readFile(join(dir, "args.txt"), "utf8");
    expect(args).toMatch(/^rootpw -uroot --single-transaction --quick --hex-blob --no-tablespaces --routines --triggers --events --databases bigcapital_system bigcapital_tenant_abc/);
    // Copied to backups/daily/ (plus whatever today's other folders are), encrypted; Crewdesk's decrypt opens it.
    const daily = [...cloud.puts.keys()].find((k) => k.startsWith("/prospray-crewdesk-backups/backups/daily/bigcapital-"))!;
    expect(daily).toMatch(/\.sql\.gz\.enc$/);
    const sent = cloud.puts.get(daily)!.body;
    await writeFile(join(dir, "sent.enc"), sent);
    await decryptFileToFile(join(dir, "sent.enc"), join(dir, "sent.sql.gz"), keys.privateKeyPem);
    expect((await run("zcat", [join(dir, "sent.sql.gz")])).stdout).toBe(DUMP_OK);
    // Only the encrypted copy stays on the droplet.
    const kept = await readdir(join(dir, "data"));
    expect(kept.filter((n) => n.endsWith(".sql.gz"))).toEqual([]);
    expect(kept.filter((n) => n.endsWith(".enc"))).toHaveLength(1);
    // Crewdesk has the night.
    const row = await lastBig();
    expect(row).toMatchObject({ ok: true, trigger: "manual", error: null });
    expect(row.notes.join(" ")).toMatch(/Dumped 2 databases with 3 tables\..*Backblaze B2: copied and fingerprint matched/);
    const s = await backupStatus();
    expect(s.bigcapital).toMatchObject({ expected: true, late: false });
    expect(s.setUp.publicKey).toBeNull();
    expect(s.bigcapital.lastRun?.ok).toBe(true);
  }, 60_000);

  it("keeps the newest few encrypted copies on the droplet", async () => {
    await new Promise((r) => setTimeout(r, 1100));
    expect((await runBackup()).code).toBe(0);
    await new Promise((r) => setTimeout(r, 1100));
    expect((await runBackup()).code).toBe(0);
    expect((await readdir(join(dir, "data"))).filter((n) => n.endsWith(".enc"))).toHaveLength(2);
  }, 60_000);

  it("a dump that didn't finish, or failed, copies nothing and tells Crewdesk, which tells the office", async () => {
    const before = cloud.puts.size;
    await writeFile(join(dir, "dump.sql"), DUMP_OK.split("\n").slice(0, -1).join("\n"));
    let r = await runBackup();
    expect(r.code).toBe(1);
    expect((await lastBig())).toMatchObject({ ok: false });
    expect((await lastBig()).error).toMatch(/didn't finish/);

    r = await runBackup({ FAKE_DUMP_FAIL: "1" });
    expect(r.code).toBe(1);
    expect((await lastBig()).error).toMatch(/The database dump failed: Access denied/);
    expect(cloud.puts.size).toBe(before);
    expect((await readdir(join(dir, "data"))).filter((n) => n.endsWith(".sql.gz"))).toEqual([]);

    await flushNotifications();
    const alerts = (await alertsFor(ownerId)).filter((n) => /Bigcapital backup failed/.test(n.title));
    expect(alerts).toHaveLength(1);
    expect((await backupStatus()).bigcapital.lastRun?.ok).toBe(false);
  }, 60_000);

  it("a cloud that refuses the key says which setting to check", async () => {
    await writeFile(join(dir, "dump.sql"), DUMP_OK);
    cloud.refuse = true;
    const r = await runBackup();
    cloud.refuse = false;
    expect(r.code).toBe(1);
    expect((await lastBig()).error).toMatch(/AccessDenied: not entitled \(check the key is for this bucket, may write, and its file name prefix allows backups\/\)/);
  }, 60_000);
});

describe("Crewdesk's side", () => {
  const post = (auth: string | null, payload: unknown) => app.inject({ method: "POST", url: "/api/backup-report", payload: payload as never, headers: auth ? { authorization: auth } : {} });

  it("takes a report only with the token, and only once the token is set", async () => {
    const good = { source: "bigcapital", ok: true, bytes: 1234, name: "bigcapital-x.sql.gz.enc", notes: ["fine"], tiers: ["daily"] };
    expect((await post(null, good)).statusCode).toBe(401);
    expect((await post("Bearer nope", good)).statusCode).toBe(401);
    expect((await post(`Bearer ${TOKEN}`, { ...good, source: "other" })).statusCode).toBe(400);
    expect((await post(`Bearer ${TOKEN}`, good)).statusCode).toBe(200);
    delete process.env.BIGCAPITAL_BACKUP_TOKEN;
    expect((await post(`Bearer ${TOKEN}`, good)).statusCode).toBe(404);
    process.env.BIGCAPITAL_BACKUP_TOKEN = TOKEN;
  });

  it("no good night for over a day tells the office once, and the page says so", async () => {
    const later = new Date(Date.now() + 2 * 86_400_000);
    await watchBackups(later);
    await watchBackups(later);
    await flushNotifications();
    expect((await alertsFor(ownerId)).filter((n) => /No Bigcapital backup in over a day/.test(n.title))).toHaveLength(1);
    const s = await backupStatus(later);
    expect(s.bigcapital.late).toBe(true);
    expect(s.state === "problem" || s.state === "late" || s.state === "not set up").toBe(true);
  });
});
