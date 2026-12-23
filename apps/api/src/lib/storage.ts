import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { decryptFile, encryptFile } from "./crypto";
import { HttpError } from "./errors";
import { folderPath } from "./paths";
import { s3Settings } from "./s3";

/** Raw byte storage for uploaded documents (encryption is layered on top; see `storage` below). */
export interface BlobStore {
  put(key: string, data: Buffer, contentType?: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** Gone for good. A key that isn't there is no error. */
  remove(key: string): Promise<void>;
}

/**
 * Files on the server's disk. In production, point UPLOAD_DIR outside the
 * deployed code (e.g. ~/crewdesk-uploads on SiteGround: "~" is the account's home folder) so
 * redeploys don't wipe it, and include that folder in your backups.
 */
export class LocalStore implements BlobStore {
  private root: string;
  constructor(root: string) {
    this.root = folderPath(root);
  }
  private path(key: string) {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + "/")) throw new Error("Invalid storage key");
    return p;
  }
  async put(key: string, data: Buffer) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data, { mode: 0o600 });
  }
  async get(key: string) {
    return readFile(this.path(key));
  }
  async remove(key: string) {
    await rm(this.path(key), { force: true });
  }
  /** Every file's key (its path under the folder, with / between folders). */
  async keys(): Promise<string[]> {
    const out: string[] = [];
    const walk = async (dir: string, prefix: string) => {
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (e.isDirectory()) await walk(join(dir, e.name), `${prefix}${e.name}/`);
        else if (e.isFile()) out.push(`${prefix}${e.name}`);
      }
    };
    await walk(this.root, "");
    return out.sort();
  }
}

/** Any S3-compatible bucket: Amazon S3, Cloudflare R2, Backblaze B2, Wasabi… */
export class S3Store implements BlobStore {
  private client = new S3Client(s3Settings());
  constructor(private bucket: string, private prefix = "") {}
  async put(key: string, data: Buffer) {
    // Content is encrypted, so it's always stored as opaque bytes.
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: this.prefix + key, Body: data, ContentType: "application/octet-stream" }));
  }
  async get(key: string) {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.prefix + key }));
    return Buffer.from(await res.Body!.transformToByteArray());
  }
  async remove(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.prefix + key }));
  }
  async has(key: string) {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: this.prefix + key }));
      return true;
    } catch (err) {
      if (missing(err)) return false;
      throw err;
    }
  }
}

/** A bucket's "no such file" answer. */
const missing = (err: unknown) => {
  const e = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === "NoSuchKey" || e?.name === "NotFound" || e?.Code === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404;
};
/** The same from the server's folder. */
const missingOnDisk = (err: unknown) => (err as { code?: string })?.code === "ENOENT";

/** What someone opening a file is told when its record is there but its contents are not (`code` for the apps). */
export const FILE_MISSING = "This file's contents are missing from storage, so it can't be opened. If you have a copy, upload it again.";

/**
 * Moving uploaded files from the server's folder to a bucket (both UPLOAD_DIR and S3_BUCKET set): new files go to the
 * bucket; a file not in the bucket yet is read from the folder and copied up as it's read. copyUploadsToBucket copies
 * the rest. Files are kept as they are (encrypted), so a copy opens the same. Once everything is in the bucket, the
 * folder setting can go.
 */
export class MovingStore implements BlobStore {
  constructor(readonly to: { put: BlobStore["put"]; get: BlobStore["get"]; remove: BlobStore["remove"]; has(key: string): Promise<boolean> }, readonly from: LocalStore) {}
  async put(key: string, data: Buffer) {
    await this.to.put(key, data);
  }
  async get(key: string) {
    try {
      return await this.to.get(key);
    } catch (err) {
      if (!missing(err)) throw err;
      const data = await this.from.get(key);
      await this.to.put(key, data).catch(() => {});
      return data;
    }
  }
  async remove(key: string) {
    await this.to.remove(key);
    await this.from.remove(key).catch(() => {});
  }
}

export const blobStore: BlobStore = process.env.S3_BUCKET
  ? process.env.UPLOAD_DIR
    ? new MovingStore(new S3Store(process.env.S3_BUCKET.trim()), new LocalStore(process.env.UPLOAD_DIR))
    : new S3Store(process.env.S3_BUCKET.trim())
  : new LocalStore(process.env.UPLOAD_DIR ?? "./uploads");

/** Where uploaded files are kept, for the start-up log and /api/health. */
export const storageWhere = () =>
  blobStore instanceof MovingStore ? "bucket (moving from the server's folder)" : blobStore instanceof S3Store ? "bucket" : "server folder";

export type CopyProgress = { running: boolean; total: number; copied: number; already: number; failed: number; started: string | null; finished: string | null; error: string | null };
let progress: CopyProgress = { running: false, total: 0, copied: 0, already: 0, failed: 0, started: null, finished: null, error: null };

/**
 * Copies every file in the server's folder that isn't in the bucket yet (while moving: UPLOAD_DIR and S3_BUCKET both
 * set). Runs in the background; call again to see how far it got. Once it has finished, calling again shows that
 * result (running: false) rather than starting over, so whoever is waiting can see it's done; `again` copies once
 * more (only what's still missing: copying twice is harmless). If the host restarts the app, the next call starts
 * afresh and counts what was already copied under `already`.
 */
export function copyUploadsToBucket(store: BlobStore = blobStore, opts: { again?: boolean } = {}): CopyProgress {
  if (!(store instanceof MovingStore)) throw new Error("Set S3_BUCKET (and its keys) while UPLOAD_DIR is still set, then try again.");
  if (progress.running) return progress;
  if (progress.finished && !opts.again) return progress;
  progress = { running: true, total: 0, copied: 0, already: 0, failed: 0, started: new Date().toISOString(), finished: null, error: null };
  const p = progress;
  void (async () => {
    try {
      const keys = await store.from.keys();
      p.total = keys.length;
      for (const key of keys) {
        try {
          if (await store.to.has(key)) { p.already++; continue; }
          await store.to.put(key, await store.from.get(key));
          p.copied++;
        } catch {
          p.failed++;
        }
      }
    } catch (err) {
      p.error = err instanceof Error ? err.message : String(err);
    } finally {
      p.running = false;
      p.finished = new Date().toISOString();
    }
  })();
  return p;
}
export const copyProgress = () => progress;

/**
 * Uploaded documents, encrypted before they leave the app (AES-256-GCM, one
 * key per file). A copied upload folder or a leaked bucket is unreadable
 * without ENCRYPTION_KEY. Files saved before encryption existed still open.
 */
export const storage = {
  async put(key: string, data: Buffer) {
    await blobStore.put(key, encryptFile(data, key));
  },
  /**
   * A file whose contents are gone (deleted from the folder or bucket, or never copied over in a move) is "not found"
   * with words that say so, not a server error: whoever asked for it can't fix it by trying again.
   */
  async get(key: string) {
    let data: Buffer;
    try {
      data = await blobStore.get(key);
    } catch (err) {
      if (missing(err) || missingOnDisk(err)) throw new HttpError(404, FILE_MISSING, "file_missing");
      throw err;
    }
    return decryptFile(data, key);
  },
  async remove(key: string) {
    await blobStore.remove(key);
  },
};
