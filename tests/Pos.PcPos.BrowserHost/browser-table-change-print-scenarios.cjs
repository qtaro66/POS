async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const cancelled = result.Case.startsWith('Cancelled'), id = cancelled ? '11111111-2222-4333-8444-555555555555' : 'CASH-TABLE-CHANGE-HISTORY'
  const path = '/api/v1/ordering/transaction-history/' + (cancelled ? 'cancelled-bills/' : 'cash-sales/') + id + '/table-changes', reads = [], writes = []
  const panel = () => page.getByRole('region', { name: 'ประวัติเปลี่ยนโต๊ะ' + (cancelled ? 'ของบิลยกเลิก' : 'ของบิลเงินสด'), exact: true })
  const proofPanel = () => panel().getByRole('region', { name: 'หลักฐานใบแจ้งย้ายโต๊ะ RECORDED-TABLE-MOVE-0', exact: true })
  page.on('request', r => { if (new URL(r.url()).pathname.startsWith(path + '/')) reads.push(r); if (r.method() !== 'GET') writes.push(r) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case.endsWith('Restart')) { await stopHost(); setup = await startHost(); check(!!setup, 'branch-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case.endsWith('Staff')) { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  const originalPath = path + '/RECORDED-TABLE-MOVE-0/print-evidence'
  if (['Malformed', 'SourceFailure'].includes(result.Case)) await page.route('**' + originalPath, async route => {
    if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    const response = await route.fetch(), v = await response.json(); v.jobs[0].payload = 'PRIVATE'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) })
  })
  let release = () => {}, observed, delivered
  if (['LateRead', 'LateAttempts'].includes(result.Case)) {
    let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    await page.route('**' + path + '/**', async route => {
      const url = new URL(route.request().url()); if (held || result.Case === 'LateRead' && !url.pathname.endsWith('/print-evidence') || result.Case === 'LateAttempts' && !url.searchParams.has('cursor')) return route.continue()
      held = true; const response = await route.fetch(), v = await response.json(); if (v.jobs) v.asOf = '2026-01-01T00:00:00Z'; else v.history.items[0].printAttemptId = 'OLD-ATTEMPT'; saw(); await hold
      try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) }) } catch { /* Refresh cancels the obsolete read. */ } finally { done() }
    })
  }
  result.Phase = 'open-history'; const before = fingerprint(), writeCount = writes.length
  await button('ประวัติธุรกรรม').click()
  if (cancelled) await button('ดูบิลยกเลิก ' + id).click()
  else { const receipt = JSON.parse(rows('cash_sales')[0].result_json).ReceiptNumber; await page.getByRole('region', { name: 'รายการธุรกรรมเงินสด', exact: true }).getByRole('button', { name: new RegExp(receipt) }).click() }
  await proofPanel().waitFor(); check(reads.length === 0, 'explicit-lazy-original-read')
  const refresh = () => proofPanel().getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้ายโต๊ะ', exact: true }).click()
  await refresh()
  if (['Malformed', 'SourceFailure'].includes(result.Case)) { await proofPanel().getByRole('alert').waitFor(); check(await proofPanel().locator('.cash-transfer-print-jobs > li').count() === 0, 'unproven-original-never-displays'); await page.unroute('**' + originalPath); await refresh() }
  if (result.Case === 'LateRead') { await observed; await refresh() }
  await proofPanel().getByText(/Transfer TRF-/).waitFor()
  const jobs = proofPanel().locator('.cash-transfer-print-jobs > li'), empty = result.Case.endsWith('EmptySnapshot'), queued = empty || result.Case.endsWith('Queued')
  check(await jobs.count() === (empty ? 1 : 2), 'complete-cashier-and-selected-station-set')
  await jobs.first().getByText(queued ? 'แคชเชียร์ · รอส่งพิมพ์' : 'แคชเชียร์ · ไม่ทราบผล ห้ามส่งซ้ำเอง', { exact: true }).waitFor()
  const attempts = jobs.first().getByRole('region', { name: /^ประวัติการส่งงาน / }), readAttempts = () => attempts.getByRole('button', { name: 'อ่านประวัติการส่งงานนี้', exact: true }).click()
  await readAttempts()
  const paging = result.Case.endsWith('Paging') || result.Case === 'LateAttempts'
  await attempts.getByText('จำนวนครั้งในชุดประวัตินี้: ' + (queued ? 0 : paging ? 21 : 1), { exact: true }).waitFor()
  if (queued) await attempts.getByText('ยังไม่มีความพยายามส่งที่บันทึก', { exact: true }).waitFor()
  else check(await attempts.locator('.cash-transfer-attempts > li').count() === (paging ? 20 : 1), 'bounded-recorded-attempt-page')
  if (paging) {
    await attempts.getByRole('button', { name: 'อ่านประวัติการส่งใบแจ้งย้ายเพิ่มเติม', exact: true }).click()
    if (result.Case === 'LateAttempts') { await observed; await readAttempts(); await attempts.getByText('จำนวนครั้งในชุดประวัตินี้: 21', { exact: true }).waitFor() }
    else { await page.waitForFunction(() => document.querySelector('.cash-transfer-attempts')?.children.length === 21); check(await attempts.locator('.cash-transfer-attempts > li').count() === 21, 'all-recorded-attempt-pages') }
  }
  if (['LateRead', 'LateAttempts'].includes(result.Case)) { release(); await delivered; check(!(await proofPanel().textContent()).includes('OLD-ATTEMPT') && !(await proofPanel().textContent()).includes('2026-01-01T00:00:00Z'), 'old-read-never-replaces-current-parent'); if (result.Case === 'LateAttempts') check(await attempts.locator('.cash-transfer-attempts > li').count() === 20, 'old-continuation-never-appends-after-refresh') }
  const response = await api('GET', originalPath)
  check(response?.status === 200 && response.cache === 'no-store' && response.body.subjectKind === (cancelled ? 'CancelledBill' : 'CashSale') && response.body.subjectRequestId === id && response.body.tableSessionId === 'CHANGE-HISTORY-SESSION' && (response.body.paymentRequestId === null) === cancelled, 'true-captured-subject-no-store')
  const job = response.body.jobs[0], history = await api('GET', path + '/RECORDED-TABLE-MOVE-0/print-jobs/' + encodeURIComponent(job.printJobId) + '/attempts?limit=1')
  check(history?.status === 200 && history.cache === 'no-store' && history.body.history.printJobId === job.printJobId && history.body.history.transferEventId === response.body.transferEventId, 'attempts-bind-original-job-and-event')
  check(!JSON.stringify([response.body, history.body]).match(/"(?:payload|lease|host|printerId|pin|previewToken|commandJson)"/), 'sanitized-original-and-attempts')
  check(reads.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await proofPanel().getByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน|ยกเลิกบิล)/ }).count() === 0 && await page.locator('input[type=password]').count() === 0, 'get-only-no-command-or-pin-control')
  check(fingerprint() === before && writes.length === writeCount && rows('cash_sales').length === (cancelled ? 0 : 1) && rows('manual_drawer_events').length === 0, 'history-never-writes-or-dispatches')
  result.State = 'Passed'; result.Phase = 'completed'; result.TableChangePrintInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
