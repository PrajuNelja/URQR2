#!/bin/sh
set -eu

: "${PGHOST:?PGHOST is required}"
: "${PGPORT:=5432}"
: "${PGDATABASE:?PGDATABASE must name an isolated restore target}"
: "${PGUSER:?PGUSER is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
: "${BACKUP_KEY_DIR:?BACKUP_KEY_DIR must point to the separately mounted key ring}"
: "${RESTORE_CONFIRM:?Set RESTORE_CONFIRM=I_UNDERSTAND to restore into the selected database}"
: "${RESTORE_TARGET_CONFIRM:?Set RESTORE_TARGET_CONFIRM to the exact host:port/database identity shown in this runbook}"

if [ "$RESTORE_CONFIRM" != "I_UNDERSTAND" ]; then
    echo "RESTORE_CONFIRM must equal I_UNDERSTAND" >&2
    exit 2
fi
if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
    echo "Usage: RESTORE_CONFIRM=I_UNDERSTAND $0 /path/to/backup.sql.gz.enc" >&2
    exit 2
fi
case "$PGDATABASE" in ''|*[!A-Za-z0-9_.-]*) echo "PGDATABASE contains unsupported characters" >&2; exit 2 ;; esac
target_identity="$PGHOST:$PGPORT/$PGDATABASE"
if [ "$RESTORE_TARGET_CONFIRM" != "$target_identity" ]; then
    echo "Restore target confirmation does not match $target_identity; no data was changed" >&2
    exit 2
fi

archive=$1
checksum="$archive.sha256"
metadata="$archive.meta"
if [ ! -s "$checksum" ]; then
    echo "Backup checksum file is missing: $checksum" >&2
    exit 1
fi
if [ ! -s "$metadata" ]; then
    echo "Backup metadata file is missing: $metadata" >&2
    exit 1
fi
expected=$(awk 'NR == 1 {print $1}' "$checksum")
case "$expected" in ''|*[!0-9a-f]*) echo "Backup checksum file is invalid" >&2; exit 1 ;; esac
if [ "${#expected}" -ne 64 ]; then
    echo "Backup checksum file is invalid" >&2
    exit 1
fi
actual=$(sha256sum "$archive" | awk '{print $1}')
if [ "$actual" != "$expected" ]; then
    echo "Encrypted backup checksum does not match" >&2
    exit 1
fi

key_id=$(awk -F= '$1 == "key_id" {print $2; exit}' "$metadata")
case "$key_id" in
    ''|*[!A-Za-z0-9_.-]*) echo "Backup metadata has an invalid key ID" >&2; exit 1 ;;
esac
format=$(awk -F= '$1 == "format" {print $2; exit}' "$metadata")
if [ "$format" != "sql.gz.enc" ]; then
    echo "Backup metadata has an unsupported format" >&2
    exit 1
fi
if [ ! -d "$BACKUP_KEY_DIR" ]; then
    echo "Backup key ring directory does not exist" >&2
    exit 2
fi
key_dir=$(cd "$BACKUP_KEY_DIR" && pwd -P)
archive_dir=$(cd "$(dirname "$archive")" && pwd -P)
case "$key_dir/" in "$archive_dir/"*) echo "The key ring must be stored outside the backup directory" >&2; exit 2 ;; esac
case "$archive_dir/" in "$key_dir/"*) echo "The backup directory must be outside the key ring" >&2; exit 2 ;; esac
key_file="$key_dir/$key_id"
if [ ! -f "$key_file" ] || [ ! -s "$key_file" ]; then
    echo "Encryption key file is missing for backup key ID $key_id" >&2
    exit 2
fi
key_mode=$(stat -c '%a' "$key_file" 2>/dev/null || true)
case "$key_mode" in
    400|600) ;;
    *) echo "Encryption key $key_id must have owner-only mode 400 or 600 (found ${key_mode:-unknown})" >&2; exit 2 ;;
esac

# Refuse a populated target before writing. This checks relations, user schemas,
# functions and standalone user types; the caller must create a fresh isolated DB.
relation_count=$(psql --host="$PGHOST" --port="$PGPORT" --username="$PGUSER" \
    --dbname="$PGDATABASE" --tuples-only --no-align --set=ON_ERROR_STOP=1 \
    --command="SELECT (SELECT count(*) FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')) + (SELECT count(*) FROM pg_namespace AS n WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'public') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%') + (SELECT count(*) FROM pg_proc AS p JOIN pg_namespace AS n ON n.oid = p.pronamespace WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%') + (SELECT count(*) FROM pg_type AS t JOIN pg_namespace AS n ON n.oid = t.typnamespace WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND t.typrelid = 0 AND t.typelem = 0);")
case "$relation_count" in ''|*[!0-9]*) echo "Could not verify that restore target is empty" >&2; exit 1 ;; esac
if [ "$relation_count" -ne 0 ]; then
    echo "Restore target $PGDATABASE is not empty ($relation_count user objects); no data was changed" >&2
    exit 3
fi

umask 077
compressed=$(mktemp "${TMPDIR:-/tmp}/urqr-restore.XXXXXX")
sql=$(mktemp "${TMPDIR:-/tmp}/urqr-restore.XXXXXX")
trap 'rm -f "$compressed" "$sql"' EXIT HUP INT TERM
if ! openssl enc -d -aes-256-cbc -salt -pbkdf2 -iter 600000 -md sha256 \
    -pass "file:$key_file" -in "$archive" -out "$compressed"; then
    echo "Backup decryption failed with key ID $key_id" >&2
    exit 4
fi
if ! gzip -t "$compressed"; then
    echo "Backup decryption or gzip integrity check failed with key ID $key_id" >&2
    exit 4
fi
gzip -dc "$compressed" > "$sql"
if [ ! -s "$sql" ]; then
    echo "Decrypted SQL backup is empty" >&2
    exit 4
fi

if ! psql --host="$PGHOST" --port="$PGPORT" --username="$PGUSER" --dbname="$PGDATABASE" \
    --single-transaction --set=ON_ERROR_STOP=1 --file="$sql"; then
    echo "Restore failed; PostgreSQL rolled back the single transaction" >&2
    exit 5
fi
printf 'Restored verified encrypted backup into isolated target %s@%s:%s/%s using key ID %s\n' \
    "$PGUSER" "$PGHOST" "$PGPORT" "$PGDATABASE" "$key_id"
