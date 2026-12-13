async function execute({ page, result, check, rows, fingerprint, login, setup: initial, button, stopHost, startHost, api }) {
  let setup = initial
  const id = '11111111-2222-4333-8444-555555555555', path = '/api/v1/ordering/transaction-history/cancelled-bills/' + id + '/draft-prices', reads = [], writes = []
  const panel = () => page.getByRole('region', { name: 'ประวัติอนุมัติราคาก่อนส่งของบิลยกเลิก', exact: true })
  page.on('request', request => { if (new URL(request.url()).pathname === path) reads.push(request); if (request.method() !== 'GET') writes.push(request) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'draft-history-host-restarted'); await page.reload(); await login(setup, false) }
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
      if (held) return route.continue(); held = true; const response = await route.fetch(), value = await response.json(); value.items[0].reason = 'STALE'; saw(); await hold
      try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) }) } catch { /* Refreshed read canceled the old request. */ } finally { done() }
    })
  }
  result.Phase = 'open-draft-history'; const before = fingerprint(), writeCount = writes.length
  await button('ประวัติธุรกรรม').click(); await button('ดูบิลยกเลิก ' + id).click(); await panel().waitFor()
  if (['Malformed', 'SourceFailure'].includes(result.Case)) {
    await panel().getByRole('alert').waitFor(); check(await panel().locator('.cancelled-draft-prices-list > li').count() === 0, 'invalid-draft-history-never-displays-facts')
    await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านประวัติอนุมัติราคาใหม่', exact: true }).click()
  }
  if (result.Case === 'LateRead') { await observed; await panel().getByRole('button', { name: 'อ่านประวัติอนุมัติราคาใหม่', exact: true }).click() }
  if (result.Case === 'Empty') { await panel().getByText('ไม่พบหลักฐานอนุมัติราคาก่อนส่งในข้อมูลสาขาที่อ่านได้', { exact: true }).waitFor(); check(rows('draft_price_authorizations').length === 0, 'valid-empty-draft-history') }
  else {
    await panel().getByText('เหตุผลเดิม: Recorded draft reason', { exact: true }).first().waitFor(); check((await panel().textContent()).includes('ผู้อนุมัติ TEST-EMPLOYEE-B'), 'original-draft-approval-actors')
    check((await panel().textContent()).includes('ราคาที่อนุมัติ 0') && (await panel().textContent()).includes('Master ที่บันทึก 100'), 'zero-draft-price-keeps-recorded-master')
    if (result.Case === 'Replacement') { check(rows('draft_price_authorizations').length === 3 && await panel().getByText(/^แทนคำขอเดิม /).count() === 2, 'recorded-approval-replacement-links') }
    if (result.Case === 'Paging') {
      check(await panel().locator('.cancelled-draft-prices-list > li').count() === 10 && rows('draft_price_authorizations').length === 11, 'bounded-draft-history-first-page')
      await panel().getByRole('button', { name: 'อ่านประวัติอนุมัติราคาเพิ่มเติม', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.cancelled-draft-prices-list')?.children.length === 11)
      check(await panel().locator('.cancelled-draft-prices-list > li').count() === 11, 'all-anchored-draft-history-pages')
    }
    if (result.Case === 'Unsubmitted') check(rows('order_batches').length === 0 && rows('draft_price_consumptions').length === 0, 'unsubmitted-approval-remains-historical-fact')
    if (result.Case === 'LaterPrice') check(rows('price_override_commands').length === 1 && rows('order_lines')[0].unit_price === '7', 'later-price-does-not-substitute-draft-approval')
  }
  if (result.Case === 'LateRead') { release(); await delivered; check(await panel().getByText('เหตุผลเดิม: STALE', { exact: true }).count() === 0, 'late-draft-response-cannot-replace-refresh') }
  const publicPage = await api('GET', path), body = JSON.stringify(publicPage?.body)
  check(publicPage?.status === 200 && !body.includes('"command"') && !body.includes('"pin"') && !body.toLowerCase().includes('consum'), 'sanitized-draft-history-no-command-pin-or-consumption-inference')
  check(reads.every(request => request.method() === 'GET' && request.postData() === null && !new URL(request.url()).searchParams.has('pin')) && await page.locator('input[type=password]').count() === 0 && await panel().getByRole('button', { name: /^(ยืนยัน|เปลี่ยนราคา|คืนเงิน|พิมพ์)/ }).count() === 0, 'read-only-draft-history-no-mutation-controls')
  check(fingerprint() === before && writes.length === writeCount && rows('print_attempts').length === 0 && rows('rendered_print_payloads').length === 0 && rows('cash_sales').length === 0 && rows('manual_drawer_events').length === 0, 'draft-history-does-not-write-render-dispatch-or-pay')
  if (result.Case === 'StaffIsolation') check((await api('GET', '/api/v1/ordering/tables/cancel-bill/' + id))?.status === 404, 'draft-history-does-not-expand-owner-recovery')
  result.State = 'Passed'; result.Phase = 'completed'; result.CancelledDraftPricesInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
