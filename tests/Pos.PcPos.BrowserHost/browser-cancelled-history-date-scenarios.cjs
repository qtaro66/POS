async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
 const path = '/api/v1/ordering/transaction-history/cancelled-bills', requests = [], writes = []
 const panel = () => page.getByRole('region', { name: 'ประวัติบิลยกเลิกก่อนชำระ', exact: true }), entries = () => panel().getByRole('button', { name: /^ดูบิลยกเลิก / })
 page.on('request', r => { if (new URL(r.url()).pathname === path) requests.push(r); if (r.method() !== 'GET') writes.push(r) })
 result.Phase = 'login'; await login(setup, true)
 if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'branch-restarted'); await page.reload(); await login(setup, false) }
 if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
 const probe = await api('GET', path + '?businessDate=Today'), today = probe.body.criteria.businessDate, count = ['Paging', 'Midnight', 'LatePage'].includes(result.Case) ? 21 : 1
 check(probe.status === 200 && /^\d{4}-\d\d-\d\d$/.test(today), 'branch-resolves-business-date')
 const receipts = rows('cancel_bill_commands').map(r => JSON.parse(r.receipt_json)), yesterday = receipts.find(r => r.Command.TableSessionId === 'DATE-HISTORY-0')
 const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }); const oldDay = parts.format(new Date(yesterday.CommittedAt))
 if (['MalformedDate', 'SourceFailure', 'Midnight'].includes(result.Case)) await page.route('**' + path + '?*', async route => {
  const url = new URL(route.request().url()); if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
  const response = await route.fetch(), v = await response.json()
  if (result.Case === 'MalformedDate') v.criteria.businessDate = '2000-01-01'
  else if (url.searchParams.has('cursor')) v.observedAt = new Date(Date.parse(v.observedAt) + 86400000).toISOString()
  await route.fulfill({ response, status: 200, contentType: 'application/json', body: JSON.stringify(v) })
 })
 let release = () => {}, observed, delivered
 if (['LateRead', 'LatePage'].includes(result.Case)) {
  let saw, done, held = false; observed = new Promise(r => { saw = r }); delivered = new Promise(r => { done = r }); const hold = new Promise(r => { release = r })
  await page.route('**' + path + '?*', async route => {
   if (held || result.Case === 'LatePage' && !new URL(route.request().url()).searchParams.has('cursor')) return route.continue()
   held = true; const response = await route.fetch(), v = await response.json(); saw(); await hold
   try { await route.fulfill({ response, status: 200, contentType: 'application/json', body: JSON.stringify(v) }) } catch { /* Replacing the date query cancels the old result. */ } finally { done() }
  })
 }
 result.Phase = 'history'; const before = fingerprint(), writeCount = writes.length
 await button('ประวัติธุรกรรม').click(); await panel().waitFor()
 const choose = async (mode, day) => { await panel().getByLabel('ช่วงวันของบิลยกเลิก').selectOption(mode); if (day) await panel().getByLabel('วันธุรกิจบิลยกเลิก').fill(day); await panel().getByRole('button', { name: 'ค้นหาบิลยกเลิก', exact: true }).click() }
 if (['MalformedDate', 'SourceFailure'].includes(result.Case)) { await panel().getByRole('alert').waitFor(); check(await entries().count() === 0, 'invalid-day-source-never-broadens'); await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านประวัติบิลยกเลิกใหม่', exact: true }).click() }
 if (result.Case === 'LateRead') { await observed; await choose('All') }
 else { await panel().getByText('วันธุรกิจที่ใช้: ' + today + ' · เวลาสาขา Asia/Bangkok', { exact: true }).waitFor(); check(await entries().count() === Math.min(count, 20), 'default-today-is-Branch-calendar-day') }
 if (result.Case === 'ExactDate') { await choose('Date', oldDay); await panel().getByRole('button', { name: 'ดูบิลยกเลิก ' + yesterday.Command.CommandRequestId, exact: true }).waitFor(); check(await entries().count() === 1, 'exact-old-date-matches-immutable-receipt') }
 if (['AllDates', 'Clear'].includes(result.Case)) { await choose('All'); await panel().getByText('วันธุรกิจที่ใช้: ทุกวัน · เวลาสาขา Asia/Bangkok', { exact: true }).waitFor(); await page.waitForFunction(() => [...document.querySelectorAll('button')].filter(b => b.textContent.startsWith('ดูบิลยกเลิก ')).length === 3); check(await entries().count() === 3, 'all-dates-is-explicit-unfiltered-read'); if (result.Case === 'Clear') { await panel().getByRole('button', { name: 'ล้างตัวกรองบิลยกเลิก', exact: true }).click(); await panel().getByText('วันธุรกิจที่ใช้: ' + today + ' · เวลาสาขา Asia/Bangkok', { exact: true }).waitFor(); check(await entries().count() === 1, 'clear-re-resolves-Branch-today') } }
 if (result.Case === 'Combined') { const target = receipts.find(r => r.Command.TableSessionId === 'DATE-HISTORY-1'); await panel().getByLabel('รหัสโต๊ะตอนยกเลิก').fill('A01'); await panel().getByLabel('รอบโต๊ะที่ยกเลิก').fill(target.Command.TableSessionId); await panel().getByLabel('รหัสคำขอยกเลิกบิล').fill(target.Command.CommandRequestId); await panel().getByRole('button', { name: 'ค้นหาบิลยกเลิก', exact: true }).click(); await panel().getByRole('button', { name: 'ดูบิลยกเลิก ' + target.Command.CommandRequestId, exact: true }).waitFor(); check(await entries().count() === 1, 'date-combines-all-existing-filters') }
 if (['Paging', 'Midnight', 'LatePage'].includes(result.Case)) {
  await panel().getByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป', exact: true }).click()
  if (result.Case === 'LatePage') { await observed; await choose('All') }
  else { await page.waitForFunction(() => [...document.querySelectorAll('button')].filter(b => b.textContent.startsWith('ดูบิลยกเลิก ')).length === 21); check(await entries().count() === 21, 'all-pinned-date-pages'); const continued = requests.find(r => new URL(r.url()).searchParams.has('cursor')); check(new URL(continued.url()).searchParams.get('businessDate') === today, 'continuation-pins-resolved-day-not-Today') }
 }
 if (['LateRead', 'LatePage'].includes(result.Case)) { await panel().getByText('วันธุรกิจที่ใช้: ทุกวัน · เวลาสาขา Asia/Bangkok', { exact: true }).waitFor(); await page.waitForFunction(expected => [...document.querySelectorAll('button')].filter(b => b.textContent.startsWith('ดูบิลยกเลิก ')).length === expected, result.Case === 'LatePage' ? 20 : 3); release(); await delivered; check((await panel().textContent()).includes('วันธุรกิจที่ใช้: ทุกวัน') && await entries().count() === (result.Case === 'LatePage' ? 20 : 3), 'old-date-response-never-replaces-new-query') }
 const legacy = await api('GET', path + '?limit=50'); check(legacy.status === 200 && legacy.cache === 'no-store' && legacy.body.items.length === count + 2 && !Object.hasOwn(legacy.body.criteria, 'businessDate'), 'omitted-date-preserves-legacy-all-date-contract')
 check(requests.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await panel().getByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน|ยกเลิกบิล)/ }).count() === 0 && await page.locator('input[type=password]').count() === 0, 'read-only-get-no-pin-or-write-controls')
 check(fingerprint() === before && writes.length === writeCount && rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0, 'date-search-never-writes-or-dispatches')
 result.State = 'Passed'; result.Phase = 'completed'; result.CancelledHistoryDateInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
