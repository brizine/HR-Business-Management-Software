import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { s3Settings } from "./s3";

/**
 * Where backup copies go: the files bucket (the first copy, Cloudflare R2) and the second cloud (Backblaze B2, the
 * OFFSITE_S3_* settings). Every upload carries the file's MD5 (Content-MD5): the store refuses a file that arrived
 * different, and its answer (the ETag of a plain upload is the same MD5) shows the stored copy is the one sent.
 *
 * The second cloud's key can only add files (Backblaze "Write Only"), so nothing here deletes or reads there: its
 * bucket locks each file for 30 days and its lifecycle rules remove old ones.
 */
export interface CopyTarget {
  /** In words, for the Backups page ("Backblaze B2", "Cloudflare R2"). */
  label: string;
  put(key: string, body: Buffer | { path: string; size: number }, md5: Buffer): Promise<{ etag: string | null }>;
  /** What's stored under `key` (size and ETag), or null: only where the key can read (the files bucket). */
  head?(key: string): Promise<{ size: number; etag: string | null } | null>;
}

export const md5Of = (data: Buffer) => createHash("md5").update(data).digest();
export async function md5OfFile(path: string) {
  const h = createHash("md5");
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest();
}
const cleanTag = (etag: string | undefined | null) => (etag ? etag.replace(/"/g, "").trim().toLowerCase() : null);

/** Does a store's answer show it holds the file sent? "unknown" when it didn't say (a multi-part tag, or none). */
export function tagMatches(etag: string | null, md5: Buffer): "match" | "mismatch" | "unknown" {
  if (!etag || !/^[0-9a-f]{32}$/.test(etag)) return "unknown";
  return etag === md5.toString("hex") ? "match" : "mismatch";
}

class S3Target implements CopyTarget {
  constructor(private client: S3Client, private bucket: string, readonly label: string) {}
  async put(key: string, body: Buffer | { path: string; size: number }, md5: Buffer) {
    const res = await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: Buffer.isBuffer(body) ? body : createReadStream(body.path),
      ContentLength: Buffer.isBuffer(body) ? body.length : body.size,
      ContentMD5: md5.toString("base64"),
      ContentType: "application/octet-stream",
    }));
    return { etag: cleanTag(res.ETag) };
  }
  async head(key: string) {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: Number(res.ContentLength ?? -1), etag: cleanTag(res.ETag) };
    } catch (err) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404) return null;
      throw err;
    }
  }
}

/**
 * The second cloud's settings (OFFSITE_S3_ENDPOINT, _REGION, _BUCKET, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY), trimmed as
 * pasted; an endpoint typed without https:// gets it. Null until all five are set.
 */
export function offsiteSettings(env: Record<string, string | undefined> = process.env) {
  const get = (k: string) => env[`OFFSITE_S3_${k}`]?.trim() || "";
  const bucket = get("BUCKET");
  let endpoint = get("ENDPOINT").replace(/\/+$/, "");
  if (endpoint && !/^https?:\/\//i.test(endpoint)) endpoint = `https://${endpoint}`;
  if (endpoint && bucket && endpoint.endsWith(`/${bucket}`)) endpoint = endpoint.slice(0, -(bucket.length + 1));
  const accessKeyId = get("ACCESS_KEY_ID");
  const secretAccessKey = get("SECRET_ACCESS_KEY");
  // The region is the middle of a Backblaze endpoint (s3.us-east-005.backblazeb2.com) when it isn't given.
  const region = get("REGION") || /^https?:\/\/s3\.([a-z0-9-]+)\.backblazeb2\.com/i.exec(endpoint)?.[1] || "";
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey || !region) return null;
  return { bucket, endpoint, region, accessKeyId, secretAccessKey, label: /backblazeb2\.com/i.test(endpoint) ? "Backblaze B2" : "the second cloud" };
}

let override: CopyTarget | null | undefined;
/** Tests put a pretend second cloud here (null: none set up); undefined goes back to the settings. */
export function setOffsiteTarget(t: CopyTarget | null | undefined) {
  override = t;
}

/** The second cloud, or null when it isn't set up. */
export function offsiteTarget(): CopyTarget | null {
  if (override !== undefined) return override;
  const s = offsiteSettings();
  if (!s) return null;
  // Only the checksums asked for (the MD5 above): newer S3 clients add their own by default, which not every
  // S3-compatible store takes.
  const client = new S3Client({
    region: s.region, endpoint: s.endpoint, credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  });
  return new S3Target(client, s.bucket, s.label);
}

let firstOverride: CopyTarget | null | undefined;
/** Tests put a pretend files bucket here. */
export function setFirstCopyTarget(t: CopyTarget | null | undefined) {
  firstOverride = t;
}
/** The files bucket (Cloudflare R2) as a copy target, or null when files are kept in the server's folder. */
export function firstCopyTarget(): CopyTarget | null {
  if (firstOverride !== undefined) return firstOverride;
  const bucket = process.env.S3_BUCKET?.trim();
  if (!bucket) return null;
  return new S3Target(new S3Client(s3Settings()), bucket, "Cloudflare R2");
}
