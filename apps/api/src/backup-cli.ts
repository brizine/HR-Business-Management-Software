/**
 * Backup commands (run from the repo root):
 *   pnpm backup:keygen                        make a key pair (once; keep the private key offline)
 *   pnpm backup:run                           make an encrypted backup now (needs DATABASE_URL, BACKUP_PUBLIC_KEY)
 *   pnpm backup:decrypt <file.enc> [key.pem]  decrypt a backup, then restore it with pg_restore
 *   pnpm backup:list                          the backups kept (bucket or BACKUP_DIR), newest first
 *   pnpm backup:restore [name|file] [--replace]
 *       puts a backup into this server's database (DATABASE_URL): the newest kept one, a named one, or a file.
 *       Asks for the private key (pasted) and its passphrase; neither is saved. Made for moving servers: run it in
 *       the new server's console (DigitalOcean App Platform → the app → Console). A database that already has a
 *       company in it is only replaced with --replace.
 */
import { readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { backupTime, clearDatabase, companiesIn, decryptFileToFile, fetchBackup, generateBackupKeys, listBackups, restoreDump, runBackup } from "./lib/backup";

/** Reads a line without echoing it (for passphrases). */
async function secret(prompt: string) {
  const hidden = new Writable({ write(_chunk, _enc, cb) { cb(); } });
  const rl = createInterface({ input: process.stdin, output: hidden, terminal: !!process.stdin.isTTY });
  process.stdout.write(prompt);
  const answer = await rl.question("");
  rl.close();
  process.stdout.write("\n");
  return answer;
}

/** The private key, pasted into the console: every line from -----BEGIN to -----END. Kept in memory only. */
async function pastedKey() {
  console.log("Paste the backup private key (all the lines, from -----BEGIN to -----END), then press Enter:");
  const rl = createInterface({ input: process.stdin, terminal: false });
  const lines: string[] = [];
  for await (const line of rl) {
    if (!lines.length && !line.includes("-----BEGIN")) continue;
    lines.push(line.trim());
    if (line.includes("-----END")) break;
  }
  rl.close();
  if (!lines.length) throw new Error("No private key was pasted.");
  return lines.join("\n") + "\n";
}

const [command, ...args] = process.argv.slice(2);

if (command === "keygen") {
  const passphrase = process.env.BACKUP_PASSPHRASE ?? (await secret("Passphrase to protect the private key (recommended; Enter for none): "));
  if (passphrase && !process.env.BACKUP_PASSPHRASE && (await secret("Type it again: ")) !== passphrase) {
    console.error("Passphrases didn't match.");
    process.exit(1);
  }
  const { publicKey, privateKeyPem } = generateBackupKeys(passphrase || undefined);
  const file = args[0] ?? "crewdesk-backup-private-key.pem";
  await writeFile(file, privateKeyPem, { mode: 0o600 });
  console.log(`
Private key saved to ${file}.
  • Keep it OFF the server: a password manager, an encrypted USB drive, or a printed copy in a safe.
  • Without it (and its passphrase) backups can't be opened. Nobody can recover it for you.

Add this to the server's environment variables as BACKUP_PUBLIC_KEY:

${publicKey}
`);
} else if (command === "run") {
  const result = await runBackup();
  console.log(`Backup saved: ${result.location} (${(result.bytes / 1024).toFixed(0)} KB); removed ${result.pruned} old backup(s).`);
} else if (command === "decrypt") {
  const [input, keyFile = "crewdesk-backup-private-key.pem"] = args;
  if (!input) {
    console.error("Usage: pnpm backup:decrypt <backup.dump.enc> [private-key.pem]");
    process.exit(1);
  }
  const pem = await readFile(keyFile, "utf8");
  const passphrase = pem.includes("ENCRYPTED") ? (process.env.BACKUP_PASSPHRASE ?? (await secret("Private key passphrase: "))) : undefined;
  const output = input.replace(/\.enc$/, "");
  await decryptFileToFile(input, output, pem, passphrase);
  if (/\.sql\.gz$/.test(output)) {
    // A Bigcapital backup (ops/bigcapital-backup): MySQL's SQL, every database in it.
    console.log(`Decrypted to ${output}: Bigcapital's MySQL databases. Load it into Bigcapital's MySQL container (this replaces those databases):\n  gunzip -c ${output} | docker exec -i bigcapital-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot'`);
  } else {
    console.log(`Decrypted to ${output}. Restore it into an empty database with:\n  pg_restore --no-owner -d "postgres://USER:PASSWORD@HOST:5432/DATABASE" ${output}`);
  }
} else if (command === "list") {
  const names = await listBackups();
  if (!names.length) console.log("No backups kept yet.");
  for (const n of names) console.log(`${n}   (${backupTime(n)?.toISOString().replace("T", " ").slice(0, 16) ?? "?"} UTC)`);
} else if (command === "restore") {
  const replace = args.includes("--replace");
  const pick = args.find((a) => !a.startsWith("--"));
  const local = pick && existsSync(pick) ? pick : null;
  const name = local ? basename(local) : pick ?? (await listBackups())[0];
  if (!name) {
    console.error("No backups kept yet: make one on the old server first (its cron, or pnpm backup:run).");
    process.exit(1);
  }
  const companies = await companiesIn();
  if (companies > 0 && !replace) {
    console.error(`This database already has ${companies} compan${companies === 1 ? "y" : "ies"} in it. To replace everything in it with the backup, run the same command with --replace.`);
    process.exit(1);
  }
  console.log(`Restoring ${name}${backupTime(name) ? ` (made ${backupTime(name)!.toISOString().replace("T", " ").slice(0, 16)} UTC)` : ""}.`);
  const pem = process.env.BACKUP_PRIVATE_KEY_FILE ? await readFile(process.env.BACKUP_PRIVATE_KEY_FILE, "utf8") : await pastedKey();
  const passphrase = pem.includes("ENCRYPTED") ? (process.env.BACKUP_PASSPHRASE ?? (await secret("Private key passphrase: "))) : undefined;
  const enc = local ?? join(tmpdir(), name);
  const dump = join(tmpdir(), name.replace(/\.enc$/, "") + ".restore");
  try {
    if (!local) { console.log("Downloading it…"); await fetchBackup(name, enc); }
    console.log("Decrypting…");
    await decryptFileToFile(enc, dump, pem, passphrase);
    console.log("Replacing the database's tables with the backup's…");
    await clearDatabase();
    await restoreDump(dump);
    console.log(`\n✔ Restored ${name}. Restart the app so it starts from the restored data (App Platform: Actions → Restart).`);
  } finally {
    if (!local) await rm(enc, { force: true });
    await rm(dump, { force: true });
  }
} else {
  console.log("Usage: backup-cli keygen | run | list | decrypt <file> [key.pem] | restore [name|file] [--replace]");
  process.exit(command ? 1 : 0);
}
process.exit(0);
