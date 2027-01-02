#!/bin/sh
set -eu

: "${BACKUP_REMOTE_DIR:?BACKUP_REMOTE_DIR must be a mounted remote destination}"
: "${BACKUP_REMOTE_ID:?BACKUP_REMOTE_ID is required}"
: "${BACKUP_STALE_AFTER_SECONDS:?BACKUP_STALE_AFTER_SECONDS is required}"
: "${BACKUP_ALERT_URL:?BACKUP_ALERT_URL is required}"

case "$BACKUP_REMOTE_ID" in ''|*[!A-Za-z0-9_.-]*) echo "BACKUP_REMOTE_ID contains unsupported characters" >&2; exit 2 ;; esac
case "$BACKUP_STALE_AFTER_SECONDS" in ''|*[!0-9]*) echo "BACKUP_STALE_AFTER_SECONDS must be a positive integer" >&2; exit 2 ;; esac
if [ "$BACKUP_STALE_AFTER_SECONDS" -lt 1 ]; then
    echo "BACKUP_STALE_AFTER_SECONDS must be at least 1" >&2
    exit 2
fi

for url_name in BACKUP_ALERT_URL BACKUP_SECONDARY_ALERT_URL; do
    eval "url=\${$url_name:-}"
    [ -n "$url" ] || continue
    case "$url" in
        https://*) ;;
        http://*)
            if [ "${BACKUP_ALERT_ALLOW_HTTP:-false}" != "true" ]; then
                echo "$url_name must use HTTPS (HTTP is allowed only for local test receivers)" >&2
                exit 2
            fi
            ;;
        *) echo "$url_name must be an HTTP(S) URL" >&2; exit 2 ;;
    esac
done

remote_marker="$BACKUP_REMOTE_DIR/.urqr-backup-target"
success_file="$BACKUP_REMOTE_DIR/.urqr-last-success"
if [ ! -f "$remote_marker" ] || [ "$(cat "$remote_marker")" != "$BACKUP_REMOTE_ID" ]; then
    echo "Remote backup destination identity check failed" >&2
    exit 2
fi

now=$(date -u +%s)
last_success=null
age_seconds=$BACKUP_STALE_AFTER_SECONDS
stale=true
if [ -s "$success_file" ]; then
    last_success=$(cat "$success_file")
    case "$last_success" in ''|*[!0-9]*) echo "Last-success marker is not a valid Unix timestamp" >&2; exit 2 ;; esac
    age_seconds=$((now - last_success))
    if [ "$age_seconds" -lt 0 ]; then age_seconds=0; fi
    if [ "$age_seconds" -lt "$BACKUP_STALE_AFTER_SECONDS" ]; then stale=false; fi
fi

if [ "$stale" = false ]; then
    printf 'Backup target %s is fresh; last success age is %s seconds\n' "$BACKUP_REMOTE_ID" "$age_seconds"
    exit 0
fi

payload=$(printf '{"event":"backup_stale","target":"%s","last_success_epoch":%s,"age_seconds":%s,"threshold_seconds":%s}' \
    "$BACKUP_REMOTE_ID" "$last_success" "$age_seconds" "$BACKUP_STALE_AFTER_SECONDS")
timeout=${BACKUP_ALERT_TIMEOUT_SECONDS:-10}
case "$timeout" in ''|*[!0-9]*) echo "BACKUP_ALERT_TIMEOUT_SECONDS must be a positive integer" >&2; exit 2 ;; esac
if [ "$timeout" -lt 1 ]; then
    echo "BACKUP_ALERT_TIMEOUT_SECONDS must be at least 1" >&2
    exit 2
fi

if curl --fail --silent --show-error --max-time "$timeout" \
    --header 'Content-Type: application/json' --data "$payload" "$BACKUP_ALERT_URL" >/dev/null; then
    printf 'Stale backup alert delivered for target %s through primary channel\n' "$BACKUP_REMOTE_ID"
    exit 0
fi

echo "Primary stale-backup alert delivery failed" >&2
if [ -n "${BACKUP_SECONDARY_ALERT_URL:-}" ]; then
    if curl --fail --silent --show-error --max-time "$timeout" \
        --header 'Content-Type: application/json' --data "$payload" "$BACKUP_SECONDARY_ALERT_URL" >/dev/null; then
        printf 'Stale backup alert delivered for target %s through secondary channel; primary channel is unavailable\n' "$BACKUP_REMOTE_ID"
        exit 3
    fi
    echo "Secondary stale-backup alert delivery failed" >&2
fi
exit 4
