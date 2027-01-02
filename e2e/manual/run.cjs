// Run from the repository root. Nothing outside tmp/phase-manual is a reset target.
process.env.URQR_E2E_PHASE = 'phase-manual'
const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { api, dir, environment, ports, prepare, compose, serve } = require('../phase-a/stack.cjs')

const repo = path.resolve(__dirname, '../..')
const server = path.join(dir, 'backend/urqr-server')
const guide = 'e2e/TEST_ACCOUNTS.md'
const envFile = path.join(dir, '.env.qa')
const seeded = path.join(dir, 'seeded')
const marker = path.join(dir, 'stop')
const action = process.argv[2]

function checkPrivacy() {
  const git = (...args) => execFileSync('git', ['-c', 'safe.directory=' + repo.replaceAll('\\', '/'), ...args],
    { cwd: repo, windowsHide: true, encoding: 'utf8' }).trim()
  if (git('ls-files', '--', guide) || git('check-ignore', '--', guide) !== guide) {
    throw Error('The account guide must be ignored and untracked.')
  }
}

function build() {
  const options = {
    cwd: server, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, MAVEN_OPTS: '-Xmx384m -XX:TieredStopAtLevel=1 -XX:CICompilerCount=1' },
  }
  if (process.platform === 'win32') {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference = 'Stop'\nmvn.cmd -B -DskipTests clean package\nexit $LASTEXITCODE"], options)
  } else execFileSync('mvn', ['-B', '-DskipTests', 'clean', 'package'], options)
}

async function listening(port) {
  return new Promise(resolve => {
    const socket = net.createConnection(port, '127.0.0.1')
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('error', () => resolve(false))
  })
}

async function stopApps() {
  fs.writeFileSync(marker, 'stop')
  for (let i = 0; i < 40; i++) {
    if (!(await listening(ports.api)) && !(await listening(ports.admin))) return
    await delay(500)
  }
  throw Error('The manual app ports are still busy. No database was reset.')
}

async function ready() {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(api + '/actuator/health/readiness', { signal: AbortSignal.timeout(2000), redirect: 'error' })
      if (res.ok && (await res.json()).status === 'UP') return
    } catch { /* Spring is starting */ }
    await delay(1000)
  }
  throw Error('Manual API did not become ready. Check tmp/phase-manual/api.log.')
}

async function main() {
  if (!['start', 'reset', 'verify', 'stop'].includes(action)) throw Error('Use start, reset, verify or stop')
  if (action === 'stop') {
    if (!fs.existsSync(envFile)) return
    environment()
    await stopApps()
    compose('stop')
    return
  }
  checkPrivacy()
  if (action !== 'verify') {
    const existing = fs.existsSync(envFile)
    if (existing) environment() // validates the manual project name and loopback database
    if (action === 'reset' && existing) await stopApps()
    if (await listening(ports.api)) {
      if (existing && fs.existsSync(seeded) && fs.readFileSync(seeded, 'utf8') === environment().QA_PROJECT) {
        await ready()
        console.log('Manual API already up. Use verify to recheck logins.')
        return
      }
      throw Error('Manual API port in use')
    }
    prepare()
    const target = path.join(server, 'target')
    if (action === 'reset' || !fs.existsSync(target) || !fs.readdirSync(target).some(n => /^urqr-server-.*\.jar$/.test(n))) build()
    if (action === 'reset' && existing) {
      console.log('Resetting disposable project', environment().QA_PROJECT)
      compose('down')
      prepare()
    }
    compose('up')
    await serve()
    await ready()
  }
  const project = environment().QA_PROJECT
  const { loadAccounts, seed } = require('./seed.cjs')
  const accounts = loadAccounts()
  const needsSeed = !fs.existsSync(seeded) || fs.readFileSync(seeded, 'utf8') !== project
  if (needsSeed) {
    if (action === 'verify') throw Error('Run start or reset first')
    await seed()
    fs.writeFileSync(seeded, project)
  }
  if (action === 'verify' || needsSeed) {
    const { verifyAll } = require('./verify.cjs')
    const problem = await verifyAll(accounts)
    const { render } = require('./guide.cjs')
    checkPrivacy()
    fs.writeFileSync(path.join(repo, guide), render(accounts, problem), { mode: 0o600 })
    console.log('Updated ' + guide)
    if (problem || accounts.some(a => !a.verified || a.kitchenError)) {
      console.error('Some checks were NOT VERIFIED. See the guide for details.')
      if (action === 'verify') process.exitCode = 1
    }
  }
  if (action !== 'verify') console.log('Manual stack ready. Keep this terminal open. See ' + guide)
}

main().catch(error => {
  console.error(error.message.split('\n')[0])
  process.exit(1)
})
