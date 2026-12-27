#!/usr/bin/env bash
# One-time import of a trusted custom or plain pg_dump with COPY data into an empty Venuva database.
set -euo pipefail
[[ $# == 2 ]] || { echo "Usage: $0 dev|main file.dump|file.bak" >&2; exit 2; }
case "$1" in
  dev|main) db="venuva_$1" ;;
  *) echo "Expected dev or main" >&2; exit 2 ;;
esac

container=${PG_CONTAINER:-postgres}
dump_sql() {
  if [[ $(head -c 5 < "$1") == PGDMP ]]; then
    docker exec -i -u postgres "$container" pg_restore --no-owner --no-acl --no-publications -f - < "$1"
  else
    cat -- "$1"
  fi
}

{
dump_sql "$2" | awk -v db="$db" '
  BEGIN { print "BEGIN; SET LOCAL ROLE " db ";" }
  # Never rewrite COPY payloads, even if a field resembles SQL.
  copying {
    print
    if ($0 == "\\.") copying = 0
    else rows[table]++
    next
  }
  /^COPY public\.[A-Za-z0-9_"]+ .* FROM stdin;$/ {
    copying = 1
    table = $2
    rows[table] = 0
  }
  /^CREATE SCHEMA public;$/ { next }
  /^(CREATE EXTENSION IF NOT EXISTS|COMMENT ON EXTENSION) (prisma_postgres|pg_stat_statements) / { next }
  /^ALTER .* OWNER TO (prisma_migration|postgres);$/ { next }
  /^GRANT ALL ON SCHEMA public TO prisma_migration;$/ { next }
  /^CREATE PUBLICATION all_models FOR ALL TABLES / { next }
  /^-- PostgreSQL database dump complete$/ { complete = 1 }
  { print }
  END {
    if (copying || !complete || !("public._prisma_migrations" in rows)) {
      print "Incomplete or unsupported Prisma dump" > "/dev/stderr"
      exit 1
    }
    for (table in rows)
      printf "DO $$ BEGIN IF (SELECT count(*) FROM %s) <> %d THEN RAISE EXCEPTION \047Row count mismatch: %s\047; END IF; END $$;\n", table, rows[table], table
  }
' || exit 1
# Commit only after both the decoder and row checks succeed.
echo 'COMMIT;'
} | docker exec -i -u postgres "$container" psql -Xq -v ON_ERROR_STOP=1 -d "$db"
