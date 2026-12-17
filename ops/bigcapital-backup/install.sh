#!/bin/bash
# Sets up Bigcapital's nightly backup on the Bigcapital droplet. Run as root:
#
#   curl -fsSL https://raw.githubusercontent.com/brizine/HR-Business-Management-Software/<version>/ops/bigcapital-backup/install.sh | bash -s <version>
#
# It downloads backup.sh and upload.mjs (same version) to /opt/bigcapital-backup, asks for the Backblaze key and the
# backup public key (once; kept in /opt/bigcapital-backup/backup.env, readable by root only), makes the token Crewdesk
# checks reports with, adds the nightly job (09:30 UTC, about 3:30 AM in Oklahoma) and runs the first backup.
# Running it again updates the scripts and keeps the settings.
set -euo pipefail

REF="${1:-main}"
REPO="${BACKUP_REPO:-brizine/HR-Business-Management-Software}"
BASE="https://raw.githubusercontent.com/$REPO/$REF/ops/bigcapital-backup"
DIR="${BACKUP_HOME:-/opt/bigcapital-backup}"
DATA="${BACKUP_DATA:-/var/backups/bigcapital}"
CRON="${BACKUP_CRON_FILE:-/etc/cron.d/bigcapital-backup}"
LOG="${BACKUP_LOG:-/var/log/bigcapital-backup.log}"

say() { printf '\n%s\n' "$*"; }

[ "$(id -u)" = "0" ] || { echo "Run this as root (put sudo in front, or use the droplet console)."; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "Docker isn't installed here. Is this the Bigcapital droplet?"; exit 1; }
for tool in curl openssl gzip flock; do command -v "$tool" >/dev/null 2>&1 || { echo "$tool is missing: apt-get install -y $tool"; exit 1; }; done

mkdir -p "$DIR" "$DATA"
chmod 700 "$DIR" "$DATA"
if [ -n "${BACKUP_SRC:-}" ]; then
  cp "$BACKUP_SRC/backup.sh" "$BACKUP_SRC/upload.mjs" "$DIR/"   # a local copy (testing)
else
  curl -fsSL "$BASE/backup.sh" -o "$DIR/backup.sh"
  curl -fsSL "$BASE/upload.mjs" -o "$DIR/upload.mjs"
fi
chmod 700 "$DIR/backup.sh"
chmod 600 "$DIR/upload.mjs"
say "Downloaded the backup scripts ($REF) to $DIR."

# Asks until the answer looks like what it should be. $1 prompt, $2 regex, $3 hint, $4 "secret" to hide typing.
ask() {
  local answer
  while true; do
    if [ "${4:-}" = "secret" ]; then read -rsp "$1" answer </dev/tty; echo >/dev/tty; else read -rp "$1" answer </dev/tty; fi
    answer="$(printf '%s' "$answer" | tr -d '[:space:]"'"'"'')"
    if printf '%s' "$answer" | grep -Eq "$2"; then printf '%s' "$answer"; return; fi
    echo "That doesn't look right: $3. Try again." >/dev/tty
  done
}

if [ ! -f "$DIR/backup.env" ]; then
  say "Three values, pasted one at a time (Enter after each). Nothing you paste is shown on any website."
  KEY_ID="$(ask "1. keyID of the bigcapital-server key (25 characters, starts 00): " '^[0-9a-f]{24,26}$' "a keyID is 25 letters a-f and numbers; not the key's name or applicationKey")"
  APP_KEY="$(ask "2. Its applicationKey (31 characters, starts K; hidden as you paste): " '^K[0-9A-Za-z+/]{27,33}$' "an applicationKey is about 31 characters and starts with K" secret)"
  PUBLIC_KEY="$(ask "3. The backup public key (Crewdesk: Settings → Backups → Backup key → Copy): " '^[A-Za-z0-9+/=]{40,800}$' "the public key is one line of letters, numbers, + and /")"
  TOKEN="$(openssl rand -hex 32)"
  umask 077
  cat > "$DIR/backup.env" <<EOF
# Bigcapital backup settings (root only). The scripts read these; nothing else does.
OFFSITE_S3_ENDPOINT=${INSTALL_ENDPOINT:-https://s3.us-east-005.backblazeb2.com}
OFFSITE_S3_REGION=us-east-005
OFFSITE_S3_BUCKET=prospray-crewdesk-backups
OFFSITE_S3_ACCESS_KEY_ID=$KEY_ID
OFFSITE_S3_SECRET_ACCESS_KEY=$APP_KEY
BACKUP_PUBLIC_KEY=$PUBLIC_KEY
CREWDESK_URL=${INSTALL_CREWDESK_URL:-https://management.prospray.net}
CREWDESK_REPORT_TOKEN=$TOKEN
KEEP_LOCAL=7
EOF
  chmod 600 "$DIR/backup.env"
  say "Saved the settings in $DIR/backup.env (root only)."
  say "Crewdesk needs this token to accept the reports. In DigitalOcean, open Crewdesk's app → Settings →
App-Level Environment Variables, add BIGCAPITAL_BACKUP_TOKEN with this value, tick Encrypt and Save:

    $TOKEN
"
  read -rp "Press Enter once it's saved and DigitalOcean has finished redeploying Crewdesk (about 5 minutes)... " _ </dev/tty
else
  say "Kept the settings already in $DIR/backup.env."
fi

cat > "$CRON" <<EOF
# Bigcapital's database to Backblaze, nightly at 09:30 UTC (about 3:30 AM in Oklahoma). See $DIR/backup.sh.
30 9 * * * root $DIR/backup.sh >> $LOG 2>&1
EOF
chmod 644 "$CRON"
say "Added the nightly job ($CRON)."

say "Running the first backup now (the first time also downloads Node, about a minute)..."
if TRIGGER=manual BACKUP_HOME="$DIR" BACKUP_DATA="$DATA" "$DIR/backup.sh" 2>&1 | tee -a "$LOG"; then
  say "Done. Bigcapital is backed up to Backblaze every night; Crewdesk's Settings → Backups shows each night."
else
  say "The first backup didn't work: the lines above say why. Fix that, then run:  $DIR/backup.sh"
  exit 1
fi
