async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const cancelled = result.Case.startsWith('Cancelled'), id = cancelled ? '11111111-2222-4333-8444-555555555555' : 'CASH-TABLE-CHANGE-HISTORY'
  const path = '/api/v1/ordering/transaction-history/' + (cancelled ? 'cancelled-bills/' : 'cash-sales/') + id + '/table-changes', reads = [], writes = []
  const panel = () => page.getByRole('region', { name: 'ประวัติเปลี่ยนโต๊ะ' + (cancelled ? 'ของบิลยกเลิก' : 'ของบิลเงินสด'), exact: true })
  const entries = () => panel().locator('.table-change-history-list > li')
  page.on('request', r => { if (new URL(r.url()).pathname === path) reads.push(r); if (r.method() !== 'GET') writes.push(r) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case.endsWith('Restart')) { await stopHost(); setup = await startHost(); check(!!setup, 'branch-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case.endsWith('Staff')) { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  if (['Malformed', 'SourceFailure'].includes(result.Case)) await page.route('**' + path + '?*', async route => {
    if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    const response = await route.fetch(), v = await response.json(); v.items[0].payload = 'PRIVATE'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) })
  })
  let release = () => {}, observed, delivered
  if (['LateRead', 'LatePage'].includes(result.Case)) {
    let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    await page.route('**' + path + '?*', async route => {
      if (held || result.Case === 'LatePage' && !new URL(route.request().url()).searchParams.has('cursor')) return route.continue()
      held = true; const response = await route.fetch(), v = await response.json(); v.items[0].reason = 'OLD-TABLE-CHANGE'; saw(); await hold
      try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) }) } catch { /* Parent refresh cancels obsolete reads. */ } finally { done() }
    })
  }
  result.Phase = 'open-history'; const before = fingerprint(), writeCount = writes.length
  await button('ประวัติธุรกรรม').click()
  if (cancelled) await button('ดูบิลยกเลิก ' + id).click()
  else { const receipt = JSON.parse(rows('cash_sales')[0].result_json).ReceiptNumber; await page.getByRole('region', { name: 'รายการธุรกรรมเงินสด', exact: true }).getByRole('button', { name: new RegExp(receipt) }).click() }
  await panel().waitFor()
  const refresh = () => panel().getByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะใหม่', exact: true }).click()
  if (['Malformed', 'SourceFailure'].includes(result.Case)) { await panel().getByRole('alert').waitFor(); check(await entries().count() === 0, 'unproven-snapshot-never-displays'); await page.unroute('**' + path + '?*'); await refresh() }
  if (result.Case === 'LateRead') { await observed; await refresh() }
  if (result.Case.endsWith('Empty')) { await panel().getByText('ไม่พบการเปลี่ยนโต๊ะที่บันทึกสำหรับบิลนี้', { exact: true }).waitFor(); check(rows('transfer_notice_events').length === 0, 'real-subject-valid-empty-history') }
  else {
    await panel().getByText('เหตุผลเดิม: Recorded table change reason', { exact: true }).first().waitFor()
    check((await panel().textContent()).includes('ผู้ทำรายการ TEST-EMPLOYEE') && (await panel().textContent()).includes('CHANGE-HISTORY-DEVICE'), 'original-actor-not-current-viewer')
    const paging = result.Case.endsWith('Paging') || result.Case === 'LatePage'
    check(await entries().count() === (paging ? 10 : 1), 'bounded-original-first-page')
    await entries().first().locator('summary').click()
    if (result.Case.endsWith('EmptySnapshot')) { await panel().getByText('ตอนเปลี่ยนโต๊ะยังไม่มีรายการที่บันทึก', { exact: true }).waitFor(); check(rows('order_lines').length === 1, 'empty-move-snapshot-not-replaced-by-later-order') }
    else { await entries().first().getByText('หมายเหตุเดิม: Recorded table move note', { exact: true }).waitFor(); await entries().first().getByText('Browser price topping ×1 ต่อหน่วย', { exact: true }).waitFor(); check((await entries().first().textContent()).includes('จำนวนตอนย้าย 3') && (await entries().first().textContent()).includes('1'), 'recorded-quantity-option-and-partial-notification') }
    if (paging) {
      await panel().getByRole('button', { name: 'อ่านประวัติเปลี่ยนโต๊ะเพิ่มเติม', exact: true }).click()
      if (result.Case === 'LatePage') { await observed; await refresh(); await panel().getByText('เหตุผลเดิม: Recorded table change reason', { exact: true }).first().waitFor() }
      else { await page.waitForFunction(() => document.querySelector('.table-change-history-list')?.children.length === 11); check(await entries().count() === 11, 'all-anchored-original-pages') }
    }
  }
  if (['LateRead', 'LatePage'].includes(result.Case)) { release(); await delivered; check(!(await panel().textContent()).includes('OLD-TABLE-CHANGE'), 'old-page-never-replaces-refreshed-parent'); if (result.Case === 'LatePage') check(await entries().count() === 10, 'old-continuation-never-appends-after-refresh') }
  const response = await api('GET', path + '?limit=10')
  check(response?.status === 200 && response.cache === 'no-store' && response.body.subjectKind === (cancelled ? 'CancelledBill' : 'CashSale') && response.body.subjectRequestId === id && response.body.tableSessionId === 'CHANGE-HISTORY-SESSION' && (response.body.paymentRequestId === null) === cancelled, 'true-captured-subject-and-no-store')
  check(!JSON.stringify(response.body).match(/"(?:payload|lease|host|unitPrice|pin|previewToken|commandJson)"/), 'sanitized-nonmonetary-originals')
  check(reads.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await panel().getByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน|ยกเลิกบิล)/ }).count() === 0 && await page.locator('input[type=password]').count() === 0, 'get-only-no-command-or-pin-control')
  if (result.Case.endsWith('Reuse')) check(!(await panel().textContent()).includes('PRIVATE') && !(await panel().textContent()).includes('CHANGE-REPLACEMENT') && rows('table_sessions').some(s => s.table_session_id === 'CHANGE-REPLACEMENT'), 'reused-table-and-current-catalog-do-not-replace-originals')
  check(fingerprint() === before && writes.length === writeCount && rows('cash_sales').length === (cancelled ? 0 : 1) && rows('transfer_notice_attempts').length === 0 && rows('rendered_print_payloads').length === 0 && rows('manual_drawer_events').length === 0, 'history-never-writes-renders-or-dispatches')
  result.State = 'Passed'; result.Phase = 'completed'; result.TableChangeHistoryInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
