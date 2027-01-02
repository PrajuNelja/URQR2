// The interactive guide uses predictable identifiers. Only this local project gets these users.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { dir, environment } = require('../phase-a/stack.cjs')
const env = environment()
if (!/^urqrphasemanual[0-9a-f]{10}$/.test(env.QA_PROJECT)) throw Error('Expected the manual QA project')
const { call, verify, onboardInput, standard, modules, plans, billing, selection, defaults } = require('../phase-a/fixture.cjs')

const hotels = [
  { hotelId: 'QA_H1', name: 'H1 Alpine', prefix: 'ALP', stateCode: '29', gstin: '29ABCDE1234F1Z5', chairs: 4 },
  { hotelId: 'QA_H2', name: 'H2 Bay', prefix: 'BAY', stateCode: '07', gstin: '07ABCDE1234F1Z5', chairs: 2 },
  { hotelId: 'QA_H3', name: 'H3 Cedar', prefix: 'CED', stateCode: '27', gstin: '27ABCDE1234F1Z5', chairs: 1 },
]
const [h1, h2, h3] = hotels
const plan = 'MANUAL_24'
const credentialsFile = path.join(dir, 'accounts.json')
const clean = { hotelId: 'PRACLEAN001' }
const grand = 'a0000000-0000-0000-0000-000000000001'

const accounts = [
  { role: 'PLATFORM_ADMIN', username: env.PLATFORM_ADMIN_USERNAME, cases: 'A03, A05–A11, C07–C10, E03' },
  { role: 'PROPERTY_ADMIN', username: 'owner1', hotels: [h1, h2], cases: 'A01–A11, B01–B09, C04, D01–D08, E01–E11' },
  { role: 'PROPERTY_ADMIN', username: 'owner2', hotels: [h3], cases: 'A05, C04, D01, E11' },
  { role: 'MANAGER', username: 'manager.h1@example.test', hotel: h1, cases: 'A01–A07, A09, B01–B09, C04, C07–C10, D08, E01–E10' },
  { role: 'WAITER', username: 'waiter.h1@example.test', hotel: h1, cases: 'A01–A04, A06, C08, D01–D02, E07' },
  { role: 'COOK', username: 'qa_cook_day13@urqr.test', hotel: h1, station: 'HOT_KITCHEN', cases: 'A04, A07–A08, C08' },
  { role: 'CASHIER', username: 'cashier.h1@example.test', hotel: h1, cases: 'A04, B01–B03, B07, C09–C10, E01, E04, E10' },
  { role: 'MANAGER', username: 'manager.h2@example.test', hotel: h2, cases: 'A05, B03, B07, D01, E01–E04, E06–E08, E10' },
  { role: 'WAITER', username: 'waiter.h2@example.test', hotel: h2, cases: 'A05, D01, E02, E07' },
  { role: 'WAITER', username: 'suspended.h1@example.test', hotel: h1, suspended: true, cases: 'A03–A04, A09' },
  { role: 'MANAGER', username: 'pos_manager_1', hotel: { hotelId: grand }, cases: 'A08 (legacy)' },
  { role: 'MANAGER', username: 'prajval.clean.manager@urqr.test', hotel: clean, cases: 'A08 (extra fixture)' },
  { role: 'COOK', username: 'prajval.clean.hotcook@urqr.test', hotel: clean, station: 'HOT_KITCHEN', cases: 'A07, C08 (extra fixture)' },
  { role: 'COOK', username: 'prajval.clean.bevcook@urqr.test', hotel: clean, station: 'BEVERAGES', cases: 'A07, C08 (extra fixture)' },
]
const [admin, owner1, owner2] = accounts

function loadAccounts() {
  if (!fs.existsSync(credentialsFile)) {
    const passwords = Object.fromEntries(accounts.slice(1).map(a =>
      [a.username, 'Qa!' + randomBytes(8).toString('hex') + '9']))
    fs.writeFileSync(credentialsFile, JSON.stringify(passwords), { flag: 'wx', mode: 0o600 })
  }
  const passwords = JSON.parse(fs.readFileSync(credentialsFile, 'utf8'))
  for (const a of accounts) {
    a.password = a === admin ? env.PLATFORM_ADMIN_PASSWORD : passwords[a.username]
    if (!a.password) throw Error('Missing local password for ' + a.username)
    a.route = (a === admin ? '/platform' : a.hotels ? '/property-admin' : '') + '/auth/login'
  }
  return accounts
}

async function asUser(account) {
  const { username, password, route, role } = account
  const session = verify(await call(null, 'POST', route, { username, password }))
  assert.ok(session.accessToken && session.role === role && session.username === username, 'Unexpected principal for ' + username)
  if (account.hotel) assert.equal(session.hotelId, account.hotel.hotelId)
  return async (method, url, data, hotel) => verify(await call(session.accessToken, method, url, data, hotel))
}

async function prepareHotel(owner, hotel) {
  const { hotelId, name, stateCode, gstin, prefix, chairs } = hotel
  await owner('PATCH', '/hotel/' + hotelId + '/tax-profile', {
    legalName: name + ' Test Entity', gstin, stateCode, registrationType: 'REGULAR',
  }, hotel)
  await owner('POST', '/hotel/chair-code', { chairCode: prefix }, hotel)
  await owner('POST', '/chairs/bulk', { section: 'A', firstNumber: 1, lastNumber: chairs }, hotel)
  if (hotel === h1) await owner('PATCH', '/chairs/' + prefix + 'A4/status', { active: false }, hotel)
  const category = await owner('POST', '/menu/categories', { name: 'Manual menu' }, hotel)
  for (const [dish, sku, price, rate] of [
    [hotel === h2 ? 'House rice' : 'Rice bowl', 'RICE', 100, 2.5], ['Plain water', 'WATER', 20, 0],
  ]) {
    await owner('POST', '/menu/items', {
      categoryId: category.id, name: dish, price, discountPercent: 0, cgstRate: rate, sgstRate: rate, vatRate: 0,
      kitchenStation: 'HOT_KITCHEN', dietaryType: 'ALL', canonicalSku: sku, hsnSac: '996331',
      taxClassification: rate ? 'GST' : 'EXEMPT', taxDataStatus: 'RECORDED',
    }, hotel)
  }
}

async function createStaff(actor, account, hotel) {
  const { username, password, role, station, suspended } = account
  const created = await actor('POST', '/users', {
    username, password, roleId: hotel.roleIds[role], kitchenStation: station,
  }, hotel)
  assert.equal(created.role, role)
  if (suspended) {
    // Prove that this very password worked before suspension.
    await asUser(account)
    const result = await actor('PATCH', '/users/' + created.id + '/status', { active: false }, hotel)
    assert.equal(result.status, 'SUSPENDED')
  }
}

async function seed() {
  const platform = await asUser(admin)
  await platform('PUT', plans + '/' + plan, {
    displayName: 'Manual 24', description: 'Local manual test', monthlyPricePaise: 20000,
    annualPricePaise: 180000, ...standard, trialDays: 14, enabledModules: modules, published: true,
  })
  for (const [n, account] of [owner1, owner2].entries()) {
    const { username, password } = account
    let propertyAdminId
    for (const h of account.hotels) {
      const input = onboardInput(h.hotelId, h.name, propertyAdminId, username, h === h2)
      if (!propertyAdminId) Object.assign(input.owner, { password, groupName: 'Group ' + (n + 1), fullName: 'Owner ' + (n + 1) })
      const result = await platform('POST', '/platform/hotels/onboard', input)
      assert.equal(result.hotelId, h.hotelId)
      propertyAdminId = result.propertyAdminId
      h.roleIds = result.roleIds
    }
    const owner = await asUser(account)
    const pending = await owner('POST', billing + '/activation-requests', {
      password, planCode: plan, billingInterval: 'MONTHLY',
      hotelSelections: account.hotels.map(h => selection(h, defaults.slice(0, 3))),
    })
    assert.equal(pending.status, 'PENDING_ADMIN_APPROVAL')
    const approved = await platform('PUT', plans + '/activation-requests/' + pending.requestId + '/approve', {})
    assert.equal(approved.status, 'APPROVED')
    for (const h of account.hotels) {
      await prepareHotel(owner, h)
      for (const a of accounts.filter(a => a.hotel === h)) await createStaff(owner, a, h)
      console.log('Seeded', h.name)
    }
  }

  // V9/V15 provision one legacy staff user. Change its password only in the disposable project.
  const legacy = accounts.find(a => a.hotel?.hotelId === grand)
  const users = await platform('GET', '/users', undefined, legacy.hotel)
  const manager = users.find(u => u.username === legacy.username && u.role === legacy.role)
  assert.ok(manager, 'Expected the V9 test manager')
  await platform('PATCH', '/users/' + manager.id, { password: legacy.password }, legacy.hotel)

  // Recreate the three logins from seed_clean_hotel.sql through the API, with test-only passwords.
  const [cleanManager, ...cooks] = accounts.filter(a => a.hotel === clean)
  const hotel = await platform('POST', '/platform/hotels', {
    code: clean.hotelId, name: 'Prajval Clean Hotel', currency: 'INR', timezone: 'Asia/Kolkata',
    managerUsername: cleanManager.username, managerPassword: cleanManager.password,
  })
  const actor = await asUser(cleanManager)
  for (const cook of cooks) await createStaff(actor, cook, hotel)
  console.log('Prepared standalone test logins')
}

module.exports = { loadAccounts, seed, asUser, hotels, grand, plan }
