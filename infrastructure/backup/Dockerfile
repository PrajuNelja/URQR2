FROM postgres:18.7-alpine

# The official PostgreSQL Alpine image includes pg_dump/psql but not the OpenSSL CLI or curl.
RUN apk add --no-cache curl openssl

COPY pg_backup.sh pg_restore.sh check_backup_health.sh /usr/local/bin/
RUN chmod 0755 /usr/local/bin/pg_backup.sh /usr/local/bin/pg_restore.sh /usr/local/bin/check_backup_health.sh
