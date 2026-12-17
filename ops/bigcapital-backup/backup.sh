#!/bin/bash
# Bigcapital's nightly backup (run by cron on the Bigcapital droplet; see install.sh).
#
#   1. finds Bigcapital's MySQL (or MariaDB) container and dumps every database in it except MySQL's own, in one
#      consistent snapshot (--single-transaction), using the root password the container already has;
#   2. checks the dump: it unzips, its last line says the dump completed, and it has tables;
#   3. runs upload.mjs in a node:22 container: encrypt with Crewdesk's backup key, keep on the droplet, copy to
#      Backblaze, report to Crewdesk. A failure in step 1 or 2 is reported to Crewdesk too.
#
# The plain dump is deleted as soon as it's encrypted. Settings: backup.env beside this file.
set -uo pipefail

HOME_DIR="${BACKUP_HOME:-/opt/bigcapital-backup}"
DATA_DIR="${BACKUP_DATA:-/var/backups/bigcapital}"
NODE_IMAGE="${NODE_IMAGE:-node:22-alpine}"
DUMP=""

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

if [ ! -f "$HOME_DIR/backup.env" ]; then log "FAILED: $HOME_DIR/backup.env is missing (run install.sh)"; exit 1; fi
set -a
# shellcheck disable=SC1091
. "$HOME_DIR/backup.env"
set +a
export TRIGGER="${TRIGGER:-nightly}"
mkdir -p "$DATA_DIR" && chmod 700 "$DATA_DIR"
umask 077

# Settings go to the container by name only (-e NAME), so the keys never show in the process list.
node_run() {
  docker run --rm \
    -e BACKUP_PUBLIC_KEY -e OFFSITE_S3_ENDPOINT -e OFFSITE_S3_REGION -e OFFSITE_S3_BUCKET \
    -e OFFSITE_S3_ACCESS_KEY_ID -e OFFSITE_S3_SECRET_ACCESS_KEY -e CREWDESK_URL -e CREWDESK_REPORT_TOKEN \
    -e TRIGGER -e DUMP_FACTS -e KEEP_LOCAL -e BACKUP_NAME \
    -v "$HOME_DIR:$HOME_DIR:ro" -v "$DATA_DIR:$DATA_DIR" \
    "$NODE_IMAGE" node "$HOME_DIR/upload.mjs" "$@"
}

fail() {
  log "FAILED: $1"
  [ -n "$DUMP" ] && rm -f "$DUMP"
  node_run --fail "$1" || true
  exit 1
}

# One at a time.
exec 9>"$DATA_DIR/.lock"
if ! flock -n 9; then log "Another backup is still running; skipped."; exit 0; fi

command -v docker >/dev/null 2>&1 || { log "FAILED: docker isn't installed here"; exit 1; }

CONTAINER="${BIGCAPITAL_DB_CONTAINER:-}"
if [ -z "$CONTAINER" ]; then
  CONTAINER="$(docker ps --format '{{.Names}} {{.Image}}' | awk 'tolower($0) ~ /mysql|mariadb/ { print $1; exit }')"
fi
[ -n "$CONTAINER" ] || fail "Couldn't find Bigcapital's MySQL container (is Bigcapital running? Or set BIGCAPITAL_DB_CONTAINER in backup.env)"

# Runs inside the database container: its own client, its own root password.
read -r -d '' INNER <<'SH'
if command -v mariadb-dump >/dev/null 2>&1; then DUMPER=mariadb-dump; CLIENT=mariadb; else DUMPER=mysqldump; CLIENT=mysql; fi
U=root
PW="${MARIADB_ROOT_PASSWORD:-${MYSQL_ROOT_PASSWORD:-}}"
EXTRA="--routines --triggers --events"
if [ -z "$PW" ]; then U="${MARIADB_USER:-${MYSQL_USER:-}}"; PW="${MARIADB_PASSWORD:-${MYSQL_PASSWORD:-}}"; EXTRA="--triggers"; fi
if [ -z "$U" ] || [ -z "$PW" ]; then echo "the database container has no root or user password in its settings" >&2; exit 3; fi
export MYSQL_PWD="$PW"
DBS="$($CLIENT -u"$U" -N -B -e "SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT IN ('mysql','information_schema','performance_schema','sys')")" || exit 4
if [ -z "$DBS" ]; then echo "no databases found" >&2; exit 5; fi
exec $DUMPER -u"$U" --single-transaction --quick --hex-blob --no-tablespaces $EXTRA --databases $DBS
SH

DUMP="$DATA_DIR/bigcapital-$(date -u +%Y-%m-%dT%H-%M-%S).sql.gz"
log "Dumping the databases in $CONTAINER ($TRIGGER)"
docker exec "$CONTAINER" sh -c "$INNER" 2>"$DATA_DIR/dump.err" | gzip -6 > "$DUMP"
STATUS=("${PIPESTATUS[@]}")
if [ "${STATUS[0]}" != "0" ]; then fail "The database dump failed: $(tail -c 300 "$DATA_DIR/dump.err" | tr '\n' ' ')"; fi
if [ "${STATUS[1]}" != "0" ]; then fail "Couldn't compress the dump (is the disk full?)"; fi
gzip -t "$DUMP" 2>/dev/null || fail "The dump file is damaged"

LAST="$(zcat "$DUMP" | tail -n 1)"
case "$LAST" in
  *"ump completed"*) ;;
  *) fail "The dump didn't finish (its last line isn't \"Dump completed\")" ;;
esac
DBS="$(zcat "$DUMP" | grep -c '^CREATE DATABASE')"
TABLES="$(zcat "$DUMP" | grep -c '^CREATE TABLE')"
[ "$TABLES" -gt 0 ] || fail "The dump has no tables"
export DUMP_FACTS="$DBS database$([ "$DBS" = 1 ] || echo s) with $TABLES tables"
log "Dump OK: $DUMP_FACTS"

node_run "$DUMP"
RC=$?
rm -f "$DUMP" "$DATA_DIR/dump.err"
exit $RC
