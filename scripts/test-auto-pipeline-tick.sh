#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/pipeline-tick-test.XXXXXX")"
cleanup() {
  pg_ctl -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
initdb -D "$tmp/data" -A trust --no-locale -E UTF8 >/dev/null
mkdir "$tmp/socket"
pg_ctl -D "$tmp/data" -l "$tmp/postgres.log" -o "-c listen_addresses='' -k $tmp/socket" -w start >/dev/null
psql -X -h "$tmp/socket" -d postgres -v ON_ERROR_STOP=1 -f "$root/tests-sql/auto-pipeline-tick.test.sql"

export PGHOST="$tmp/socket" PGDATABASE=postgres
psql -X -q -v ON_ERROR_STOP=1 -c "insert into vault.decrypted_secrets values ('auto_pipeline_tick_flags_v1','{\"pipeline\":true,\"multiplatform\":true,\"instagram\":true}');" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -f "$root/docs/sql/2026-12-25_auto_pipeline_tick_guard.sql" >/dev/null
cd "$root"
./node_modules/.bin/tsx --conditions=react-server tests-sql/auto-pipeline-parity.ts
