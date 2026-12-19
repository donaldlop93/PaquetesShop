#!/usr/bin/env bash
set -euo pipefail

# Backup PostgreSQL en formato custom restaurable con pg_restore.
# Uso:
#   DATABASE_URL='postgresql://usuario:clave@host:5432/base' ./scripts/backup-db.sh
# Variables opcionales:
#   BACKUP_DIR (default ./backups)
#   BACKUP_RETENTION_DAYS (default 14)

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: falta DATABASE_URL" >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
umask 077
mkdir -p "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$BACKUP_DIR/paquetes_${stamp}.dump"

echo "Generando backup: $file"
pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --no-privileges --file="$file"
sha256sum "$file" > "$file.sha256"

if [[ -n "${UPLOAD_DIR:-}" && -d "${UPLOAD_DIR}" ]]; then
  uploads_archive="$BACKUP_DIR/uploads_${stamp}.tar.gz"
  tar -czf "$uploads_archive" -C "$(dirname "$UPLOAD_DIR")" "$(basename "$UPLOAD_DIR")"
  sha256sum "$uploads_archive" > "$uploads_archive.sha256"
  echo "Backup de uploads: $uploads_archive"
fi

if [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] && [[ "$RETENTION_DAYS" -gt 0 ]]; then
  find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'paquetes_*.dump' -o -name 'uploads_*.tar.gz' -o -name '*.sha256' \) -mtime +"$RETENTION_DAYS" -delete
fi

echo "Backup completado. Archivo y checksum en $BACKUP_DIR"
