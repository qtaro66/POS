const { traceBillLine } = require('./browser-bill-line-trace.cjs')
const { traceLine } = require('./browser-history-line-trace.cjs')

async function execute({ page, result, check, rows, fingerprint, login, setup: initial, button, stopHost, startHost, api }) {
  let setup = initial
  const path = '/api/v1/ordering/transaction-history/cash-sales/CASH-PRICE-HISTORY/price-history', reads = [], writes = []
  const panel = () => page.getByRole('region', { name: 'ประวัติส่วนลดและราคาของธุรกรรมเงินสด', exact: true })
  page.on('request', r => { if (new URL(r.url()).pathname === path) reads.push(r); if (r.method() !== 'GET') writes.push(r) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'cash-price-host-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  let release = () => {}, observed, delivered
  if (['Malformed', 'SourceFailure'].includes(result.Case)) await page.route('**' + path + '?*', async route => {
    if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    const response = await route.fetch(), value = await response.json(); value.items[0].pin = 'PRIVATE'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) })
  })
  if (result.Case === 'LateRead') {
    let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    await page.route('**' + path + '?*', async route => {
      if (held || new URL(route.request().url()).searchParams.get('source') !== 'Discount') return route.continue(); held = true; const response = await route.fetch(); saw(); await hold
      try { await route.fulfill({ response }) } catch { /* The old source request was canceled. */ } finally { done() }
    })
  }
  result.Phase = 'open-cash-price-history'; const before = fingerprint(), writeCount = writes.length
  const sale = JSON.parse(rows('cash_sales')[0].result_json)
  await button('ประวัติธุรกรรม').click(); await page.getByRole('region', { name: 'รายการธุรกรรมเงินสด', exact: true }).getByRole('button', { name: new RegExp(sale.ReceiptNumber) }).click(); await panel().waitFor()
  if (['Malformed', 'SourceFailure'].includes(result.Case)) {
    await panel().getByRole('alert').waitFor(); check(await panel().locator('.cash-price-history-list > li').count() === 0, 'invalid-cash-price-source-never-displays-facts')
    await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านหลักฐานส่วนลดและราคาใหม่', exact: true }).click()
  }
  if (result.Case === 'LateRead') await observed
  else if (result.Case === 'Empty') await panel().getByText('ไม่พบหลักฐานของแหล่งที่เลือกในข้อมูลสาขาที่อ่านได้', { exact: true }).waitFor()
  else { await panel().getByText(/^ผู้ทำรายการ /).first().waitFor(); check((await panel().textContent()).includes('ผู้อนุมัติ TEST-EMPLOYEE-B'), 'original-cash-adjustment-actors') }
  const source = result.Case.includes('Draft') ? 'DraftPrice' : result.Case === 'Price' || result.Case === 'PagingPrice' || result.Case === 'LateRead' || result.Case === 'CancelledTarget' ? 'PriceOverride' : 'Discount'
  if (source !== 'Discount') await panel().getByRole('button', { name: source === 'DraftPrice' ? 'หลักฐานอนุมัติราคาก่อนส่ง' : 'หลักฐานเปลี่ยนราคาหลังส่ง', exact: true }).click()
  if (result.Case === 'Empty') {
    for (const label of ['หลักฐานเปลี่ยนราคาหลังส่ง', 'หลักฐานอนุมัติราคาก่อนส่ง']) { await panel().getByRole('button', { name: label, exact: true }).click(); await panel().getByText('ไม่พบหลักฐานของแหล่งที่เลือกในข้อมูลสาขาที่อ่านได้', { exact: true }).waitFor() }
    check(rows('discount_commands').length === 0 && rows('price_override_commands').length === 0 && rows('draft_price_authorizations').length === 0, 'empty-sources-not-reconstructed-from-bill')
  } else {
    if (source === 'PriceOverride') { await panel().getByText('เหตุผลเดิม: Recorded cash price', { exact: true }).first().waitFor(); check((await panel().textContent()).includes('ราคาหลังเปลี่ยน 0'), 'recorded-zero-post-submit-price') }
    if (source === 'DraftPrice') { await panel().getByText('เหตุผลเดิม: Recorded cash draft', { exact: true }).first().waitFor(); check((await panel().textContent()).includes('ราคาที่อนุมัติ 0'), 'recorded-zero-draft-price') }
    if (result.Case.startsWith('Paging')) {
      check(await panel().locator('.cash-price-history-list > li').count() === 10, 'bounded-source-first-page'); await panel().getByRole('button', { name: 'อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('.cash-price-history-list')?.children.length === 11); check(await panel().locator('.cash-price-history-list > li').count() === 11, 'all-source-anchored-pages')
    }
    if (result.Case === 'PagingDiscount') {
      const whole = panel().getByText('ส่วนลดทั้งบิล', { exact: true }).first().locator('..')
      check(await whole.getByRole('button').count() === 0, 'whole-bill-discount-has-no-order-link')
    }
    if (source === 'DraftPrice') {
      check(await panel().getByRole('button', { name: 'ดูรายการนี้ในบิล' }).count() === 0, 'no-draft-bill-link')
      check(await panel().getByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้' }).count() === 0, 'draft-price-has-no-order-link')
    } else if (['Discount', 'CancelledTarget', 'PagingPrice', 'PagingDiscount'].includes(result.Case)) {
      await traceBillLine({ page, root: panel(), check, line: rows('order_lines')[0].order_line_id,
        source: source === 'Discount' ? 'discount' : 'price', missing: result.Case === 'CancelledTarget' })
      await traceLine({ page, panel, check, path, reads, rows, cancelled: false })
    }
    if (result.Case === 'Replacement') { await panel().getByText(/^หลังเปลี่ยน: ไม่มีส่วนลด/).first().waitFor(); check(rows('discount_commands').length === 3, 'recorded-discount-removal') }
    if (result.Case === 'CancelledTarget') {
      const bill = JSON.parse(rows('cash_sales')[0].bill_snapshot_json), target = JSON.parse(rows('price_override_commands')[0].request_json).OrderLineId
      check(!bill.items.some(line => line.orderLineId === target) && (await panel().textContent()).includes(target), 'historical-cancelled-target-not-confused-with-paid-items')
    }
  }
  if (result.Case === 'LateRead') { release(); await delivered; check(await panel().getByText(/^หลังเปลี่ยน:/).count() === 0, 'late-discount-cannot-replace-selected-price') }
  const response = await api('GET', path + '?source=' + source), text = JSON.stringify(response?.body)
  check(response?.status === 200 && !text.includes('"command"') && !text.includes('"pin"') && !text.toLowerCase().includes('consum'), 'cash-price-read-omits-command-pin-and-consumption')
  check(reads.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await page.locator('input[type=password]').count() === 0 && await panel().getByRole('button', { name: /^(ยืนยัน|ใช้ราคา|คืนเงิน|พิมพ์)/ }).count() === 0, 'cash-price-read-only-transport-and-controls')
  check(fingerprint() === before && writes.length === writeCount && rows('cash_sales').length === 1 && rows('print_attempts').length === 0 && rows('rendered_print_payloads').length === 0 && rows('manual_drawer_events').length === 0, 'cash-history-does-not-write-pay-render-or-dispatch')
  result.State = 'Passed'; result.Phase = 'completed'; result.CashPriceHistoryInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
