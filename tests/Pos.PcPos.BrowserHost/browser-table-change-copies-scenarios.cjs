async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
 const cancelled = result.Case.startsWith('Cancelled'), id = cancelled ? '11111111-2222-4333-8444-555555555555' : 'CASH-TABLE-CHANGE-HISTORY'
 const base = '/api/v1/ordering/transaction-history/' + (cancelled ? 'cancelled-bills/' : 'cash-sales/') + id + '/table-changes/RECORDED-TABLE-MOVE-0', reads = [], writes = []
 const original = rows('transfer_notice_outbox').find(r => r.target_station_id === null && !r.print_job_id.startsWith('notice-copy:')), job = original.print_job_id
 const path = base + '/print-jobs/' + encodeURIComponent(job) + '/copies'
 const panel = () => page.getByRole('region', { name: 'ประวัติเปลี่ยนโต๊ะ' + (cancelled ? 'ของบิลยกเลิก' : 'ของบิลเงินสด'), exact: true })
 const originalPanel = () => panel().getByRole('region', { name: 'หลักฐานใบแจ้งย้ายโต๊ะ RECORDED-TABLE-MOVE-0', exact: true })
 const copyPanel = () => originalPanel().getByRole('region', { name: 'ประวัติสำเนางาน ' + job, exact: true })
 const entries = () => copyPanel().locator('.cash-transfer-copies > li')
 page.on('request', r => { if (new URL(r.url()).pathname.startsWith(new URL(path, 'https://127.0.0.1:17443').pathname)) reads.push(r); if (r.method() !== 'GET') writes.push(r) })
 result.Phase = 'fixture-login'; await login(setup, true)
 if (result.Case.endsWith('Restart')) { await stopHost(); setup = await startHost(); check(!!setup, 'branch-restarted'); await page.reload(); await login(setup, false) }
 if (result.Case.endsWith('Staff')) { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
 if (['Malformed', 'SourceFailure'].includes(result.Case)) await page.route('**' + path + '?*', async route => {
  if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
  const response = await route.fetch(), v = await response.json(); v.items[0].printerInspected = false; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) })
 })
 let release = () => {}, observed, delivered
 if (['LateRead', 'LatePage', 'LateAttempts'].includes(result.Case)) {
  let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
  await page.route('**' + path + '**', async route => {
   const url = new URL(route.request().url()); if (held || result.Case === 'LateRead' && url.searchParams.has('cursor') || result.Case === 'LatePage' && !url.searchParams.has('cursor') || result.Case === 'LateAttempts' && (!url.pathname.endsWith('/attempts') || !url.searchParams.has('cursor'))) return route.continue()
   held = true; const response = await route.fetch(), v = await response.json(); if (v.items) v.items[0].reason = 'OLD-COPY'; else v.history.items[0].printAttemptId = 'OLD-COPY-ATTEMPT'; saw(); await hold
   try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) }) } catch { /* Parent refresh cancels obsolete copy reads. */ } finally { done() }
  })
 }
 result.Phase = 'open-history'; const before = fingerprint(), writeCount = writes.length
 await button('ประวัติธุรกรรม').click()
 if (cancelled) await button('ดูบิลยกเลิก ' + id).click()
 else { const receipt = JSON.parse(rows('cash_sales')[0].result_json).ReceiptNumber; await page.getByRole('region', { name: 'รายการธุรกรรมเงินสด', exact: true }).getByRole('button', { name: new RegExp(receipt) }).click() }
 await originalPanel().waitFor(); await originalPanel().getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้ายโต๊ะ', exact: true }).click(); await copyPanel().waitFor(); check(reads.length === 0, 'explicit-lazy-copy-read')
 const refresh = () => copyPanel().getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้ายโต๊ะ', exact: true }).click()
 await refresh()
 if (['Malformed', 'SourceFailure'].includes(result.Case)) { await copyPanel().getByRole('alert').waitFor(); check(await entries().count() === 0, 'unproved-copy-never-displays'); await page.unroute('**' + path + '?*'); await refresh() }
 if (result.Case === 'LateRead') { await observed; await refresh() }
 const empty = result.Case.endsWith('Empty'), copiesPaging = result.Case.endsWith('PagingCopies') || result.Case === 'LatePage', attemptsPaging = result.Case.endsWith('PagingAttempts') || result.Case === 'LateAttempts'
 await copyPanel().getByText(new RegExp('จำนวนสำเนาในชุดประวัติ: ' + (empty ? 0 : copiesPaging ? 21 : 1))).waitFor()
 if (empty) await copyPanel().getByText('ยังไม่มีสำเนาใบแจ้งย้ายที่บันทึกสำหรับงานต้นฉบับนี้', { exact: true }).waitFor()
 else {
  await entries().first().getByText(/เหตุผลเดิม: Recorded table change copy reason/).waitFor(); check(await entries().count() === (copiesPaging ? 20 : 1), 'bounded-copy-first-page')
  check((await entries().first().textContent()).includes('ผู้สั่ง TEST-EMPLOYEE') && (await entries().first().textContent()).includes('COPY-FIXTURE-DEVICE'), 'original-copy-actor-not-current-viewer')
  if (copiesPaging) {
   await copyPanel().getByRole('button', { name: 'อ่านประวัติสำเนาเพิ่มเติม', exact: true }).click()
   if (result.Case === 'LatePage') { await observed; await refresh(); await copyPanel().getByText(/จำนวนสำเนาในชุดประวัติ: 21/).waitFor() }
   else { await page.waitForFunction(() => document.querySelector('.cash-transfer-copies')?.children.length === 21); check(await entries().count() === 21, 'all-copy-pages') }
  }
  const attempts = entries().first().getByRole('region', { name: /^การส่งสำเนา / }), readAttempts = () => attempts.getByRole('button', { name: 'อ่านประวัติการส่งของสำเนานี้', exact: true }).click()
  await readAttempts()
  const unknown = result.Case.endsWith('Unknown') || result.Case.endsWith('Restart') || result.Case.endsWith('Staff') || attemptsPaging, total = unknown ? attemptsPaging ? 21 : 1 : 0
  await attempts.getByText('จำนวนครั้งในชุดประวัติสำเนา: ' + total, { exact: true }).waitFor()
  if (!unknown) await attempts.getByText('ยังไม่มีความพยายามส่งสำเนาที่บันทึก', { exact: true }).waitFor()
  else { check((await attempts.textContent()).includes('ไม่ทราบผล ห้ามส่งซ้ำเอง'), 'unknown-does-not-authorize-retry'); check(await attempts.locator('.cash-copy-attempts > li').count() === (attemptsPaging ? 20 : 1), 'bounded-copy-attempts') }
  if (attemptsPaging) {
   await attempts.getByRole('button', { name: 'อ่านประวัติการส่งสำเนาเพิ่มเติม', exact: true }).click()
   if (result.Case === 'LateAttempts') { await observed; await readAttempts(); await attempts.getByText('จำนวนครั้งในชุดประวัติสำเนา: 21', { exact: true }).waitFor() }
   else { await page.waitForFunction(() => document.querySelector('.cash-copy-attempts')?.children.length === 21); check(await attempts.locator('.cash-copy-attempts > li').count() === 21, 'all-copy-attempt-pages') }
  }
 }
 if (['LateRead', 'LatePage', 'LateAttempts'].includes(result.Case)) { release(); await delivered; check(!(await copyPanel().textContent()).includes('OLD-COPY'), 'obsolete-copy-read-never-replaces-refresh'); if (result.Case === 'LatePage') check(await entries().count() === 20, 'old-copy-continuation-never-appends') }
 const response = await api('GET', path + '?limit=20')
 check(response?.status === 200 && response.cache === 'no-store' && response.body.subjectKind === (cancelled ? 'CancelledBill' : 'CashSale') && response.body.subjectRequestId === id && response.body.originalPrintJobId === job && (response.body.paymentRequestId === null) === cancelled, 'genuine-captured-root-and-original-no-store')
 if (!empty) {
  const copy = response.body.items[0], history = await api('GET', path + '/' + encodeURIComponent(copy.reprintPrintJobId) + '/attempts?limit=1')
  check(history?.status === 200 && history.cache === 'no-store' && history.body.originalPrintJobId === job && history.body.history.printJobId === copy.reprintPrintJobId && history.body.history.transferEventId === response.body.transferEventId, 'attempts-bind-original-and-selected-copy')
  check(copy.printerInspected && copy.duplicateRiskAccepted && copy.resolution === 'DuplicateRiskAccepted' && copy.reason.includes('Inspected original'), 'immutable-copy-risk-audit-is-historical')
  check(!JSON.stringify([response.body, history.body]).match(/"(?:payload|lease|host|printerId|pin|previewToken|commandJson)"/), 'sanitized-copy-audit-and-attempts')
 }
 check(reads.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await copyPanel().getByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน|ยกเลิกบิล)/ }).count() === 0 && await page.locator('input[type=password]').count() === 0, 'get-only-no-pin-or-command-controls')
 check(fingerprint() === before && writes.length === writeCount && rows('cash_sales').length === (cancelled ? 0 : 1) && rows('manual_drawer_events').length === 0, 'copy-inspection-never-writes-or-dispatches')
 result.State = 'Passed'; result.Phase = 'completed'; result.TableChangeCopiesInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
