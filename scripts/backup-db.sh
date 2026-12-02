#!/usr/bin/env bash
# Saves a compressed copy of a database to backups/ (git-ignored).
#
#   BACKUP_DATABASE_URL='postgresql://...' scripts/backup-db.sh
#
# Use the *direct* (non-pooled) connection string. The URL is read from the
# environment, never from the command line, so it doesn't end up in shell
# history or process listings. Needs Docker (pg_dump runs in postgres:17,
# which can dump Postgres 17 and older).
set -euo pipefail

if [[ -z "${BACKUP_DATABASE_URL:-}" ]]; then
  echo "Set BACKUP_DATABASE_URL to the database's direct connection string." >&2
  exit 1
fi

cd "$(dirname "$0")/.."
mkdir -p backups
out="backups/campus-marketplace-$(date -u +%Y%m%dT%H%M%SZ).dump"

# Custom format (-Fc) is compressed and restorable with pg_restore.
docker run --rm -e BACKUP_DATABASE_URL --network host postgres:17 \
  sh -c 'pg_dump --format=custom --no-owner --no-privileges "$BACKUP_DATABASE_URL"' > "$out"

if [[ ! -s "$out" ]]; then
  rm -f "$out"
  echo "Backup failed: nothing was written." >&2
  exit 1
fi
echo "Saved $out ($(du -h "$out" | cut -f1))"
echo "Restore into an EMPTY database with:"
echo "  docker run --rm -i -e TARGET_URL postgres:17 sh -c 'pg_restore --no-owner --dbname=\"\$TARGET_URL\"' < $out"
