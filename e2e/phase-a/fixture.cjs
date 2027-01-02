const { test: base, expect } = require('@playwright/test')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { randomBytes, randomInt, createHmac, randomUUID } = require('node:crypto')
const { api, origin, environment, dir, jvm, ports } = require('./stack.cjs')
const browserPorts = new Set(Object.values(ports).map(String))

const env = environment()
const pw = env.PLATFORM_ADMIN_PASSWORD
const plans = '/platform/saas-plans'
const billing = '/property-admin/billing'
const requests = '/activation-requests'
const defaults = ['HOT_KITCHEN', 'GRILL', 'BEVERAGES', 'DESSERTS']
const modules = ['MANAGER_POS', 'KITCHEN_KDS', 'WAITER_MOBILE', 'WAITER_TABLET', 'CUSTOMER_QR']
const standard = { maxHotels: 2, maxActiveChairsPerHotel: 24, maxActiveStationsPerHotel: 3,
  maxManagersPerHotel: 1, maxStaffPerHotel: 6 }
const selection = (hotel, stationCodes = defaults) => ({ hotelId: hotel.hotelId, stationCodes })
const randomId = () => randomBytes(4).toString('hex')
const safe = msg => String(msg).replaceAll(pw, '[password]').replace(/eyJ[\w.-]{25,}/g, '[jwt]')
  .replace(/([?&](?:t|qr_token|token|s)=)[^&\s"']+/gi, '$1[redacted]')
  .replace(/Bearer \S+/g, 'Bearer [redacted]')
function log(...args) {
  fs.appendFileSync(path.join(dir, 'events.log'), new Date().toISOString() + ' ' + safe(args.join(' ')) + '\n')
}
function verify(r, statuses = [200, 201, 204]) {
  if (!statuses.includes(r.status)) throw Error(r.route + ' expected ' + statuses.join('/') +
    ', received ' + r.status + ' ' + safe(r.data?.message || r.data?.detail || ''))
  return r.data
}

function openDatabase() {
  const proc = spawn('java', [...jvm, 'qa.FixtureDb'], { cwd: dir, env, windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'] })
  const pending = []
  createInterface({ input: proc.stdout }).on('line', line => {
    if (!line.trim()) return
    const request = pending.shift()
    if (!request) return
    try {
      const rows = JSON.parse(line)
      if (rows?.error) request.reject(Error(rows.error))
      else request.resolve(rows)
    } catch (error) {
      request.reject(Error('Invalid fixture database response: ' + safe(line), { cause: error }))
    }
  })
  const rejectPending = error => pending.splice(0).forEach(request => request.reject(error))
  proc.once('error', error => rejectPending(Error('Fixture database could not start: ' + error.message)))
  proc.once('exit', code => rejectPending(Error('Fixture database stopped (exit ' + code + ')')))
  const send = message => new Promise((resolve, reject) => {
    pending.push({ resolve, reject })
    proc.stdin.write(JSON.stringify(message) + '\n')
  })
  return {
    hotel: (h, sql, ...params) => send({ scope: 'hotel', id: h.hotelId, sql, params }),
    group: (h, sql, ...params) => send({ scope: 'group', id: h.hotelGroupId, sql, params }),
    platform: (sql, ...params) => send({ scope: 'platform', id: 'true', sql, params }),
    advance: (h, advanceMillis) => send({ scope: 'group', id: h.hotelGroupId, advanceMillis }),
    close: () => proc.stdin.end(),
  }
}

async function call(token, method, route, body, h, headers = {}) {
  const url = new URL('/api/v1' + route, api)
  if (url.origin !== api) throw Error('Only the isolated API is allowed')
  const res = await fetch(url, { method, headers: {
    ...(token && { Authorization: 'Bearer ' + token }),
    ...(h && { 'X-Tenant-ID': h.hotelId }),
    ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers,
  }, body: body === undefined ? undefined : JSON.stringify(body),
  redirect: 'error', signal: AbortSignal.timeout(25_000) })
  const raw = await res.text()
  let data
  try { data = JSON.parse(raw) } catch { data = raw }
  log(method, url.pathname, res.status, h?.hotelId || '', !res.ok ? data?.message || data?.detail || '' : '')
  return { status: res.status, data, route: url.pathname }
}

async function login(user, role = 'property-admin') {
  const route = (role === 'staff' ? '' : '/' + role) + '/auth/login'
  const res = verify(await call(null, 'POST', route, { username: user, password: pw }))
  if (!res.accessToken) throw Error('Missing test access token')
  return (method, route, body, h, extra) => call(res.accessToken, method, route, body, h, extra)
}

async function uiLogin(page, user, platform = false) {
  await page.context().route('**/*', r => {
    const url = new URL(r.request().url())
    if (['http:', 'https:'].includes(url.protocol) &&
        !(url.hostname === '127.0.0.1' && browserPorts.has(url.port))) {
      return r.abort()
    }
    return r.continue()
  })
  page.on('pageerror', e => log('PAGEERROR', e.message))
  page.on('console', m => { if (m.type() === 'error') log('CONSOLE', m.text().slice(0, 220)) })
  page.on('response', r => {
    const u = new URL(r.url())
    if (u.pathname.startsWith('/api/')) log('UI', r.request().method(), u.pathname, r.status())
  })
  await page.goto(origin + '/login')
  if (!platform) await page.getByTestId('login-mode-property-admin').click()
  await page.getByTestId('login-username-input').fill(platform ? env.PLATFORM_ADMIN_USERNAME : user)
  await page.getByTestId('login-password-input').fill(pw)
  await page.getByTestId('login-submit-btn').click()
  await page.waitForURL(platform ? '**/platform' : '**/admin-web/config')
}

function onboardInput(id, name, adminId, username, foreign = false) {
  return { code: id, name, timezone: foreign ? 'America/New_York' : 'Asia/Kolkata',
    currency: foreign ? 'USD' : 'INR',
    owner: adminId ? { mode: 'EXISTING', propertyAdminId: adminId }
      : { mode: 'NEW', groupName: 'Group ' + id, username, password: pw,
        fullName: 'Test Owner', email: username + '@example.test' },
    initialSettings: { cgstRate: 2.5, sgstRate: 2.5, vatRate: 0 } }
}

async function hotelFixtures(db) {
  const platform = await login(env.PLATFORM_ADMIN_USERNAME, 'platform')
  const key = randomId()
  const username = 'owner' + key
  const other = 'other' + key
  const onboard = async (n, name, adminId, user, foreign) => {
    const input = onboardInput(('Q' + key + n).toUpperCase(), name + ' ' + key, adminId, user, foreign)
    const h = verify(await platform('POST', '/platform/hotels/onboard', input))
    return { ...h, name: input.name }
  }
  const h1 = await onboard(1, 'Alpine', null, username)
  const h2 = await onboard(2, 'Bay', h1.propertyAdminId, null, true)
  const h3 = await onboard(3, 'Cedar', null, other)
  const owner = await login(username)
  const outsider = await login(other)
  const code = 'PLAN_' + key.toUpperCase()
  const name = 'Local ' + key
  const plan = { displayName: name, description: 'Disposable Phase A', monthlyPricePaise: 20000,
    annualPricePaise: 180000, ...standard, trialDays: 14, enabledModules: modules, published: true }
  const publish = async (limits = {}) => {
    Object.assign(plan, limits)
    return verify(await platform('PUT', plans + '/' + code, plan))
  }
  const submit = (...hotelSelections) => owner('POST', billing + requests, {
    password: pw, planCode: code, billingInterval: 'MONTHLY', hotelSelections,
  })
  const review = (id, verdict = 'approve') => platform('PUT', plans + requests + '/' + id + '/' + verdict,
    verdict === 'approve' ? {} : { note: 'Please revise selections' })
  const activate = async (...hotels) => {
    const pending = verify(await submit(...hotels))
    expect(pending.status).toBe('PENDING_ADMIN_APPROVAL')
    expect(verify(await review(pending.requestId)).status).toBe('APPROVED')
  }
  const overview = async () => verify(await owner('GET', billing))
  const quota = async (h = h1) => (await overview()).hotelQuotas.find(q => q.hotelId === h.hotelId)
  const staff = async (role, h = h1, kitchenStation, actor = owner) => {
    const username = 'user' + randomId() + '@example.test'
    const response = await actor('POST', '/users', {
      username, password: pw, roleId: h.roleIds[role], kitchenStation,
    }, h)
    return { ...response, username }
  }
  const toggle = (id, active, h = h1, actor = owner) =>
    actor('PATCH', '/users/' + id + '/status', { active }, h)
  const role = (id, job, actor = owner) => actor('PATCH', '/users/' + id, { roleId: h1.roleIds[job] }, h1)
  const station = (code, h = h1, actor = owner) =>
    actor('POST', '/kitchen/stations', { code, label: 'Prep ' + code }, h)
  const enable = (code, active, h = h1, actor = owner) =>
    actor('PATCH', '/kitchen/stations/' + code, { active }, h)
  const chairs = (firstNumber, lastNumber = firstNumber, h = h1, actor = owner) =>
    actor('POST', '/chairs/bulk', { section: 'A', firstNumber, lastNumber }, h)
  const chair = (id, active, h = h1, actor = owner) => actor('PATCH', '/chairs/' + id + '/status', { active }, h)
  const room = async (h = h1) => {
    const current = verify(await owner('GET', '/hotel/chair-code', undefined, h)).chairCode
    if (current) return current
    const chairCode = Array.from({ length: 3 }, () => String.fromCharCode(65 + randomInt(26))).join('')
    return verify(await owner('POST', '/hotel/chair-code', { chairCode }, h)).chairCode
  }
  const account = async () => verify(await owner('PUT', billing + '/profile', {
    legalName: 'Test Entity', billingEmail: username + '@example.test', phoneE164: '+919' + randomInt(100000000, 999999999),
    addressLine: 'Test Road', stateCode: '29', postalCode: '560001',
  }))
  const checkout = (startTrial, planCode = code) => owner('POST', billing + '/checkout', {
    password: pw, planCode, billingInterval: 'MONTHLY', startTrial,
  })
  return { key, username, platform, owner, outsider, h1, h2, h3, db, code, name, publish, submit, review,
    activate, overview, quota, staff, toggle, role, station, enable, room, chairs, chair, account, checkout }
}

function event(type, subscription, at = Math.floor(Date.now() / 1000)) {
  return { event: type, created_at: at, payload: { subscription: { entity: { id: subscription } } } }
}
function webhook(body, id = randomUUID(), valid = true) {
  const signature = createHmac('sha256', env.SAAS_RAZORPAY_WEBHOOK_SECRET)
    .update(JSON.stringify(body)).digest('hex')
  return call(null, 'POST', '/webhooks/saas-subscriptions', body, undefined, {
    'X-Razorpay-Signature': valid ? signature : '0'.repeat(64), 'X-Razorpay-Event-Id': id,
  })
}

const test = base.extend({
  q: async ({}, use, info) => {
    log('BEGIN', info.title)
    const db = openDatabase()
    try { await use(await hotelFixtures(db)) } finally {
      db.close()
      for (const name of ['no-provider', 'provider-offline']) {
        const marker = path.join(dir, name)
        if (fs.existsSync(marker)) fs.unlinkSync(marker)
      }
      log('END', info.title, info.status)
    }
  },
})
module.exports = { test, expect, call, verify, openDatabase, hotelFixtures, onboardInput, login, uiLogin,
  event, webhook, randomId, selection, plans, billing, requests, defaults, modules, standard, pw }
