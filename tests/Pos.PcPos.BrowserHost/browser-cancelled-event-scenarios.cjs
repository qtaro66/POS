const { traceBillLine } = require('./browser-bill-line-trace.cjs')
const { traceLine } = require('./browser-history-line-trace.cjs')

async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const id = '11111111-2222-4333-8444-555555555555', path = '/api/v1/ordering/transaction-history/cancelled-bills/' + id + '/events', reads = [], writes = []
  const panel = () => page.getByRole('region', { name: 'เหตุการณ์บิลยกเลิก', exact: true })
  page.on('request', request => { if (new URL(request.url()).pathname === path) reads.push(request); if (request.method() !== 'GET') writes.push(request) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'event-host-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  let release = () => {}, observed, delivered
  if (result.Case === 'Malformed' || result.Case === 'SourceFailure') {
    await page.route('**' + path + '?*', async route => {
      if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      const response = await route.fetch(), value = await response.json(); value.branchId = 'FOREIGN'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) })
    })
  }
  if (result.Case === 'LateRead') {
    let saw, done; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    await page.route('**' + path + '?*', async route => {
      if (new URL(route.request().url()).searchParams.get('source') !== 'Session') return route.continue()
      const response = await route.fetch(); saw(); await hold
      try { await route.fulfill({ response }) } catch { /* The operator canceled the old source request. */ } finally { done() }
    })
  }
  result.Phase = 'open-cancelled-evidence'; const before = fingerprint(), writeCount = writes.length
  await button('ประวัติธุรกรรม').click(); await page.getByRole('button', { name: 'ดูบิลยกเลิก ' + id, exact: true }).click(); await panel().waitFor()
  if (result.Case === 'Malformed' || result.Case === 'SourceFailure') {
    await panel().getByText('ยังอ่านหลักฐานบิลยกเลิกไม่ได้ กรุณาอ่านหลักฐานใหม่', { exact: true }).waitFor(); check(await panel().getByText('เปิดโต๊ะ', { exact: true }).count() === 0 && fingerprint() === before, 'bad-event-source-never-displays-evidence-or-repairs'); await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านหลักฐานใหม่', exact: true }).click()
  }
  if (result.Case === 'LateRead') {
    await observed; await panel().getByRole('button', { name: 'หลักฐานยืนยันการยกเลิก', exact: true }).click(); await panel().getByText('ยืนยันยกเลิกครบตามคำขอ', { exact: true }).waitFor(); release(); await delivered; check(await panel().getByText('เปิดโต๊ะ', { exact: true }).count() === 0, 'late-session-read-cannot-replace-d06-source')
  } else {
    await panel().getByText('ยกเลิกบิลที่บันทึกไว้', { exact: true }).waitFor()
    const expected = rows('table_session_audit').filter(row => row.table_session_id === 'CANCEL-EVENT-SESSION').length
    if (result.Case === 'Paging') {
      check(await panel().locator('.cash-history-events-list > li').count() === 20 && expected > 20, 'bounded-session-first-page'); await panel().getByRole('button', { name: 'อ่านหลักฐานเพิ่มเติม', exact: true }).click(); await page.waitForFunction(count => document.querySelector('.cash-history-events-list')?.children.length === count, expected); check(await panel().locator('.cash-history-events-list > li').count() === expected, 'all-anchored-events-on-next-page')
    }
    await panel().getByText('เปิดโต๊ะ', { exact: true }).waitFor(); check((await panel().textContent()).includes('TEST-EMPLOYEE'), 'historical-state-actors-visible')
    await panel().getByRole('button', { name: 'หลักฐานยืนยันการยกเลิก', exact: true }).click(); await panel().getByText('ยืนยันยกเลิกครบตามคำขอ', { exact: true }).waitFor()
  }
  result.Phase = 'd06-recorded-counts'; await panel().getByText('ขอยกเลิก 2 · ยังไม่ได้ยกเลิกในหลักฐานนี้ 0', { exact: true }).waitFor()
  check((await panel().textContent()).includes('ยังไม่เริ่ม 2') && rows('cancellation_confirmations').length === 1 && rows('order_lines').every(line => line.active_quantity === 0 && line.status === 'Cancelled'), 'real-recorded-d06-counts-retained')
  if (['D06', 'BranchRestart'].includes(result.Case)) {
    await traceBillLine({ page, root: panel(), check, line: rows('order_lines')[0].order_line_id, source: 'cancellation', cancelled: true })
    await traceLine({ page, panel, check, path, reads, rows, cancelled: true })
  }
  check(reads.some(request => new URL(request.url()).searchParams.get('source') === 'Cancellation') && reads.every(request => request.method() === 'GET' && request.postData() === null && !new URL(request.url()).searchParams.has('pin')), 'event-transport-get-only-pin-free')
  check(await page.locator('input[type=password]').count() === 0 && await panel().getByRole('button', { name: /ยืนยัน PIN|คืนเงิน|ยกเลิกบิล/ }).count() === 0, 'no-history-mutation-or-pin-controls')
  check(fingerprint() === before && writes.length === writeCount && rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0 && rows('cash_sales').length === 0, 'event-reads-never-write-dispatch-or-pay')
  if (result.Case === 'StaffIsolation') check((await api('GET', '/api/v1/ordering/tables/cancel-bill/' + id))?.status === 404, 'branch-events-do-not-expand-owner-recovery')
  result.State = 'Passed'; result.Phase = 'completed'; result.CancelledEventsInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
