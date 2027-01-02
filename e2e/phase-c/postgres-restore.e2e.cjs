const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { test } = require('node:test')

const repo = path.resolve(__dirname, '../..')
const tempBase = path.join(repo, 'tmp')
const runId = crypto.randomBytes(6).toString('hex')
const dockerPath = path.join(
  process.env.LOCALAPPDATA || 'C:/Users/CMIT/AppData/Local',
  'Programs', 'DockerDesktop', 'resources', 'bin', 'docker.exe',
)
const docker = fs.existsSync(dockerPath) ? dockerPath : 'docker'
const postgresImage = 'postgres:18.7-alpine'
const backupImage = `urqr-phase-c-backup:${runId}`
const network = `urqr-phase-c-${runId}`
const databaseContainer = `urqr-phase-c-db-${runId}`
const volumes = {
  archive: `urqr-phase-c-archive-${runId}`,
  scratch: `urqr-phase-c-scratch-${runId}`,
  keys: `urqr-phase-c-keys-${runId}`,
  emptyKeys: `urqr-phase-c-empty-keys-${runId}`,
  wrongKeys: `urqr-phase-c-wrong-keys-${runId}`,
}
const fixtureDir = path.join(tempBase, `urqr-phase-c-live-${runId}`)

function runDocker(args, { allowFailure = false, input, timeout = 120_000 } = {}) {
  const result = spawnSync(docker, args, {
    cwd: repo,
    encoding: 'utf8',
    input,
    timeout,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  })
  if (result.error) throw result.error
  const output = `${result.stdout || ''}${result.stderr || ''}`
  if (!allowFailure && result.status !== 0) {
    throw new Error(`docker ${args[0]} failed (${result.status}): ${output.slice(-5000)}`)
  }
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', output }
}

function writeEnv(file, values) {
  const text = Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n'
  fs.writeFileSync(file, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  fs.chmodSync(file, 0o600)
}

function createVolume(name) {
  runDocker(['volume', 'create', name])
}

function writeKey(volume, keyId) {
  runDocker([
    'run', '--rm', '--network', 'none', '--volume', `${volume}:/run/keys`,
    '--entrypoint', '/bin/sh', backupImage, '-c',
    `set -eu; openssl rand -hex 48 > /run/keys/${keyId}; chmod 600 /run/keys/${keyId}`,
  ])
}

function createRestoreEnv(file, password, database, targetConfirm) {
  writeEnv(file, {
    PGHOST: 'db',
    PGPORT: '5432',
    PGDATABASE: database,
    PGUSER: 'postgres',
    PGPASSWORD: password,
    BACKUP_KEY_DIR: '/run/backup-keys',
    RESTORE_CONFIRM: 'I_UNDERSTAND',
    RESTORE_TARGET_CONFIRM: targetConfirm,
  })
}

function runRestore(envFile, archivePath, keyVolume) {
  return runDocker([
    'run', '--rm', '--network', network, '--env-file', envFile,
    '--volume', `${volumes.archive}:/remote-backups:ro`,
    '--volume', `${keyVolume}:/run/backup-keys:ro`,
    '--entrypoint', '/bin/sh', backupImage,
    '/usr/local/bin/pg_restore.sh', archivePath,
  ], { allowFailure: true })
}

function psql(database, sql, user = 'postgres', quiet = true) {
  const args = ['exec', '-i', databaseContainer, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', database]
  if (quiet) args.push('-qAt')
  return runDocker(args, { input: sql }).stdout.trim()
}

function cleanup() {
  runDocker(['rm', '-f', databaseContainer], { allowFailure: true })
  runDocker(['network', 'rm', network], { allowFailure: true })
  runDocker(['volume', 'rm', '-f', ...Object.values(volumes)], { allowFailure: true })
  runDocker(['image', 'rm', '-f', backupImage], { allowFailure: true })
  const resolvedBase = path.resolve(tempBase)
  const resolvedFixture = path.resolve(fixtureDir)
  if (resolvedFixture.startsWith(resolvedBase + path.sep)) {
    fs.rmSync(resolvedFixture, { recursive: true, force: true })
  }
}

test('C01/C03/C04/C05: real PostgreSQL encrypted restore preserves tenant RLS and rejects unsafe targets', {
  timeout: 600_000,
}, () => {
  fs.mkdirSync(fixtureDir, { recursive: true })
  const postgresPassword = crypto.randomBytes(32).toString('hex')
  const backupPassword = crypto.randomBytes(32).toString('hex')
  const postgresEnv = path.join(fixtureDir, 'postgres.env')
  const backupEnv = path.join(fixtureDir, 'backup.env')
  const wrongTargetEnv = path.join(fixtureDir, 'restore-wrong-target.env')
  const restoreEnv = path.join(fixtureDir, 'restore.env')
  const missingKeyEnv = path.join(fixtureDir, 'restore-missing-key.env')
  const wrongKeyEnv = path.join(fixtureDir, 'restore-wrong-key.env')
  const remoteId = `phase-c-${runId}`
  let archiveName

  try {
    assert.ok(fs.existsSync(tempBase), 'repo tmp directory must exist for the isolated fixture')
    writeEnv(postgresEnv, { POSTGRES_PASSWORD: postgresPassword, POSTGRES_DB: 'urqr' })
    writeEnv(backupEnv, {
      PGHOST: 'db', PGPORT: '5432', PGDATABASE: 'urqr', PGUSER: 'urqr_backup',
      PGPASSWORD: backupPassword, BACKUP_DIR: '/backups', BACKUP_REMOTE_DIR: '/remote-backups',
      BACKUP_REMOTE_ID: remoteId, BACKUP_KEY_DIR: '/run/backup-keys', BACKUP_KEY_ID: 'key-v1',
      BACKUP_RETENTION_DAYS: '14', BACKUP_MIN_GENERATIONS: '1',
    })

    runDocker(['image', 'inspect', postgresImage])
    runDocker([
      'build', '--pull=false', '--tag', backupImage,
      '--file', path.join(repo, 'infrastructure', 'backup', 'Dockerfile'),
      path.join(repo, 'infrastructure', 'backup'),
    ], { timeout: 300_000 })
    runDocker(['network', 'create', '--internal', network])
    for (const volume of Object.values(volumes)) createVolume(volume)

    runDocker([
      'run', '--detach', '--name', databaseContainer, '--network', network,
      '--network-alias', 'db', '--env-file', postgresEnv, postgresImage,
    ])
    let ready = false
    let readinessOutput = ''
    for (let attempt = 0; attempt < 45; attempt += 1) {
      const probe = runDocker(['exec', databaseContainer, 'pg_isready', '-U', 'postgres', '-d', 'urqr'], {
        allowFailure: true,
      })
      if (probe.status === 0) {
        ready = true
        break
      }
      readinessOutput = probe.output
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
    }
    assert.ok(ready, `temporary PostgreSQL did not become ready: ${readinessOutput}`)

    const sourceSql = `
      CREATE ROLE urqr_backup LOGIN BYPASSRLS PASSWORD '${backupPassword}';
      CREATE ROLE urqr_app LOGIN;
      CREATE TABLE public.phase_c_orders (
        order_id bigint PRIMARY KEY,
        hotel_id text NOT NULL,
        amount numeric(10, 2) NOT NULL
      );
      ALTER TABLE public.phase_c_orders ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.phase_c_orders FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_scope ON public.phase_c_orders FOR SELECT TO urqr_app
        USING (hotel_id = current_setting('urqr.hotel_id', true));
      INSERT INTO public.phase_c_orders (order_id, hotel_id, amount)
      VALUES (1, 'hotel-a', 12.50), (2, 'hotel-b', 20.00);
      GRANT CONNECT ON DATABASE urqr TO urqr_backup, urqr_app;
      GRANT USAGE ON SCHEMA public TO urqr_backup, urqr_app;
      GRANT SELECT ON public.phase_c_orders TO urqr_backup, urqr_app;
    `
    runDocker([
      'exec', '-i', databaseContainer, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'urqr',
    ], { input: sourceSql })
    psql('postgres', 'CREATE DATABASE restore_target;', 'postgres', false)
    psql('postgres', 'CREATE DATABASE decoy_target;', 'postgres', false)

    writeKey(volumes.keys, 'key-v1')
    writeKey(volumes.wrongKeys, 'key-v1')
    runDocker([
      'run', '--rm', '--network', 'none', '--volume', `${volumes.archive}:/remote-backups`,
      '--entrypoint', '/bin/sh', backupImage, '-c',
      `printf '%s\\n' '${remoteId}' > /remote-backups/.urqr-backup-target; chmod 600 /remote-backups/.urqr-backup-target`,
    ])

    const backup = runDocker([
      'run', '--rm', '--network', network, '--env-file', backupEnv,
      '--volume', `${volumes.scratch}:/backups`,
      '--volume', `${volumes.archive}:/remote-backups`,
      '--volume', `${volumes.keys}:/run/backup-keys:ro`,
      '--entrypoint', '/bin/sh', backupImage, '/usr/local/bin/pg_backup.sh',
    ])
    archiveName = backup.output.match(/Published encrypted backup (\S+)/)?.[1]
    assert.ok(archiveName, `backup did not publish an archive: ${backup.output}`)
    const marker = runDocker([
      'run', '--rm', '--network', 'none', '--volume', `${volumes.archive}:/remote-backups:ro`,
      '--entrypoint', '/bin/sh', backupImage, '-c', 'cat /remote-backups/.urqr-last-success',
    ]).stdout.trim()
    assert.match(marker, /^\d+$/, 'successful remote verification should update the marker')

    const archivePath = `/remote-backups/${archiveName}`
    const corruptName = archiveName.replace('.sql.gz.enc', '-corrupt.sql.gz.enc')
    runDocker([
      'run', '--rm', '--network', 'none', '--volume', `${volumes.archive}:/remote-backups`,
      '--entrypoint', '/bin/sh', backupImage, '-c',
      `cp /remote-backups/${archiveName} /remote-backups/${corruptName}; ` +
        `cp /remote-backups/${archiveName}.sha256 /remote-backups/${corruptName}.sha256; ` +
        `cp /remote-backups/${archiveName}.meta /remote-backups/${corruptName}.meta; ` +
        `printf x >> /remote-backups/${corruptName}`,
    ])

    createRestoreEnv(wrongTargetEnv, postgresPassword, 'restore_target', 'db:5432/not-restore-target')
    const wrongTarget = runRestore(wrongTargetEnv, archivePath, volumes.keys)
    assert.notEqual(wrongTarget.status, 0)
    assert.match(wrongTarget.output, /confirmation does not match/)

    createRestoreEnv(restoreEnv, postgresPassword, 'restore_target', 'db:5432/restore_target')
    const corrupt = runRestore(restoreEnv, `/remote-backups/${corruptName}`, volumes.keys)
    assert.notEqual(corrupt.status, 0)
    assert.match(corrupt.output, /checksum does not match/)

    createRestoreEnv(missingKeyEnv, postgresPassword, 'restore_target', 'db:5432/restore_target')
    const missingKey = runRestore(missingKeyEnv, archivePath, volumes.emptyKeys)
    assert.notEqual(missingKey.status, 0)
    assert.match(missingKey.output, /Encryption key file is missing/)

    createRestoreEnv(wrongKeyEnv, postgresPassword, 'restore_target', 'db:5432/restore_target')
    const wrongKey = runRestore(wrongKeyEnv, archivePath, volumes.wrongKeys)
    assert.notEqual(wrongKey.status, 0)
    assert.match(wrongKey.output, /Backup decryption failed|integrity check failed/)
    assert.equal(psql('restore_target', "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';"), '0')

    psql('decoy_target', 'CREATE TABLE public.sentinel (value text); INSERT INTO public.sentinel VALUES (\'untouched\');')
    const nonemptyEnv = path.join(fixtureDir, 'restore-nonempty.env')
    createRestoreEnv(nonemptyEnv, postgresPassword, 'decoy_target', 'db:5432/decoy_target')
    const nonempty = runRestore(nonemptyEnv, archivePath, volumes.keys)
    assert.notEqual(nonempty.status, 0)
    assert.match(nonempty.output, /is not empty/)
    assert.equal(psql('decoy_target', 'SELECT value FROM public.sentinel;'), 'untouched')

    const result = runRestore(restoreEnv, archivePath, volumes.keys)
    assert.equal(result.status, 0, result.output)
    assert.equal(psql('restore_target', 'SELECT count(*) FROM public.phase_c_orders;'), '2')
    assert.equal(
      psql('restore_target', `SELECT (relrowsecurity AND relforcerowsecurity)::text FROM pg_class WHERE oid='public.phase_c_orders'::regclass;`),
      'true',
    )
    psql('restore_target', 'GRANT USAGE ON SCHEMA public TO urqr_app; GRANT SELECT ON public.phase_c_orders TO urqr_app;')
    const hotelA = psql('restore_target', "SET urqr.hotel_id='hotel-a'; SELECT count(*) FROM public.phase_c_orders;", 'urqr_app').split('\n').at(-1)
    const hotelB = psql('restore_target', "SET urqr.hotel_id='hotel-b'; SELECT count(*) FROM public.phase_c_orders;", 'urqr_app').split('\n').at(-1)
    assert.equal(hotelA, '1')
    assert.equal(hotelB, '1')
  } finally {
    cleanup()
  }
})
