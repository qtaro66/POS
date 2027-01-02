const { traceTransfer } = require('./browser-transfer-line-trace.cjs')

async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const id = '11111111-2222-4333-8444-555555555555', path = '/api/v1/ordering/transaction-history/cancelled-bills/' + id + '/transfers', reads = [], writes = []
  const panel = () => page.getByRole('region', { name: 'ประวัติการย้ายของบิลยกเลิก', exact: true })
  page.on('request', request => { if (new URL(request.url()).pathname === path) reads.push(request); if (request.method() !== 'GET') writes.push(request) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'transfer-host-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  let release = () => {}, observed, delivered
  if (result.Case === 'Malformed' || result.Case === 'SourceFailure') {
    await page.route('**' + path + '?*', async route => {
      if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      const response = await route.fetch(), value = await response.json(); value.items[0].previewToken = 'PRIVATE'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) })
    })
  }
  if (result.Case === 'LateRead') {
    let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    await page.route('**' + path + '?*', async route => {
      if (held) return route.continue(); held = true; const response = await route.fetch(), value = await response.json(); value.items[0].reason = 'OLD-SOURCE'; saw(); await hold
      try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) }) } catch { /* Obsolete read canceled by refresh. */ } finally { done() }
    })
  }
  result.Phase = 'open-transfer-history'; const before = fingerprint(), writeCount = writes.length
  await button('ประวัติธุรกรรม').click(); await button('ดูบิลยกเลิก ' + id).click(); await panel().waitFor()
  if (result.Case === 'Malformed' || result.Case === 'SourceFailure') { await panel().getByRole('alert').waitFor(); check(await panel().locator('.cancelled-transfers-list > li').count() === 0, 'invalid-transfer-source-never-displays-evidence'); await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านหลักฐานการย้ายใหม่', exact: true }).click() }
  if (result.Case === 'LateRead') { await observed; await panel().getByRole('button', { name: 'อ่านหลักฐานการย้ายใหม่', exact: true }).click() }
  if (result.Case === 'Empty') { await panel().getByText('ไม่พบหลักฐานการย้ายที่เกี่ยวข้องในข้อมูลสาขาที่อ่านได้', { exact: true }).waitFor(); check(rows('transfer_items_commands').length === 0, 'valid-subject-empty-transfer-source') }
  else {
    await panel().getByText('เหตุผลเดิม: Recorded transfer reason', { exact: true }).first().waitFor()
    if (result.Case === 'Paging') { check(await panel().locator('.cancelled-transfers-list > li').count() === 10 && rows('transfer_items_commands').length === 11, 'bounded-transfer-first-page'); await panel().getByRole('button', { name: 'อ่านหลักฐานการย้ายเพิ่มเติม', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.cancelled-transfers-list')?.children.length === 11); check(await panel().locator('.cancelled-transfers-list > li').count() === 11, 'all-anchored-transfer-pages') }
    const item = panel().locator('.cancelled-transfers-list > li').first(); await item.locator('summary').click(); await item.getByText('หมายเหตุเดิม: Recorded transfer note', { exact: true }).waitFor()
    check((await item.textContent()).includes(result.Case === 'Incoming' ? 'ย้ายเข้า' : 'ย้ายออก') && (await item.textContent()).includes('TEST-EMPLOYEE') && (await item.textContent()).includes('ย้าย 1'), 'original-transfer-direction-actors-and-counts')
    if (result.Case === 'Incoming') check(rows('cancel_bill_commands')[0].table_session_id === 'CANCEL-TRANSFER-DEST', 'incoming-anchors-destination-finalization')
  }
  if (['Outgoing', 'Incoming', 'Paging', 'PagingIncoming', 'CancelledTarget', 'BranchRestart'].includes(result.Case))
    await traceTransfer({ page, panel, check, path, reads, rows, result, cancelled: true })
  if (result.Case === 'LateRead') { release(); await delivered; check(!(await panel().textContent()).includes('OLD-SOURCE'), 'late-transfer-read-cannot-replace-current-evidence') }
  const publicPage = await api('GET', path + '?limit=10'); check(publicPage?.status === 200 && !JSON.stringify(publicPage.body).includes('previewToken') && !JSON.stringify(publicPage.body).includes('unitPrice'), 'public-history-never-exposes-command-capability-or-money')
  check(reads.every(request => request.method() === 'GET' && request.postData() === null && !new URL(request.url()).searchParams.has('pin')) && await page.locator('input[type=password]').count() === 0 && await panel().getByRole('button', { name: /^(ย้าย|ยืนยัน|พิมพ์|คืนเงิน)/ }).count() === 0, 'branch-history-get-only-no-pin-or-mutation-controls')
  check(fingerprint() === before && writes.length === writeCount && rows('print_attempts').length === 0 && rows('rendered_print_payloads').length === 0 && rows('cash_sales').length === 0 && rows('manual_drawer_events').length === 0, 'history-never-writes-renders-dispatches-or-pays')
  if (result.Case === 'StaffIsolation') check((await api('GET', '/api/v1/ordering/tables/cancel-bill/' + id))?.status === 404, 'history-does-not-expand-owner-recovery')
  result.State = 'Passed'; result.Phase = 'completed'; result.CancelledTransfersInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
