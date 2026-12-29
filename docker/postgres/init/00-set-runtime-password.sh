#!/bin/bash
set -e
: "${APP_RUNTIME_PASSWORD:?Set a runtime password}"
psql -X -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv runtime_password APP_RUNTIME_PASSWORD
CREATE ROLE app_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS
  PASSWORD :'runtime_password';
SQL
