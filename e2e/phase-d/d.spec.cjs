const fs = require('node:fs')
const { test, expect, verify, call, uiLogin } = require('../phase-a/fixture.cjs')

function chairCode(prefix, number) {
  return `${prefix}A${number}`
}

async function selectHotel(page, hotel) {
  const selector = page.getByTestId('active-hotel-selector')
  await selector.waitFor()
  if ((await selector.innerText()).includes(hotel.name)) return
  await selector.click()
  await page.getByRole('option', { name: hotel.name, exact: true }).click()
  await expect(selector).toContainText(hotel.name)
}

async function openBatchSheet(page) {
  await page.getByTestId('open-batch-qr-sheet-btn').click()
  await expect(page.getByTestId('batch-qr-sheet-modal')).toBeVisible()
}

test('D05/D07: an eleven-chair A4 batch prints nine stickers then two, even from a short preview', async ({ q, page }) => {
  await q.room(q.h1)
  const chairs = verify(await q.chairs(1, 11, q.h1))
  await page.setViewportSize({ width: 1080, height: 600 })
  await page.addInitScript(() => { window.print = () => { window.printRequested = true } })
  await uiLogin(page, q.username)
  await selectHotel(page, q.h1)
  await page.goto('/admin-web/operations')
  await openBatchSheet(page)
  await expect(page.locator('.urqr-qr-print-card')).toHaveCount(11)
  await page.getByTestId('export-qr-pdf-btn').click()
  await page.waitForFunction(() => window.printRequested)
  await expect(page.getByTestId('qr-print-manifest')).toBeVisible()

  // Read Chromium's tagged figure labels and page references in memory.
  // Counting labels in the preview alone misses a clipped final row.
  const pdf = (await page.pdf({ preferCSSPageSize: true, tagged: true })).toString('latin1')
  expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(2)
  const figures = [...pdf.matchAll(/\/Alt \(QR code for (\w+)\)[^>]*?\/Pg (\d+) 0 R/g)]
  expect(figures.map(match => match[1]).sort()).toEqual(chairs.map(chair => chair.chairCode).sort())
  const pageCounts = [...figures.reduce((counts, match) => {
    counts.set(match[2], (counts.get(match[2]) ?? 0) + 1)
    return counts
  }, new Map()).values()]
  expect(pageCounts).toEqual([9, 2])
})

test('D01 and D02: hotel isolation, batch switch race, signed QR rotation', async ({ q, page }) => {
  const h1Prefix = await q.room(q.h1)
  const h2Prefix = await q.room(q.h2)
  const h1Created = verify(await q.chairs(1, 2, q.h1))
  const h2Created = verify(await q.chairs(1, 1, q.h2))
  const h1Code = chairCode(h1Prefix, 1)
  const h2Code = chairCode(h2Prefix, 1)

  const h1Rows = verify(await q.owner('GET', '/chairs', undefined, q.h1))
  const h2Rows = verify(await q.owner('GET', '/chairs', undefined, q.h2))
  expect(h1Rows.map(row => row.chairCode)).toEqual([chairCode(h1Prefix, 1), chairCode(h1Prefix, 2)])
  expect(h2Rows.map(row => row.chairCode)).toEqual([h2Code])
  expect((await q.owner('POST', `/chairs/${encodeURIComponent(h2Code)}/rotate-qr`, undefined, q.h1)).status).toBe(404)

  const original = h1Created.find(row => row.chairCode === h1Code)
  const oldToken = new URL(original.qrUrl, 'https://customer.invalid').searchParams.get('t')
  expect(oldToken).toBeTruthy()
  const oldBeforeRotate = await call(null, 'GET', `/public/c/${h1Code}/menu?t=${encodeURIComponent(oldToken)}`, undefined)
  expect(oldBeforeRotate.status).toBe(200)
  const rotated = verify(await q.owner('POST', `/chairs/${encodeURIComponent(h1Code)}/rotate-qr`, undefined, q.h1))
  const newToken = new URL(rotated.qrUrl, 'https://customer.invalid').searchParams.get('t')
  expect(newToken).toBeTruthy()
  expect(newToken).not.toBe(oldToken)
  expect((await call(null, 'GET', `/public/c/${h1Code}/menu?t=${encodeURIComponent(oldToken)}`, undefined)).status).toBe(404)
  expect((await call(null, 'GET', `/public/c/${h1Code}/menu?t=${encodeURIComponent(newToken)}`, undefined)).status).toBe(200)

  await uiLogin(page, q.username)
  await selectHotel(page, q.h1)
  await page.goto('/admin-web/operations')
  await expect(page.getByTestId('open-batch-qr-sheet-btn')).toBeVisible()

  await page.getByTestId(`rotate-chair-qr-btn-${h1Code}`).click()
  await expect(page.getByTestId('chair-confirm-modal')).toContainText('immediately invalidate')
  await page.getByTestId('cancel-action-btn').click()
  const stillCurrent = verify(await q.owner('GET', '/chairs', undefined, q.h1))
    .find(row => row.chairCode === h1Code)
  const stillCurrentToken = new URL(stillCurrent.qrUrl, 'https://customer.invalid').searchParams.get('t')
  expect(stillCurrentToken).toBe(newToken)
  expect((await call(null, 'GET', `/public/c/${h1Code}/menu?t=${encodeURIComponent(newToken)}`, undefined)).status).toBe(200)

  await page.getByTestId(`rotate-chair-qr-btn-${h1Code}`).click()
  const confirmedRotation = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith(`/chairs/${h1Code}/rotate-qr`),
  )
  await page.getByTestId('confirm-action-btn').click()
  await confirmedRotation
  const afterUiRotation = verify(await q.owner('GET', '/chairs', undefined, q.h1))
    .find(row => row.chairCode === h1Code)
  const confirmedToken = new URL(afterUiRotation.qrUrl, 'https://customer.invalid').searchParams.get('t')
  expect(confirmedToken).toBeTruthy()
  expect(confirmedToken).not.toBe(newToken)
  expect((await call(null, 'GET', `/public/c/${h1Code}/menu?t=${encodeURIComponent(newToken)}`, undefined)).status).toBe(404)
  expect((await call(null, 'GET', `/public/c/${h1Code}/menu?t=${encodeURIComponent(confirmedToken)}`, undefined)).status).toBe(200)

  let holdNextH1 = false
  let h1StartedResolve
  let releaseH1Resolve
  const h1Started = new Promise(resolve => { h1StartedResolve = resolve })
  const h1Gate = new Promise(resolve => { releaseH1Resolve = resolve })
  await page.route('**/api/v1/chairs', async route => {
    const tenant = route.request().headers()['x-tenant-id']
    if (holdNextH1 && tenant === q.h1.hotelId) {
      holdNextH1 = false
      h1StartedResolve()
      await h1Gate
    }
    await route.continue()
  })

  holdNextH1 = true
  await openBatchSheet(page)
  await h1Started
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('batch-qr-sheet-modal')).toHaveCount(0)
  await selectHotel(page, q.h2)
  await openBatchSheet(page)
  await expect(page.getByTestId(`batch-qr-card-${h2Code}`)).toBeVisible()
  await expect(page.getByTestId(`batch-qr-card-${h1Code}`)).toHaveCount(0)
  releaseH1Resolve()
  await expect(page.getByTestId(`batch-qr-card-${h2Code}`)).toBeVisible()
  await expect(page.getByTestId(`batch-qr-card-${h1Code}`)).toHaveCount(0)
})

test('D03-D08: exclusions, local Wi-Fi, layouts, manifest refresh, and QR privacy', async ({ q, page }) => {
  const prefix = await q.room(q.h1)
  const created = verify(await q.chairs(1, 3, q.h1))
  const code1 = chairCode(prefix, 1)
  const code2 = chairCode(prefix, 2)
  const code3 = chairCode(prefix, 3)
  verify(await q.chair(code3, false, q.h1))
  const firstUrl = created.find(row => row.chairCode === code1).qrUrl
  const firstToken = new URL(firstUrl, 'https://customer.invalid').searchParams.get('t')
  const secondUrl = created.find(row => row.chairCode === code2).qrUrl
  const secondToken = new URL(secondUrl, 'https://customer.invalid').searchParams.get('t')
  const canaryPassword = 'PhaseD-CANARY;never-log-2894'
  const requestBodies = []
  const consoleMessages = []

  await page.addInitScript(() => {
    window.__phaseDPrintText = []
    window.print = () => window.__phaseDPrintText.push(document.body.innerText)
  })
  page.on('request', request => {
    if (request.method() !== 'GET') requestBodies.push(request.postData() || '')
  })
  page.on('console', message => consoleMessages.push(message.text()))
  await uiLogin(page, q.username)
  await selectHotel(page, q.h1)
  await page.goto('/admin-web/operations')
  await openBatchSheet(page)
  await expect(page.getByTestId(`batch-qr-card-${code1}`)).toBeVisible()
  await expect(page.getByTestId(`batch-qr-card-${code2}`)).toBeVisible()
  await expect(page.getByTestId(`batch-qr-excluded-${code3}`)).toContainText('Inactive')
  await expect(page.getByTestId('batch-qr-included-count')).toHaveText('Included: 2')
  await expect(page.getByTestId('batch-qr-excluded-count')).toHaveText('Excluded: 1')
  await expect(page.getByTestId('batch-qr-empty')).toHaveCount(0)

  await page.getByTestId('wifi-ssid').fill('PhaseD Guest Network')
  await page.getByTestId('wifi-password').fill(canaryPassword)
  await expect(page.getByTestId('batch-qr-wifi-card')).toBeVisible()
  await page.getByTestId('qr-print-layout').selectOption('tent')
  await expect(page.getByTestId(`batch-qr-card-${code1}`)).toHaveAttribute('data-layout', 'tent')
  await expect(page.locator('.urqr-qr-print-panel-reverse').first()).toBeVisible()
  await page.getByTestId('qr-print-layout').selectOption('standee')
  await expect(page.getByTestId(`batch-qr-card-${code1}`)).toHaveAttribute('data-layout', 'standee')
  await expect(page.getByText(/disable.*Fit to page/i)).toBeVisible()
  await page.getByTestId('qr-print-layout').selectOption('sticker')

  const bodyText = await page.locator('body').innerText()
  expect(bodyText).not.toContain(firstToken)
  expect(bodyText).not.toContain(secondToken)
  expect(bodyText).not.toContain('/order/')
  expect(await page.locator('a[href*="qr_token"], a[href*="?t="]').count()).toBe(0)
  const qrSvg = page.locator(`[data-testid="batch-qr-card-${code1}"] svg`).first()
  const viewBox = (await qrSvg.getAttribute('viewBox')).split(' ').map(Number)
  expect(viewBox[0]).toBe(0)
  expect(viewBox[2]).toBeGreaterThan(40)
  const modules = await qrSvg.locator('rect[fill="#3B2A1E"]').evaluateAll(rects => rects.map(rect => [Number(rect.getAttribute('x')), Number(rect.getAttribute('y'))]))
  expect(Math.min(...modules.map(([x]) => x))).toBeGreaterThanOrEqual(4)
  expect(Math.min(...modules.map(([, y]) => y))).toBeGreaterThanOrEqual(4)

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('download-qr-svg-btn').click(),
  ])
  const svg = fs.readFileSync(await download.path(), 'utf8')
  expect(svg).not.toContain(firstUrl)
  expect(svg).not.toContain(secondUrl)
  expect(svg).not.toContain(firstToken)
  expect(svg).not.toContain(secondToken)
  expect(svg).not.toContain(canaryPassword)
  expect(svg).not.toMatch(/<a\b|href=/i)
  expect(svg).toContain(code1)
  await expect(page.getByTestId('qr-manifest-review')).toContainText(code1)

  await page.getByTestId('export-qr-pdf-btn').click()
  await expect.poll(() => page.evaluate(() => window.__phaseDPrintText.length)).toBe(1)
  await expect(page.getByTestId('qr-manifest-diff')).toHaveCount(0)
  const printedText = await page.evaluate(() => window.__phaseDPrintText[0])
  expect(printedText).not.toContain(firstToken)
  expect(printedText).not.toContain(secondToken)
  expect(printedText).not.toContain(canaryPassword)
  expect(printedText).toContain(code1)

  await page.getByTestId('remove-wifi-qr').click()
  await expect(page.getByTestId('wifi-ssid')).toHaveValue('')
  await expect(page.getByTestId('wifi-password')).toHaveValue('')
  await expect(page.getByTestId('batch-qr-wifi-card')).toHaveCount(0)
  const browserState = await page.evaluate(() => JSON.stringify({
    local: Object.keys(localStorage).map(key => localStorage.getItem(key)),
    session: Object.keys(sessionStorage).map(key => sessionStorage.getItem(key)),
  }))
  expect(browserState).not.toContain(canaryPassword)
  expect(requestBodies.join('\n')).not.toContain(canaryPassword)
  expect(consoleMessages.join('\n')).not.toContain(canaryPassword)

  verify(await q.owner('POST', `/chairs/${encodeURIComponent(code1)}/rotate-qr`, undefined, q.h1))
  verify(await q.chair(code2, false, q.h1))
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('batch-qr-sheet-modal')).toHaveCount(0)
  await openBatchSheet(page)
  await expect(page.getByTestId('batch-qr-loading')).toHaveCount(0)
  await expect(page.getByTestId('qr-manifest-diff')).toContainText('1 rotated/updated')
  await expect(page.getByTestId('qr-manifest-diff')).toContainText('1 inactive or missing QR')
  await expect(page.getByTestId(`batch-qr-excluded-${code2}`)).toContainText('Inactive')

  await page.getByRole('button', { name: /close.*QR/i }).click()
  await openBatchSheet(page)
  await expect(page.getByTestId('wifi-ssid')).toHaveValue('')
  await expect(page.getByTestId('wifi-password')).toHaveValue('')
  await expect(page.getByTestId('batch-qr-wifi-card')).toHaveCount(0)

  await verify(await q.chair(code1, false, q.h1))
  await page.keyboard.press('Escape')
  await openBatchSheet(page)
  await expect(page.getByTestId('batch-qr-empty')).toBeVisible()
  await expect(page.getByTestId(`batch-qr-card-${code1}`)).toHaveCount(0)
  await expect(page.getByTestId('download-qr-svg-btn')).toBeDisabled()
  await expect(page.getByTestId('export-qr-pdf-btn')).toBeDisabled()

  await page.reload()
  await expect(page.getByTestId('open-batch-qr-sheet-btn')).toBeVisible()
  await openBatchSheet(page)
  await expect(page.getByTestId('wifi-ssid')).toHaveValue('')
  await expect(page.getByTestId('wifi-password')).toHaveValue('')
  await expect(page.getByTestId('batch-qr-wifi-card')).toHaveCount(0)
})
