const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { after, test } = require('node:test')

const repo = path.resolve(__dirname, '../..')
const backupScript = path.join(repo, 'infrastructure', 'backup', 'pg_backup.sh')
const restoreScript = path.join(repo, 'infrastructure', 'backup', 'pg_restore.sh')
const bash = path.join(process.env.ProgramFiles || 'C:/Program Files', 'Git', 'bin', 'bash.exe')
const cygpath = path.join(process.env.ProgramFiles || 'C:/Program Files', 'Git', 'usr', 'bin', 'cygpath.exe')
const fixtures = []
const remoteId = 'phase-c-test-target'

function posixPath(windowsPath) {
  const result = spawnSync(cygpath, ['-u', windowsPath], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr || ('cygpath failed for ' + windowsPath))
  return result.stdout.trim()
}

function writeExecutable(file, contents) {
  fs.writeFileSync(file, contents, { encoding: 'utf8', mode: 0o700 })
  fs.chmodSync(file, 0o700)
}

function createKey(dir, id, material = crypto.randomBytes(48).toString('hex')) {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, id)
  fs.writeFileSync(file, material + '\n', { mode: 0o600 })
  fs.chmodSync(file, 0o600)
  return file
}

function makeFixture() {
  const testRoot = path.join(repo, 'tmp')
  fs.mkdirSync(testRoot, { recursive: true })
  const dir = fs.mkdtempSync(path.join(testRoot, 'urqr-phase-c-backup-'))
  const fixture = {
    dir,
    local: path.join(dir, 'local'),
    remote: path.join(dir, 'remote'),
    keys: path.join(dir, 'key-ring'),
    emptyKeys: path.join(dir, 'empty-key-ring'),
    wrongKeys: path.join(dir, 'wrong-key-ring'),
    mocks: path.join(dir, 'bin'),
    psqlLog: path.join(dir, 'psql-calls.log'),
    copyCount: path.join(dir, 'copy-count'),
    capture: path.join(dir, 'restored.sql'),
  }
  for (const folder of [fixture.local, fixture.remote, fixture.keys, fixture.emptyKeys, fixture.mocks]) fs.mkdirSync(folder)
  fs.writeFileSync(path.join(fixture.remote, '.urqr-backup-target'), remoteId, { mode: 0o600 })
  createKey(fixture.keys, 'key-v1')
  writeExecutable(path.join(fixture.mocks, 'pg_dump'), [
    '#!/bin/sh',
    'set -eu',
    'if [ "${QA_DUMP_FAIL:-false}" = "true" ]; then exit 9; fi',
    'output=',
    'for arg do case "$arg" in --file=*) output=${arg#--file=} ;; esac; done',
    '[ -n "$output" ] || exit 2',
    'printf "%s\\n" "CREATE TABLE qa_marker (message text);" "INSERT INTO qa_marker VALUES (\'phase-c-restored\');" > "$output"',
    '',
  ].join('\n'))
  writeExecutable(path.join(fixture.mocks, 'psql'), [
    '#!/bin/sh',
    'set -eu',
    'command_mode=false',
    'sql_file=',
    'for arg do case "$arg" in --command=*) command_mode=true ;; --file=*) sql_file=${arg#--file=} ;; esac; done',
    'if [ "$command_mode" = true ]; then',
    '  printf "%s\\n" precheck >> "$PSQL_CALL_LOG"',
    '  [ "${PSQL_PRECHECK_STATUS:-0}" = 0 ] || exit "${PSQL_PRECHECK_STATUS}"',
    '  printf "%s\\n" "${PSQL_RELATION_COUNT:-0}"',
    '  exit 0',
    'fi',
    'if [ -n "$sql_file" ]; then',
    '  printf "%s\\n" restore >> "$PSQL_CALL_LOG"',
    '  if [ "${PSQL_RESTORE_STATUS:-0}" != 0 ]; then exit "${PSQL_RESTORE_STATUS}"; fi',
    '  cat "$sql_file" > "$RESTORE_CAPTURE"',
    '  exit 0',
    'fi',
    'exit 2',
    '',
  ].join('\n'))
  writeExecutable(path.join(fixture.mocks, 'cp'), [
    '#!/bin/sh',
    'set -eu',
    'count=0',
    'if [ -f "$QA_COPY_COUNT" ]; then count=$(cat "$QA_COPY_COUNT"); fi',
    'count=$((count + 1))',
    'printf "%s\\n" "$count" > "$QA_COPY_COUNT"',
    'if [ "${QA_COPY_MODE:-normal}" = fail-first ] && [ "$count" -eq 1 ]; then exit 1; fi',
    'cat "$1" > "$2"',
    'if [ "${QA_COPY_MODE:-normal}" = corrupt-archive ]; then',
    '  case "$2" in *.sql.gz.enc.partial.*) printf "%s" corrupt >> "$2" ;; esac',
    'fi',
    '',
  ].join('\n'))
  writeExecutable(path.join(fixture.mocks, 'stat'), [
    '#!/bin/sh',
    'set -eu',
    'if [ "$1" = -c ] && [ "$2" = %a ]; then printf "%s\\n" "${QA_KEY_MODE:-600}"; exit 0; fi',
    'exit 2',
    '',
  ].join('\n'))
  writeExecutable(path.join(fixture.mocks, 'openssl'), [
    '#!/bin/bash',
    'set -eu',
    'args=()',
    'read_pass=false',
    'for arg do',
    '  if [ "$read_pass" = true ]; then',
    '    case "$arg" in file:/c/*) arg="file:$(cygpath -w "${arg#file:}")" ;; esac',
    '    read_pass=false',
    '  fi',
    '  args+=("$arg")',
    '  if [ "$arg" = -pass ]; then read_pass=true; fi',
    'done',
    'exec /usr/bin/openssl.exe "${args[@]}"',
    '',
  ].join('\n'))
  fixtures.push(fixture)
  return fixture
}

function baseEnvironment(fixture, extra = {}) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !/^(PG|BACKUP_|RESTORE_|QA_|PSQL_|AWS_|AZURE_|GOOGLE_|RAZORPAY_|SAAS_)/i.test(name)))
  return {
    ...inherited,
    PGHOST: '127.0.0.1',
    PGPORT: '5432',
    PGDATABASE: 'qa_db',
    PGUSER: 'qa_backup',
    PGPASSWORD: 'synthetic-test-password',
    BACKUP_DIR: posixPath(fixture.local),
    BACKUP_REMOTE_DIR: posixPath(fixture.remote),
    BACKUP_REMOTE_ID: remoteId,
    BACKUP_KEY_DIR: posixPath(fixture.keys),
    BACKUP_KEY_ID: 'key-v1',
    BACKUP_RETENTION_DAYS: '7',
    BACKUP_MIN_GENERATIONS: '2',
    RESTORE_CONFIRM: 'I_UNDERSTAND',
    RESTORE_TARGET_CONFIRM: '127.0.0.1:5432/qa_db',
    PSQL_RELATION_COUNT: '0',
    PSQL_CALL_LOG: posixPath(fixture.psqlLog),
    RESTORE_CAPTURE: posixPath(fixture.capture),
    QA_COPY_COUNT: posixPath(fixture.copyCount),
    QA_KEY_MODE: '600',
    ...extra,
  }
}

function quotePosix(value) {
  return "'" + value.replace(/'/g, "'\\''") + "'"
}

function run(fixture, script, args = [], extra = {}) {
  const command = 'export PATH=' + quotePosix(posixPath(fixture.mocks)) + ':$PATH; exec ' +
    [posixPath(script), ...args].map(quotePosix).join(' ')
  return spawnSync(bash, ['-lc', command], {
    cwd: repo,
    env: baseEnvironment(fixture, extra),
    encoding: 'utf8',
    timeout: 120_000,
  })
}

function archives(fixture) {
  return fs.readdirSync(fixture.remote)
    .filter(name => /^urqr-qa_db-.*\.sql\.gz\.enc$/.test(name))
    .map(name => path.join(fixture.remote, name))
}

function checksum(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function readKeyId(archive) {
  return fs.readFileSync(archive + '.meta', 'utf8').match(/^key_id=(.+)$/m)?.[1]
}

function clearRestoreEvidence(fixture) {
  fs.rmSync(fixture.psqlLog, { force: true })
  fs.rmSync(fixture.capture, { force: true })
}

after(() => {
  for (const fixture of fixtures) {
    const root = path.resolve(repo, 'tmp') + path.sep
    const target = path.resolve(fixture.dir)
    assert.ok(target.startsWith(root), 'refusing to clean outside OS temp directory')
    assert.ok(path.basename(target).startsWith('urqr-phase-c-backup-'), 'unexpected test temp directory')
    fs.rmSync(target, { recursive: true, force: true })
  }
})

test('C01 failed and corrupted remote copies do not advance success; verified copy restores through the DB client', () => {
  assert.ok(fs.existsSync(bash), 'Git Bash was not found at ' + bash)
  assert.ok(fs.existsSync(cygpath), 'cygpath was not found at ' + cygpath)
  const fixture = makeFixture()
  for (const mode of ['fail-first', 'corrupt-archive']) {
    fs.rmSync(fixture.copyCount, { force: true })
    const failed = run(fixture, backupScript, [], { QA_COPY_MODE: mode })
    assert.notEqual(failed.status, 0, failed.stdout + failed.stderr)
    assert.equal(fs.existsSync(path.join(fixture.remote, '.urqr-last-success')), false)
    assert.deepEqual(archives(fixture), [])
    assert.equal(fs.readdirSync(fixture.remote).some(name => name.includes('.partial.')), false)
    assert.deepEqual(fs.readdirSync(fixture.local), [])
  }
  const created = run(fixture, backupScript)
  assert.equal(created.status, 0, created.stderr || created.stdout)
  assert.match(created.stdout, /Published encrypted backup .* to verified remote target/)
  const [archive] = archives(fixture)
  assert.ok(archive)
  assert.equal(fs.readFileSync(archive + '.sha256', 'utf8').trim().split(/\s+/)[0], checksum(archive))
  assert.equal(readKeyId(archive), 'key-v1')
  assert.equal(fs.readFileSync(archive).includes(Buffer.from('phase-c-restored')), false)
  assert.deepEqual(fs.readdirSync(fixture.local), [])
  const restored = run(fixture, restoreScript, [posixPath(archive)])
  assert.equal(restored.status, 0, restored.stderr || restored.stdout)
  assert.match(fs.readFileSync(fixture.capture, 'utf8'), /INSERT INTO qa_marker VALUES \('phase-c-restored'\)/)
  assert.deepEqual(fs.readFileSync(fixture.psqlLog, 'utf8').trim().split(/\r?\n/), ['precheck', 'restore'])
})

test('C03 old and current key IDs survive rotation while missing, wrong, and exposed keys fail closed', () => {
  const fixture = makeFixture()
  createKey(fixture.keys, 'key-v2')
  const first = run(fixture, backupScript, [], { BACKUP_KEY_ID: 'key-v1' })
  const second = run(fixture, backupScript, [], { BACKUP_KEY_ID: 'key-v2' })
  assert.equal(first.status, 0, first.stderr || first.stdout)
  assert.equal(second.status, 0, second.stderr || second.stdout)
  const byKey = new Map(archives(fixture).map(archive => [readKeyId(archive), archive]))
  assert.ok(byKey.has('key-v1'))
  assert.ok(byKey.has('key-v2'))
  for (const keyId of ['key-v1', 'key-v2']) {
    clearRestoreEvidence(fixture)
    const restored = run(fixture, restoreScript, [posixPath(byKey.get(keyId))])
    assert.equal(restored.status, 0, restored.stderr || restored.stdout)
    assert.match(fs.readFileSync(fixture.capture, 'utf8'), /phase-c-restored/)
  }
  clearRestoreEvidence(fixture)
  const missing = run(fixture, restoreScript, [posixPath(byKey.get('key-v1'))], {
    BACKUP_KEY_DIR: posixPath(fixture.emptyKeys),
  })
  assert.equal(missing.status, 2, missing.stdout + missing.stderr)
  assert.match(missing.stderr, /Encryption key file is missing/)
  assert.equal(fs.existsSync(fixture.capture), false)
  assert.equal(fs.existsSync(fixture.psqlLog), false)
  clearRestoreEvidence(fixture)
  createKey(fixture.wrongKeys, 'key-v1')
  const wrong = run(fixture, restoreScript, [posixPath(byKey.get('key-v1'))], {
    BACKUP_KEY_DIR: posixPath(fixture.wrongKeys),
  })
  assert.equal(wrong.status, 4, wrong.stdout + wrong.stderr)
  assert.match(wrong.stderr, /Backup decryption failed|integrity check failed/)
  assert.deepEqual(fs.readFileSync(fixture.psqlLog, 'utf8').trim().split(/\r?\n/), ['precheck'])
  assert.equal(fs.existsSync(fixture.capture), false)
  clearRestoreEvidence(fixture)
  fs.chmodSync(path.join(fixture.keys, 'key-v1'), 0o644)
  const exposed = run(fixture, restoreScript, [posixPath(byKey.get('key-v1'))], { QA_KEY_MODE: '644' })
  assert.equal(exposed.status, 2, exposed.stdout + exposed.stderr)
  assert.match(exposed.stderr, /owner-only mode/)
  assert.equal(fs.existsSync(fixture.psqlLog), false)
})

test('C05 wrong target and nonempty decoy are refused before restore SQL is applied', () => {
  const fixture = makeFixture()
  const created = run(fixture, backupScript)
  assert.equal(created.status, 0, created.stderr || created.stdout)
  const [archive] = archives(fixture)
  assert.ok(archive)
  const wrongTarget = run(fixture, restoreScript, [posixPath(archive)], {
    RESTORE_TARGET_CONFIRM: '127.0.0.1:5432/production',
  })
  assert.equal(wrongTarget.status, 2, wrongTarget.stdout + wrongTarget.stderr)
  assert.match(wrongTarget.stderr, /target confirmation does not match/)
  assert.equal(fs.existsSync(fixture.psqlLog), false)
  const nonempty = run(fixture, restoreScript, [posixPath(archive)], { PSQL_RELATION_COUNT: '1' })
  assert.equal(nonempty.status, 3, nonempty.stdout + nonempty.stderr)
  assert.match(nonempty.stderr, /no data was changed/)
  assert.deepEqual(fs.readFileSync(fixture.psqlLog, 'utf8').trim().split(/\r?\n/), ['precheck'])
  assert.equal(fs.existsSync(fixture.capture), false)
})

test('C12 corrupt generations do not count toward the configured verified minimum', () => {
  const fixture = makeFixture()
  const first = run(fixture, backupScript)
  assert.equal(first.status, 0, first.stderr || first.stdout)
  const [oldArchive] = archives(fixture)
  assert.ok(oldArchive)
  const oldDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  for (const file of [oldArchive, oldArchive + '.sha256', oldArchive + '.meta']) fs.utimesSync(file, oldDate, oldDate)
  const corruptArchive = path.join(fixture.remote, 'urqr-qa_db-19000101T000000Z-corrupt.sql.gz.enc')
  fs.writeFileSync(corruptArchive, 'corrupted remote bytes')
  fs.writeFileSync(corruptArchive + '.sha256', checksum(corruptArchive) + '  ' + path.basename(corruptArchive) + '\n')
  fs.writeFileSync(corruptArchive + '.meta', 'key_id=key-v1\ncreated_at=1900-01-01T00:00:00Z\nformat=sql.gz.enc\n')
  for (const file of [corruptArchive, corruptArchive + '.sha256', corruptArchive + '.meta']) fs.utimesSync(file, oldDate, oldDate)
  fs.appendFileSync(corruptArchive, 'tampered after checksum')
  const second = run(fixture, backupScript, [], { BACKUP_MIN_GENERATIONS: '2' })
  assert.equal(second.status, 0, second.stderr || second.stdout)
  const currentArchive = archives(fixture).find(file => file !== oldArchive && file !== corruptArchive)
  assert.ok(currentArchive)
  assert.ok(fs.existsSync(oldArchive), 'verified generation was pruned below the configured minimum')
  assert.ok(fs.existsSync(corruptArchive), 'unverified archive should be kept for review')
  assert.equal(fs.readFileSync(oldArchive + '.sha256', 'utf8').trim().split(/\s+/)[0], checksum(oldArchive))
})
