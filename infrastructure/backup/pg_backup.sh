#!/bin/sh
set -eu

: "${PGHOST:=postgres}"
: "${PGPORT:=5432}"
: "${PGDATABASE:?PGDATABASE is required}"
: "${PGUSER:?PGUSER is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
: "${BACKUP_KEY_DIR:?BACKUP_KEY_DIR must point to the separately mounted key ring}"
: "${BACKUP_KEY_ID:?BACKUP_KEY_ID is required}"
: "${BACKUP_DIR:=/backups}"
: "${BACKUP_REMOTE_DIR:?BACKUP_REMOTE_DIR must be a mounted remote destination}"
: "${BACKUP_REMOTE_ID:?BACKUP_REMOTE_ID is required}"
: "${BACKUP_RETENTION_DAYS:?BACKUP_RETENTION_DAYS is required}"
: "${BACKUP_MIN_GENERATIONS:?BACKUP_MIN_GENERATIONS is required}"

case "$PGDATABASE" in
    ''|*[!A-Za-z0-9_.-]*) echo "PGDATABASE contains unsupported characters" >&2; exit 2 ;;
esac
case "$BACKUP_KEY_ID" in
    ''|*[!A-Za-z0-9_.-]*) echo "BACKUP_KEY_ID contains unsupported characters" >&2; exit 2 ;;
esac
case "$BACKUP_REMOTE_ID" in
    ''|*[!A-Za-z0-9_.-]*) echo "BACKUP_REMOTE_ID contains unsupported characters" >&2; exit 2 ;;
esac
for value_name in BACKUP_RETENTION_DAYS BACKUP_MIN_GENERATIONS; do
    eval "value=\${$value_name}"
    case "$value" in ''|*[!0-9]*) echo "$value_name must be a positive integer" >&2; exit 2 ;; esac
    if [ "$value" -lt 1 ]; then
        echo "$value_name must be at least 1" >&2
        exit 2
    fi
done

umask 077
if [ ! -d "$BACKUP_KEY_DIR" ]; then
    echo "Backup key ring directory does not exist" >&2
    exit 2
fi
if [ ! -d "$BACKUP_REMOTE_DIR" ]; then
    echo "Remote backup destination is not mounted or does not exist" >&2
    exit 2
fi
key_dir=$(cd "$BACKUP_KEY_DIR" && pwd -P)
mkdir -p "$BACKUP_DIR"
backup_dir=$(cd "$BACKUP_DIR" && pwd -P)
remote_dir=$(cd "$BACKUP_REMOTE_DIR" && pwd -P)
key_file="$key_dir/$BACKUP_KEY_ID"
remote_marker="$remote_dir/.urqr-backup-target"

case "$backup_dir/" in "$remote_dir/"*) echo "Local staging must be outside the remote backup directory" >&2; exit 2 ;; esac
case "$remote_dir/" in "$backup_dir/"*) echo "Remote backup storage must be outside local staging" >&2; exit 2 ;; esac
case "$key_dir/" in
    "$backup_dir/"*|"$remote_dir/"*)
        echo "The key ring must be stored outside backup and remote directories" >&2
        exit 2
        ;;
esac
case "$backup_dir/" in "$key_dir/"*) echo "The local backup directory must be outside the key ring" >&2; exit 2 ;; esac
case "$remote_dir/" in "$key_dir/"*) echo "The remote backup directory must be outside the key ring" >&2; exit 2 ;; esac
if ! chmod 700 "$backup_dir"; then
    echo "Could not restrict local backup scratch directory permissions" >&2
    exit 2
fi

if [ ! -f "$key_file" ] || [ ! -s "$key_file" ]; then
    echo "Encryption key file is missing or empty for key ID $BACKUP_KEY_ID" >&2
    exit 2
fi
key_mode=$(stat -c '%a' "$key_file" 2>/dev/null || true)
case "$key_mode" in
    400|600) ;;
    *) echo "Encryption key $BACKUP_KEY_ID must have owner-only mode 400 or 600 (found ${key_mode:-unknown})" >&2; exit 2 ;;
esac
if [ ! -f "$remote_marker" ] || [ "$(cat "$remote_marker")" != "$BACKUP_REMOTE_ID" ]; then
    echo "Remote backup destination identity check failed" >&2
    exit 2
fi

stamp=$(date -u +%Y%m%dT%H%M%SZ)
id_file=$(mktemp "$remote_dir/.urqr-backup-id.XXXXXX")
backup_id=${id_file##*.}
rm -f "$id_file"
name="urqr-${PGDATABASE}-${stamp}-${backup_id}.sql.gz.enc"
local_encrypted="$backup_dir/.$name.tmp"
local_checksum="$backup_dir/.$name.sha256.tmp"
local_meta="$backup_dir/.$name.meta.tmp"
raw="$backup_dir/.${name}.sql"
compressed="$backup_dir/.${name}.sql.gz"
verify_compressed="$backup_dir/.${name}.verify.gz"
remote_archive="$remote_dir/$name"
remote_archive_stage="$remote_archive.partial.$$"
remote_checksum_stage="$remote_archive.sha256.partial.$$"
remote_meta_stage="$remote_archive.meta.partial.$$"
success_tmp="$remote_dir/.urqr-last-success.partial.$$"
published=0
cleanup() {
    rm -f "$id_file" "$remote_archive_stage" "$remote_checksum_stage" "$remote_meta_stage" \
        "$success_tmp" "$local_encrypted" "$local_checksum" "$local_meta" "$raw" "$compressed" "$verify_compressed"
    if [ "$published" -ne 1 ]; then
        rm -f "$remote_archive" "$remote_archive.sha256" "$remote_archive.meta"
    fi
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

pg_dump --no-owner --no-privileges --host="$PGHOST" --port="$PGPORT" \
    --username="$PGUSER" --dbname="$PGDATABASE" --format=plain --file="$raw"
if [ ! -s "$raw" ]; then
    echo "pg_dump produced an empty SQL dump" >&2
    exit 1
fi
gzip -c "$raw" > "$compressed"
gzip -t "$compressed"
openssl enc -aes-256-cbc -salt -pbkdf2 -iter 600000 -md sha256 \
    -pass "file:$key_file" -in "$compressed" -out "$local_encrypted"
if [ ! -s "$local_encrypted" ]; then
    echo "encrypted backup is empty" >&2
    exit 1
fi

# Verify the just-created ciphertext can be opened with its declared key before publishing it.
openssl enc -d -aes-256-cbc -salt -pbkdf2 -iter 600000 -md sha256 \
    -pass "file:$key_file" -in "$local_encrypted" -out "$verify_compressed"
gzip -t "$verify_compressed"
digest=$(sha256sum "$local_encrypted" | awk '{print $1}')
printf '%s  %s\n' "$digest" "$name" > "$local_checksum"
printf 'key_id=%s\ncreated_at=%s\nformat=sql.gz.enc\n' "$BACKUP_KEY_ID" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$local_meta"

# Stage all three files remotely. A successful checksum comparison is required before
# atomically publishing the archive and updating the remote last-success marker.
cp "$local_encrypted" "$remote_archive_stage"
cp "$local_checksum" "$remote_checksum_stage"
cp "$local_meta" "$remote_meta_stage"
remote_digest=$(sha256sum "$remote_archive_stage" | awk '{print $1}')
if [ "$remote_digest" != "$digest" ] || [ ! -s "$remote_archive_stage" ]; then
    echo "Remote backup checksum verification failed; success marker was not updated" >&2
    exit 1
fi
mv "$remote_archive_stage" "$remote_archive"
mv "$remote_checksum_stage" "$remote_archive.sha256"
mv "$remote_meta_stage" "$remote_archive.meta"

# Re-check the published remote object, not just its staging file.
expected=$(awk 'NR == 1 {print $1}' "$remote_archive.sha256")
actual=$(sha256sum "$remote_archive" | awk '{print $1}')
if [ -z "$expected" ] || [ "$actual" != "$expected" ]; then
    echo "Published remote backup checksum verification failed; success marker was not updated" >&2
    exit 1
fi

success_tmp="$remote_dir/.urqr-last-success.partial.$$"
date -u +%s > "$success_tmp"
mv "$success_tmp" "$remote_dir/.urqr-last-success"
published=1

verified_archive() {
    candidate=$1
    [ -s "$candidate" ] && [ -s "$candidate.sha256" ] && [ -s "$candidate.meta" ] || return 1
    expected=$(awk 'NR == 1 {print $1; exit}' "$candidate.sha256") || return 1
    case "$expected" in ''|*[!0-9a-f]*) return 1 ;; esac
    [ "${#expected}" -eq 64 ] || return 1
    actual=$(sha256sum "$candidate" 2>/dev/null) || return 1
    actual=${actual%% *}
    [ "$actual" = "$expected" ] || return 1
    format=$(awk -F= '$1 == "format" {print $2; exit}' "$candidate.meta") || return 1
    key_id=$(awk -F= '$1 == "key_id" {print $2; exit}' "$candidate.meta") || return 1
    [ "$format" = "sql.gz.enc" ] || return 1
    case "$key_id" in ''|*[!A-Za-z0-9_.-]*) return 1 ;; esac
    return 0
}

# Count only archive generations whose metadata and remote bytes verify. Corrupt or
# incomplete files are retained for investigation and never satisfy the minimum.
verified_count=0
for candidate in "$remote_dir"/urqr-"$PGDATABASE"-*.sql.gz.enc; do
    [ -f "$candidate" ] || continue
    if verified_archive "$candidate"; then
        verified_count=$((verified_count + 1))
    fi
done

# The operator supplies the retention age and minimum. Do not remove a generation
# while doing so would leave fewer than that number of verified remote archives.
find "$remote_dir" -maxdepth 1 -type f -name "urqr-${PGDATABASE}-*.sql.gz.enc" -mtime "+$BACKUP_RETENTION_DAYS" -print | sort |
while IFS= read -r old_archive; do
    [ -n "$old_archive" ] || continue
    if [ "$verified_count" -le "$BACKUP_MIN_GENERATIONS" ]; then
        break
    fi
    if ! verified_archive "$old_archive"; then
        continue
    fi
    rm -f "$old_archive" "$old_archive.sha256" "$old_archive.meta"
    verified_count=$((verified_count - 1))
done

printf 'Published encrypted backup %s to verified remote target %s (%s bytes); last-success updated\n' \
    "$name" "$BACKUP_REMOTE_ID" "$(wc -c < "$remote_archive" | tr -d ' ')"
