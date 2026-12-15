async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
 const path = '/api/v1/ordering/transaction-history/cash-sales', requests = [], writes = [], cacheErrors = []
 const panel = () => page.getByRole('region', { name: 'ประวัติรายการชำระเงินสด', exact: true }), list = () => panel().getByRole('region', { name: 'รายการธุรกรรมเงินสด', exact: true }), entries = () => list().locator('ol.cash-history-list > li')
 page.on('request', r => { if (new URL(r.url()).pathname === path) requests.push(r); if (r.method() !== 'GET') writes.push(r) }); page.on('response', r => { if (new URL(r.url()).pathname === path && r.headers()['cache-control'] !== 'no-store') cacheErrors.push(1) })
 result.Phase = 'login'; await login(setup, true)
 if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'branch-restarted'); await page.reload(); await login(setup, false) }
 if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
 const count = ['Paging', 'Midnight', 'LatePage'].includes(result.Case) ? 21 : 2, captured = rows('cash_sales').map(r => ({ id: r.request_id, sale: JSON.parse(r.result_json), bill: JSON.parse(r.bill_snapshot_json) })), target = captured.find(r => r.id === 'DATE-SCOPE-CASH-0')
 check(captured.length === count + 2 && new Set(captured.map(r => r.sale.BusinessDate)).size === 3, 'real-captures-three-branch-calendar-days')
 let release = () => {}, observed, delivered
 if (['Malformed', 'SourceFailure', 'LateRead', 'LatePage', 'Midnight'].includes(result.Case)) {
  let saw, done, held = false; observed = new Promise(r => { saw = r }); delivered = new Promise(r => { done = r }); const hold = new Promise(r => { release = r })
  await page.route('**' + path + '?*', async route => {
   const u = new URL(route.request().url()); if (!u.searchParams.has('allDates')) return route.continue()
   if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: '{}' })
   if (result.Case === 'LatePage' && !u.searchParams.has('cursor') || held) return route.continue()
   const response = await route.fetch(), v = await response.json()
   if (result.Case === 'Midnight') { if (u.searchParams.has('cursor')) v.asOf = new Date(Date.parse(v.asOf) + 86400000).toISOString(); return route.fulfill({ response, body: JSON.stringify(v) }) }
   if (result.Case === 'Malformed') { delete v.criteria.allDates; return route.fulfill({ response, body: JSON.stringify(v) }) }
   held = true; saw(); await hold; try { await route.fulfill({ response, body: JSON.stringify(v) }) } catch { /* Retired scope requests are cancelled by the browser. */ } finally { done() }
  })
 }
 result.Phase = 'history'; const before = fingerprint(), writeCount = writes.length
 await button('ประวัติธุรกรรม').click(); await panel().waitFor()
 const waitCount = async n => { await page.waitForFunction(expected => { const root = document.querySelector('section[aria-label="รายการธุรกรรมเงินสด"]'); return root && !root.querySelector('[role="status"], [role="alert"]') && root.querySelectorAll('ol.cash-history-list > li').length === expected }, n); check(await entries().count() === n, 'expected-date-scope-membership') }
 await waitCount(1)
 const choose = async (mode, day) => { await panel().getByLabel('ช่วงวันธุรกรรมเงินสด').selectOption(mode); if (day) await panel().getByLabel('วันธุรกิจ', { exact: true }).fill(day); await panel().getByRole('button', { name: 'ค้นหาธุรกรรม', exact: true }).click() }
 if (result.Case === 'ExactDate') { await choose('Date', target.sale.BusinessDate); await waitCount(2); check((await entries().allTextContents()).some(t => t.includes(target.sale.ReceiptNumber)), 'exact-past-date-from-captured-payment') }
 else if (!['Today', 'Legacy'].includes(result.Case)) {
  if (result.Case === 'Combined') for (const [label, value] of [['เลขใบเสร็จ', target.sale.ReceiptNumber], ['รหัสรอบโต๊ะ', target.sale.TableSessionId], ['รหัสโต๊ะ ณ คิดเงิน', target.bill.tableId], ['รหัสชุดออเดอร์เดิม', target.bill.items[0].orderBatchId], ['รหัสพนักงานที่รับเงินเดิม', 'ORIGINAL-A'], ['รหัสรอบร้านเดิม', 'STORE-A'], ['รหัสกะเดิม', 'SHIFT-A']]) await panel().getByLabel(label, { exact: true }).fill(value)
  await choose('All')
  if (['Malformed', 'SourceFailure'].includes(result.Case)) { await list().getByRole('alert').waitFor(); check(await entries().count() === 0, 'unconfirmed-all-scope-never-broadens'); await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านประวัติใหม่', exact: true }).click(); await waitCount(4) }
  else if (result.Case === 'LateRead') { await observed; await choose('Today'); await waitCount(1); release(); await delivered; await waitCount(1) }
  else {
   await waitCount(result.Case === 'Combined' ? 1 : Math.min(count + 2, 20)); check((await list().textContent()).includes('ขอบเขตวันธุรกิจ: ทุกวันที่บันทึกในสาขา'), 'applied-scope-is-explicit-all-days')
   if (result.Case === 'Combined') check((await entries().first().textContent()).includes(target.sale.ReceiptNumber), 'all-days-combines-original-receipt-table-order-actors-shift')
   if (result.Case === 'Clear') { await panel().getByRole('button', { name: 'ล้างตัวกรองธุรกรรม', exact: true }).click(); await waitCount(1); check(await panel().getByLabel('ช่วงวันธุรกรรมเงินสด').inputValue() === 'Today', 'clear-returns-to-Branch-today') }
   if (['Paging', 'Midnight', 'LatePage'].includes(result.Case)) {
    await panel().getByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม', exact: true }).click()
    if (result.Case === 'LatePage') { await observed; await choose('Today'); await waitCount(1); release(); await delivered; await waitCount(1) }
    else { await waitCount(23); const continued = requests.find(r => new URL(r.url()).searchParams.has('cursor')); check(new URL(continued.url()).searchParams.get('allDates') === 'true' && !new URL(continued.url()).searchParams.has('businessDate'), 'continuation-keeps-all-days-without-exact-day-conflict') }
   }
  }
 }
 const legacy = await api('GET', path + '?limit=50'); check(legacy.status === 200 && legacy.cache === 'no-store' && legacy.body.items.length === 1 && Object.keys(legacy.body.criteria).length === 8 && !Object.hasOwn(legacy.body.criteria, 'allDates'), 'omitted-scope-keeps-legacy-current-day')
 check(requests.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await panel().getByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน|ยกเลิกบิล)/ }).count() === 0 && await page.locator('input[type=password]').count() === 0 && !cacheErrors.length, 'get-only-no-pin-no-commands-no-store')
 check(fingerprint() === before, 'date-scope-fingerprint-unchanged'); check(writes.length === writeCount, 'date-scope-no-post'); check(rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0, 'date-scope-no-dispatch')
 result.State = 'Passed'; result.Phase = 'completed'; result.CashDateScopeInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
