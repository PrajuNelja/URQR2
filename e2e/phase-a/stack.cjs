// Disposable local stack. The test gateway and database helper are never packaged in the API.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { randomBytes, generateKeyPairSync } = require('node:crypto')
const { execFileSync, spawn } = require('node:child_process')
const { parseEnv } = require('node:util')

const repo = path.resolve(__dirname, '../..')
const phaseName = String(process.env.URQR_E2E_PHASE || 'phase-a').toLowerCase()
if (!/^phase-[a-z0-9]+$/.test(phaseName)) throw Error('Invalid disposable E2E phase name')
const phaseSlug = phaseName.replaceAll('-', '')
const manual = phaseName === 'phase-manual'
const portOffset = manual ? 20000 : phaseName === 'phase-d' ? 10000 : 0
const ports = {
  database: 15434 + portOffset,
  redis: 16379 + portOffset,
  centrifugo: 18000 + portOffset,
  centrifugoMetrics: 19000 + portOffset,
  api: 18080 + portOffset,
  pos: 15173 + portOffset,
  customer: 15174 + portOffset,
  admin: 15175 + portOffset,
  ...(manual && { kitchen: 15176 + portOffset }),
}
const dir = path.join(repo, 'tmp', phaseName)
const envFile = path.join(dir, '.env.qa')
const server = 'backend/urqr-server'
const opt = { cwd: dir, stdio: 'inherit', windowsHide: true }
const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local')
const dockerPath = path.join(localAppData, 'Programs/DockerDesktop/resources/bin/docker.exe')
const secret = () => randomBytes(24).toString('hex')
const classpath = ['fixtures', 'BOOT-INF/classes', 'BOOT-INF/lib/*'].join(path.delimiter)
const jvm = ['-Xmx384m', '-XX:TieredStopAtLevel=1', '-XX:CICompilerCount=1', '-cp', classpath]
const api = `http://127.0.0.1:${ports.api}`
const origin = `http://127.0.0.1:${ports.admin}`
const marker = path.join(dir, 'stop')

function prepare() {
  fs.mkdirSync(dir, { recursive: true })
  for (const entry of ['pom.xml', '.mvn', 'mvnw.cmd', 'mvnw', 'src']) {
    fs.cpSync(path.join(repo, server, entry), path.join(dir, server, entry), { recursive: true })
  }
  if (fs.existsSync(envFile)) return
  const keys = generateKeyPairSync('rsa', {
    modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'der' },
  })
  const cfg = {
    QA_PROJECT: 'urqr' + phaseSlug + secret().slice(0, 10),
    DB_PASSWORD: secret(), APP_DB_PASSWORD: secret(), APP_DB_USER: 'urqr_app',
    POSTGRES_PORT: ports.database, REDIS_PORT: ports.redis, CENTRIFUGO_HTTP_PORT: ports.centrifugo,
    CENTRIFUGO_METRICS_PORT: ports.centrifugoMetrics, API_PORT: ports.api, SERVER_ADDRESS: '127.0.0.1',
    DB_URL: `jdbc:postgresql://127.0.0.1:${ports.database}/urqr`, REDIS_URL: `redis://127.0.0.1:${ports.redis}/0`,
    CENTRIFUGO_API_URL: `http://127.0.0.1:${ports.centrifugo}/api`, CENTRIFUGO_ADMIN_URL: `http://127.0.0.1:${ports.centrifugoMetrics}`,
    CENTRIFUGO_TOKEN_SECRET: secret(), CENTRIFUGO_API_KEY: secret(),
    CENTRIFUGO_ADMIN_PASSWORD: secret(), CENTRIFUGO_ADMIN_SECRET: secret(),
    JWT_PUBLIC_KEY: keys.publicKey.toString('base64'), JWT_PRIVATE_KEY: keys.privateKey.toString('base64'),
    PLATFORM_ADMIN_USERNAME: 'qa-platform', PLATFORM_ADMIN_PASSWORD: 'Qa!' + secret().slice(0, 14) + '91',
    SAAS_RAZORPAY_WEBHOOK_SECRET: secret(), SAAS_TRIAL_HASH_SECRET: secret(),
    SAAS_MANUAL_PLAN_ACTIVATION_ENABLED: true, RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '',
    DB_POOL_MAX_SIZE: 12, DB_POOL_MIN_IDLE: 2, LOGIN_RATE_LIMIT_PER_MINUTE: 250,
    CORS_ALLOWED_ORIGINS: origin + `,http://localhost:5173,http://127.0.0.1:${ports.pos},http://127.0.0.1:${ports.customer}`,
    SENTRY_DSN: '', SPRING_PROFILES_ACTIVE: 'phase-a', APP_SAAS_GRACE_CHECK_MS: 500,
    URQR_MENU_IMAGE_DIR: path.join(dir, 'images').replaceAll('\\', '/'),
  }
  cfg.DB_MIGRATION_PASSWORD = cfg.POSTGRES_PASSWORD = cfg.DB_PASSWORD
  fs.writeFileSync(envFile, Object.entries(cfg).map(([k, v]) => k + '=' + v).join('\n') + '\n',
    { flag: 'wx', mode: 0o600 })
  console.log('Prepared isolated test environment', cfg.QA_PROJECT)
}

function environment() {
  const cfg = parseEnv(fs.readFileSync(envFile, 'utf8'))
  if (!new RegExp('^urqr' + phaseSlug + '[0-9a-f]{10}$').test(cfg.QA_PROJECT) ||
      cfg.DB_URL !== `jdbc:postgresql://127.0.0.1:${ports.database}/urqr`) throw Error('Unexpected QA environment')
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    !/^(SPRING_|DB_|APP_|JWT_|REDIS_|SENTRY_|CENTRIFUGO_|RAZORPAY_|SAAS_|PLATFORM_ADMIN_|COMPOSE_)/i.test(k)))
  const isolated = { ...env, ...cfg }
  for (const name of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET']) {
    if (String(isolated[name] ?? '').trim()) throw Error('Phase A must not use Razorpay credentials')
    isolated[name] = ''
  }
  isolated.APP_PAYMENT_RAZORPAY_KEY_ID = ''
  isolated.APP_PAYMENT_RAZORPAY_KEY_SECRET = ''
  return isolated
}

function compose(op) {
  const env = environment()
  const args = ['compose', '-p', env.QA_PROJECT, '--env-file', envFile, '-f',
    path.join(repo, server, 'docker-compose.yaml')]
  const flags = {
    up: ['up', '--wait', '--wait-timeout', '90', '--pull', 'never', '--no-build', '-d', 'postgres', 'redis', 'centrifugo'],
    stop: ['stop'],
    down: ['down', '--volumes', '--timeout', '8'],
  }[op]
  if (!Array.isArray(flags)) throw Error('Unsupported Compose operation')
  execFileSync(process.platform === 'win32' ? dockerPath : 'docker', [...args, ...flags], { ...opt, env })
  if (op === 'down') fs.unlinkSync(envFile)
}

function compileFixtures() {
  const target = path.join(dir, server, 'target')
  const jar = fs.readdirSync(target).find(name => /^urqr-server-.*\.jar$/.test(name))
  if (!jar) throw Error('Package the backend in ' + target + ' first')
  // Do not let resources extracted from an older packaged jar shadow the current build.
  fs.rmSync(path.join(dir, 'BOOT-INF'), { recursive: true, force: true })
  execFileSync('jar', ['xf', path.join(target, jar), 'BOOT-INF/lib', 'BOOT-INF/classes'], opt)
  execFileSync('javac', ['-proc:none', '-encoding', 'UTF-8', '-cp', classpath, '-d', 'fixtures',
    path.join(__dirname, 'FixtureDb.java'), path.join(__dirname, 'LocalGateway.java')], opt)
}

async function serve() {
  const env = environment()
  if (manual) {
    env.CORS_ALLOWED_ORIGINS += ',http://127.0.0.1:' + ports.kitchen
    env.OUTBOX_ENABLED = 'true'
  }
  compileFixtures()
  execFileSync('java', [...jvm, 'qa.FixtureDb', 'upgrade'], { ...opt, env })
  if (fs.existsSync(marker)) fs.unlinkSync(marker)
  const log = fs.openSync(path.join(dir, 'api.log'), 'a')
  const proc = spawn('java', [...jvm, 'com.nelja.urqr.UrqrServerApplication'],
    { ...opt, env, stdio: ['ignore', log, log] })
  console.log('Local API', proc.pid, api)
  proc.once('exit', code => process.exit(fs.existsSync(marker) ? 0 : (code || 1)))
  const stop = () => proc.kill()
  process.on('exit', stop)
  setInterval(() => { if (fs.existsSync(marker)) stop() }, 500)
  Object.assign(process.env, {
    VITE_API_MODE: 'live', VITE_ENABLE_MOCKS: 'false', VITE_API_BASE_URL: '/api/v1',
    VITE_CENTRIFUGO_URL: `ws://127.0.0.1:${ports.centrifugo}/connection/websocket`,
    VITE_CUSTOMER_WEB_ORIGIN: `http://127.0.0.1:${ports.customer}`, VITE_SENTRY_DSN: '',
    VITE_BRIDGE_WS_URL: 'ws://127.0.0.1:19101/ws',
  })
  const { createServer } = await import('../../frontend/node_modules/vite/dist/node/index.js')
  const apps = [['apps/admin-web', ports.admin], ['manager-pos', ports.pos], ['apps/customer-web', ports.customer]]
  if (manual) apps.push(['apps/Kitchen_Display_System', ports.kitchen])
  for (const [name, port] of apps) {
    const root = path.join(repo, 'frontend', name)
    const proxy = { target: api, changeOrigin: true, headers: { Origin: 'http://localhost:5173' } }
    const instance = await createServer({ root, envDir: dir, cacheDir: path.join(dir, 'vite-' + port),
      clearScreen: false, server: { host: '127.0.0.1', port, strictPort: true, proxy: {
        '/api/v1': { ...proxy }, '/actuator': { ...proxy },
        '/connection/websocket': { ...proxy, target: `http://127.0.0.1:${ports.centrifugo}`, ws: true },
      } } })
    for (const route of Object.values(instance.config.server.proxy)) {
      if (![api, `http://127.0.0.1:${ports.centrifugo}`].includes(route.target)) throw Error('Unexpected Vite proxy')
    }
    await instance.listen()
    console.log(name, port)
  }
}

module.exports = { api, origin, environment, dir, jvm, ports, prepare, compose, serve }
if (require.main === module) {
  switch (process.argv[2]) {
    case 'prepare': prepare(); break
    case 'up': case 'down': compose(process.argv[2]); break
    case 'serve': serve().catch(err => { console.error(err); process.exit(1) }); break
    case 'stop': fs.writeFileSync(marker, 'stop'); break
    default: throw Error('Use prepare, up, serve, stop or down')
  }
}
