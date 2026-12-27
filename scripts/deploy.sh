#!/usr/bin/env bash
# Builds, quiesces app writes, backs up PostgreSQL, runs safe lossless migrations,
# starts MeAwake, and verifies /api/health.
# Run inside an environment directory (e.g. /home/ruined/Home/projects/meawake-staging or meawake-prod)
# that contains its own .env file.
set -euo pipefail

if [ ! -f .env ]; then
  echo "Missing .env in $(pwd). Create it from .env.example first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is not set in .env." >&2
  exit 1
fi

PORT="${MEAWAKE_PORT:-3010}"
CONTAINER="${CONTAINER_NAME:-meawake-prod}"
PG_CONTAINER="${PG_CONTAINER:-pg_db}"
BACKUP_FILE=""

backup_database() {
  if [ "${SKIP_BACKUP:-0}" = "1" ]; then
    echo "[deploy] SKIP_BACKUP=1 set; skipping pre-migration pg_dump backup."
    return 0
  fi

  mkdir -p backups
  chmod 700 backups
  local ts db_host
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  BACKUP_FILE="backups/pre-deploy-${CONTAINER}-${ts}.sql.gz"

  # Extract host without ever logging DATABASE_URL or credentials.
  db_host="$(printf '%s' "${DATABASE_URL}" | sed -E 's#^[^:]+://([^@]+@)?([^:/?]+).*$#\2#')"

  echo "[deploy] Backing up PostgreSQL to ${BACKUP_FILE}..."
  if docker ps --format '{{.Names}}' | grep -qx "${PG_CONTAINER}" && { [ -n "${PG_CONTAINER_FORCE:-}" ] || [ "${db_host}" = "${PG_CONTAINER}" ] || [ "${db_host}" = "localhost" ] || [ "${db_host}" = "127.0.0.1" ] || [ "${db_host}" = "host.docker.internal" ]; }; then
    local local_url
    local_url="$(printf '%s' "${DATABASE_URL}" | sed -E "s#@(${PG_CONTAINER}|host\.docker\.internal)(:[0-9]+)?/#@127.0.0.1\2/#")"
    docker exec -e PG_BACKUP_URL="${local_url}" "${PG_CONTAINER}" \
      sh -c 'pg_dump --clean --if-exists --no-owner --no-acl "$PG_BACKUP_URL"' \
      | gzip -9 > "${BACKUP_FILE}"
  elif command -v pg_dump >/dev/null 2>&1; then
    pg_dump --clean --if-exists --no-owner --no-acl "${DATABASE_URL}" \
      | gzip -9 > "${BACKUP_FILE}"
  else
    docker run --rm --network ruined_default -e PG_BACKUP_URL="${DATABASE_URL}" \
      postgres:17-alpine \
      sh -c 'pg_dump --clean --if-exists --no-owner --no-acl "$PG_BACKUP_URL"' \
      | gzip -9 > "${BACKUP_FILE}"
  fi

  chmod 600 "${BACKUP_FILE}"
  if ! gzip -t "${BACKUP_FILE}" || ! gzip -dc "${BACKUP_FILE}" | awk '/PostgreSQL database dump/{found=1} END{exit !found}'; then
    echo "[deploy] Backup verification failed for ${BACKUP_FILE}. Aborting deploy." >&2
    rm -f "${BACKUP_FILE}"
    exit 1
  fi
  echo "[deploy] Backup verified: ${BACKUP_FILE} ($(wc -c < "${BACKUP_FILE}" | tr -d ' ') bytes)."
}

echo "[deploy] Building ${CONTAINER} (${MEAWAKE_ENV:-production})..."
docker compose build meawake migrate

echo "[deploy] Stopping ${CONTAINER} briefly to quiesce database writes..."
docker compose stop meawake || true

backup_database

echo "[deploy] Running safe lossless database migration..."
if ! docker compose --profile tools run --rm migrate npm run db:migrate:safe; then
  echo "[deploy] Migration failed (transaction rolled back)." >&2
  if [ -n "${BACKUP_FILE}" ]; then
    echo "[deploy] Pre-migration backup is preserved at ${BACKUP_FILE}." >&2
  fi
  exit 1
fi

echo "[deploy] Starting ${CONTAINER} on 127.0.0.1:${PORT}..."
docker compose up -d meawake

echo "[deploy] Waiting for http://127.0.0.1:${PORT}/api/health ..."
for i in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health"; then
    echo ""
    echo "[deploy] ${CONTAINER} is healthy."
    exit 0
  fi
  sleep 1
done

echo "[deploy] Healthcheck failed for ${CONTAINER}. Recent logs:" >&2
docker logs --tail 40 "${CONTAINER}" >&2 || true
exit 1
