#!/usr/bin/env bash
# Runs one measured test from a clean, identical starting state:
#   reset DB -> create admin -> load seed data -> record CPU/RAM -> run k6
#
#   bash perf/run-test.sh <run-name> <script.js> [extra k6 -e args...]
#   bash perf/run-test.sh load-50vu-1 load-test.js
#   bash perf/run-test.sh load-100vu  load-test.js -e VUS=100
#   bash perf/run-test.sh stress      stress-test.js
set -euo pipefail
cd "$(dirname "$0")/.."
name="$1"; script="$2"; shift 2
db="$(docker ps --format '{{.Names}}' | grep '^supabase_db_' | head -1)"

echo "== [$name] reset database"
npx supabase db reset >/dev/null 2>&1
sleep 5
echo "== [$name] create admin + seed data"
docker compose -f perf/docker-compose.yml run --rm k6 run --quiet /scripts/setup-admin.js >/dev/null 2>&1
docker exec -i "$db" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < perf/seed_perf.sql | tail -3
# Optional: an extra SQL file applied after seeding (e.g. an optimization experiment).
if [ -n "${PRE_SQL:-}" ]; then
  echo "== [$name] apply $PRE_SQL"
  docker exec -i "$db" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < "$PRE_SQL" | tail -2
fi

echo "== [$name] start $(date '+%Y-%m-%d %H:%M:%S')"
bash perf/record-stats.sh "$name" >/dev/null 2>&1 &
stats=$!
trap 'kill $stats 2>/dev/null || true' EXIT
docker compose -f perf/docker-compose.yml run --rm -e RUN_NAME="$name" "$@" k6 run --quiet "/scripts/$script" 2>&1 \
  | grep -vE '^ (Network|Container)' > "perf/results/${name}-k6.log" || true
kill $stats 2>/dev/null || true
echo "== [$name] end $(date '+%Y-%m-%d %H:%M:%S')"
cat "perf/results/${name}-row.txt" 2>/dev/null || tail -20 "perf/results/${name}-k6.log"
