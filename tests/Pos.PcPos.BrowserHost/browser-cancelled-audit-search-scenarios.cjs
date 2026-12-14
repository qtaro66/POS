async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
 const path = '/api/v1/ordering/transaction-history/cancelled-bills', requests = [], writes = []
 const panel = () => page.getByRole('region', { name: 'ประวัติบิลยกเลิกก่อนชำระ', exact: true }), entries = () => panel().getByRole('button', { name: /^ดูบิลยกเลิก / })
 page.on('request', r => { if (new URL(r.url()).pathname === path) requests.push(r); if (r.method() !== 'GET') writes.push(r) })
 result.Phase = 'login'; await login(setup, true)
 if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'branch-restarted'); await page.reload(); await login(setup, false) }
 if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
 const probe = await api('GET', path + '?businessDate=Today'), today = probe.body?.criteria?.businessDate, count = ['Paging', 'LatePage'].includes(result.Case) ? 21 : 2
 check(probe.status === 200 && /^\d{4}-\d\d-\d\d$/.test(today), 'branch-day-resolved')
 const receipts = rows('cancel_bill_commands').map(r => JSON.parse(r.receipt_json)), target = receipts.find(r => r.Command.TableSessionId === 'AUDIT-HISTORY-0')
 let release = () => {}, observed, delivered
 if (['Malformed', 'SourceFailure', 'LateRead', 'LatePage'].includes(result.Case)) {
  let saw, done, held = false; observed = new Promise(r => { saw = r }); delivered = new Promise(r => { done = r }); const hold = new Promise(r => { release = r })
  await page.route('**' + path + '?*', async route => {
   const url = new URL(route.request().url()); if (url.searchParams.get('requesterEmployeeId') !== 'AUTHOR-A') return route.continue()
   if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
   if (result.Case === 'LatePage' && !url.searchParams.has('cursor') || held) return route.continue()
   const response = await route.fetch(), v = await response.json()
   if (result.Case === 'Malformed') { v.criteria.requesterEmployeeId = 'FOREIGN'; return route.fulfill({ response, body: JSON.stringify(v) }) }
   held = true; saw(); await hold
   try { await route.fulfill({ response, body: JSON.stringify(v) }) } catch { /* Superseded searches cancel the old result. */ } finally { done() }
  })
 }
 result.Phase = 'history'; const before = fingerprint(), writeCount = writes.length
 await button('ประวัติธุรกรรม').click(); await panel().waitFor()
 const waitCount = async n => { await page.waitForFunction(expected => document.querySelector('section[aria-label="ประวัติบิลยกเลิกก่อนชำระ"] > div[aria-busy="false"]') && [...document.querySelectorAll('button')].filter(b => b.textContent.startsWith('ดูบิลยกเลิก ')).length === expected, n); check(await entries().count() === n, 'expected-receipt-membership') }
 await panel().getByText('วันธุรกิจที่ใช้: ' + today + ' · เวลาสาขา Asia/Bangkok', { exact: true }).waitFor(); await waitCount(Math.min(count + 1, 20))
 const fields = { requesterEmployeeId: 'รหัสผู้ทำรายการบิลยกเลิก', approverEmployeeId: 'รหัสผู้อนุมัติบิลยกเลิก', reasonContains: 'ค้นในเหตุผลเดิม (ตรงตัว)' }
 const apply = async values => { for (const [key, label] of Object.entries(fields)) await panel().getByLabel(label, { exact: true }).fill(values[key] || ''); await panel().getByRole('button', { name: 'ค้นหาบิลยกเลิก', exact: true }).click() }
 const requester = { requesterEmployeeId: 'AUTHOR-A' }, combined = { ...requester, approverEmployeeId: 'APPROVER-X', reasonContains: '%_' }
 if (result.Case === 'Approver') { await apply({ approverEmployeeId: 'APPROVER-X' }); await waitCount(2) }
 else if (result.Case === 'Literal') {
  await apply({ reasonContains: '%_' }); await waitCount(1); check(await entries().first().textContent() === 'ดูบิลยกเลิก ' + target.Command.CommandRequestId, 'literal-percent-underscore')
  await apply({ reasonContains: 'Case' }); await waitCount(1); check((await entries().first().textContent()).endsWith(receipts.find(r => r.Command.TableSessionId === 'AUDIT-HISTORY-1').Command.CommandRequestId), 'literal-Case-original-receipt'); await apply({ reasonContains: 'case' }); await waitCount(0); await apply({ reasonContains: 'เก่า' }); await waitCount(2)
 } else if (['Combined', 'AllDates', 'Clear'].includes(result.Case)) {
  if (result.Case === 'Combined') { await panel().getByLabel('รหัสโต๊ะตอนยกเลิก').fill('A01'); await panel().getByLabel('รอบโต๊ะที่ยกเลิก').fill(target.Command.TableSessionId); await panel().getByLabel('รหัสคำขอยกเลิกบิล').fill(target.Command.CommandRequestId) }
  if (['AllDates', 'Clear'].includes(result.Case)) await panel().getByLabel('ช่วงวันของบิลยกเลิก').selectOption('All')
  await apply(combined); await waitCount(result.Case === 'Combined' ? 1 : 2)
  if (result.Case === 'Clear') { await panel().getByRole('button', { name: 'ล้างตัวกรองบิลยกเลิก', exact: true }).click(); await waitCount(3); check(await panel().getByLabel(fields.requesterEmployeeId).inputValue() === '' && await panel().getByLabel(fields.approverEmployeeId).inputValue() === '' && await panel().getByLabel(fields.reasonContains).inputValue() === '', 'clear-resets-all-audit-criteria') }
 } else if (result.Case === 'Empty') { await apply({ requesterEmployeeId: 'MISSING' }); await waitCount(0) }
 else {
  await apply(requester)
  if (['Malformed', 'SourceFailure'].includes(result.Case)) { await panel().getByRole('alert').waitFor(); check(await entries().count() === 0, 'failed-proof-never-broadens'); await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านประวัติบิลยกเลิกใหม่', exact: true }).click(); await waitCount(2) }
  else if (result.Case === 'LateRead') { await observed; await apply({ requesterEmployeeId: 'AUTHOR-B' }); await waitCount(1); release(); await delivered; await waitCount(1) }
  else {
   await waitCount(Math.min(count, 20))
   if (['Paging', 'LatePage'].includes(result.Case)) {
    await panel().getByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป', exact: true }).click()
    if (result.Case === 'LatePage') { await observed; await apply({ requesterEmployeeId: 'AUTHOR-B' }); await waitCount(1); release(); await delivered; await waitCount(1) }
    else { await waitCount(21); const continued = requests.find(r => new URL(r.url()).searchParams.has('cursor')); check(new URL(continued.url()).searchParams.get('requesterEmployeeId') === 'AUTHOR-A' && new URL(continued.url()).searchParams.get('businessDate') === today, 'cursor-pins-original-actor-and-day') }
   }
  }
 }
 const legacy = await api('GET', path + '?limit=50'); check(legacy.status === 200 && legacy.cache === 'no-store' && legacy.body.items.length === count + 2 && !Object.hasOwn(legacy.body.criteria, 'requesterEmployeeId') && !Object.hasOwn(legacy.body.criteria, 'reasonContains'), 'legacy-omitted-criteria')
 check(requests.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await panel().getByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน|ยกเลิกบิล)/ }).count() === 0 && await page.locator('input[type=password]').count() === 0, 'get-only-no-pin-no-write-controls')
 check(fingerprint() === before && writes.length === writeCount && rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0, 'search-never-writes-or-dispatches')
 result.State = 'Passed'; result.Phase = 'completed'; result.CancelledAuditSearchInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
