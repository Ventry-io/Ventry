#!/usr/bin/env bash
# Nightly logical backup of every Venuva database. Run from cron/systemd as a user in the docker group.
#   BACKUP_DIR        local target (default /var/backups/postgres), kept BACKUP_KEEP_DAYS (default 14)
#   BACKUP_RCLONE_REMOTE  required offsite target, e.g. "offsite-crypt:venuva-postgres" (use an rclone crypt remote: dumps contain PII)
# ponytail: daily pg_dump (RPO 24h). Add WAL archiving (pgBackRest/wal-g) when a smaller RPO is needed.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/postgres}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
CONTAINER="${PG_CONTAINER:-postgres}"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"

trap 'if (( $? != 0 )); then echo "Venuva PostgreSQL backup failed on $(hostname)" >&2; fi' EXIT
[[ "$KEEP_DAYS" =~ ^[1-9][0-9]*$ ]] || { echo "Invalid BACKUP_KEEP_DAYS" >&2; exit 1; }
umask 077
mkdir -p "${BACKUP_DIR}"

for db in venuva_main venuva_dev; do
  out="${BACKUP_DIR}/${db}_${stamp}.dump"
  docker exec -u postgres "${CONTAINER}" pg_dump -Fc -d "${db}" >"${out}.tmp"
  # A dump that pg_restore cannot list is not a backup.
  docker exec -i -u postgres "${CONTAINER}" pg_restore -l >/dev/null <"${out}.tmp"
  mv "${out}.tmp" "${out}"
  echo "backup ok: ${out} ($(du -h "${out}" | cut -f1))"
done

remote=${BACKUP_RCLONE_REMOTE:?Set BACKUP_RCLONE_REMOTE to an rclone crypt remote}
if [[ "$remote" != *:* ]] || ! rclone listremotes --long | awk -v name="${remote%%:*}:" '$1 == name && $2 == "crypt" { found=1 } END { exit !found }'; then
  echo "BACKUP_RCLONE_REMOTE must use a crypt remote" >&2
  exit 1
fi

# Retry retained dumps after outages. Prune only after a successful upload.
rclone copy --include '/venuva_{main,dev}_*.dump' "$BACKUP_DIR" "$remote"
for db in venuva_main venuva_dev; do
  find "$BACKUP_DIR" -maxdepth 1 -type f -name "${db}_*.dump" -mtime "+$KEEP_DAYS" -delete
done
