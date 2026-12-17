#!/usr/bin/env node
/**
 * Bigcapital's nightly backup, second half (backup.sh makes the dump and runs this, in a node:22 container):
 *
 *   1. encrypts the dump with Crewdesk's backup key, in Crewdesk's own format, so `pnpm backup:decrypt` and the same
 *      private key open it;
 *   2. keeps the encrypted file on the droplet (the newest KEEP_LOCAL) and deletes nothing else;
 *   3. copies it to the second cloud (Backblaze B2) under backups/<tier>/, daily plus weekly on Sundays, monthly on
 *      the 1st and yearly on January 1 (UTC), the same folders and lifecycle rules as Crewdesk's own backups. Each
 *      upload carries the file's MD5, so the cloud refuses a file that arrived damaged, and the answer's fingerprint
 *      must match;
 *   4. tells Crewdesk how it went (Settings → Backups), which alerts the office when a night fails or none arrives.
 *
 *   node upload.mjs <dump.sql.gz>         encrypt, copy, report
 *   node upload.mjs --fail "<message>"    report a failure from backup.sh (the dump didn't work)
 *
 * Settings (environment): BACKUP_PUBLIC_KEY, OFFSITE_S3_ENDPOINT, OFFSITE_S3_REGION (optional for Backblaze),
 * OFFSITE_S3_BUCKET, OFFSITE_S3_ACCESS_KEY_ID, OFFSITE_S3_SECRET_ACCESS_KEY, CREWDESK_URL, CREWDESK_REPORT_TOKEN,
 * and optionally TRIGGER (nightly | manual), DUMP_FACTS, KEEP_LOCAL (7), BACKUP_NAME (bigcapital).
 *
 * Only Node's own modules: nothing to install on the droplet.
 */
import { createHash, createHmac, createCipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, publicEncrypt, randomBytes, constants } from "node:crypto";
import { readFile, writeFile, readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import http from "node:http";
import https from "node:https";
import { pathToFileURL } from "node:url";

// ── Crewdesk's backup format (apps/api/src/lib/backup.ts) ──────────────────────────────────────────────────────
// X25519 file: "CDBAK2\n" | one-time public key (32) | iv (12) | ciphertext | tag (16)
// RSA file:    "CDBAK1\n" | key length (uint16) | RSA-OAEP-wrapped key | iv (12) | ciphertext | tag (16)
const MAGIC = Buffer.from("CDBAK1\n");
const MAGIC2 = Buffer.from("CDBAK2\n");
const INFO = Buffer.from("crewdesk-backup-v2");

export function loadPublicKey(base64) {
  if (!base64) throw new Error("BACKUP_PUBLIC_KEY isn't set");
  const key = createPublicKey({ key: Buffer.from(base64.trim(), "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "x25519" && key.asymmetricKeyType !== "rsa") throw new Error("BACKUP_PUBLIC_KEY must be Crewdesk's backup public key (X25519 or RSA)");
  return key;
}

const rawX25519 = (key) => key.export({ type: "spki", format: "der" }).subarray(-32);

/** The whole file encrypted, as Crewdesk's encryptStreamToFile writes it. */
export function encryptBuffer(plain, publicKey) {
  const iv = randomBytes(12);
  let key;
  let head;
  if (publicKey.asymmetricKeyType === "x25519") {
    const oneTime = generateKeyPairSync("x25519");
    const oneTimeRaw = rawX25519(oneTime.publicKey);
    const shared = diffieHellman({ privateKey: oneTime.privateKey, publicKey });
    key = Buffer.from(hkdfSync("sha256", shared, Buffer.concat([oneTimeRaw, rawX25519(publicKey)]), INFO, 32));
    head = Buffer.concat([MAGIC2, oneTimeRaw, iv]);
  } else {
    key = randomBytes(32);
    const wrapped = publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
    const len = Buffer.alloc(2);
    len.writeUInt16BE(wrapped.length);
    head = Buffer.concat([MAGIC, len, wrapped, iv]);
  }
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([head, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

// ── Which folders a night's copy goes in (packages/shared/src/backups.ts) ──────────────────────────────────────
export function backupTiers(date) {
  const tiers = ["daily"];
  if (date.getUTCDay() === 0) tiers.push("weekly");
  if (date.getUTCDate() === 1) tiers.push("monthly");
  if (date.getUTCDate() === 1 && date.getUTCMonth() === 0) tiers.push("yearly");
  return tiers;
}

// ── The second cloud's settings, as Crewdesk reads them (apps/api/src/lib/offsite.ts) ─────────────────────────
const cleanKey = (v) => v.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").trim().replace(/^(["'`])(.*)\1$/, "$2").trim();

export function offsiteSettings(env = process.env) {
  const get = (k) => env[`OFFSITE_S3_${k}`]?.trim() || "";
  const bucket = get("BUCKET");
  let endpoint = get("ENDPOINT").replace(/\/+$/, "");
  if (endpoint && !/^https?:\/\//i.test(endpoint)) endpoint = `https://${endpoint}`;
  if (endpoint && bucket && endpoint.endsWith(`/${bucket}`)) endpoint = endpoint.slice(0, -(bucket.length + 1));
  const accessKeyId = cleanKey(get("ACCESS_KEY_ID"));
  const secretAccessKey = cleanKey(get("SECRET_ACCESS_KEY"));
  const region = get("REGION") || /^https?:\/\/s3\.([a-z0-9-]+)\.backblazeb2\.com/i.exec(endpoint)?.[1] || "";
  const missing = [["ENDPOINT", endpoint], ["BUCKET", bucket], ["ACCESS_KEY_ID", accessKeyId], ["SECRET_ACCESS_KEY", secretAccessKey], ["REGION", region]].filter(([, v]) => !v).map(([k]) => `OFFSITE_S3_${k}`);
  if (missing.length) throw new Error(`Missing setting${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}`);
  return { bucket, endpoint, region, accessKeyId, secretAccessKey };
}

// ── AWS Signature Version 4 for one S3 PUT (path-style) ────────────────────────────────────────────────────────
const sha256hex = (data) => createHash("sha256").update(data).digest("hex");
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
/** RFC 3986 escaping of each part of the key; "/" between parts stays. */
const encodeKey = (key) => key.split("/").map((p) => encodeURIComponent(p).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join("/");

/**
 * The headers (Authorization included) for PUT <endpoint>/<bucket>/<key>. `headers` are extra ones to sign
 * (content-md5, content-type); the body's SHA-256 is signed too.
 */
export function signPut({ endpoint, region, bucket, accessKeyId, secretAccessKey }, key, bodySha256Hex, headers, now = new Date()) {
  const url = new URL(endpoint);
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const path = `${url.pathname.replace(/\/+$/, "")}/${encodeKey(bucket)}/${encodeKey(key)}`;
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: url.host, "x-amz-content-sha256": bodySha256Hex, "x-amz-date": amzDate };
  const names = Object.keys(all).sort();
  const canonical = ["PUT", path, "", ...names.map((n) => `${n}:${all[n]}`), "", names.join(";"), bodySha256Hex].join("\n");
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonical)].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), "s3"), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(toSign).digest("hex");
  return {
    url: `${url.protocol}//${url.host}${path}`,
    headers: { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` },
  };
}

function send(method, url, headers, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = (u.protocol === "http:" ? http : https).request(u, { method, headers: { ...headers, "content-length": body.length }, timeout: 300_000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end(body);
  });
}

/** An S3 error's code and message (<Code>…</Code><Message>…</Message>), or its HTTP status. */
function s3Error(res) {
  const code = /<Code>([^<]+)<\/Code>/.exec(res.body)?.[1];
  const message = /<Message>([^<]+)<\/Message>/.exec(res.body)?.[1];
  const hint = /Malformed Access Key|InvalidAccessKeyId|InvalidKeyId/i.test(`${code} ${message}`) ? " (check OFFSITE_S3_ACCESS_KEY_ID is the key's keyID)"
    : /SignatureDoesNotMatch/i.test(`${code}`) ? " (check OFFSITE_S3_SECRET_ACCESS_KEY is the key's applicationKey)"
    : /AccessDenied|Unauthorized/i.test(`${code} ${message}`) || res.status === 403 ? " (check the key is for this bucket, may write, and its file name prefix allows backups/)"
    : "";
  return `${code ? `${code}: ` : ""}${message ?? `HTTP ${res.status}`}${hint}`;
}

/** Copies `data` to the cloud under `key` and checks the fingerprint it answers with. */
export async function putChecked(settings, key, data) {
  const md5 = createHash("md5").update(data).digest();
  const signed = signPut(settings, key, sha256hex(data), { "content-md5": md5.toString("base64"), "content-type": "application/octet-stream" });
  const res = await send("PUT", signed.url, signed.headers, data);
  if (res.status < 200 || res.status >= 300) throw new Error(s3Error(res));
  const etag = String(res.headers.etag ?? "").replace(/"/g, "").trim().toLowerCase();
  if (/^[0-9a-f]{32}$/.test(etag) && etag !== md5.toString("hex")) throw new Error(`the cloud's copy of ${key} isn't the file sent`);
  return /^[0-9a-f]{32}$/.test(etag) ? "fingerprint matched" : "accepted with its fingerprint";
}

// ── Telling Crewdesk ───────────────────────────────────────────────────────────────────────────────────────────
export async function report(env, result) {
  const base = env.CREWDESK_URL?.trim().replace(/\/+$/, "");
  const token = env.CREWDESK_REPORT_TOKEN?.trim();
  if (!base || !token) return "not reported (CREWDESK_URL or CREWDESK_REPORT_TOKEN isn't set)";
  const body = Buffer.from(JSON.stringify({ source: "bigcapital", trigger: env.TRIGGER === "manual" ? "manual" : "nightly", ...result }));
  try {
    const res = await send("POST", `${base}/api/backup-report`, { "content-type": "application/json", authorization: `Bearer ${token}` }, body);
    return res.status >= 200 && res.status < 300 ? "reported to Crewdesk" : `Crewdesk refused the report (HTTP ${res.status})`;
  } catch (err) {
    return `couldn't reach Crewdesk (${err.message})`;
  }
}

const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

/** Keeps the newest `keep` encrypted copies in `dir` that start with `prefix`. */
async function pruneLocal(dir, prefix, keep) {
  const names = (await readdir(dir)).filter((n) => n.startsWith(`${prefix}-`) && n.endsWith(".enc")).sort().reverse();
  for (const n of names.slice(keep)) await rm(join(dir, n), { force: true });
  return Math.max(0, names.length - keep);
}

/** The whole run: encrypt, keep, copy, report. Returns what happened (and never throws). */
export async function run(dumpPath, env = process.env, now = new Date()) {
  const notes = [];
  const prefix = env.BACKUP_NAME?.trim() || "bigcapital";
  const name = `${basename(dumpPath).replace(/\.enc$/, "")}.enc`;
  let bytes = 0;
  const tiers = [];
  try {
    if (env.DUMP_FACTS) notes.push(`Dumped ${env.DUMP_FACTS}.`);
    const plain = await readFile(dumpPath);
    const enc = encryptBuffer(plain, loadPublicKey(env.BACKUP_PUBLIC_KEY));
    bytes = enc.length;
    const encPath = join(dirname(dumpPath), name);
    await writeFile(encPath, enc, { mode: 0o600 });
    notes.push(`Encrypted with the backup key (${mb(bytes)}).`);
    const pruned = await pruneLocal(dirname(dumpPath), prefix, Number(env.KEEP_LOCAL ?? 7) || 7);
    notes.push(`Kept on the droplet too${pruned ? `; ${pruned} older cleared` : ""}.`);
    const settings = offsiteSettings(env);
    const problems = [];
    for (const tier of backupTiers(now)) {
      try {
        const how = await putChecked(settings, `backups/${tier}/${name}`, enc);
        tiers.push(tier);
        if (tiers.length === 1) notes.push(`Backblaze B2: copied and ${how}.`);
      } catch (err) {
        problems.push(`⚠ Backblaze B2 (${tier}): ${err.message}`);
      }
    }
    if (tiers.length) notes.push(`Backblaze B2 keeps it in: ${tiers.join(", ")}.`);
    notes.push(...problems);
    const ok = problems.length === 0;
    const result = { ok, bytes, name, notes, tiers, error: ok ? null : problems[0].replace(/^⚠ /, "") };
    result.reported = await report(env, result);
    return result;
  } catch (err) {
    const result = { ok: false, bytes, name, notes, tiers, error: err.message };
    result.reported = await report(env, result);
    return result;
  }
}

async function main(argv) {
  if (argv[0] === "--fail") {
    const result = { ok: false, bytes: 0, name: null, notes: [], tiers: [], error: argv[1] || "The backup failed" };
    console.log(`${new Date().toISOString()} failed: ${result.error}; ${await report(process.env, result)}`);
    return 1;
  }
  if (!argv[0]) {
    console.error("Usage: node upload.mjs <dump.sql.gz> | --fail <message>");
    return 2;
  }
  await stat(argv[0]);
  const result = await run(argv[0]);
  for (const n of result.notes) console.log(`${new Date().toISOString()} ${n}`);
  console.log(`${new Date().toISOString()} ${result.ok ? "OK" : `FAILED: ${result.error}`}; ${result.reported}`);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (err) => {
    console.error(`${new Date().toISOString()} FAILED: ${err.message}`);
    process.exit(1);
  });
}
