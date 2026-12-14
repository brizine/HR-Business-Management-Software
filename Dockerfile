# Crewdesk in one container: the website and the API (under /api) on one port, as on SiteGround.
# Built by DigitalOcean App Platform from the `production` branch (see docs/deploy-digitalocean.md); any container
# host works the same way.
#
#   docker build -t crewdesk .
#   docker run -p 8080:8080 -e DATABASE_URL=… -e JWT_SECRET=… -e ENCRYPTION_KEY=… crewdesk
#
# NODE_IMAGE: the Node.js base image (a mirror of it, if Docker Hub is out of reach).
# PG_MAJOR: the PostgreSQL client for backups and restores (pg_dump, pg_restore), from PostgreSQL's own packages.
#   It must be the database's version or newer. "debian" uses the distribution's own client instead; "none" leaves it
#   out (backups then need PG_DUMP_PATH).
ARG NODE_IMAGE=node:22-bookworm-slim
FROM ${NODE_IMAGE}

ARG PG_MAJOR=17
RUN set -eux; \
    if [ "$PG_MAJOR" != "none" ]; then \
      apt-get update; \
      apt-get install -y --no-install-recommends ca-certificates curl; \
      if [ "$PG_MAJOR" = "debian" ]; then \
        apt-get install -y --no-install-recommends postgresql-client; \
      else \
        install -d /usr/share/postgresql-common/pgdg; \
        curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc; \
        echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list; \
        apt-get update; \
        apt-get install -y --no-install-recommends "postgresql-client-$PG_MAJOR"; \
      fi; \
      rm -rf /var/lib/apt/lists/*; \
      pg_dump --version; \
    fi

WORKDIR /app
RUN corepack enable

# Dependencies first, so a code change doesn't download them again. The lockfile covers every app, the phone app's
# too, so its package.json comes along (its packages are installed, though the server never loads them).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/website/package.json apps/website/
COPY apps/mobile/package.json apps/mobile/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile

COPY . .
# The web build's own cache isn't needed to run it.
RUN pnpm build && rm -rf apps/web/.next/cache

ENV NODE_ENV=production \
    PORT=8080 \
    LOG_FILE=/tmp/crewdesk-startup.log \
    RUNS_FILE=/tmp/crewdesk-runs.json
EXPOSE 8080
# Healthy once the API answers (App Platform checks /api/health itself too).
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "apps/api/dist/start.js"]
