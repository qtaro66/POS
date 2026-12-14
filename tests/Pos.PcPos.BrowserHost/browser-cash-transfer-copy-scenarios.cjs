async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const transfer = rows('transfer_items_commands')[0].request_id, original = rows('transfer_notice_outbox').find(j => !j.print_job_id.startsWith('notice-copy:') && j.target_station_id === null).print_job_id
  const path = '/api/v1/ordering/transaction-history/cash-sales/CASH-TRANSFER-HISTORY/transfers/' + transfer + '/print-jobs/' + original + '/copies', reads = [], writes = []
  const panel = () => page.getByRole('region', { name: 'ประวัติสำเนางาน ' + original, exact: true }), copies = () => panel().locator('.cash-transfer-copies > li')
  page.on('request', r => { if (new URL(r.url()).pathname.startsWith(path)) reads.push(r); if (r.method() !== 'GET') writes.push(r) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'copy-host-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  if (['Malformed', 'SourceFailure'].includes(result.Case)) await page.route('**' + path + '?*', async route => {
    if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    const response = await route.fetch(), v = await response.json(); v.items[0].host = 'PRIVATE'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) })
  })
  let release = () => {}, observed, delivered
  if (result.Case === 'LateRead' || result.Case === 'LateAttempts') {
    let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    const target = result.Case === 'LateRead' ? '**' + path + '?*' : '**' + path + '/*/attempts?*'
    await page.route(target, async route => {
      if (held) return route.continue(); held = true; const response = await route.fetch(), v = await response.json(); if (result.Case === 'LateRead') v.items[0].reason = 'OLD-COPY'; else v.history.items[0].printAttemptId = 'OLD-ATTEMPT'; saw(); await hold
      try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) }) } catch { /* Obsolete parent/child reads are canceled. */ } finally { done() }
    })
  }
  result.Phase = 'open-copy-history'; const before = fingerprint(), writeCount = writes.length
  await button('ประวัติธุรกรรม').click(); await page.getByRole('region', { name: 'รายการธุรกรรมเงินสด', exact: true }).getByRole('button', { name: new RegExp(JSON.parse(rows('cash_sales')[0].result_json).ReceiptNumber) }).click()
  await page.getByRole('region', { name: 'หลักฐานใบแจ้งย้าย ' + transfer, exact: true }).getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย', exact: true }).click(); await panel().waitFor(); check(reads.length === 0, 'copy-read-is-explicit')
  await panel().getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย', exact: true }).click()
  if (['Malformed', 'SourceFailure'].includes(result.Case)) { await panel().getByRole('alert').waitFor(); check(await copies().count() === 0, 'unproven-copy-never-displays-audit'); await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย', exact: true }).click() }
  if (result.Case === 'LateRead') { await observed; await panel().getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย', exact: true }).click() }
  if (result.Case === 'Empty') { await panel().getByText('ยังไม่มีสำเนาใบแจ้งย้ายที่บันทึกสำหรับงานต้นฉบับนี้', { exact: true }).waitFor(); check(rows('transfer_notice_reprints').length === 0, 'valid-original-empty-copy-ledger') }
  else {
    await panel().getByText(/^เหตุผลเดิม: Recorded copy reason/).first().waitFor(); check((await panel().textContent()).includes('ผู้สั่ง TEST-EMPLOYEE') && (await panel().textContent()).includes('COPY-FIXTURE-DEVICE') && (await panel().textContent()).includes('ตรวจเครื่องและยอมรับความเสี่ยงพิมพ์ซ้ำ'), 'original-copy-actor-reason-and-recorded-acceptance')
    if (result.Case === 'PagingCopies') { check(await copies().count() === 20 && rows('transfer_notice_reprints').length === 21, 'bounded-copy-first-page'); await panel().getByRole('button', { name: 'อ่านประวัติสำเนาเพิ่มเติม', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.cash-transfer-copies')?.children.length === 21); check(await copies().count() === 21, 'all-original-copy-pages') }
    const first = copies().first(); await first.getByRole('button', { name: 'อ่านประวัติการส่งของสำเนานี้', exact: true }).click()
    if (result.Case === 'LateAttempts') { await observed; await panel().getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย', exact: true }).click(); await panel().getByText(/^เหตุผลเดิม: Recorded copy reason/).waitFor(); await copies().first().getByRole('button', { name: 'อ่านประวัติการส่งของสำเนานี้', exact: true }).click() }
    const unknown = ['Unknown', 'Incoming', 'PagingAttempts', 'LateAttempts', 'BranchRestart', 'StaffIsolation'].includes(result.Case)
    if (unknown) { await copies().first().getByText('จำนวนครั้งในชุดประวัติสำเนา: ' + (result.Case === 'PagingAttempts' ? 21 : 1), { exact: true }).waitFor(); check((await copies().first().textContent()).includes('ไม่ทราบผล ห้ามส่งซ้ำเอง'), 'unknown-copy-never-authorizes-resend') }
    else await first.getByText('ยังไม่มีความพยายามส่งสำเนาที่บันทึก', { exact: true }).waitFor()
    if (result.Case === 'PagingAttempts') { check(await panel().locator('.cash-copy-attempts > li').count() === 20, 'bounded-copy-attempt-first-page'); await panel().getByRole('button', { name: 'อ่านประวัติการส่งสำเนาเพิ่มเติม', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.cash-copy-attempts')?.children.length === 21); check(await panel().locator('.cash-copy-attempts > li').count() === 21, 'all-copy-attempt-pages') }
  }
  if (result.Case === 'LateRead' || result.Case === 'LateAttempts') { release(); await delivered; check(!(await panel().textContent()).includes('OLD-COPY') && !(await panel().textContent()).includes('OLD-ATTEMPT'), 'old-copy-or-attempt-never-replaces-refresh') }
  const response = await api('GET', path + '?limit=20'); check(response?.status === 200 && response.cache === 'no-store' && !JSON.stringify(response.body).includes('payload') && !JSON.stringify(response.body).includes('commandJson'), 'sanitized-copy-envelope')
  if (result.Case === 'Incoming') check(response.body.tableSessionId === 'CASH-TRANSFER-DEST' && response.body.noticeTableSessionId === 'CASH-TRANSFER-SOURCE', 'copy-keeps-incoming-cash-and-original-source-identities')
  check(reads.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await panel().getByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน)/ }).count() === 0 && await page.locator('input[type=password]').count() === 0, 'get-only-copy-history-no-confirmation-or-print-control')
  check(fingerprint() === before && writes.length === writeCount && rows('cash_sales').length === 1 && rows('manual_drawer_events').length === 0, 'copy-history-never-writes-renders-or-dispatches')
  result.State = 'Passed'; result.Phase = 'completed'; result.CashTransferCopyInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
