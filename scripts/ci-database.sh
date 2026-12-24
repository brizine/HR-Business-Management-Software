#!/usr/bin/env bash
# Starts the PostgreSQL that CI's tests run against: user, password and database all "crewdesk", on localhost:5432.
#
# It used to be a service container from one registry, and a run failed before its first test whenever that
# registry refused the download (Docker Hub answers shared runners with 429 when busy; Amazon's public copy with
# "Data limit exceeded"). The change then sat undeployed until someone re-ran the job by hand. So this asks each
# source in turn for the same official image, goes round twice, and if no registry answers it uses the PostgreSQL
# installed on the runner (installing it if it isn't there). The tests don't depend on which one it was.
#
# CI_DB_SOURCE picks one source, to try a path on purpose (the choice on "Run workflow"):
#   auto (the default) | ecr | gcr | hub | runner
# This only starts it. `node scripts/wait-for-db.mjs` waits until it answers.
set -uo pipefail

SOURCE="${CI_DB_SOURCE:-auto}"
NAME=crewdesk-db
declare -A IMAGE=(
  [ecr]="public.ecr.aws/docker/library/postgres:16"   # Amazon's public copy of the official image
  [gcr]="mirror.gcr.io/library/postgres:16"           # Google's copy of Docker Hub's official images
  [hub]="docker.io/library/postgres:16"               # Docker Hub itself
)
ORDER=(ecr gcr hub)

from_registry() {
  local image="${IMAGE[$1]}"
  echo "::group::Database image from $image"
  if docker pull --quiet "$image" \
    && docker run --detach --name "$NAME" --publish 5432:5432 \
         --env POSTGRES_USER=crewdesk --env POSTGRES_PASSWORD=crewdesk --env POSTGRES_DB=crewdesk "$image" >/dev/null; then
    echo "::endgroup::"
    echo "Database: started from $image"
    return 0
  fi
  docker rm --force "$NAME" >/dev/null 2>&1 || true
  echo "::endgroup::"
  echo "::warning::Couldn't get the test database's image from $image"
  return 1
}

from_runner() {
  echo "::group::Database from the runner's own PostgreSQL"
  local ok=1
  if ! command -v pg_lsclusters >/dev/null 2>&1; then
    echo "PostgreSQL isn't installed on this runner: installing it"
    sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql || ok=0
  fi
  if [ "$ok" = 1 ]; then sudo systemctl start postgresql || sudo service postgresql start || ok=0; fi
  if [ "$ok" = 1 ]; then
    # The service answers on its own socket a moment after it starts.
    for _ in $(seq 1 30); do sudo -u postgres psql -Atqc "select 1" >/dev/null 2>&1 && break; sleep 1; done
    sudo -u postgres psql -v ON_ERROR_STOP=1 -q <<'SQL' || ok=0
do $$ begin
  if not exists (select from pg_roles where rolname = 'crewdesk') then create role crewdesk login superuser password 'crewdesk'; end if;
end $$;
SQL
  fi
  if [ "$ok" = 1 ] && ! sudo -u postgres psql -Atqc "select 1 from pg_database where datname = 'crewdesk'" | grep -q 1; then
    sudo -u postgres createdb --owner crewdesk crewdesk || ok=0
  fi
  echo "::endgroup::"
  if [ "$ok" = 1 ]; then
    echo "Database: the runner's own PostgreSQL $(sudo -u postgres psql -Atqc 'show server_version')"
    return 0
  fi
  echo "::warning::Couldn't start the runner's own PostgreSQL"
  return 1
}

case "$SOURCE" in
  auto)
    for round in 1 2; do
      for key in "${ORDER[@]}"; do from_registry "$key" && exit 0; done
      [ "$round" = 1 ] && { echo "No registry answered. Trying them once more in 15 seconds."; sleep 15; }
    done
    from_runner && exit 0
    echo "::error::The test database couldn't be started from any source."
    exit 1 ;;
  ecr | gcr | hub)
    from_registry "$SOURCE" || { echo "::error::The test database couldn't be started from ${IMAGE[$SOURCE]}."; exit 1; } ;;
  runner)
    from_runner || { echo "::error::The test database couldn't be started from the runner's own PostgreSQL."; exit 1; } ;;
  *)
    echo "::error::CI_DB_SOURCE is '$SOURCE': it must be auto, ecr, gcr, hub or runner."
    exit 1 ;;
esac
