const { randomUUID } = require('node:crypto')
const { test, expect, verify, call, login, pw } = require('../phase-a/fixture.cjs')
const { api } = require('../phase-a/stack.cjs')

function parseCsv(source) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  const csv = source.replace(/^\uFEFF/, '')
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i]
    if (quoted) {
      if (ch === '"' && csv[i + 1] === '"') { field += '"'; i++ }
      else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n') {
      row.push(field.replace(/\r$/, ''))
      if (row.some(value => value !== '')) rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field || row.length) {
    row.push(field.replace(/\r$/, ''))
    if (row.some(value => value !== '')) rows.push(row)
  }
  const [header, ...data] = rows
  return data.map(values => Object.fromEntries(header.map((key, index) => [key, values[index] ?? ''])))
}

function money(value) {
  const [whole, fraction = ''] = String(value ?? '0').split('.')
  const cents = (fraction + '00').slice(0, 2)
  return `${whole}.${cents}`
}

async function setTaxProfile(q, hotel, { legalName = 'Local Tax Entity', gstin = '29ABCDE1234F1Z5', stateCode = '29' } = {}) {
  return verify(await q.owner('PATCH', `/hotel/${hotel.hotelId}/tax-profile`, {
    legalName, gstin, stateCode, registrationType: 'REGULAR',
  }, hotel))
}

async function makeItem(q, hotel, suffix, tax = {}) {
  const category = verify(await q.owner('POST', '/menu/categories', { name: 'Tax Menu ' + suffix }, hotel))
  return verify(await q.owner('POST', '/menu/items', {
    categoryId: category.id,
    name: 'Tax Dish ' + suffix,
    price: tax.price ?? '100.00',
    discountPercent: '0.00',
    cgstRate: tax.cgstRate ?? '0.00',
    sgstRate: tax.sgstRate ?? '0.00',
    vatRate: tax.vatRate ?? '0.00',
    kitchenStation: 'HOT_KITCHEN',
    imageUrl: null,
    dietaryType: 'ALL',
    canonicalSku: 'TAX-' + suffix.toUpperCase().replace(/[^A-Z0-9_-]/g, '-').slice(0, 52),
    hsnSac: tax.hsnSac ?? '996331',
    taxClassification: tax.taxClassification ?? 'EXEMPT',
    taxDataStatus: tax.taxDataStatus ?? 'RECORDED',
  }, hotel))
}

async function makeManager(q, hotel) {
  const created = verify(await q.staff('MANAGER', hotel))
  return login(created.username, 'staff')
}

async function paidOrder(manager, hotel, item, amount, placeOfSupplyStateCode) {
  return verify(await manager('POST', '/orders', {
    items: [{ menuItemId: item.id, quantity: 1, addonIds: [], notes: null }],
    payments: [{ method: 'CASH', amount, reference: null }],
    orderType: 'TAKEAWAY',
    ...(placeOfSupplyStateCode && { placeOfSupplyStateCode }),
  }, hotel, { 'Idempotency-Key': randomUUID() }))
}

async function orderTaxRow(q, hotel, orderId) {
  const rows = await q.db.hotel(hotel, `
    SELECT r.invoice_date, r.invoice_key,
           o.place_of_supply_state_code, o.supplier_state_code_snapshot,
           i.hsn_sac_snapshot, i.tax_classification_snapshot, i.tax_data_status,
           i.taxable_value, i.cgst_rate_snapshot, i.tax_cgst,
           i.sgst_rate_snapshot, i.tax_sgst, i.igst_rate_snapshot, i.tax_igst,
           i.vat_rate_snapshot, i.tax_vat, i.line_total
      FROM receipt r
      JOIN pos_order o ON o.hotel_id = r.hotel_id AND o.id = r.order_id
      JOIN order_item i ON i.hotel_id = o.hotel_id AND i.order_id = o.id
     WHERE r.hotel_id = ? AND r.order_id = ?
     ORDER BY i.id
  `, hotel.hotelId, orderId)
  expect(rows).toHaveLength(1)
  return rows[0]
}

async function accountingExport(q, hotel, from, to) {
  const auth = verify(await call(null, 'POST', '/property-admin/auth/login', {
    username: q.username, password: pw,
  }))
  const url = new URL('/api/v1/reports/accounting-export', api)
  url.searchParams.set('from', from)
  url.searchParams.set('to', to)
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${auth.accessToken}`, 'X-Tenant-ID': hotel.hotelId },
    redirect: 'error', signal: AbortSignal.timeout(25_000),
  })
  const csv = await response.text()
  if (!response.ok) throw Error(`Accounting export ${from}..${to} returned ${response.status}: ${csv}`)
  return {
    csv,
    rows: parseCsv(csv),
    generationId: response.headers.get('X-Export-Generation-ID'),
    rowCount: Number(response.headers.get('X-Export-Row-Count')),
    hash: response.headers.get('X-Export-SHA256'),
  }
}

function stripRunFields(row) {
  const { generation_id, export_period_start, export_period_end, ...document } = row
  return document
}

test('B01 missing and exempt tax are flagged without estimates; VAT remains separate', async ({ q }) => {
  await setTaxProfile(q, q.h1)
  const manager = await makeManager(q, q.h1)
  const exempt = await makeItem(q, q.h1, q.key + 'EX', {
    hsnSac: '996331', taxClassification: 'EXEMPT', taxDataStatus: 'RECORDED',
  })
  const missing = await makeItem(q, q.h1, q.key + 'MI', {
    hsnSac: null, taxClassification: 'UNKNOWN', taxDataStatus: 'MISSING',
  })
  const vat = await makeItem(q, q.h1, q.key + 'VA', {
    hsnSac: '996331', taxClassification: 'VAT', taxDataStatus: 'RECORDED', vatRate: '10.00',
  })
  const sales = [
    await paidOrder(manager, q.h1, exempt, '100.00'),
    await paidOrder(manager, q.h1, missing, '100.00'),
    await paidOrder(manager, q.h1, vat, '110.00'),
  ]
  const dbRows = await Promise.all(sales.map(sale => orderTaxRow(q, q.h1, sale.id)))
  const from = dbRows.map(row => row.invoice_date).sort()[0]
  const to = dbRows.map(row => row.invoice_date).sort().at(-1)
  const exported = await accountingExport(q, q.h1, from, to)
  const invoiceRows = dbRows.map(db => exported.rows.find(row => row.invoice_key === db.invoice_key))
  expect(invoiceRows.every(Boolean)).toBe(true)
  expect(invoiceRows[0]).toMatchObject({ tax_classification: 'EXEMPT', tax_data_status: 'RECORDED' })
  expect([invoiceRows[0].cgst_amount, invoiceRows[0].sgst_amount, invoiceRows[0].igst_amount, invoiceRows[0].vat_amount].map(money))
    .toEqual(['0.00', '0.00', '0.00', '0.00'])
  expect(invoiceRows[1]).toMatchObject({ tax_classification: 'UNKNOWN', tax_data_status: 'MISSING' })
  expect([invoiceRows[1].cgst_amount, invoiceRows[1].sgst_amount, invoiceRows[1].igst_amount, invoiceRows[1].vat_amount].map(money))
    .toEqual(['0.00', '0.00', '0.00', '0.00'])
  expect(invoiceRows[2]).toMatchObject({ tax_classification: 'VAT', tax_data_status: 'RECORDED' })
  expect(money(invoiceRows[2].vat_amount)).toBe('10.00')
  expect(exported.csv.toLowerCase()).not.toContain('estimated')
  expect(exported.rows.every(row => row.tax_data_status !== 'MISSING' || row.taxable_value !== '')).toBe(true)
})

test('B02 item HSN and tax rates stay on historical invoice snapshots after a menu rate change', async ({ q }) => {
  await setTaxProfile(q, q.h1)
  const manager = await makeManager(q, q.h1)
  const item = await makeItem(q, q.h1, q.key + 'SNAP', {
    hsnSac: '21069099', taxClassification: 'GST', cgstRate: '2.50', sgstRate: '2.50',
  })
  const oldOrder = await paidOrder(manager, q.h1, item, '105.00')
  const updated = verify(await q.owner('PATCH', `/menu/items/${item.id}`, {
    categoryId: item.categoryId,
    name: item.name,
    price: '100.00',
    discountPercent: '0.00',
    cgstRate: '9.00',
    sgstRate: '9.00',
    vatRate: '0.00',
    kitchenStation: 'HOT_KITCHEN',
    imageUrl: null,
    dietaryType: 'ALL',
    canonicalSku: item.canonicalSku,
    hsnSac: '22029990',
    taxClassification: 'GST',
    taxDataStatus: 'RECORDED',
  }, q.h1))
  expect(updated.hsnSac).toBe('22029990')
  const oldRow = await orderTaxRow(q, q.h1, oldOrder.id)
  expect(oldRow.hsn_sac_snapshot).toBe('21069099')
  expect(money(oldRow.cgst_rate_snapshot)).toBe('2.50')
  expect(money(oldRow.tax_cgst)).toBe('2.50')
  expect(money(oldRow.tax_sgst)).toBe('2.50')
  const newOrder = await paidOrder(manager, q.h1, item, '118.00')
  const newRow = await orderTaxRow(q, q.h1, newOrder.id)
  const exported = await accountingExport(q, q.h1, oldRow.invoice_date, newRow.invoice_date)
  const historical = exported.rows.find(row => row.invoice_key === oldRow.invoice_key)
  const current = exported.rows.find(row => row.invoice_key === newRow.invoice_key)
  expect(historical).toMatchObject({ hsn_sac: '21069099', tax_classification: 'GST', tax_data_status: 'RECORDED' })
  expect(money(historical.cgst_rate)).toBe('2.50')
  expect(money(historical.cgst_amount)).toBe('2.50')
  expect(money(historical.sgst_amount)).toBe('2.50')
  expect(current.hsn_sac).toBe('22029990')
  expect(money(current.cgst_rate)).toBe('9.00')
  expect(money(current.cgst_amount)).toBe('9.00')
})

test('B03 each hotel export uses its own legal entity, GSTIN, state, and currency', async ({ q }) => {
  await setTaxProfile(q, q.h1, { legalName: 'North Branch Private Limited', gstin: '29ABCDE1234F1Z5', stateCode: '29' })
  await setTaxProfile(q, q.h2, { legalName: 'East Branch Private Limited', gstin: '07ABCDE1234F1Z5', stateCode: '07' })
  const manager1 = await makeManager(q, q.h1)
  const manager2 = await makeManager(q, q.h2)
  const item1 = await makeItem(q, q.h1, q.key + 'H1')
  const item2 = await makeItem(q, q.h2, q.key + 'H2')
  const order1 = await paidOrder(manager1, q.h1, item1, '100.00')
  const order2 = await paidOrder(manager2, q.h2, item2, '100.00')
  const row1 = await orderTaxRow(q, q.h1, order1.id)
  const row2 = await orderTaxRow(q, q.h2, order2.id)
  const export1 = await accountingExport(q, q.h1, row1.invoice_date, row1.invoice_date)
  const export2 = await accountingExport(q, q.h2, row2.invoice_date, row2.invoice_date)
  const invoice1 = export1.rows.find(row => row.invoice_key === row1.invoice_key)
  const invoice2 = export2.rows.find(row => row.invoice_key === row2.invoice_key)
  expect(invoice1).toMatchObject({ legal_name: 'North Branch Private Limited', gstin: '29ABCDE1234F1Z5', supplier_state_code: '29', currency: 'INR' })
  expect(invoice2).toMatchObject({ legal_name: 'East Branch Private Limited', gstin: '07ABCDE1234F1Z5', supplier_state_code: '07', currency: 'USD' })
  expect(export1.csv).not.toContain('East Branch Private Limited')
  expect(export2.csv).not.toContain('North Branch Private Limited')
})

test('B04 inter-state orders snapshot IGST at order time', async ({ q }) => {
  await setTaxProfile(q, q.h1)
  const manager = await makeManager(q, q.h1)
  const item = await makeItem(q, q.h1, q.key + 'IGST', {
    hsnSac: '21069099', taxClassification: 'GST', cgstRate: '2.50', sgstRate: '2.50',
  })
  const order = await paidOrder(manager, q.h1, item, '105.00', '27')
  const db = await orderTaxRow(q, q.h1, order.id)
  expect(db.supplier_state_code_snapshot).toBe('29')
  expect(db.place_of_supply_state_code).toBe('27')
  expect(money(db.tax_cgst)).toBe('0.00')
  expect(money(db.tax_sgst)).toBe('0.00')
  expect(money(db.igst_rate_snapshot)).toBe('5.00')
  expect(money(db.tax_igst)).toBe('5.00')
  const exported = await accountingExport(q, q.h1, db.invoice_date, db.invoice_date)
  const invoice = exported.rows.find(row => row.invoice_key === db.invoice_key)
  expect(money(invoice.igst_rate)).toBe('5.00')
  expect(money(invoice.igst_amount)).toBe('5.00')
  expect(money(invoice.cgst_amount)).toBe('0.00')
  expect(money(invoice.sgst_amount)).toBe('0.00')
})

test('B05 partial and full refunds create dated exportable credit notes linked to the invoice', async ({ q }) => {
  await setTaxProfile(q, q.h1)
  const manager = await makeManager(q, q.h1)
  const item = await makeItem(q, q.h1, q.key + 'REFUND', {
    hsnSac: '21069099', taxClassification: 'GST', cgstRate: '2.50', sgstRate: '2.50',
  })
  const order = await paidOrder(manager, q.h1, item, '105.00')
  const first = verify(await manager('POST', `/orders/${order.id}/refunds`, {
    amount: '52.50', reason: 'Partial tax refund test', manualRefundConfirmed: true,
  }, q.h1))
  const second = verify(await manager('POST', `/orders/${order.id}/refunds`, {
    amount: '52.50', reason: 'Complete tax refund test', manualRefundConfirmed: true,
  }, q.h1))
  expect(first.creditNoteKey).not.toBe(second.creditNoteKey)
  expect(money(second.cumulativeRefundedAmount)).toBe('105.00')
  const notes = await q.db.hotel(q.h1, `
    SELECT credit_note_date, credit_note_key, refund_amount, taxable_reversal,
           cgst_reversal, sgst_reversal, igst_reversal, vat_reversal
      FROM tax_credit_note
     WHERE hotel_id = ? AND order_id = ?
     ORDER BY credit_note_date, note_number
  `, q.h1.hotelId, order.id)
  expect(notes).toHaveLength(2)
  expect(notes.map(note => money(note.taxable_reversal))).toEqual(['50.00', '50.00'])
  expect(notes.map(note => money(note.cgst_reversal))).toEqual(['1.25', '1.25'])
  expect(notes.map(note => money(note.sgst_reversal))).toEqual(['1.25', '1.25'])
  const invoice = await orderTaxRow(q, q.h1, order.id)
  const from = notes.map(note => note.credit_note_date).sort()[0]
  const to = notes.map(note => note.credit_note_date).sort().at(-1)
  const exported = await accountingExport(q, q.h1, from, to)
  const creditRows = exported.rows.filter(row => row.record_type === 'CREDIT_NOTE' && row.invoice_key === invoice.invoice_key)
  expect(creditRows).toHaveLength(2)
  expect(creditRows.every(row => row.original_invoice_key === invoice.invoice_key)).toBe(true)
  expect(creditRows.reduce((total, row) => total + Number(row.refund_amount), 0)).toBe(105)
})

test('B06 re-export keeps the document key and records a new generation', async ({ q }) => {
  await setTaxProfile(q, q.h1)
  const manager = await makeManager(q, q.h1)
  const item = await makeItem(q, q.h1, q.key + 'EXPORT')
  const order = await paidOrder(manager, q.h1, item, '100.00')
  const invoice = await orderTaxRow(q, q.h1, order.id)
  const first = await accountingExport(q, q.h1, invoice.invoice_date, invoice.invoice_date)
  const second = await accountingExport(q, q.h1, invoice.invoice_date, invoice.invoice_date)
  expect(first.generationId).toBeTruthy()
  expect(second.generationId).toBeTruthy()
  expect(first.generationId).not.toBe(second.generationId)
  const firstRow = first.rows.find(row => row.invoice_key === invoice.invoice_key)
  const secondRow = second.rows.find(row => row.invoice_key === invoice.invoice_key)
  expect(firstRow.document_key).toBe(invoice.invoice_key)
  expect(secondRow.document_key).toBe(firstRow.document_key)
  expect(stripRunFields(firstRow)).toEqual(stripRunFields(secondRow))
  const generations = await q.db.hotel(q.h1,
    'SELECT id, date_basis, row_count, content_sha256 FROM accounting_export_generation WHERE hotel_id = ? AND id IN (?, ?)',
    q.h1.hotelId, first.generationId, second.generationId)
  expect(generations).toHaveLength(2)
  expect(generations.every(row => row.date_basis === 'INVOICE_DATE' && Number(row.row_count) === 1)).toBe(true)
})

test('B08 formula-leading tax profile text is neutralised while numeric fields stay numeric', async ({ q }) => {
  await setTaxProfile(q, q.h1, { legalName: '=SUM(A1:A2)', gstin: '29ABCDE1234F1Z5', stateCode: '29' })
  const manager = await makeManager(q, q.h1)
  const item = await makeItem(q, q.h1, q.key + 'FORMULA', {
    hsnSac: '21069099', taxClassification: 'GST', cgstRate: '2.50', sgstRate: '2.50',
  })
  const order = await paidOrder(manager, q.h1, item, '105.00')
  const invoice = await orderTaxRow(q, q.h1, order.id)
  const exported = await accountingExport(q, q.h1, invoice.invoice_date, invoice.invoice_date)
  const row = exported.rows.find(value => value.invoice_key === invoice.invoice_key)
  expect(row.legal_name).toBe("'=SUM(A1:A2)")
  expect(money(row.cgst_amount)).toBe('2.50')
  expect(money(row.sgst_amount)).toBe('2.50')
  expect(row.cgst_amount.startsWith("'")).toBe(false)
})

test('B09 rate changes preserve old invoices and audited debit notes are idempotent corrections', async ({ q }) => {
  await setTaxProfile(q, q.h1)
  const manager = await makeManager(q, q.h1)
  const item = await makeItem(q, q.h1, q.key + 'CORRECT', {
    hsnSac: '21069099', taxClassification: 'GST', cgstRate: '2.50', sgstRate: '2.50',
  })
  const order = await paidOrder(manager, q.h1, item, '105.00')
  const before = await orderTaxRow(q, q.h1, order.id)
  verify(await q.owner('PATCH', `/menu/items/${item.id}`, {
    categoryId: item.categoryId, name: item.name, price: '100.00', discountPercent: '0.00',
    cgstRate: '9.00', sgstRate: '9.00', vatRate: '0.00', kitchenStation: 'HOT_KITCHEN',
    imageUrl: null, dietaryType: 'ALL', canonicalSku: item.canonicalSku,
    hsnSac: '22029990', taxClassification: 'GST', taxDataStatus: 'RECORDED',
  }, q.h1))
  const request = {
    correctionKey: 'RATE-' + q.key.toUpperCase(), taxableAdjustment: '50.00',
    cgstAdjustment: '2.50', sgstAdjustment: '2.50', igstAdjustment: '0.00', vatAdjustment: '0.00',
    reason: 'Audited tax rate correction',
  }
  const first = await manager('POST', `/orders/${order.id}/debit-notes`, request, q.h1)
  expect(first.status).toBe(201)
  const duplicate = await manager('POST', `/orders/${order.id}/debit-notes`, request, q.h1)
  expect(duplicate.status).toBe(200)
  expect(duplicate.data.id).toBe(first.data.id)
  const changedDuplicate = await manager('POST', `/orders/${order.id}/debit-notes`, {
    ...request, taxableAdjustment: '51.00',
  }, q.h1)
  expect(changedDuplicate.status).toBe(409)
  const after = await orderTaxRow(q, q.h1, order.id)
  expect(after.hsn_sac_snapshot).toBe(before.hsn_sac_snapshot)
  expect(money(after.tax_cgst)).toBe(money(before.tax_cgst))
  expect(money(after.tax_sgst)).toBe(money(before.tax_sgst))
  const audit = await q.db.hotel(q.h1,
    "SELECT action FROM audit_record WHERE hotel_id = ? AND entity_id = ? AND action = 'TAX_DEBIT_NOTE_CREATED'",
    q.h1.hotelId, first.data.id)
  expect(audit).toHaveLength(1)
  const exported = await accountingExport(q, q.h1, first.data.debitNoteDate, first.data.debitNoteDate)
  const noteRows = exported.rows.filter(row => row.record_type === 'DEBIT_NOTE' && row.document_key === first.data.documentKey)
  expect(noteRows).toHaveLength(1)
  expect(noteRows[0].original_invoice_key).toBe(before.invoice_key)
  expect(money(noteRows[0].taxable_adjustment)).toBe('50.00')
  expect(money(noteRows[0].cgst_adjustment)).toBe('2.50')
  expect(money(noteRows[0].sgst_adjustment)).toBe('2.50')
})
