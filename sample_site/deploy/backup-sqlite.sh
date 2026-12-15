#!/usr/bin/env bash
# Safe online SQLite backup.  The service and database stay up throughout.
set -euo pipefail

DB="${SAMPLE_SITE_DB:-/var/lib/sample-site/sample_site.db}"
BACKUP_DIR="${SAMPLE_SITE_BACKUP_DIR:-/var/lib/sample-site/backups}"
umask 077

if ! command -v sqlite3 >/dev/null 2>&1; then
    printf '%s\n' 'sqlite3 is required (Ubuntu: apt install sqlite3)' >&2
    exit 1
fi
if [[ ! -f "$DB" ]]; then
    printf '%s\n' 'The sample-site database does not exist yet.' >&2
    exit 1
fi

mkdir -p -- "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
stamp="$(date +%F)"
target="$BACKUP_DIR/sample-site-$stamp.db"
tmp="$BACKUP_DIR/.sample-site-$stamp.tmp.$$"
trap 'rm -f -- "$tmp"' EXIT

# .backup is SQLite's online-safe API and includes transactions in the WAL.
sqlite3 "$DB" ".backup '$tmp'"
chmod 600 "$tmp"
mv -f -- "$tmp" "$target"
trap - EXIT

# Keep the newest 14 daily snapshots; never touch anything outside this fixed pattern.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'sample-site-*.db' -mtime +14 -delete
