# Self-hosted PostgreSQL (Venuva)

Issue #206. Venuva main and dev run against a self-hosted PostgreSQL 18 on the Venuva server instead of Prisma
Postgres + Accelerate. Ventry OSS (foss) is unchanged: same image, its `DATABASE_URL` decides the driver
(`prisma+postgres://` = Accelerate, `postgresql://` = direct `@prisma/adapter-pg`), and CI still migrates it from the runner.

## Layout

| Piece | Where |
| --- | --- |
| PostgreSQL stack (own lifecycle, never touched by app deploys) | `.docker/postgres/docker-compose.yml` → `/docker/postgres` on the server |
| App stacks (join `venuva-db-main` / `venuva-db-dev`) | `.docker/venuva/docker-compose.{main,dev}.yml` |
| Connection pool | `src/lib/prisma/client.ts` (`poolConfig`) |
| Backups | `.docker/postgres/backup.sh` |
| PR previews | unchanged: each preview already runs its own disposable PostgreSQL (`docs/pr-previews.md`) |

Isolation:

- No `ports:` on the postgres service; it is only on two `internal` Docker networks with fixed subnets
  (`venuva-db-main` 172.30.10.0/24, `venuva-db-dev` 172.30.11.0/24).
- `pg_hba.conf` allows `venuva_main` → database `venuva_main` only from the main network, `venuva_dev` →
  `venuva_dev` only from the dev network, `postgres` only via the local socket (`docker exec`). Everything else is
  rejected. Dev and previews therefore cannot reach production data even with leaked credentials.
- Each role owns only its own database (non-superuser, `CONNECT` revoked from `PUBLIC`).
- If those subnets collide with an existing Docker network on the host, change them in both the `networks` and
  `pg-hba` sections.

A dedicated production instance is not needed at the current size: role/network isolation covers security, but
`PG_MEMORY` and `PG_CPUS` limit the whole instance. Dev and main share capacity. Split main out when dev load measurably affects main
latency or main needs its own maintenance window.

## Setup (once, on the Venuva server)

1. `mkdir -p /docker/postgres` and copy `.docker/postgres/docker-compose.yml`, `.env.example` (as `.env`, `chmod 600`),
   and both `backup.sh` and `import-prisma.sh` there (mode 700). Fill the three passwords (`openssl rand -hex 32`); size `PG_MEMORY` etc. to the server
   (`shared_buffers` ≈ 25 %, `effective_cache_size` ≈ 75 % of `PG_MEMORY`).
2. `docker compose up -d --wait`. The init script creates roles, databases and `pg_stat_statements` (in the
   `postgres` admin database only, so Prisma sees no drift in the app databases).
3. After the one-time import below, set `DATABASE_URL` in `/docker/venuva/.prod.env` and `.dev.env`:
   - main: `postgresql://venuva_main:<pw>@postgres:5432/venuva_main`
   - dev:  `postgresql://venuva_dev:<pw>@postgres:5432/venuva_dev`
   - optional `DATABASE_POOL_MAX` (default 10 per container). Keep the sum over all containers below `PG_MAX_CONNECTIONS`.
4. Delete the GitHub secrets `VENUVA_MAIN_DATABASE_URL` / `VENUVA_DEV_DATABASE_URL` after cutover; the workflow no longer uses them.

Deploys now build `<tag>-migrate` and run `docker compose run --rm migrate` on the server before `up -d`. A failed
migration stops the deploy and leaves the old app running.

**Order matters:** merge this change only after steps 1–3 for that environment, otherwise the migrate container
(no internet access) cannot reach the old Accelerate database and the deploy fails before `up` (old app keeps running).

## Data migration (per environment, dev first)

Use the latest trusted **custom-format** dump (plain SQL also supported) for each environment. The December 15 rehearsal imported
44 dev tables and 30 main tables. The migration image applied 19 pending migrations on main and none
on dev, reaching 79 on each. Rehearsal dumps do not include subsequent writes.

1. Record baseline latency. Pause deployments and stop all writers before the final dump.
   In `/docker/venuva` run `docker compose -f docker-compose.dev.yml stop venuva-dev` for dev or
   `docker compose -f docker-compose.main.yml stop ventry` for main.
2. With the direct Prisma Postgres URL and pg_dump 18, run
   `umask 077 && pg_dump -Fc -n public --no-publications "$OLD_DIRECT_URL" > final.dump`.
   Confirm success and transfer the file privately to the database host.
3. In `/docker/postgres` run `./import-prisma.sh dev /path/to/dev.dump` or
   `./import-prisma.sh main /path/to/prod.dump` against the corresponding **empty** database.
   Only use trusted pg_dump files with COPY data. The importer skips provider extensions, ownership,
   grants and the managed publication. It checks each COPY row count against an exact SQL count before
   committing. A failure rolls back the import. Keep dumps outside Git and Docker build contexts.
4. Set the environment URL from setup step 3. Trigger the matching deployment workflow.
   The pipeline runs pending Prisma migrations before starting the app. Check `/api/health`,
   sign in and open an event. Test checkout in dev. Resume writes after verification.

Rollback before reopening writes by restoring the old URL and starting the previous app with the matching
Compose file. After writes resume, freeze writes and reconcile new data first. Retain the old database
read-only for 14 days.

## Backups and restore

Run `backup.sh` nightly with Docker access and an rclone crypt remote backed by separate storage.
Store the rclone configuration and recovery key securely outside the database host as well.
The script creates local custom-format dumps even if the remote is unavailable. It checks archive
catalogues, retries retained dumps and prunes local files only after successful upload. Configure remote
retention separately. Allow disk space for outages.

Use a cron host with working mail delivery. Replace the example address with the on-call mailbox.
Cron sends stderr on failures. Confirm delivery with a test run using an invalid remote and monitor
the age of the latest offsite dump independently to catch missed runs.

```cron
MAILTO=ops@example.com
BACKUP_RCLONE_REMOTE=offsite-crypt:venuva-postgres
15 3 * * * /docker/postgres/backup.sh >>/var/log/pg-backup.log
```

RPO is 24 h. Add WAL archiving (pgBackRest or wal-g) if that becomes too much.

After setup and quarterly, download a recent dump from the crypt remote and test it in a fresh database.

```bash
docker exec -u postgres postgres createdb restore_test
docker exec -i -u postgres postgres pg_restore --single-transaction --no-owner --no-acl -d restore_test < /var/backups/postgres/venuva_main_<stamp>.dump
docker exec -u postgres postgres psql -d restore_test -c 'select count(*) from _prisma_migrations'
docker exec -u postgres postgres dropdb restore_test
```

For recovery, stop writers and restore into a fresh database owned by the matching app role.
Use the command above with `--role=venuva_main` or `--role=venuva_dev` and the target database.
Verify counts and permissions before switching over. Keep the old database until verification succeeds.

## Connection pooling

Venuva builds use one `pg.Pool` per process (the Prisma client is a module singleton): max 10, 5 s connect timeout, 30 s idle,
30 s `statement_timeout`, 60 s `idle_in_transaction_session_timeout`. With two long-running app containers that is
≤ 20 connections against `max_connections=100`, so PgBouncer adds nothing. Revisit when containers × pool size
approaches `max_connections`.

## Performance and monitoring

- Slow queries (> `PG_SLOW_QUERY_MS`, default 500 ms) go to `docker logs postgres`. Bind parameters are never logged
  (`log_parameter_max_length=0`), but SQL literals can contain personal data. Restrict log access.
- Top queries:
  ```bash
  docker exec -u postgres postgres psql -c "select calls, round(mean_exec_time::numeric,1) ms, left(query,120)
    from pg_stat_statements order by total_exec_time desc limit 20"
  ```
  Reset after an index change with `select pg_stat_statements_reset()`.
- Missing indexes: `select relname, seq_scan, idx_scan from pg_stat_user_tables order by seq_scan desc limit 20`.
- Health: container healthcheck (`SELECT 1` as OS user `postgres`), and the app's `/api/health` reports the `prisma` signal and runs
  `pg_isready` against the host in `DATABASE_URL`, so the existing deploy/uptime checks alert on database failure.
- Record before/after numbers (p50/p95 of `/api/health` and the public event page) in the issue at cutover.

Durability settings (`fsync`, `synchronous_commit`, `full_page_writes`) stay at their safe defaults; PG 18 enables
data checksums on new clusters.

## Caching

Not added. Accelerate's `cacheStrategy` was never used, so removing it changes no cached path, and with a local
database most reads are a few ms. Add Redis/Next.js caching only for a route whose latency is measured to matter,
public data only (never per-user or permission-dependent results), with an environment prefix on keys and
invalidation in the mutating route. Rate limiting and stock keys must stay on a Redis without eviction.

## Updates

- Minor (18.x): bump/pull `postgres:18-alpine`, `docker compose up -d` (seconds of downtime, take a backup first).
- Major (18 → 19): new stack/volume with the new image, `backup.sh`, restore into it, switch the app's host, keep the
  old volume until verified. PG 18 images mount `/var/lib/postgresql` (data in a versioned subdirectory), so
  `pg_upgrade --link` inside the same volume is also possible.
- Renovate may propose image bumps; merge minors, treat majors as a planned migration.
