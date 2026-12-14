async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
 const path = '/api/v1/ordering/transaction-history/cash-sales', requests = [], writes = [], cacheErrors = []
 const panel = () => page.getByRole('region', { name: 'ประวัติรายการชำระเงินสด', exact: true }), list = () => panel().getByRole('region', { name: 'รายการธุรกรรมเงินสด', exact: true }), entries = () => list().locator('ol.cash-history-list > li')
 page.on('request', r => { if (new URL(r.url()).pathname === path) requests.push(r); if (r.method() !== 'GET') writes.push(r) }); page.on('response', r => { if (new URL(r.url()).pathname === path && r.headers()['cache-control'] !== 'no-store') cacheErrors.push(1) })
 result.Phase = 'login'; await login(setup, true)
 if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'branch-restarted'); await page.reload(); await login(setup, false) }
 if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
 const count = ['Paging', 'LatePage'].includes(result.Case) ? 21 : 2, captured = rows('cash_sales').map(r => ({ id: r.request_id, sale: JSON.parse(r.result_json), bill: JSON.parse(r.bill_snapshot_json) })), target = captured.find(r => r.id === 'SHIFT-HISTORY-CASH-0')
 check(captured.length === count + 2 && new Set(captured.map(r => r.sale.StoreSessionId)).size === 2 && new Set(captured.map(r => r.sale.ShiftId)).size === 3, 'real-captured-cross-store-shift-fixture')
 let release = () => {}, observed, delivered
 if (['Malformed', 'SourceFailure', 'LateRead', 'LatePage'].includes(result.Case)) {
  let saw, done, held = false; observed = new Promise(r => { saw = r }); delivered = new Promise(r => { done = r }); const hold = new Promise(r => { release = r })
  await page.route('**' + path + '?*', async route => {
   const u = new URL(route.request().url()); if (u.searchParams.get('employeeId') !== 'ORIGINAL-A') return route.continue()
   if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: '{}' })
   if (result.Case === 'LatePage' && !u.searchParams.has('cursor') || held) return route.continue()
   const response = await route.fetch(), v = await response.json()
   if (result.Case === 'Malformed') { v.criteria.employeeId = 'FOREIGN'; return route.fulfill({ response, body: JSON.stringify(v) }) }
   held = true; saw(); await hold; try { await route.fulfill({ response, body: JSON.stringify(v) }) } catch { /* Retired searches are cancelled by the browser. */ } finally { done() }
  })
 }
 result.Phase = 'history'; const before = fingerprint(), writeCount = writes.length
 await button('ประวัติธุรกรรม').click(); await panel().waitFor()
 const waitCount = async n => { await page.waitForFunction(expected => { const root = document.querySelector('section[aria-label="รายการธุรกรรมเงินสด"]'); return root && !root.querySelector('[role="status"], [role="alert"]') && root.querySelectorAll('ol.cash-history-list > li').length === expected }, n); check(await entries().count() === n, 'expected-result-membership') }
 await waitCount(Math.min(count + 2, 20))
 const labels = { employeeId: 'รหัสพนักงานที่รับเงินเดิม', storeSessionId: 'รหัสรอบร้านเดิม', shiftId: 'รหัสกะเดิม' }, all = { employeeId: 'ORIGINAL-A', storeSessionId: 'STORE-A', shiftId: 'SHIFT-A' }
 const apply = async values => { for (const [key, label] of Object.entries(labels)) await panel().getByLabel(label, { exact: true }).fill(values[key] || ''); await panel().getByRole('button', { name: 'ค้นหาธุรกรรม', exact: true }).click() }
 if (result.Case === 'Store') { await apply({ storeSessionId: 'STORE-A' }); await waitCount(3) }
 else if (result.Case === 'Shift') { await apply({ shiftId: 'SHIFT-A' }); await waitCount(2) }
 else if (result.Case === 'Combined') {
  result.Phase = 'combined-fields'
  for (const [label, value] of [['วันธุรกิจ', target.sale.BusinessDate], ['เลขใบเสร็จ', target.sale.ReceiptNumber], ['รหัสรอบโต๊ะ', target.sale.TableSessionId], ['รหัสโต๊ะ ณ คิดเงิน', target.bill.tableId], ['รหัสชุดออเดอร์เดิม', target.bill.items[0].orderBatchId]]) await panel().getByLabel(label, { exact: true }).fill(value)
  result.Phase = 'combined-method'; await panel().getByLabel('ช่องทางชำระ').selectOption('Cash'); await panel().getByLabel('สถานะธุรกรรม').selectOption('Completed'); result.Phase = 'combined-query'; await apply(all); await waitCount(1); check((await entries().first().textContent()).includes(target.sale.ReceiptNumber), 'all-filters-captured-original-sale')
 } else if (result.Case === 'Empty') { await apply({ employeeId: 'MISSING' }); await waitCount(0) }
 else if (result.Case === 'Clear') {
  await apply(all); await waitCount(2); await panel().getByRole('button', { name: 'ล้างตัวกรองธุรกรรม', exact: true }).click(); await waitCount(4); for (const label of Object.values(labels)) check(await panel().getByLabel(label, { exact: true }).inputValue() === '', 'clear-removes-original-filter')
 } else if (result.Case !== 'Legacy') {
  await apply(result.Case === 'Employee' ? { employeeId: 'ORIGINAL-A' } : all)
  if (['Malformed', 'SourceFailure'].includes(result.Case)) { await list().getByRole('alert').waitFor(); check(await entries().count() === 0, 'failed-proof-never-broadens'); await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านประวัติใหม่', exact: true }).click(); await waitCount(2) }
  else if (result.Case === 'LateRead') { await observed; await apply({ employeeId: 'ORIGINAL-B' }); await waitCount(1); release(); await delivered; await waitCount(1) }
  else {
   await waitCount(Math.min(count + (result.Case === 'Employee' ? 1 : 0), 20))
   if (['Paging', 'LatePage'].includes(result.Case)) {
    await panel().getByRole('button', { name: 'อ่านธุรกรรมเพิ่มเติม', exact: true }).click()
    if (result.Case === 'LatePage') { await observed; await apply({ employeeId: 'ORIGINAL-B' }); await waitCount(1); release(); await delivered; await waitCount(1) }
    else { await waitCount(21); const continued = requests.find(r => new URL(r.url()).searchParams.has('cursor')); check(Object.entries(all).every(([k,v]) => new URL(continued.url()).searchParams.get(k) === v), 'continuation-pins-three-captured-filters') }
   }
  }
 }
 const legacy = await api('GET', path + '?limit=50'); check(legacy.status === 200 && legacy.cache === 'no-store' && legacy.body.items.length === count + 2 && Object.keys(legacy.body.criteria).length === 8 && !Object.hasOwn(legacy.body.criteria, 'employeeId'), 'omitted-eight-field-legacy-shape')
 check(requests.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await panel().getByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน|ยกเลิกบิล)/ }).count() === 0 && await page.locator('input[type=password]').count() === 0 && !cacheErrors.length, 'get-only-no-pin-no-command-controls-no-store')
 check(fingerprint() === before, 'original-search-fingerprint-unchanged'); check(writes.length === writeCount, 'original-search-no-post'); check(rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0, 'original-search-no-dispatch')
 result.State = 'Passed'; result.Phase = 'completed'; result.CashShiftSearchInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
