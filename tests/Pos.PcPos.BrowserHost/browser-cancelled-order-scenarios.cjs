async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const id = '11111111-2222-4333-8444-555555555555', path = '/api/v1/ordering/transaction-history/cancelled-bills/' + id + '/production-orders', reads = [], writes = []
  const panel = () => page.getByRole('region', { name: 'ออร์เดอร์ต้นฉบับของบิลยกเลิก', exact: true })
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith(path)) reads.push(request); if (request.method() !== 'GET') writes.push(request) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'order-host-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  let release = () => {}, observed, delivered
  const badList = ['MalformedList', 'SourceFailure'].includes(result.Case), badDetail = ['MalformedDetail', 'DetailFailure'].includes(result.Case)
  if (badList || badDetail) {
    await page.route('**' + path + '**', async route => {
      const isList = new URL(route.request().url()).pathname === path
      if (badList !== isList) return route.continue()
      if (['SourceFailure', 'DetailFailure'].includes(result.Case)) return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      const response = await route.fetch(), value = await response.json(); if (isList) value.branchId = 'FOREIGN'; else value.lines[0].pin = 'PRIVATE'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) })
    })
  }
  if (['LateRead', 'LateDetail'].includes(result.Case)) {
    let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    await page.route('**' + path + '**', async route => {
      const isList = new URL(route.request().url()).pathname === path
      if (held || isList !== (result.Case === 'LateRead')) return route.continue()
      held = true; const response = await route.fetch(); saw(); await hold
      try { await route.fulfill({ response }) } catch { /* Canceled obsolete source read. */ } finally { done() }
    })
  }
  result.Phase = 'open-cancelled-orders'; const before = fingerprint(), writeCount = writes.length
  await button('ประวัติธุรกรรม').click(); await button('ดูบิลยกเลิก ' + id).click(); await panel().waitFor()
  if (badList) {
    await panel().getByText('ยังอ่านออร์เดอร์ของบิลยกเลิกไม่ได้ กรุณาอ่านใหม่', { exact: true }).waitFor(); check(await panel().locator('.cancelled-bill-orders-list > li').count() === 0, 'malformed-or-unavailable-list-never-displays-orders'); await page.unroute('**' + path + '**'); await panel().getByRole('button', { name: 'อ่านออร์เดอร์เดิมใหม่', exact: true }).click()
  }
  if (result.Case === 'LateRead') { await observed; await panel().getByRole('button', { name: 'อ่านออร์เดอร์เดิมใหม่', exact: true }).click() }
  if (result.Case === 'Empty') {
    await panel().getByText('ไม่พบออร์เดอร์ที่มีสถานีผลิตในหลักฐานสาขาที่อ่านได้ ไม่ได้ยืนยันว่าไม่มีการส่งออร์เดอร์', { exact: true }).waitFor(); check(await panel().locator('.cancelled-bill-orders-list > li').count() === 0, 'valid-empty-cancelled-order-source')
  } else {
    await panel().locator('.cancelled-bill-orders-list > li').first().waitFor()
    const expected = rows('production_order_snapshots').filter(row => row.table_session_id === 'CANCEL-EVENT-SESSION').length
    if (result.Case === 'Paging') { check(await panel().locator('.cancelled-bill-orders-list > li').count() === 20 && expected === 23, 'bounded-original-order-first-page'); await panel().getByRole('button', { name: 'อ่านออร์เดอร์เพิ่มเติม', exact: true }).click(); await page.waitForFunction(count => document.querySelector('.cancelled-bill-orders-list')?.children.length === count, expected); check(await panel().locator('.cancelled-bill-orders-list > li').count() === expected, 'all-original-order-pages') }
    await panel().locator('.cancelled-bill-orders-list button').first().click()
    if (result.Case === 'LateDetail') { await observed; await panel().locator('.cancelled-bill-orders-list button').nth(1).click() }
    const detail = () => panel().getByRole('region', { name: 'รายละเอียดออร์เดอร์บิลยกเลิก', exact: true })
    if (badDetail) { await detail().getByText('ยังอ่านรายละเอียดออร์เดอร์นี้ไม่ได้ กรุณาเลือกใหม่', { exact: true }).waitFor(); check(await detail().getByText('หมายเหตุเดิม: Recorded cancelled item', { exact: true }).count() === 0, 'malformed-or-unavailable-detail-fails-closed'); await page.unroute('**' + path + '**'); await panel().locator('.cancelled-bill-orders-list button').first().click() }
    await detail().getByText('หมายเหตุเดิม: Recorded cancelled item', { exact: true }).waitFor(); check((await detail().textContent()).includes('จำนวนตอนส่ง 2') && rows('order_lines').every(line => line.active_quantity === 0), 'original-quantity-note-preserved-after-finalization')
    // Original-order facts stay fixed while the separate print-evidence source may finish loading.
    if (result.Case === 'LateDetail') { const facts = async () => JSON.stringify([await detail().locator(':scope > p').allTextContents(), await detail().locator(':scope > ol').textContent()]); const text = await facts(); release(); await delivered; check(await facts() === text, 'late-detail-cannot-replace-current-snapshot') }
  }
  if (result.Case === 'LateRead') { release(); await delivered; check(await panel().locator('.cancelled-bill-orders-list > li').count() === 1, 'late-list-cannot-replace-refreshed-orders') }
  check(reads.length > 0 && reads.every(request => request.method() === 'GET' && request.postData() === null && !new URL(request.url()).searchParams.has('pin')), 'order-transport-is-get-only-pin-free')
  check(await page.locator('input[type=password]').count() === 0 && await panel().getByRole('button', { name: /^(พิมพ์|คืนเงิน|ยกเลิกบิล|ยืนยัน PIN)/ }).count() === 0, 'read-only-history-no-mutation-controls')
  check(fingerprint() === before && writes.length === writeCount && rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0 && rows('cash_sales').length === 0, 'order-reads-never-write-dispatch-or-pay')
  if (result.Case === 'StaffIsolation') check((await api('GET', '/api/v1/ordering/tables/cancel-bill/' + id))?.status === 404, 'branch-order-history-preserves-private-owner-recovery')
  result.State = 'Passed'; result.Phase = 'completed'; result.CancelledOrdersInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
