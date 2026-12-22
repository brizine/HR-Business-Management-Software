# Running Bigcapital on its own server

[Bigcapital](https://github.com/bigcapitalhq/bigcapital) is open-source accounting software
(invoices, bills, banking, chart of accounts, financial reports). It runs as its own program on its
own server, separate from Crewdesk. Nothing in Crewdesk depends on it.

This folder installs it with Bigcapital's **official** Docker setup, and adds
[Caddy](https://caddyserver.com) in front so it gets a free HTTPS certificate automatically.

> **License:** Bigcapital is AGPL-3.0. Running it unmodified for your own company is fine. If you
> change its code and let others use it over the web, the AGPL requires offering them your changed
> source. These scripts don't change Bigcapital's code.

## What you need

- **A small Linux server (VPS)** running Ubuntu 22.04 or 24.04, with 4 GB of memory and 2 CPUs (8 GB if
  you'll have many users), and 40 GB+ of disk. Examples: DigitalOcean, Hetzner, Linode, or Amazon
  Lightsail, at roughly $15–25 a month. Shared web hosting can't run it (no Docker), and neither can
  App Platform alongside Crewdesk.
- **A web address** for it, e.g. `books.prospray.net`, on a domain whose DNS you can change (prospray.net's DNS is
  at Cloudflare).
- **The email address** you'll sign up with. Only this address can create an account; you invite
  everyone else from inside Bigcapital.
- **(Optional) An outgoing email account (SMTP)** so Bigcapital can send invoices and invitations,
  e.g. your Google Workspace/Microsoft 365 mailbox, SendGrid or Mailgun. You can add it later.

## Step by step

1. **Create the server.** Pick Ubuntu 24.04 with 4 GB of memory. Note its IP address.
2. **Point the web address at it.** In Cloudflare: the domain → *DNS → Records → Add record*, add an
   **A record**: name `books`, value the server's IP address, **Proxy status: DNS only** (grey cloud) so
   the server can get its own HTTPS certificate. It can take a few minutes to an hour
   to take effect.
3. **Open the firewall** for web traffic (most providers allow it by default; if yours has a
   firewall panel, allow ports **80** and **443**, and **22** for SSH).
4. **Log in to the server** (`ssh root@your-server-ip`) and get this folder onto it:
   ```bash
   apt-get update && apt-get install -y git
   git clone https://github.com/<your-account>/hr-business-management-software.git
   cd hr-business-management-software/deploy/bigcapital
   ```
   (or copy just this folder over with `scp -r deploy/bigcapital root@your-server-ip:`).
5. **Run the installer** with your web address and email:
   ```bash
   sudo ./install.sh --domain books.prospray.net --admin-email you@prospray.net
   ```
   To add outgoing email now, add for example
   `--smtp-host smtp.gmail.com --smtp-port 587 --smtp-user you@prospray.net --smtp-pass 'app-password'`.

   It takes about 5–10 minutes. It installs Docker if needed, downloads Bigcapital's official setup,
   creates strong passwords, starts everything, sets up file storage, and starts HTTPS.
6. **Open `https://books.prospray.net`** and sign up with the email you gave. Then set up your
   company, chart of accounts and opening balances, and invite your bookkeeper or accountant.

## If something doesn't work

- **"This site can't be reached" / NXDOMAIN / "can't find the server":** the web address isn't
  found yet. On your computer, `nslookup books.prospray.net 8.8.8.8` should show the server's IP.
  If it does but your browser still fails, your router or internet provider is remembering the old
  "doesn't exist" answer: restart the router, or on a Mac add `8.8.8.8` and `1.1.1.1` under
  *System Settings → Wi-Fi (or Ethernet) → Details → DNS*. Phones on mobile data are a quick
  way to check the site itself is up.
- **Can't log in:** make sure you signed up first, with exactly the `--admin-email` address (it's
  the only one allowed; see `SIGNUP_ALLOWED_EMAILS` in `.env`). To list accounts:
  `docker exec bigcapital-mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" bigcapital_system -e "SELECT EMAIL, ACTIVE FROM USERS;"'`
  (table names are in capitals). Password-reset emails need outgoing email (`MAIL_…`) set up.
- **Sign-up or pages show errors:** `docker logs --tail 40 bigcapital-server`.
- **After signing up, lock sign-ups:** set `SIGNUP_DISABLED=true` in `.env`, then
  `./bigcapital.sh restart`. Invite everyone else from inside Bigcapital.

## Everyday use

From the install folder (`/opt/bigcapital`):

| Command | What it does |
| --- | --- |
| `./bigcapital.sh status` | Shows whether everything is running |
| `./bigcapital.sh logs` / `logs server` | Shows recent logs (Ctrl+C to stop) |
| `./bigcapital.sh restart` | Restarts Bigcapital |
| `./bigcapital.sh stop` / `start` | Stops / starts it |
| `./bigcapital.sh upgrade` | Gets the newest version and updates the database |
| `./bigcapital.sh backup` | Saves the database and uploaded files to `backups/` (keeps 14) |

**Updates:** Bigcapital's setup includes an auto-update helper that checks hourly for new versions
of its server and web app. Run `./bigcapital.sh upgrade` after big releases so database changes are
applied.

**Backups: set this up.** Run a nightly backup, and copy the `backups` folder off the server
(e.g. to your provider's backup storage or cloud drive):
```bash
(crontab -l 2>/dev/null; echo "15 2 * * * /opt/bigcapital/bigcapital.sh backup >> /opt/bigcapital/backups/backup.log 2>&1") | crontab -
```
Also turn on your VPS provider's automatic server snapshots if they offer them.

## Settings

All settings are in `/opt/bigcapital/.env` (only root can read it; it holds the passwords).
After changing it, run `./bigcapital.sh restart`. Useful ones:

- `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM_ADDRESS`: outgoing email.
- `SIGNUP_ALLOWED_EMAILS`: who may sign up (set to your email). Set `SIGNUP_DISABLED=true` once
  everyone's account exists.
- `OPEN_EXCHANGE_RATE_APP_ID`: only if you use foreign currencies.

## Running the installer again

It's safe to re-run: it keeps the existing `.env` and its passwords, refreshes Bigcapital's official
files, and starts anything that isn't running.

## Connecting it to Crewdesk later

Bigcapital has an API, so Crewdesk can later post approved payroll as journal entries and work
order costs as expenses. That's a separate step; nothing here sets it up.
