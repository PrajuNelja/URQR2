# PostgreSQL backup and recovery runbook

The backup container writes a compressed, encrypted `pg_dump` to a local scratch directory, copies it to a separately mounted remote destination, verifies the remote SHA-256, publishes the archive and key-ID metadata, then advances `.urqr-last-success`. It prints a successful completion only after the remote copy has been re-read and verified. The local scratch files are removed on exit. Pruning runs after the success marker and keeps the configured minimum number of generations.

## Required storage layout

- Mount `BACKUP_DIR` as private local scratch storage.
- Mount `BACKUP_REMOTE_DIR` from a remote storage system in the backup job. A plain directory on the same host is not an off-host backup. Provision `.urqr-backup-target` on the remote mount with the exact non-secret `BACKUP_REMOTE_ID` value. The scripts refuse an absent or mismatched marker.
- Mount `BACKUP_KEY_DIR` read-only from a separate secret store. Key files are named by key ID and must have owner-only mode `0400` or `0600`. Keep active and prior keys there for as long as backups encrypted with them must remain restorable. Never mount this directory under either backup directory.
- Mount the remote destination read-only for the watchdog if possible. The backup job needs write access; the watchdog only reads its identity and success marker.

The remote mount, its credentials, and the key ring must be managed separately from the database host. This repository does not configure an object-storage provider or create a physical off-host storage account.

## Production Compose wiring

`docker-compose.prod.yaml` requires explicit values for the local scratch path, mounted remote path, key-ring path, remote target ID, key ID, retention age, minimum verified generation count, and backup interval. The Compose example is in `.env.prod.example`; replace every `CHANGE_ME` value and provision all three host paths before starting the service. Keep the remote marker file at `$BACKUP_REMOTE_MOUNT/.urqr-backup-target` with the exact `BACKUP_REMOTE_ID` text.

The service uses the dedicated `BACKUP_DB_USER` role. Provision it with `pg_read_all_data` and `BYPASSRLS` so a dump includes all tenant rows, and keep it read-only. Do not use the migration identity for scheduled dumps. Restore with a separate privileged identity against a fresh isolated database; the backup container is not a restore service.

The local scratch mount can temporarily contain an unencrypted SQL dump. Restrict it to the backup job, encrypt the underlying storage, and keep it separate from the remote mount and key ring. The backup script rejects overlapping paths and removes scratch files after normal success or failure. The independent stale-backup watchdog is not run in this Compose service: schedule it from an independently operated monitoring host or service and configure its primary and secondary alert destinations there.

## Create a backup

Supply the following variables through the job's secret/configuration mechanism; do not put passwords or key material in command arguments or source control:

```text
PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD
BACKUP_DIR, BACKUP_REMOTE_DIR, BACKUP_REMOTE_ID
BACKUP_KEY_DIR, BACKUP_KEY_ID
BACKUP_RETENTION_DAYS, BACKUP_MIN_GENERATIONS
```

`BACKUP_RETENTION_DAYS` and `BACKUP_MIN_GENERATIONS` have no defaults. The values are operator policy and must be approved before production scheduling. The minimum applies to remote generations for the selected database; it does not establish how many independent storage failure domains the business requires.

Run:

```sh
pg_backup.sh
```

Each archive has a matching `.sha256` file and a `.meta` file containing the key ID, creation timestamp, and format. No encryption key is copied into either backup directory. A failed dump, encryption verification, remote copy, or checksum check exits non-zero and leaves `.urqr-last-success` unchanged. Old remote files are pruned only after successful remote verification and only while more than `BACKUP_MIN_GENERATIONS` remain.

## Independent stale-backup alert

Schedule `check_backup_health.sh` from a monitoring host or service that is independent of the database and application host. It reads only the remote success marker and sends a small JSON alert (`event`, target ID, last-success epoch, current age, configured threshold) to an HTTPS webhook. It does not query PostgreSQL. If the primary webhook fails, it tries `BACKUP_SECONDARY_ALERT_URL` when configured and exits `3` after secondary delivery so the primary delivery failure remains visible to the scheduler. If both fail it exits `4`.

Required variables:

```text
BACKUP_REMOTE_DIR, BACKUP_REMOTE_ID, BACKUP_STALE_AFTER_SECONDS, BACKUP_ALERT_URL
```

`BACKUP_STALE_AFTER_SECONDS` has no default. Configure `BACKUP_SECONDARY_ALERT_URL` for a separate escalation path. HTTP is rejected unless `BACKUP_ALERT_ALLOW_HTTP=true`, which is intended only for a local fake webhook in tests. The repo does not specify alert deadlines, retry cadence, grouping/cooldown, or escalation delay; those remain policy decisions.

## Restore and cutover

Restore only to a newly created isolated database on an isolated restore host. Set `PGDATABASE` to the target database, `RESTORE_CONFIRM=I_UNDERSTAND`, and `RESTORE_TARGET_CONFIRM` to the exact `PGHOST:PGPORT/PGDATABASE` identity after verifying the isolated target out of band. The script checks the backup checksum, reads the key ID from metadata, requires that version in the separately mounted key ring, and refuses any target with user relations before decrypting or writing. The restore runs inside a single PostgreSQL transaction. A non-empty target is left untouched.

Example sequence (replace names using the approved runbook; do not point at the primary database):

1. Provision a new isolated PostgreSQL target and verify the host/port/database identity out of band.
2. Mount the candidate remote archive and the separate key ring read-only.
3. Run `pg_restore.sh /remote/urqr-<database>-<timestamp>-<id>.sql.gz.enc` with the exact target connection variables and the matching `RESTORE_TARGET_CONFIRM` value.
4. Confirm Flyway history is complete, query `pg_class` for expected forced-RLS tables and policies, and run tenant-isolation/core read queries using the non-owner application role.
5. Record restore start/end times and recovered data timestamp. Compare them with the approved RTO/RPO before any cutover.
6. Perform a separately reviewed cutover only after the isolated checks pass. The restore script never changes application routing or promotes a database.

The RTO, RPO, acceptable data-loss window, point-in-time recovery requirement, cutover approval, and validation query set are not defined by this repository. Full backups alone do not provide PostgreSQL point-in-time recovery. Do not claim C04 or C06 compliance without the approved targets and WAL/PITR configuration where required.

## Key rotation

Create a new key file in the external key store, restrict it to owner-only access, and switch `BACKUP_KEY_ID` only after the new key has been confirmed available to restore jobs. Retain all prior key files while a retained archive refers to them. Test both the active and prior key IDs in an isolated restore, then test a missing and incorrect key. A missing key fails before restore; an incorrect key fails the decrypt/gzip verification. Never delete a prior key based only on its age.

## Retention and operator decisions

The scripts require the generation count and age to be explicit. Before production use, decide and record:

- maximum acceptable data loss (RPO) and time to usable recovery (RTO);
- minimum verified copies across independent failure domains and retention duration per store;
- whether WAL archiving and point-in-time recovery are required, and the target timeline;
- backup-failure stale threshold, alert delivery deadline, primary/secondary recipients, and escalation delay;
- the approved migration, RLS, tenant-isolation, and core-query restore checklist.

Current implementation provides encrypted full dumps and off-host-mounted copy verification. It does not configure WAL archiving, point-in-time recovery, cloud object-lock, multi-region replication, or production alert destinations.
