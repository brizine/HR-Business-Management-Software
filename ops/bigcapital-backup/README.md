# Bigcapital's nightly backup

Runs on the Bigcapital droplet, every night at 09:30 UTC (about 3:30 AM in Oklahoma):

1. `backup.sh` finds Bigcapital's MySQL container and dumps every database in it (not MySQL's own) in one consistent
   snapshot, with the root password the container already has. The dump must unzip, end with "Dump completed" and
   have tables.
2. `upload.mjs` (in a `node:22-alpine` container, so nothing is installed on the droplet) locks the dump with
   Crewdesk's backup public key, in Crewdesk's own backup format, keeps the newest 7 locked copies in
   `/var/backups/bigcapital`, and copies the night's file to Backblaze B2 under `backups/daily/` (plus `weekly/` on
   Sundays, `monthly/` on the 1st, `yearly/` on January 1), with its MD5 so a damaged upload is refused. The plain
   dump is deleted.
3. It reports to Crewdesk (`POST /api/backup-report`, with `BIGCAPITAL_BACKUP_TOKEN`): Settings → Backups shows the
   night, and the office is told when a night fails or none comes for over a day.

## Setting it up (once)

In Backblaze, make an application key named `bigcapital-server`: bucket `prospray-crewdesk-backups`, **Write Only**,
file name prefix `backups/`. Then, on the droplet as root (DigitalOcean's droplet console is fine):

```bash
curl -fsSL https://raw.githubusercontent.com/brizine/HR-Business-Management-Software/main/ops/bigcapital-backup/install.sh | bash
```

It asks for the key's keyID and applicationKey and for the backup public key (Crewdesk's Settings → Backups shows
it under **Backup key**, with a Copy button), saves them in
`/opt/bigcapital-backup/backup.env` (root only), prints the token to add to Crewdesk's DigitalOcean settings as
`BIGCAPITAL_BACKUP_TOKEN`, adds `/etc/cron.d/bigcapital-backup` and runs the first backup. Running it again updates
the scripts and keeps the settings. The log is `/var/log/bigcapital-backup.log`; run a backup by hand with
`/opt/bigcapital-backup/backup.sh`.

## Restoring one

On your own computer, with the private backup key:

```bash
pnpm backup:decrypt bigcapital-2026-12-18T09-30-00.sql.gz.enc
```

That gives `bigcapital-….sql.gz`, the SQL of every Bigcapital database (`CREATE DATABASE` included). Copy it to the
droplet and load it into Bigcapital's MySQL container (this replaces the databases in it):

```bash
gunzip -c bigcapital-2026-12-18T09-30-00.sql.gz | docker exec -i bigcapital-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot'
```

Then restart Bigcapital's containers. The droplet's own DigitalOcean backups (daily, kept 7 days) are the quicker way
back for a broken droplet; these copies are for anything worse.
