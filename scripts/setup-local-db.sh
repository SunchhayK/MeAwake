#!/usr/bin/env bash
# Idempotently creates the local `meawake` role and database inside the shared pg_db container.
set -euo pipefail

CONTAINER="${PG_CONTAINER:-pg_db}"
DB_NAME="${MEAWAKE_DB_NAME:-meawake}"
DB_USER="${MEAWAKE_DB_USER:-meawake}"
DB_PASSWORD="${MEAWAKE_DB_PASSWORD:-meawake_dev_local}"

psql_admin() {
  docker exec -i "$CONTAINER" psql -U postgres -v ON_ERROR_STOP=1 -qtA "$@"
}

psql_admin -d postgres -v user="$DB_USER" -v pass="$DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'user', :'pass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'user')
\gexec
SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', :'user', :'pass')
\gexec
SQL

psql_admin -d postgres -v db="$DB_NAME" -v user="$DB_USER" <<'SQL'
SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'user')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db')
\gexec
SQL

psql_admin -d "$DB_NAME" -v user="$DB_USER" <<'SQL'
SELECT format('ALTER SCHEMA public OWNER TO %I', :'user')
\gexec
SQL

echo "Local database ready: postgresql://${DB_USER}:***@localhost:5432/${DB_NAME}"
