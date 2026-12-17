/**
 * Backups: the nightly encrypted database backup, its copies, and the checks on them (Settings → Backups).
 *
 * The first copy goes to the files bucket (Cloudflare R2) under backups/, newest 30 kept. The second goes to another
 * company's cloud (Backblaze B2, the OFFSITE_S3_* settings) with a key that can only add files, into a bucket that
 * locks each file against deletion for 30 days. That key can't delete anything, so how long each copy is kept there
 * is the bucket's lifecycle rules: one rule per folder below.
 */

/** Second-cloud folders a nightly backup goes into, by how long they're kept. */
export const BACKUP_TIERS = ["daily", "weekly", "monthly", "yearly"] as const;
export type BackupTier = (typeof BACKUP_TIERS)[number];

/** Days each second-cloud folder keeps a file (the bucket's lifecycle rules: hide after this many days, then delete). */
export const OFFSITE_KEEP_DAYS: Record<BackupTier | "code", number> = { daily: 31, weekly: 92, monthly: 370, yearly: 2560, code: 400 };

/** Which folders the backup made on `date` (UTC) goes into: every night daily; Sundays weekly; the 1st monthly; January 1 yearly. */
export function backupTiers(date: Date): BackupTier[] {
  const tiers: BackupTier[] = ["daily"];
  if (date.getUTCDay() === 0) tiers.push("weekly");
  if (date.getUTCDate() === 1) tiers.push("monthly");
  if (date.getUTCDate() === 1 && date.getUTCMonth() === 0) tiers.push("yearly");
  return tiers;
}

/** No backup for this many hours: the office is told. */
export const BACKUP_LATE_HOURS = 26;
/** A test restore is made this often (days): the night after the last one is this old. */
export const RESTORE_TEST_EVERY_DAYS = 28;

/** "bigcapital": a night of Bigcapital's own backup, reported by its droplet. */
export type BackupRunKind = "backup" | "files" | "code" | "restore_test" | "bigcapital";

export type BackupRunView = {
  id: string;
  kind: BackupRunKind;
  trigger: "nightly" | "manual";
  startedAt: string;
  finishedAt: string | null;
  /** null while it's running. */
  ok: boolean | null;
  bytes: number | null;
  name: string | null;
  /** What it found, in words, one line each (warnings start with "⚠"). */
  notes: string[];
  error: string | null;
};

export type BackupStatus = {
  /** Encrypted backups are set up (BACKUP_PUBLIC_KEY), where the first copy goes, and whether the second cloud is set up. */
  setUp: {
    encrypted: boolean; firstCopy: "Cloudflare R2" | "the server's folder"; secondCloud: boolean; secondCloudBucket: string | null;
    /** What the second cloud's key looks like (lengths and kind, never the key), and whether that looks right. */
    secondCloudKey: { ok: boolean; text: string } | null;
    /** The backup public key (BACKUP_PUBLIC_KEY): it only locks backups, so it's shown, e.g. for Bigcapital's setup. */
    publicKey: string | null;
  };
  /** ok: a good backup in the last 26 hours with both copies checked; late: none in 26 hours; problem: the last one, a copy or a test restore failed. */
  state: "ok" | "late" | "problem" | "not set up";
  headline: string;
  lastBackup: BackupRunView | null;
  lastGoodAt: string | null;
  lastRestoreTest: BackupRunView | null;
  nextRestoreTest: string | null;
  files: { copied: number; bytes: number; lastRun: BackupRunView | null };
  code: { lastRun: BackupRunView | null };
  /**
   * Bigcapital's nightly backup (its droplet reports each night). `expected` once BIGCAPITAL_BACKUP_TOKEN is set;
   * `late` when no good night has come for over BACKUP_LATE_HOURS since the first report.
   */
  bigcapital: { expected: boolean; lastRun: BackupRunView | null; lastGoodAt: string | null; late: boolean };
  running: BackupRunKind | null;
  runs: BackupRunView[];
  /** The nightly hour (UTC) and how long the second cloud keeps each folder. */
  hourUtc: number;
  keepDays: typeof OFFSITE_KEEP_DAYS;
};
