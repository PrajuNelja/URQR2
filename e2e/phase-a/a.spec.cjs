const { test, expect, verify, hotelFixtures, login, uiLogin, event, webhook,
  selection, defaults, modules, pw, billing, plans, randomId } = require('./fixture.cjs')
const { origin } = require('./stack.cjs')

const day = 24 * 60 * 60 * 1000

function expectConflict(response) {
  expect(response.status, `${response.route}: ${JSON.stringify(response.data)}`).toBe(409)
}

async function setStaffActive(q, id, active) {
  const updated = verify(await q.toggle(id, active))
  expect(updated.status).toBe(active ? 'ACTIVE' : 'SUSPENDED')
  return updated
}

async function ownerBilling(page, q) {
  await uiLogin(page, q.username)
  await page.goto(origin + '/admin-web/billing')
  await expect(page.getByText('Usage and allowances by hotel')).toBeVisible()
}

async function planRequest(q, hotels, plan = {}) {
  await q.publish(plan)
  return q.activate(...hotels)
}

async function makeMenuItem(q, station = 'HOT_KITCHEN') {
  const category = verify(await q.owner('POST', '/menu/categories',
    { name: 'Quality Menu ' + q.key }, q.h1))
  const item = verify(await q.owner('POST', '/menu/items', {
    categoryId: category.id, name: 'Quality Dish ' + q.key, price: 321.25,
    discountPercent: 0, cgstRate: 2.5, sgstRate: 2.5, vatRate: 0,
    kitchenStation: station, imageUrl: null, dietaryType: 'ALL', canonicalSku: 'SKU-' + q.key,
  }, q.h1))
  return item
}

async function makeOpenOrder(q, station = 'HOT_KITCHEN', number = 1, managerUser) {
  const prefix = await q.room(q.h1)
  verify(await q.chairs(number, number, q.h1))
  const chairCode = `${prefix}A${number}`
  const chairRows = await q.db.hotel(q.h1,
    'SELECT id, chair_code FROM dining_chair WHERE hotel_id = ? AND chair_code = ?', q.h1.hotelId, chairCode)
  expect(chairRows).toHaveLength(1)
  expect(verify(await q.chair(chairCode, true)).active).toBe(true)
  const item = await makeMenuItem(q, station)
  const managerRecord = managerUser || verify(await q.staff('MANAGER', q.h1))
  const manager = await login(managerRecord.username, 'staff')
  const order = verify(await manager('POST', '/orders', {
    items: [{ menuItemId: item.id, quantity: 1, addonIds: [], notes: null }],
    payments: [], tableCode: null, orderType: 'DINE_IN', chairCode,
  }, q.h1, { 'Idempotency-Key': 'phasea-' + randomId() }))
  return { chairCode, item, managerRecord, manager, order }
}

async function setMultiplier(q, hotel, multiplier) {
  return q.platform('PUT', `/platform/saas-plans/hotels/${hotel.hotelId}/chair-quota`,
    { chairQuotaMultiplier: multiplier })
}

test('A01 trial reminders render before and at expiry while an open chair order remains readable', async ({ q, page }) => {
  await q.publish()
  const open = await makeOpenOrder(q)
  await q.account()
  const started = verify(await q.checkout(true))
  expect(started.trialEndsAt).toBeTruthy()

  await q.db.advance(q.h1, 7 * day)
  let overview = await q.overview()
  expect(overview.dueNotices.map(notice => notice.stage)).toContain('T7D')
  await ownerBilling(page, q)
  await expect(page.getByText('Your trial ends in 7 days')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Continue to paid activation' })).toBeVisible()

  await q.db.advance(q.h1, 7 * day)
  await expect.poll(async () => (await q.overview()).subscription.status,
    { timeout: 20_000, intervals: [250, 500, 1000] }).toBe('PAST_DUE')
  overview = await q.overview()
  expect(overview.dueNotices.map(notice => notice.stage)).toContain('T0')
  await page.reload()
  await expect(page.getByText('Your trial ends today')).toBeVisible()
  expect(verify(await open.manager('GET', `/orders/${open.order.id}`, undefined, q.h1)).id).toBe(open.order.id)
  const session = await q.db.hotel(q.h1,
    'SELECT id, vacated_at FROM pos_order WHERE hotel_id = ? AND id = ?', q.h1.hotelId, open.order.id)
  expect(session).toHaveLength(1)
  expect(session[0].vacated_at).toBeNull()
})

test('A02 failed payment shows retry and grace, then duplicate and stale events cannot undo recovery', async ({ q, page }) => {
  await q.publish()
  const open = await makeOpenOrder(q)
  await q.account()
  verify(await q.checkout(true))
  let overview = await q.overview()
  const providerId = overview.subscription.providerSubscriptionId
  expect(providerId).toMatch(/^sub_/)

  const failed = event('payment.failed', providerId, Math.floor(Date.now() / 1000) + 10)
  const failedResult = verify(await webhook(failed, 'phasea-failed-' + q.key))
  expect(failedResult.result).toBe('APPLIED')
  overview = await q.overview()
  expect(overview.subscription.status).toBe('PAST_DUE')
  expect(new Date(overview.subscription.graceEndsAt).getTime()).toBeGreaterThan(Date.now())
  const duplicate = verify(await webhook(failed, 'phasea-failed-' + q.key))
  expect(duplicate.result).toBe('DUPLICATE')
  expect((await q.overview()).subscription.status).toBe('PAST_DUE')

  await ownerBilling(page, q)
  await expect(page.getByRole('link', { name: 'Open Razorpay billing link' })).toBeVisible()
  await expect(page.getByText(/existing orders and chair sessions remain available/i)).toBeVisible()

  const recovered = event('subscription.activated', providerId, Math.floor(Date.now() / 1000) + 20)
  expect(verify(await webhook(recovered, 'phasea-active-' + q.key)).result).toBe('APPLIED')
  expect((await q.overview()).subscription.status).toBe('ACTIVE')
  const stale = event('payment.failed', providerId, Math.floor(Date.now() / 1000) - 120)
  expect(verify(await webhook(stale, 'phasea-stale-' + q.key)).result).toBe('STALE')
  expect((await q.overview()).subscription.status).toBe('ACTIVE')
  expect(verify(await open.manager('GET', `/orders/${open.order.id}`, undefined, q.h1)).id).toBe(open.order.id)
})

test('A03 a downgrade reports overages, blocks additions and reactivation, and preserves selected records', async ({ q, page }) => {
  await planRequest(q, [selection(q.h1, defaults.slice(0, 3))],
    { maxStaffPerHotel: 3, maxActiveChairsPerHotel: 2 })
  const open = await makeOpenOrder(q)
  const first = verify(await q.staff('WAITER'))
  const second = verify(await q.staff('COOK', q.h1, 'HOT_KITCHEN'))
  const suspended = verify(await q.staff('CASHIER'))
  await setStaffActive(q, suspended.id, false)
  const chairPrefix = open.chairCode.slice(0, 3)
  verify(await q.chairs(2, 2))
  expect(verify(await q.chair(`${chairPrefix}A2`, true)).active).toBe(true)

  await q.publish({ maxStaffPerHotel: 1, maxActiveChairsPerHotel: 1 })
  let quota = await q.quota()
  expect(quota.activeStaff).toBe(2)
  expect(quota.staffAllowance).toBe(1)
  expect(quota.activeChairs).toBe(2)
  expect(quota.chairAllowance).toBe(1)
  expectConflict(await q.staff('WAITER'))
  expectConflict(await q.toggle(suspended.id, true))
  await setStaffActive(q, first.id, false)
  quota = await q.quota()
  expect(quota.activeStaff).toBe(1)

  await ownerBilling(page, q)
  await expect(page.getByText('Over limit', { exact: true })).toBeVisible()
  const quotaRow = page.getByRole('row').filter({ hasText: q.h1.name })
  await expect(quotaRow.locator('td').nth(1)).toHaveText('2')
  await expect(quotaRow.locator('td').nth(2)).toHaveText('1')
  await expect(quotaRow.locator('td').nth(6)).toHaveText('1 / 1')
  const rows = await q.db.hotel(q.h1,
    'SELECT username, status FROM staff_user WHERE hotel_id = ? AND username IN (?, ?, ?) ORDER BY username',
    q.h1.hotelId, first.username, second.username, suspended.username)
  expect(rows).toHaveLength(3)
  expect(rows.some(row => row.username === second.username && row.status === 'ACTIVE')).toBe(true)
  expect(rows.some(row => row.username === suspended.username && row.status === 'SUSPENDED')).toBe(true)
  const order = await q.db.hotel(q.h1,
    'SELECT id, vacated_at FROM pos_order WHERE hotel_id = ? AND id = ?', q.h1.hotelId, open.order.id)
  expect(order).toHaveLength(1)
  expect(order[0].vacated_at).toBeNull()
})

test('A04 managers and non-managers count separately; suspended staff are excluded and role changes use destination limits', async ({ q, page }) => {
  const manager = verify(await q.staff('MANAGER'))
  const backupManager = verify(await q.staff('MANAGER'))
  await planRequest(q, [selection(q.h1, defaults.slice(0, 3))],
    { maxManagersPerHotel: 2, maxStaffPerHotel: 2 })
  const waiter = verify(await q.staff('WAITER'))
  const cook = verify(await q.staff('COOK', q.h1, 'HOT_KITCHEN'))
  expectConflict(await q.staff('CASHIER'))
  await setStaffActive(q, waiter.id, false)
  const cashier = verify(await q.staff('CASHIER'))
  expectConflict(await q.staff('MANAGER'))
  expectConflict(await q.role(cashier.id, 'MANAGER'))
  await setStaffActive(q, manager.id, false)
  expect(verify(await q.role(cashier.id, 'MANAGER')).id).toBe(cashier.id)
  const quota = await q.quota()
  expect(quota.activeManagers).toBe(2)
  expect(quota.activeStaff).toBe(1)
  await ownerBilling(page, q)
  await expect(page.getByText('2 / 2', { exact: true })).toBeVisible()
  expect(verify(await q.staff('WAITER')).id).toBeTruthy()
  expect(cook.id).toBeTruthy()
  expect(backupManager.id).toBeTruthy()
})

test('A05 hotel and group scopes remain independent, and a request cannot select more hotels than its plan', async ({ q }) => {
  const onboard = require('./fixture.cjs').onboardInput
  const h4 = verify(await q.platform('POST', '/platform/hotels/onboard',
    onboard('Q' + q.key.toUpperCase() + '4', 'Fourth ' + q.key, q.h1.propertyAdminId, null)))
  await q.publish({ maxHotels: 2, maxStaffPerHotel: 1, maxManagersPerHotel: 1 })
  expectConflict(await q.submit(selection(q.h1), selection(q.h2), selection(h4)))
  await q.activate(selection(q.h1, defaults.slice(0, 3)), selection(q.h2, defaults.slice(0, 3)))
  expect(verify(await q.staff('WAITER', q.h1)).id).toBeTruthy()
  expect(verify(await q.staff('WAITER', q.h2)).id).toBeTruthy()
  expectConflict(await q.staff('COOK', q.h1, 'HOT_KITCHEN'))
  const group1 = await q.overview()
  expect(group1.hotelQuotas.find(row => row.hotelId === q.h1.hotelId).includedInPlan).toBe(true)
  expect(group1.hotelQuotas.find(row => row.hotelId === q.h2.hotelId).includedInPlan).toBe(true)
  expect(group1.hotelQuotas.find(row => row.hotelId === h4.hotelId).includedInPlan).toBe(false)

  const otherRequest = verify(await q.outsider('POST', billing + '/activation-requests', {
    password: pw, planCode: q.code, billingInterval: 'MONTHLY',
    hotelSelections: [selection(q.h3, defaults.slice(0, 3))],
  }))
  expect(verify(await q.review(otherRequest.requestId)).status).toBe('APPROVED')
  const group2 = verify(await q.outsider('GET', billing))
  expect(group2.hotelGroupId).not.toBe(group1.hotelGroupId)
  expect(group2.hotelQuotas.find(row => row.hotelId === q.h3.hotelId).includedInPlan).toBe(true)
  expect(group2.hotelQuotas.find(row => row.hotelId === q.h3.hotelId).activeStaff).toBe(0)
})

test('A06 chair cap uses active chairs and its multiplier only; existing open sessions survive a downgrade', async ({ q }) => {
  const open = await makeOpenOrder(q, 'HOT_KITCHEN', 3)
  const prefix = open.chairCode.slice(0, 3)
  verify(await q.chairs(2, 2))
  verify(await q.chairs(4, 4))
  const chair4 = `${prefix}A4`
  const chair2 = `${prefix}A2`
  expect(verify(await q.chair(chair2, true)).active).toBe(true)
  expect(verify(await q.chair(chair4, true)).active).toBe(true)
  expect(verify(await q.chair(chair4, false)).active).toBe(false)
  await planRequest(q, [selection(q.h1, defaults.slice(0, 3))],
    { maxActiveChairsPerHotel: 2, maxActiveStationsPerHotel: 3 })
  expectConflict(await q.chair(chair4, true))
  verify(await setMultiplier(q, q.h1, 2))
  expect(verify(await q.chair(chair4, true)).active).toBe(true)
  const quota = await q.quota()
  expect(quota.activeChairs).toBe(3)
  expect(quota.chairAllowance).toBe(4)
  expect(quota.stationAllowance).toBe(3)

  await q.publish({ maxActiveChairsPerHotel: 1 })
  const after = await q.quota()
  expect(after.chairAllowance).toBe(2)
  expect(after.activeChairs).toBe(3)
  expect(verify(await open.manager('GET', `/orders/${open.order.id}`, undefined, q.h1)).id).toBe(open.order.id)
  const session = await q.db.hotel(q.h1,
    'SELECT vacated_at FROM pos_order WHERE hotel_id = ? AND id = ?', q.h1.hotelId, open.order.id)
  expect(session[0].vacated_at).toBeNull()
  expect(chair2).toMatch(new RegExp('^' + prefix))
})

test('A07 an approved station subset is enforced for new assignments, menu routing and orders while existing work stays intact', async ({ q, page }) => {
  const fixtureStation = verify(await q.station('QA' + q.key.toUpperCase()))
  expect(verify(await q.enable(fixtureStation.code, false)).active).toBe(false)
  const cook = verify(await q.staff('COOK', q.h1, 'DESSERTS'))
  const open = await makeOpenOrder(q, 'DESSERTS', 1)
  await q.publish({ maxActiveStationsPerHotel: 3 })
  expectConflict(await q.submit(selection(q.h1, defaults)))
  await q.activate(selection(q.h1, defaults.slice(0, 3)))

  const quota = await q.quota()
  expect(quota.activeStations).toBe(3)
  expect(quota.activeStationOptions.filter(station => station.includedInPlan).map(station => station.code))
    .toEqual(defaults.slice(0, 3))
  expect(quota.activeStationOptions.find(station => station.code === 'DESSERTS').includedInPlan).toBe(false)
  const configured = await q.db.hotel(q.h1,
    'SELECT count(*) AS active FROM hotel_kitchen_station WHERE hotel_id = ? AND active = TRUE', q.h1.hotelId)
  expect(configured[0].active).toBe(4)
  expectConflict(await q.staff('COOK', q.h1, 'DESSERTS'))
  const category = verify(await q.owner('POST', '/menu/categories', { name: 'Quality Dessert ' + q.key }, q.h1))
  expectConflict(await q.owner('POST', '/menu/items', {
    categoryId: category.id, name: 'New Dessert ' + q.key, price: 100,
    discountPercent: 0, cgstRate: 0, sgstRate: 0, vatRate: 0,
    kitchenStation: 'DESSERTS', imageUrl: null, dietaryType: 'ALL', canonicalSku: 'NEW-' + q.key,
  }, q.h1))
  const secondPrefix = await q.room(q.h1)
  verify(await q.chairs(2, 2))
  expectConflict(await open.manager('POST', '/orders', {
    items: [{ menuItemId: open.item.id, quantity: 1, addonIds: [], notes: null }], payments: [],
    tableCode: null, orderType: 'DINE_IN', chairCode: `${secondPrefix}A2`,
  }, q.h1, { 'Idempotency-Key': 'phasea-blocked-' + q.key }))
  const retained = await q.db.hotel(q.h1,
    'SELECT kitchen_station, status FROM staff_user WHERE hotel_id = ? AND id = ?', q.h1.hotelId, cook.id)
  expect(retained).toHaveLength(1)
  expect(retained[0].kitchen_station).toBe('DESSERTS')
  const retainedOrder = await q.db.hotel(q.h1,
    'SELECT id, vacated_at FROM pos_order WHERE hotel_id = ? AND id = ?', q.h1.hotelId, open.order.id)
  expect(retainedOrder).toHaveLength(1)
  expect(retainedOrder[0].vacated_at).toBeNull()

  await ownerBilling(page, q)
  await expect(page.getByText(/Excluded from new work/)).toBeVisible()
  await expect(page.getByText(/existing assignments and work remain available/i)).toBeVisible()
})

test('A08 WAITER exists on pre-V59 and newly onboarded hotels', async ({ q }) => {
  for (const legacy of ['LEG01', 'LEG02']) {
    const roles = await q.db.hotel({ hotelId: legacy },
      'SELECT name FROM hotel_role WHERE hotel_id = ? ORDER BY name', legacy)
    expect(roles.map(row => row.name)).toContain('WAITER')
  }
  for (const hotel of [q.h1, q.h2, q.h3]) {
    expect(Object.keys(hotel.roleIds)).toContain('WAITER')
    const roles = await q.db.hotel(hotel,
      'SELECT name FROM hotel_role WHERE hotel_id = ? ORDER BY name', hotel.hotelId)
    expect(roles.map(row => row.name)).toContain('WAITER')
  }
})

test('A09 parallel last-slot races serialize for managers, staff create/reactivate, chairs and stations', async ({ q }) => {
  test.setTimeout(300_000)
  await q.publish({ maxManagersPerHotel: 2, maxStaffPerHotel: 3,
    maxActiveChairsPerHotel: 2, maxActiveStationsPerHotel: 2 })
  const baselineManager = verify(await q.staff('MANAGER'))
  const managerCandidates = [verify(await q.staff('MANAGER')), verify(await q.staff('MANAGER'))]
  const staffCandidates = [verify(await q.staff('WAITER')), verify(await q.staff('WAITER'))]
  const roleCandidates = [verify(await q.staff('WAITER')), verify(await q.staff('WAITER'))]
  const chairPrefix = await q.room(q.h1)
  verify(await q.chairs(1, 3))
  const chairRows = await q.db.hotel(q.h1,
    'SELECT chair_code FROM dining_chair WHERE hotel_id = ? AND chair_code IN (?, ?, ?) ORDER BY chair_code',
    q.h1.hotelId, `${chairPrefix}A1`, `${chairPrefix}A2`, `${chairPrefix}A3`)
  expect(chairRows).toHaveLength(3)
  const stationA = verify(await q.station('QA' + randomId().slice(0, 6)))
  const stationB = verify(await q.station('QB' + randomId().slice(0, 6)))
  for (const code of [...defaults.slice(1), stationA.code, stationB.code]) {
    expect(verify(await q.enable(code, false)).active).toBe(false)
  }
  await q.account()
  verify(await q.checkout(true))
  expect(verify(await q.enable(defaults[0], true)).active).toBe(true)
  for (const candidate of [...managerCandidates, ...staffCandidates]) {
    if (!roleCandidates.some(roleUser => roleUser.id === candidate.id)) {
      await setStaffActive(q, candidate.id, false)
    }
  }
  expect(verify(await q.chair(`${chairPrefix}A2`, false)).active).toBe(false)
  expect(verify(await q.chair(`${chairPrefix}A3`, false)).active).toBe(false)
  // A3 had the highest chair code and is used as a candidate; retain A1 as the baseline.
  expect(verify(await q.chair(`${chairPrefix}A1`, true)).active).toBe(true)

  for (let attempt = 0; attempt < 20; attempt++) {
    const outcomes = await Promise.all(managerCandidates.map(user => q.toggle(user.id, true)))
    expect(outcomes.map(row => row.status).sort()).toEqual([200, 409])
    const winner = outcomes.findIndex(row => row.status === 200)
    await setStaffActive(q, managerCandidates[winner].id, false)
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    const outcomes = await Promise.all(staffCandidates.map(user => q.toggle(user.id, true)))
    expect(outcomes.map(row => row.status).sort()).toEqual([200, 409])
    const winner = outcomes.findIndex(row => row.status === 200)
    await setStaffActive(q, staffCandidates[winner].id, false)
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    const outcomes = await Promise.all(roleCandidates.map(user => q.role(user.id, 'MANAGER')))
    expect(outcomes.map(row => row.status).sort()).toEqual([200, 409])
    const winner = outcomes.findIndex(row => row.status === 200)
    expect(verify(await q.role(roleCandidates[winner].id, 'WAITER')).id).toBe(roleCandidates[winner].id)
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    const names = ['WAITER', 'WAITER'].map(() => 'new' + randomId() + '@example.test')
    const outcomes = await Promise.all(names.map(username => q.owner('POST', '/users', {
      username, password: pw, roleId: q.h1.roleIds.WAITER,
    }, q.h1)))
    expect(outcomes.map(row => row.status).sort()).toEqual([201, 409])
    const winner = outcomes.find(row => row.status === 201)
    await setStaffActive(q, winner.data.id, false)
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    const outcomes = await Promise.all(['A2', 'A3'].map(sectionNumber =>
      q.chair(`${chairPrefix}${sectionNumber}`, true)))
    expect(outcomes.map(row => row.status).sort()).toEqual([200, 409])
    const winner = outcomes.find(row => row.status === 200)
    expect(winner).toBeTruthy()
    const activeCodes = await q.db.hotel(q.h1,
      'SELECT chair_code FROM dining_chair WHERE hotel_id = ? AND active AND chair_code IN (?, ?, ?) ORDER BY chair_code',
      q.h1.hotelId, `${chairPrefix}A1`, `${chairPrefix}A2`, `${chairPrefix}A3`)
    expect(activeCodes.length).toBe(2)
    const activeCandidate = activeCodes.find(row => row.chair_code !== `${chairPrefix}A1`)
    expect(verify(await q.chair(activeCandidate.chair_code, false)).active).toBe(false)
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    const outcomes = await Promise.all([stationA.code, stationB.code].map(code => q.enable(code, true)))
    expect(outcomes.map(row => row.status).sort()).toEqual([200, 409])
    const winner = outcomes.findIndex(row => row.status === 200)
    expect(verify(await q.enable([stationA.code, stationB.code][winner], false)).active).toBe(false)
  }
  const final = await q.quota()
  expect(final.activeManagers).toBe(1)
  expect(final.activeStaff).toBe(2)
  expect(final.activeChairs).toBe(1)
  expect(final.activeStations).toBe(1)
  const retainedManager = await q.db.hotel(q.h1,
    'SELECT status FROM staff_user WHERE hotel_id = ? AND id = ?', q.h1.hotelId, baselineManager.id)
  expect(retainedManager).toHaveLength(1)
  expect(retainedManager[0].status).toBe('ACTIVE')
})

test('A10 plan edits take effect immediately, preserve old/new audit values and list newly over-limit hotels', async ({ q, page }) => {
  await q.publish({ maxStaffPerHotel: 3 })
  await q.activate(selection(q.h1, defaults.slice(0, 3)))
  verify(await q.staff('WAITER'))
  verify(await q.staff('COOK', q.h1, 'HOT_KITCHEN'))
  await q.publish({ maxStaffPerHotel: 1 })
  const quota = await q.quota()
  expect(quota.activeStaff).toBe(2)
  expect(quota.staffAllowance).toBe(1)
  const impacts = verify(await q.platform('GET', `${plans}/${q.code}/impacts`))
  expect(impacts.some(row => row.hotelId === q.h1.hotelId && row.dimension === 'Active staff'
    && row.currentUsage === 2 && row.newAllowance === 1)).toBe(true)
  const audit = await q.db.platform(
    "SELECT details FROM saas_platform_audit_record WHERE entity_type = 'SaasPlan' AND entity_id = ? AND action = 'PLAN_PUBLISHED' ORDER BY created_at DESC, id DESC LIMIT 1",
    q.code)
  expect(audit).toHaveLength(1)
  expect(audit[0].details.previous.maxStaffPerHotel).toBe(3)
  expect(audit[0].details.next.maxStaffPerHotel).toBe(1)

  await uiLogin(page, q.username, true)
  await page.goto(origin + '/platform/saas-plans')
  await page.getByRole('button', { name: new RegExp(q.name) }).click()
  await expect(page.getByTestId('saas-plan-impact')).toContainText(q.h1.name)
  await expect(page.getByTestId('saas-plan-impact')).toContainText('2 used / 1 allowed')
  await expect(page.getByText(/latest limit edit is effective immediately/i)).toBeVisible()
})

test('A11 unavailable checkout is explicit; bad signatures change nothing and failed events are platform-only', async ({ q, page }) => {
  const availablePlans = verify(await q.platform('GET', plans))
  const unavailablePlan = availablePlans.find(plan => plan.published && plan.monthlyPricePaise != null
    && !plan.razorpayMonthlyPlanId)
  expect(unavailablePlan, 'A11 requires an existing published plan with no Razorpay monthly plan ID').toBeTruthy()
  await q.account()
  const unavailable = await q.checkout(true, unavailablePlan.planCode)
  expect(unavailable.status).toBe(409)
  expect(unavailable.data.message).toContain('Razorpay checkout is not configured')
  let overview = await q.overview()
  expect(overview.subscription).toBeNull()
  expect(overview.dueNotices).toHaveLength(0)

  await uiLogin(page, q.username)
  await page.goto(origin + '/admin-web/billing')
  await page.getByRole('button', { name: new RegExp(unavailablePlan.displayName) }).click()
  await expect(page.getByText(/Razorpay checkout is unavailable for this plan and billing interval/i)).toBeVisible()

  const invalidBody = event('subscription.activated', 'sub_untrusted_' + q.key)
  expect((await webhook(invalidBody, 'phasea-bad-signature-' + q.key, false)).status).toBe(401)
  const rows = await q.db.platform(
    'SELECT razorpay_event_id FROM saas_webhook_event WHERE razorpay_event_id = ?',
    'phasea-bad-signature-' + q.key)
  expect(rows).toHaveLength(0)

  const unknown = event('subscription.activated', 'sub_unknown_' + q.key)
  const eventId = 'phasea-unregistered-' + q.key
  expect(verify(await webhook(unknown, eventId)).result).toBe('FAILED')
  expect(verify(await webhook(unknown, eventId)).result).toBe('FAILED')
  overview = await q.overview()
  expect(overview.subscription).toBeNull()
  const failed = verify(await q.platform('GET', `${plans}/webhook-events/failed`))
  expect(failed.some(row => row.eventId === eventId && /not registered/i.test(row.failureReason))).toBe(true)
  const failedRows = await q.db.platform(
    'SELECT count(*) AS events FROM saas_webhook_event WHERE razorpay_event_id = ?', eventId)
  expect(failedRows[0].events).toBe(1)
  expect((await q.owner('GET', `${plans}/webhook-events/failed`)).status).toBe(403)

  const platformContext = await page.context().browser().newContext()
  try {
    const platformPage = await platformContext.newPage()
    await uiLogin(platformPage, q.username, true)
    await platformPage.goto(origin + '/platform/saas-plans')
    await expect(platformPage.getByTestId('failed-saas-webhooks')).toContainText(eventId)
    await expect(platformPage.getByTestId('failed-saas-webhooks')).toContainText('Subscription id is not registered')
  } finally {
    await platformContext.close()
  }
})
