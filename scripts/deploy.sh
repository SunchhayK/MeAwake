#!/usr/bin/env bash
# Builds, runs versioned Drizzle migrations, starts the MeAwake container, and verifies /api/health.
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

PORT="${MEAWAKE_PORT:-3010}"
CONTAINER="${CONTAINER_NAME:-meawake-prod}"

echo "[deploy] Building ${CONTAINER} (${MEAWAKE_ENV:-production})..."
docker compose build meawake migrate

echo "[deploy] Running database migrations..."
docker compose --profile tools run --rm migrate npm run db:migrate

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
