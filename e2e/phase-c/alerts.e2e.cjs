const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { after, before, test } = require('node:test')

const repo = path.resolve(__dirname, '../..')
const script = path.join(repo, 'infrastructure', 'backup', 'check_backup_health.sh')
const remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'urqr-phase-c-remote-'))
const remoteId = 'qa-remote'
const bash = path.join(process.env.ProgramFiles || 'C:/Program Files', 'Git', 'bin', 'bash.exe')
const cygpath = path.join(process.env.ProgramFiles || 'C:/Program Files', 'Git', 'usr', 'bin', 'cygpath.exe')

let receiverPrimary
let receiverSecondary
let primaryUrl
let secondaryUrl
const events = { primary: [], secondary: [] }
let primaryStatus = 200

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })
}

function close(server) {
  return new Promise(resolve => server.close(resolve))
}

function makeReceiver(bucket) {
  return http.createServer((req, res) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      events[bucket].push({ method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
      res.writeHead(bucket === 'primary' ? primaryStatus : 200, { 'content-type': 'application/json' })
      res.end('{}')
    })
  })
}

function posixPath(windowsPath) {
  const result = spawnSync(cygpath, ['-u', windowsPath], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr || `cygpath failed for ${windowsPath}`)
  return result.stdout.trim()
}

function runWatchdog(overrides = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bash, ['-lc', posixPath(script)], {
      cwd: repo,
      env: {
        ...process.env,
        BACKUP_REMOTE_DIR: posixPath(remoteDir),
        BACKUP_REMOTE_ID: remoteId,
        BACKUP_STALE_AFTER_SECONDS: '10',
        BACKUP_ALERT_URL: primaryUrl,
        BACKUP_SECONDARY_ALERT_URL: secondaryUrl,
        BACKUP_ALERT_ALLOW_HTTP: 'true',
        BACKUP_ALERT_TIMEOUT_SECONDS: '2',
        ...overrides,
      },
    })
    let stdout = ''
    let stderr = ''
    const timeout = setTimeout(() => child.kill(), 15000)
    child.stdout.setEncoding('utf8').on('data', data => { stdout += data })
    child.stderr.setEncoding('utf8').on('data', data => { stderr += data })
    child.once('error', reject)
    child.once('close', status => {
      clearTimeout(timeout)
      resolve({ status, stdout, stderr })
    })
  })
}

before(async () => {
  assert.ok(fs.existsSync(bash), `Git Bash was not found at ${bash}`)
  assert.ok(fs.existsSync(cygpath), `cygpath was not found at ${cygpath}`)
  fs.writeFileSync(path.join(remoteDir, '.urqr-backup-target'), remoteId, { mode: 0o600 })
  receiverPrimary = makeReceiver('primary')
  receiverSecondary = makeReceiver('secondary')
  primaryUrl = `http://127.0.0.1:${await listen(receiverPrimary)}/alert`
  secondaryUrl = `http://127.0.0.1:${await listen(receiverSecondary)}/alert`
})

after(async () => {
  if (receiverPrimary?.listening) await close(receiverPrimary)
  if (receiverSecondary?.listening) await close(receiverSecondary)
  fs.rmSync(remoteDir, { recursive: true, force: true })
})

test('C02 fresh success marker produces no alert; stale marker sends IDs and timing only', async () => {
  const successFile = path.join(remoteDir, '.urqr-last-success')
  fs.writeFileSync(successFile, String(Math.floor(Date.now() / 1000)), { mode: 0o600 })
  const fresh = await runWatchdog()
  assert.equal(fresh.status, 0, fresh.stderr)
  assert.match(fresh.stdout, /is fresh/)
  assert.equal(events.primary.length, 0)

  fs.writeFileSync(successFile, String(Math.floor(Date.now() / 1000) - 60), { mode: 0o600 })
  const stale = await runWatchdog()
  assert.equal(stale.status, 0, stale.stderr)
  assert.match(stale.stdout, /delivered.*primary channel/)
  assert.equal(events.primary.length, 1)
  const body = JSON.parse(events.primary[0].body)
  assert.deepEqual(Object.keys(body).sort(), [
    'age_seconds', 'event', 'last_success_epoch', 'target', 'threshold_seconds',
  ])
  assert.equal(body.event, 'backup_stale')
  assert.equal(body.target, remoteId)
  assert.equal(body.threshold_seconds, 10)
  assert.ok(body.age_seconds >= 10)
  assert.equal(events.secondary.length, 0)
})

test('C11 primary alert failure delivers through secondary and remains visible as exit 3', async () => {
  primaryStatus = 503
  fs.writeFileSync(path.join(remoteDir, '.urqr-last-success'), '1', { mode: 0o600 })
  const result = await runWatchdog()
  assert.equal(result.status, 3, result.stderr)
  assert.match(result.stdout, /secondary channel/)
  assert.match(result.stderr, /Primary stale-backup alert delivery failed/)
  assert.equal(events.secondary.length, 1)
  const body = JSON.parse(events.secondary[0].body)
  assert.equal(body.event, 'backup_stale')
  assert.equal(body.target, remoteId)
  assert.equal(Object.hasOwn(body, 'payload'), false)
})

test('zero alert timeout is rejected before sending a webhook', async () => {
  fs.writeFileSync(path.join(remoteDir, '.urqr-last-success'), '1', { mode: 0o600 })
  const eventCount = events.primary.length + events.secondary.length
  const result = await runWatchdog({ BACKUP_ALERT_TIMEOUT_SECONDS: '0' })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /must be at least 1/)
  assert.equal(events.primary.length + events.secondary.length, eventCount)
})

test('wrong remote identity fails closed without contacting alert receivers', async () => {
  const eventCount = events.primary.length + events.secondary.length
  const result = await runWatchdog({ BACKUP_REMOTE_ID: 'wrong-target' })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /identity check failed/)
  assert.equal(events.primary.length + events.secondary.length, eventCount)
})
