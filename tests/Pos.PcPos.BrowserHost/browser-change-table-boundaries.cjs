const cases = ['MoveConcurrent', 'MovePaymentWins', 'MoveDraft']

async function readLocal(page, store) {
  return page.evaluate(store => new Promise((done, reject) => {
    const open = indexedDB.open('pos-pc-ordering-journal', 2)
    open.onerror = () => reject(new Error('Local evidence unavailable'))
    open.onsuccess = () => {
      const db = open.result, request = db.transaction(store, 'readonly').objectStore(store).getAll()
      request.onsuccess = () => { db.close(); done(request.result) }
      request.onerror = () => { db.close(); reject(new Error('Local evidence unavailable')) }
    }
  }), store)
}

async function run({ scenario, page, browser, fixture, origin, check, rows, replayHeaders, observe, result }) {
  const b = (tab, name) => tab.getByRole('button', { name, exact: true })
  const url = origin + '/api/v1/ordering/tables/change', pattern = '**/tables/change', reason = 'Guests moved'
  result.Phase = 'move-boundary-start'
  await page.getByRole('heading', { name: 'โต๊ะ: A01', exact: true }).waitFor()
  const session = rows('table_sessions')[0].table_session_id
  const current = () => rows('table_sessions').find(row => row.table_session_id === session)
  const policy = JSON.stringify(rows('table_session_billing_policy'))
  check(current().status, 'Ordering'); check(current().version, 1)
  async function prepareOrder(add = true) {
    await b(page, 'เปิดหน้ารายการ').click()
    if (add) { await page.getByRole('button', { name: /Browser test item/ }).first().click(); await b(page, 'ลงตะกร้า').click() }
    await b(page, 'ส่งออเดอร์ 1 รายการ').waitFor()
  }
  async function submit() {
    const submitted = page.waitForResponse(response => response.url().endsWith('/api/v1/ordering/orders'))
    await b(page, 'ส่งออเดอร์ 1 รายการ').click(); check((await submitted).status(), 200)
    await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor()
    await b(page, 'กลับผังโต๊ะ').click()
  }
  await prepareOrder()
  let draft
  if (scenario === 'MoveDraft') {
    draft = await readLocal(page, 'baskets')
    check(draft.length, 1); check(draft[0].lines.length, 1); check(draft[0].pendingRequestId, null)
    check(rows('order_lines').length, 0)
  } else await submit()
  const production = JSON.stringify(rows('production_order_snapshots'))
  async function move(tab) {
    await tab.getByRole('option', { name: 'Browser table A02' }).waitFor({ state: 'attached' })
    await tab.getByLabel('โต๊ะปลายทาง').selectOption('A02'); await tab.getByLabel('เหตุผลย้ายโต๊ะ').fill(reason)
    await b(tab, 'ย้ายโต๊ะ').click()
    const response = tab.waitForResponse(value => value.url() === url)
    await b(tab, 'ยืนยันย้ายโต๊ะ').click()
    return response
  }
  async function replay(response) {
    const request = response.request()
    const repeated = await request.frame().page().context().request.post(url, { headers: await replayHeaders(request), data: request.postData() })
    check(repeated.status(), response.status()); check(await repeated.json(), await response.json())
    check(repeated.headers()['cache-control'].includes('no-store'), true)
  }
  let accepted, rejected
  if (scenario !== 'MoveDraft') {
    const otherContext = await browser.newContext({ ignoreHTTPSErrors: true }), other = await otherContext.newPage()
    other.setDefaultTimeout(15000); observe(other)
    await other.goto(origin); await other.getByLabel('ลิงก์จับคู่เครื่อง').fill(fixture.secondLink)
    await b(other, 'จับคู่เครื่อง').click(); await other.getByLabel('PIN', { exact: true }).fill('000001')
    await b(other, 'เข้าสู่ระบบ').click(); await b(other, 'โต๊ะ').click()
    await other.getByRole('button', { name: /^A01 / }).click(); await b(other, 'ขอชำระเงิน').waitFor()
    if (scenario === 'MoveConcurrent') {
      result.Phase = 'move-concurrent-barrier'
      let release
      const barrier = new Promise(done => { release = done }), requests = []
      const hold = async route => { requests.push(route.request().postDataJSON()); if (requests.length === 2) release(); await barrier; await route.continue() }
      await page.route(pattern, hold); await other.route(pattern, hold)
      const responses = await Promise.all([move(page), move(other)])
      await page.unroute(pattern); await other.unroute(pattern)
      check(responses.map(response => response.status()).sort(), [200, 409])
      check(requests.map(request => request.expectedVersion), [1, 1])
      check(requests[0].context.tableSessionId, requests[1].context.tableSessionId)
      for (const key of ['requestId', 'employeeId', 'deviceId']) check(requests[0].context[key] === requests[1].context[key], false)
      accepted = responses.find(response => response.status() === 200); rejected = responses.find(response => response.status() === 409)
    } else {
      result.Phase = 'move-payment-boundary'
      let release, arrived
      const barrier = new Promise(done => { release = done }), held = new Promise(done => { arrived = done })
      await page.route(pattern, async route => { arrived(); await barrier; await route.continue() })
      const closing = move(page); await held
      const payment = other.waitForResponse(response => response.url().endsWith('/tables/request-payment'))
      await b(other, 'ขอชำระเงิน').click(); check((await payment).status(), 200)
      await other.getByLabel('เงินสดที่รับ').waitFor(); release()
      rejected = await closing; await page.unroute(pattern)
    }
    check(rejected.status(), 409); check((await rejected.json()).result.errorCode, 'TableVersionConflict')
    await replay(rejected)
    await rejected.request().frame().page().getByText('Branch ไม่รับคำขอย้ายโต๊ะ กรุณาตรวจสถานะล่าสุด', { exact: true }).waitFor()
  } else {
    result.Phase = 'move-draft-preserved'
    accepted = await move(page); check(accepted.status(), 200)
    await page.getByText('ย้ายโต๊ะแล้ว', { exact: true }).waitFor()
    await page.getByText('โต๊ะเดิม: A01', { exact: true }).waitFor()
    check(await b(page, 'ส่งออเดอร์ 1 รายการ').isDisabled(), true)
    check(await b(page, 'เลือกเมนู Browser test item').isDisabled(), true)
    check(await readLocal(page, 'baskets'), draft)
    await b(page, 'อ่านข้อมูลล่าสุด').click()
    await page.getByRole('tabpanel', { name: 'ตะกร้า (1)' }).getByText('โต๊ะ: A02', { exact: true }).waitFor()
    check(await b(page, 'ส่งออเดอร์ 1 รายการ').isEnabled(), true)
    check(await readLocal(page, 'baskets'), draft)
    check(rows('order_lines').length, 0)
    await b(page, 'กลับผังโต๊ะ').click()
  }
  result.Phase = 'move-boundary-evidence'
  const paymentWins = scenario === 'MovePaymentWins'
  check(current().table_session_id, session); check(current().table_id, paymentWins ? 'A01' : 'A02')
  check(current().version, 2); check(current().status, paymentWins ? 'PaymentPending' : 'Ordering')
  check(rows('table_sessions').length, 1)
  check(JSON.stringify(rows('table_session_billing_policy')), policy)
  check(JSON.stringify(rows('production_order_snapshots')), production)
  const audit = rows('table_session_audit').filter(row => row.action === 'ChangeTable')
  check(audit.length, paymentWins ? 0 : 1)
  check(rows('cloud_sync_outbox').filter(row => row.action === 'ChangeTable').length, audit.length)
  check(rows('change_table_requests').length, scenario === 'MoveConcurrent' ? 2 : 1)
  if (audit.length) {
    check(audit[0].previous_table_id, 'A01'); check(audit[0].current_table_id, 'A02'); check(audit[0].reason, reason)
    check(audit[0].employee_id, accepted.request().postDataJSON().context.employeeId)
  }
  const noticeRequest = (accepted ?? rejected).request()
  const noticeStatus = await noticeRequest.frame().page().context().request.get(url + '/' + encodeURIComponent(noticeRequest.postDataJSON().context.requestId) + '/notices', { headers: await replayHeaders(noticeRequest) })
  check(noticeStatus.status(), paymentWins ? 404 : 200)
  check(noticeStatus.headers()['cache-control'].includes('no-store'), true)
  check(rows('transfer_notice_events').length, paymentWins ? 0 : 1)
  if (!paymentWins) {
    const notice = await noticeStatus.json()
    check(notice.dispatchEnabled, false); check(notice.tableSessionId, session)
    check(notice.jobs.length, scenario === 'MoveDraft' ? 1 : 2)
    check(rows('transfer_notice_outbox').length, notice.jobs.length)
    check(notice.jobs.every(job => job.status === 'PrintQueued'), true)
  }
  if (!paymentWins) {
    await page.getByRole('button', { name: /^A02 / }).click()
    await page.getByRole('heading', { name: 'โต๊ะ: A02', exact: true }).waitFor()
    await b(page, 'เปิดโต๊ะ Browser table A01').waitFor()
    check(await b(page, 'เปิดโต๊ะ Browser table A01').count(), 1)
    if (scenario === 'MoveDraft') { await prepareOrder(false); await submit() }
    const payment = page.waitForResponse(response => response.url().endsWith('/tables/request-payment'))
    await b(page, 'ขอชำระเงิน').click(); check((await payment).status(), 200)
  }
  await page.getByLabel('เงินสดที่รับ').fill('150')
  const paymentPreview = JSON.stringify(rows('bill_preview_snapshots'))
  const paid = page.waitForResponse(response => response.url().endsWith('/tables/complete-cash-sale'))
  await b(page, 'ปิดบิลเงินสด (ทดสอบ)').click(); const cash = await paid; check(cash.status(), 200)
  const sale = await cash.json(); check(sale.appliedAmount, 100); check(sale.changeAmount, 50)
  check(current().status, 'Completed'); check(current().table_id, paymentWins ? 'A01' : 'A02')
  check(rows('cash_sales').length, 1); check(rows('simulated_cash_receipt_jobs').length, 1)
  check(rows('order_lines').length, 1); check(rows('order_batches').length, 1)
  check(JSON.stringify(rows('bill_preview_snapshots')), paymentPreview)
  if (accepted) await replay(accepted)
  if (rejected) await replay(rejected)
  check(current().status, 'Completed'); check(rows('table_session_audit').filter(row => row.action === 'ChangeTable').length, audit.length)
  check(rows('print_attempts').length, 0); check(rows('manual_drawer_events').length, 0)
}

module.exports = { cases, run, readLocal }
