# Running Crewdesk on DigitalOcean

Crewdesk runs on DigitalOcean **App Platform** as one container (the `Dockerfile` at the top of the repo) that serves
the website and the API (under `/api`) on one address, with a **Managed PostgreSQL** database beside it. Uploaded
files and the nightly encrypted backups go to a **Cloudflare R2** bucket. The owner's step-by-step guide for the
move from SiteGround is the doc "Moving Crewdesk to DigitalOcean"; this page is the technical reference.

```
https://management.prospray.net          → website (staff, managers, QR scan pages, careers page)
https://management.prospray.net/api/...  → API (used by the website and the phone app)
```

DigitalOcean's screens change from time to time, so a few labels may differ slightly from these.

## What runs where

| Part | Where | Notes |
| --- | --- | --- |
| Crewdesk (website + API) | App Platform service, built from the repo's `Dockerfile`, branch `production` | 1 GB memory, **1 instance** (see "One copy runs the timers"). Health check: `/api/health` |
| Database | Managed PostgreSQL 17, same region | Daily backups with point-in-time restore, plus Crewdesk's own nightly encrypted backup |
| Uploaded files and backups | Cloudflare R2 bucket | Files are encrypted by Crewdesk before they leave it (`ENCRYPTION_KEY`) |
| DNS for prospray.net | Cloudflare | `management` points at the App Platform app |
| Bigcapital | Its own droplet (unchanged) | `books.prospray.net` |

GitHub's checks still decide what goes live: the repo's Action tests every push to `main` and moves `production`
forward only when they pass; App Platform deploys whenever `production` moves (**Autodeploy** on).

## Settings (environment variables)

Set these on the App Platform service (Settings → Environment Variables), marking secrets **Encrypt**:

| Name | Value |
| --- | --- |
| `DATABASE_URL` | `${<database>.DATABASE_URL}`: the attached database's own address (App Platform fills it in) |
| `DATABASE_CA_CERT` | `${<database>.CA_CERT}`: the database's certificate. Crewdesk checks the connection against it |
| `JWT_SECRET`, `ENCRYPTION_KEY`, `JOBS_SECRET` | **Exactly** as on the old server. A new `ENCRYPTION_KEY` can't open existing files or two-factor secrets |
| `WEB_URL` | `https://management.prospray.net` |
| `PUBLIC_API_URL` | `https://management.prospray.net/api` |
| `CORS_ORIGINS` | `https://management.prospray.net` |
| `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | The R2 bucket and its API token. `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com` |
| `BACKUP_PUBLIC_KEY` | As on the old server (backups go to the bucket under `backups/`) |
| `OFFSITE_S3_ENDPOINT`, `OFFSITE_S3_REGION`, `OFFSITE_S3_BUCKET`, `OFFSITE_S3_ACCESS_KEY_ID`, `OFFSITE_S3_SECRET_ACCESS_KEY` | The second cloud (Backblaze B2): its endpoint (`https://s3.us-east-005.backblazeb2.com`), region (`us-east-005`), bucket and a **Write Only** key for that bucket. Encrypt the two key values. Each night's backup goes there under `backups/daily/` (and `weekly/`, `monthly/`, `yearly/`), new uploaded files under `files/`, the deployed code under `code/`. The bucket's lifecycle rules decide how long each folder is kept (Settings → Backups lists them) |
| `BIGCAPITAL_BACKUP_TOKEN` | The token the Bigcapital droplet's nightly backup reports with (`ops/bigcapital-backup/install.sh` makes it and prints it once). Encrypt it. Without it, Crewdesk doesn't take Bigcapital's reports and doesn't expect them |
| `RESTORE_TEST_DATABASE` (optional) | The scratch database the 4-weekly test restore uses (default `crewdesk_restore_test`). The database login must be allowed to create and drop it (`doadmin` is) |
| `CODE_REPO`, `CODE_BRANCH` (optional) | Where the code copy comes from (default `brizine/HR-Business-Management-Software`, branch `production`) |
| `SITE_DEPLOY_HOOK` | The public website's Cloudflare Pages deploy hook (see `apps/website/README.md`). Encrypt it. Crewdesk asks it for a new build a minute after lawn tips, website facts or job postings change |
| everything else | As on the old server: `SMTP_URL`, `SMTP_BULK_URL` or `EMAIL_BULK_STREAM`, `EMAIL_FROM`, Stripe, Talkroute/Twilio, `ANTHROPIC_API_KEY`, traffic keys… |

Don't set `PORT` (the container uses 8080), `UPLOAD_DIR` or `BACKUP_DIR`: on App Platform nothing on the container's
own disk survives a deploy, so files and backups must be in the bucket. No cron jobs are needed: the 5-minute checks
and the nightly backup (in the hour `BACKUP_HOUR_UTC`, default 8 = about 2 AM in Oklahoma) run inside Crewdesk.

## One copy runs the timers

Scheduled texts and emails, reminders, the 5-minute checks, webhooks and the nightly backup run only in the copy of
Crewdesk that holds a PostgreSQL advisory lock (`apps/api/src/lib/leader.ts`). During a deploy App Platform starts
the new version before stopping the old one: the new copy waits, and takes over the timers about 10 seconds after
the old one stops, so nothing is sent twice. `/api/health` shows `"timers": "running"` or `"waiting"`. Keep the
service at **one instance**: a second would only ever wait.

## Moving from SiteGround

1. **Files first, while still on SiteGround.** Add the `S3_*` settings there and keep `UPLOAD_DIR`. Crewdesk then
   puts new files in the bucket and reads older ones from the folder, copying each up as it's opened
   (`/api/health` shows `"files": "bucket (moving from the server's folder)"`; if it shows just `"bucket"`,
   `UPLOAD_DIR` isn't set and the older files can't be found: take the `S3_*` settings off again). `S3_ENDPOINT` is
   `https://<account id>.r2.cloudflarestorage.com`; if it's pasted with the bucket's name on the end, as Cloudflare's
   bucket page shows it, Crewdesk takes the name off, and spaces around any of the values are ignored. Copy the rest
   from a Mac or PC (the first line asks for `JOBS_SECRET` without showing it or keeping it in the shell's history;
   asking every 15 seconds also keeps SiteGround from pausing the app, which it does after half a minute without a
   request):
   ```
   printf "Jobs secret: "; read -s JS; echo
   while :; do r=$(curl -s -X POST -H "X-Jobs-Secret: $JS" https://management.prospray.net/api/jobs/copy-uploads); echo "$(date +%T) $r"; case "$r" in *'"running":true'*) sleep 15;; *) break;; esac; done
   ```
   Each answer says how far it got (`total`, `copied`, `already`, `failed`); the loop stops when the copy has
   finished (`"running":false`) or on any other answer (a wrong secret answers `Not found`). If the app was restarted
   part-way, the next call starts afresh and counts what was already copied under `already`. Once finished, it keeps
   showing that result; `?again=1` on the address copies once more. Copying twice is harmless.
2. **Build the new server** with the settings above (a test address is fine: `*.ondigitalocean.app`). It starts on
   an empty database.
3. **Make the old server read-only:** set `MAINTENANCE=on` on SiteGround and redeploy. Pages still open; anything
   that would change data answers "Crewdesk is moving… try again shortly" (HTTP 503), and its timers stop, so
   nothing it sends after the last backup is sent again by the new server. The phone app keeps stop actions and
   photos and sends them later by itself.
4. **Last backup** on the old server (it goes to the bucket under `backups/`):
   ```
   curl -s -X POST -H "X-Jobs-Secret: YOUR_JOBS_SECRET" https://management.prospray.net/api/jobs/backup
   ```
5. **Restore it on the new server:** App Platform → the app → **Console**:
   ```
   npm run backup:restore
   ```
   It takes the newest backup in the bucket, asks for the backup private key (paste every line, from `-----BEGIN`
   to `-----END`) and its passphrase, and replaces the new database's tables with the backup's. Neither the key nor
   the passphrase is saved. `npm run backup:list` lists the backups; `npm run backup:restore -- <name>` restores a
   given one; a database that already holds a company is only replaced with `-- --replace`.
6. **Restart** the app (Actions → Restart), sign in on its test address and check it.
7. **Point `management.prospray.net` at the app** (Settings → Domains on App Platform, then the record at Cloudflare).
   `/api/health` on the address answers from the new server once DNS has moved (its `build` matches the latest).
8. Leave the old server read-only until DNS has settled everywhere (a day), then stop it.

To go back before step 7: set `MAINTENANCE` off on SiteGround and redeploy; nothing on the old server changed.

## Building it yourself

```
docker build -t crewdesk .
docker run -p 8080:8080 --env-file my.env crewdesk
```

`PG_MAJOR` (default 17) picks the PostgreSQL client used for backups and restores; it must be the database's version
or newer. `NODE_IMAGE` swaps the base image (a mirror, if Docker Hub is out of reach). The image is about 2.4 GB.
