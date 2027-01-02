const { traceBillLine } = require('./browser-bill-line-trace.cjs')
const { traceLine } = require('./browser-history-line-trace.cjs')

async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const id = '11111111-2222-4333-8444-555555555555', path = '/api/v1/ordering/transaction-history/cancelled-bills/' + id + '/adjustments', reads = [], writes = []
  const panel = () => page.getByRole('region', { name: 'ประวัติส่วนลดและราคาของบิลยกเลิก', exact: true })
  page.on('request', request => { if (new URL(request.url()).pathname === path) reads.push(request); if (request.method() !== 'GET') writes.push(request) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'adjustment-host-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  let release = () => {}, observed, delivered
  if (['Malformed', 'SourceFailure'].includes(result.Case)) {
    await page.route('**' + path + '?*', async route => {
      if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      const response = await route.fetch(), value = await response.json(); value.items[0].pin = 'PRIVATE'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) })
    })
  }
  if (result.Case === 'LateRead') {
    let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    await page.route('**' + path + '?*', async route => {
      if (held || new URL(route.request().url()).searchParams.get('source') !== 'Discount') return route.continue(); held = true; const response = await route.fetch(); saw(); await hold
      try { await route.fulfill({ response }) } catch { /* Superseded source request canceled. */ } finally { done() }
    })
  }
  result.Phase = 'open-adjustments'; const before = fingerprint(), writeCount = writes.length
  await button('ประวัติธุรกรรม').click(); await button('ดูบิลยกเลิก ' + id).click(); await panel().waitFor()
  if (['Malformed', 'SourceFailure'].includes(result.Case)) { await panel().getByRole('alert').waitFor(); check(await panel().locator('.cancelled-adjustments-list > li').count() === 0, 'invalid-adjustment-source-never-displays-facts'); await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านหลักฐานส่วนลดและราคาใหม่', exact: true }).click() }
  if (result.Case === 'LateRead') await observed
  else if (result.Case === 'Empty') { await panel().getByText('ไม่พบหลักฐานของแหล่งที่เลือกในข้อมูลสาขาที่อ่านได้', { exact: true }).waitFor(); check(rows('discount_commands').length === 0 && rows('price_override_commands').length === 0, 'valid-empty-adjustment-sources') }
  else {
    await panel().getByText('ส่วนลดทั้งบิล', { exact: true }).first().waitFor(); check((await panel().textContent()).includes('ผู้อนุมัติ TEST-EMPLOYEE-B'), 'recorded-approval-actors')
    if (result.Case === 'Removal') { await panel().getByText(/^หลังเปลี่ยน: ไม่มีส่วนลด/).first().waitFor(); check(rows('discount_commands').length === 4, 'recorded-set-replace-remove-discounts') }
    if (result.Case === 'PagingDiscount') { check(await panel().locator('.cancelled-adjustments-list > li').count() === 10 && rows('discount_commands').length === 12, 'bounded-discount-first-page'); await panel().getByRole('button', { name: 'อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.cancelled-adjustments-list')?.children.length === 12); check(await panel().locator('.cancelled-adjustments-list > li').count() === 12, 'all-anchored-discount-pages') }
    const whole = panel().getByText('ส่วนลดทั้งบิล', { exact: true }).first().locator('..')
    check(await whole.getByRole('button').count() === 0, 'whole-bill-discount-has-no-order-link')
    if (['Discount', 'PagingDiscount'].includes(result.Case)) {
      await traceBillLine({ page, root: panel(), check, line: rows('order_lines')[0].order_line_id, source: 'discount', cancelled: true })
      await traceLine({ page, panel, check, path, reads, rows, cancelled: true })
    }
  }
  await panel().getByRole('button', { name: 'หลักฐานเปลี่ยนราคาหลังส่ง', exact: true }).click()
  if (result.Case === 'Empty') await panel().getByText('ไม่พบหลักฐานของแหล่งที่เลือกในข้อมูลสาขาที่อ่านได้', { exact: true }).waitFor()
  else {
    await panel().getByText('เหตุผลเดิม: Recorded price reason', { exact: true }).first().waitFor(); check((await panel().textContent()).includes('ราคาหลังเปลี่ยน 0'), 'recorded-zero-price-without-current-reconstruction')
    if (result.Case === 'PagingPrice') { check(await panel().locator('.cancelled-adjustments-list > li').count() === 10 && rows('price_override_commands').length === 11, 'bounded-price-first-page'); await panel().getByRole('button', { name: 'อ่านหลักฐานส่วนลดหรือราคาเพิ่มเติม', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.cancelled-adjustments-list')?.children.length === 11); check(await panel().locator('.cancelled-adjustments-list > li').count() === 11, 'all-anchored-price-pages') }
    if (['Price', 'PagingPrice'].includes(result.Case)) {
      await traceBillLine({ page, root: panel(), check, line: rows('order_lines')[0].order_line_id, source: 'price', cancelled: true })
      await traceLine({ page, panel, check, path, reads, rows, cancelled: true })
    }
  }
  if (result.Case === 'LateRead') { release(); await delivered; check(await panel().getByText('ส่วนลดทั้งบิล', { exact: true }).count() === 0, 'late-discount-cannot-replace-current-price-source') }
  const publicPage = await api('GET', path + '?source=PriceOverride'); check(publicPage?.status === 200 && !JSON.stringify(publicPage.body.items).includes('"command"') && !JSON.stringify(publicPage.body).includes('"pin"'), 'history-omits-mutation-envelope-and-pin')
  check(reads.every(request => request.method() === 'GET' && request.postData() === null && !new URL(request.url()).searchParams.has('pin')) && await page.locator('input[type=password]').count() === 0 && await panel().getByRole('button', { name: /^(ยืนยัน|เปลี่ยนราคา|ใช้ส่วนลด|คืนเงิน|พิมพ์)/ }).count() === 0, 'read-only-adjustment-transport-no-permission-controls')
  check(fingerprint() === before && writes.length === writeCount && rows('print_attempts').length === 0 && rows('rendered_print_payloads').length === 0 && rows('cash_sales').length === 0 && rows('manual_drawer_events').length === 0, 'reads-never-change-financials-render-dispatch-or-pay')
  if (result.Case === 'StaffIsolation') check((await api('GET', '/api/v1/ordering/tables/cancel-bill/' + id))?.status === 404, 'history-does-not-expand-owner-recovery')
  result.State = 'Passed'; result.Phase = 'completed'; result.CancelledAdjustmentsInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
