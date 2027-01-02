const assert = require('node:assert/strict')
const { chromium } = require('@playwright/test')
const { api, ports, origin } = require('../phase-a/stack.cjs')
const { billing, call } = require('../phase-a/fixture.cjs')
const { asUser, hotels, plan } = require('./seed.cjs')

const admin = origin + '/login'
const pos = 'http://127.0.0.1:' + ports.pos + '/login'
const kitchen = 'http://127.0.0.1:' + ports.kitchen + '/'
const customer = 'http://127.0.0.1:' + ports.customer
const landing = {
  PLATFORM_ADMIN: '/platform', PROPERTY_ADMIN: '/admin-web/config',
  MANAGER: '/pos/billing', CASHIER: '/pos/billing', WAITER: '/waiter', COOK: '/kitchen',
}
const loginUrl = a => a.hotel ? pos : admin

async function inBrowser(browser, action) {
  const context = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'Asia/Kolkata' })
  try {
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      return url.hostname === '127.0.0.1' && Object.values(ports).includes(Number(url.port))
        ? route.continue() : route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    return await action(page)
  } finally {
    await context.close()
  }
}

async function checkLogin(page, url, account) {
  const { username, password, role, hotel, route } = account
  if (url === kitchen) {
    // The independent display and POS kitchen have separate UIs and results.
    const failed = page.waitForEvent('pageerror').then(error => { throw error })
    await Promise.race([failed, page.goto(url).then(() => page.locator('#kds-username').waitFor())])
  } else await page.goto(url)
  if (url === admin) {
    await page.getByTestId(account.hotels ? 'login-mode-property-admin' : 'login-mode-platform').click()
    await page.getByTestId('login-username-input').fill(username)
    await page.getByTestId('login-password-input').fill(password)
  } else {
    await page.locator(url === kitchen ? '#kds-username' : 'input[name="username"]').fill(username)
    await page.locator('input[type="password"]').fill(password)
  }
  const [res] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && r.url() === new URL('/api/v1' + route, url).href),
    page.locator('button[type="submit"]').click(),
  ])
  const data = await res.json()
  if (account.suspended) {
    assert.ok([401, 403].includes(res.status()) && !data.accessToken && !data.refreshToken, 'Expected refusal')
    await page.getByText(/disabled|invalid|inactive|locked/i).first().waitFor()
    assert.equal(new URL(page.url()).pathname, '/login')
  } else {
    assert.equal(res.status(), 200)
    assert.ok(data.accessToken, 'Missing access token')
    assert.equal(data.username, username)
    assert.equal(data.role, role)
    if (hotel) assert.equal(data.hotelId, hotel.hotelId)
    if (account.hotels) {
      assert.deepEqual(data.hotels.map(h => h.hotelId).sort(), account.hotels.map(h => h.hotelId))
      assert.ok(data.hotelGroupId)
      account.groupId = data.hotelGroupId
      for (const h of account.hotels) {
        const summary = data.hotels.find(s => s.hotelId === h.hotelId)
        assert.equal(summary.name, h.name)
        assert.equal(summary.currencyCode, h === hotels[1] ? 'USD' : 'INR')
        assert.equal(summary.timezone, h === hotels[1] ? 'America/New_York' : 'Asia/Kolkata')
      }
    }
    if (url === kitchen) await page.locator('.kds-screen').waitFor()
    else await page.waitForURL(new URL(landing[role], url).href)
    await page.locator('input[type="password"]').first().waitFor({ state: 'hidden' })
    if (role === 'COOK' && url === pos) await page.getByTestId('kitchen-board-page').waitFor()
    if (role === 'WAITER') await page.locator('[data-testid="waiter-floor-page"], [data-testid="waiter-mobile-page"]').first().waitFor()
    if (account.hotels) {
      await page.getByTestId('active-hotel-selector').waitFor()
      const other = hotels.find(h => !account.hotels.includes(h))
      const denied = await call(data.accessToken, 'GET', '/chairs', undefined, other)
      assert.equal(denied.status, 403, 'Owner scope must reject a hotel from another group')
    }
  }
  console.log(username, url, res.status(), new URL(page.url()).pathname)
  return res.status()
}

async function checkSeed(accounts, browser) {
  const owners = accounts.filter(a => a.hotels)
  const groups = new Set()
  for (const owner of owners) {
    const get = await asUser(owner)
    const overview = await get('GET', billing)
    groups.add(overview.hotelGroupId)
    assert.equal(overview.hotelGroupId, owner.groupId)
    assert.equal(overview.subscription.planCode, plan)
    assert.equal(overview.subscription.status, 'ACTIVE')
    for (const h of owner.hotels) {
      const q = overview.hotelQuotas.find(row => row.hotelId === h.hotelId)
      assert.ok(q.includedInPlan)
      assert.deepEqual([q.chairAllowance, q.managerAllowance, q.staffAllowance, q.stationAllowance], [24, 1, 6, 3])
      const tax = await get('GET', '/hotel/' + h.hotelId + '/tax-profile', undefined, h)
      assert.deepEqual([tax.gstin, tax.stateCode, tax.complete], [h.gstin, h.stateCode, true])
      const staff = await get('GET', '/users', undefined, h)
      for (const a of accounts.filter(a => a.hotel === h)) {
        const user = staff.find(u => u.username === a.username)
        assert.equal(user?.status, a.suspended ? 'SUSPENDED' : 'ACTIVE')
        assert.equal(user.role, a.role)
        if (a.station) assert.equal(user.kitchenStation, a.station)
      }
      const chairs = await get('GET', '/chairs', undefined, h)
      const active = chairs.filter(c => c.active)
      assert.equal(active.length, h === hotels[0] ? 3 : h.chairs)
      const target = new URL(active[0].qrUrl, customer)
      assert.ok(target.origin === customer && target.searchParams.has('t'))
      await inBrowser(browser, async page => {
        await page.goto(target.href)
        await page.getByTestId('welcome-continue-btn').waitFor()
        await page.getByText(h.name, { exact: false }).first().waitFor()
      })
      console.log('Verified plan, tax, staff and signed customer welcome for', h.name)
    }
  }
  assert.equal(groups.size, 2)
}

async function verifyAll(accounts) {
  const health = await fetch(api + '/actuator/health/readiness', { redirect: 'error' })
  assert.equal((await health.json()).status, 'UP')
  const browser = await chromium.launch({ headless: true })
  try {
    for (const a of accounts) {
      a.verified = false
      try {
        a.http = await inBrowser(browser, page => checkLogin(page, loginUrl(a), a))
        a.verified = true
      } catch (error) {
        a.reason = describe(error)
        console.error(a.username, 'NOT VERIFIED', a.reason)
      }
      if (a.role === 'COOK') {
        try {
          await inBrowser(browser, page => checkLogin(page, kitchen, a))
        } catch (error) {
          a.kitchenError = describe(error)
          console.error('Standalone kitchen', a.username, 'NOT VERIFIED', a.kitchenError)
        }
      }
    }
    try {
      await checkSeed(accounts, browser)
    } catch (error) {
      const reason = describe(error)
      console.error('Fixture checks NOT VERIFIED', reason)
      return reason
    }
  } finally {
    await browser.close()
  }
}

function describe(error) {
  // Never put signed chair URLs, secrets, session data or raw browser traces in the guide.
  return error.message.split('\n')[0].replace(/https?:\/\/\S+|[?&]t=\S+/g, '[local URL]').slice(0, 150)
}

module.exports = { verifyAll, loginUrl, admin, pos, kitchen, customer }
