// Browser mutations use the authenticated API; all fixture database access is read-only.
const cases = ['CloseStatusFailure', 'CloseOwnerReplacement', 'CloseDraft', 'CloseSecondTerminal',
  'CloseConcurrent', 'CloseOrderWins', 'CloseWinsOrder', 'CloseRequestConflict', 'CloseWrongReceipt', 'CloseUnsentRestart']

async function readLocal(tab, store) {
  return tab.evaluate(store => new Promise((done, reject) => {
    const open = indexedDB.open('pos-pc-ordering-journal', 2)
    open.onerror = () => reject(new Error('Local storage unavailable'))
    open.onsuccess = () => {
      const db = open.result, request = db.transaction(store, 'readonly').objectStore(store).getAll()
      request.onsuccess = () => { db.close(); done(request.result) }
      request.onerror = () => { db.close(); reject(new Error('Local storage unavailable')) }
    }
  }), store)
}

async function run({ scenario, page, browser, fixture, origin, check, rows, replayHeaders, observe, restart, result }) {
  const b = (tab, name) => tab.getByRole('button', { name, exact: true })
  const reason = 'Opened wrong table', url = origin + '/api/v1/ordering/tables/close', pattern = '**/tables/close'
  const uncertain = 'ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่'
  await page.getByRole('heading', { name: 'โต๊ะ: A01', exact: true }).waitFor()
  await page.getByLabel('เหตุผลปิดโต๊ะ').waitFor()
  const session = rows('table_sessions')[0].table_session_id, sent = [], trace = []
  result.Phase = scenario
  page.on('request', request => {
    if (request.method() === 'POST' && request.url() === url) { sent.push(request); trace.push('POST') }
    if (request.method() === 'GET' && sent.length && request.url().endsWith('/commands/' + sent[0].postDataJSON().context.requestId)) trace.push('GET')
  })
  check(rows('table_sessions')[0].status, 'Ordering'); check(rows('table_sessions')[0].version, 1)
  check(rows('order_lines').length, 0); check(rows('close_table_requests').length, 0)
  async function confirm(tab) {
    await tab.getByLabel('เหตุผลปิดโต๊ะ').fill(reason)
    await b(tab, 'ปิดโต๊ะว่าง').click()
    const review = tab.getByRole('region', { name: 'ตรวจสอบก่อนปิดโต๊ะ', exact: true })
    for (const text of ['ยืนยันปิดโต๊ะ A01 และคืนเป็นโต๊ะว่าง?', 'เหตุผล: ' + reason,
      'ไม่มีรายการคงเหลือ · ไม่มียอดค้างชำระ', 'ไม่มีประวัติรายการ']) {
      await review.getByText(text, { exact: true }).waitFor()
    }
  }
  async function close(tab) {
    await confirm(tab)
    const response = tab.waitForResponse(value => value.url() === url)
    await b(tab, 'ยืนยันปิดโต๊ะว่าง').click()
    return response
  }
  async function signIn(pin) {
    await page.getByLabel('PIN', { exact: true }).fill(pin)
    await b(page, 'เข้าสู่ระบบ').click(); await b(page, 'โต๊ะ').click()
  }
  async function replay(response) {
    const request = response.request()
    const again = await response.request().frame().page().context().request.post(request.url(), {
      headers: await replayHeaders(request), data: request.postData(),
    })
    check(again.status(), response.status()); check(await again.json(), await response.json())
    check(again.headers()['cache-control'].includes('no-store'), true)
  }
  async function prepareOrder(tab, add = true) {
    await b(tab, 'เปิดหน้ารายการ').click()
    if (add) {
      await tab.getByRole('button', { name: /Browser test item/ }).first().click()
      await b(tab, 'ลงตะกร้า').click()
    }
    await b(tab, 'ส่งออเดอร์ 1 รายการ').waitFor()
  }
  async function submit(tab) {
    const response = tab.waitForResponse(value => value.url().endsWith('/api/v1/ordering/orders'))
    await b(tab, 'ส่งออเดอร์ 1 รายการ').click()
    return response
  }
  async function assertRejected(response, code) {
    check(response.status(), 409)
    const body = (await response.json()).result
    check(body.status, 'Rejected'); check(body.errorCode, code); check(body.tableSessionId, session)
    await replay(response)
  }
  async function invariant(closed, bindings, lines, actor = 'TEST-EMPLOYEE') {
    const current = rows('table_sessions').find(row => row.table_session_id === session)
    check(current.status, closed ? 'Closed' : 'Ordering'); check(current.version, closed ? 2 : 1)
    const audits = rows('table_session_audit').filter(row => row.action === 'CloseTable')
    check(audits.length, closed ? 1 : 0)
    if (closed) { check(audits[0].reason, reason); check(audits[0].employee_id, actor); check(audits[0].table_session_id, session) }
    check(rows('cloud_sync_outbox').filter(row => row.action === 'CloseTable').length, closed ? 1 : 0)
    check(rows('close_table_requests').length, bindings); check(rows('order_lines').length, lines)
    check(rows('bill_preview_snapshots').length, 0); check(rows('cash_sales').length, 0)
    check(rows('simulated_cash_receipt_jobs').length, 0); check(rows('print_attempts').length, 0)
    check(rows('manual_drawer_events').length, 0)
  }
  async function reopenAndReplay(request) {
    await b(page, 'เปิดโต๊ะ Browser table A01').waitFor()
    const opening = page.waitForResponse(value => value.url().endsWith('/tables/open'))
    await b(page, 'เปิดโต๊ะ Browser table A01').click()
    const opened = await opening; check(opened.status(), 200)
    const next = (await opened.json()).result.tableSessionId
    check(next === session, false)
    const again = await page.context().request.post(url, { headers: await replayHeaders(request), data: request.postData() })
    check(again.status(), 200); check((await again.json()).result.tableSessionId, session)
    check(rows('table_sessions').find(row => row.table_session_id === next).status, 'Ordering')
    check(rows('table_session_audit').filter(row => row.action === 'CloseTable').length, 1)
  }
  if (scenario === 'CloseDraft') {
    await prepareOrder(page)
    const draft = await readLocal(page, 'baskets')
    check(draft.length, 1); check(draft[0].lines.length, 1); check(draft[0].pendingRequestId, null)
    await b(page, 'กลับผังโต๊ะ').click(); await confirm(page); await b(page, 'ยืนยันปิดโต๊ะว่าง').click()
    await page.getByText('ยังมีตะกร้าหรือคำขอส่งรายการค้างในเครื่อง กรุณาจัดการก่อนปิดโต๊ะ', { exact: true }).waitFor()
    check(sent.length, 0); check(await readLocal(page, 'baskets'), draft)
    check((await readLocal(page, 'commands')).filter(row => row.command.action === 'CloseTable').length, 0)
    await page.reload(); await signIn(fixture.pin)
    await page.getByRole('button', { name: /^A01 / }).click()
    check(await readLocal(page, 'baskets'), draft)
    await prepareOrder(page, false); check((await submit(page)).status(), 200)
    await b(page, 'กลับผังโต๊ะ').click()
    await page.getByText('สาขารับออร์เดอร์แล้ว', { exact: true }).first().waitFor()
    await b(page, 'รีเฟรชข้อมูล').click()
    await page.getByLabel('เหตุผลปิดโต๊ะ').waitFor({ state: 'hidden' })
    check(sent.length, 0); await invariant(false, 0, 1)
    return
  }
  if (['CloseSecondTerminal', 'CloseConcurrent', 'CloseOrderWins', 'CloseWinsOrder'].includes(scenario)) {
    const otherContext = await browser.newContext({ ignoreHTTPSErrors: true })
    const other = await otherContext.newPage(); other.setDefaultTimeout(15000); observe(other)
    await other.goto(origin); await other.getByLabel('ลิงก์จับคู่เครื่อง').fill(fixture.secondLink)
    await b(other, 'จับคู่เครื่อง').click(); await other.getByLabel('PIN', { exact: true }).fill('000001')
    await b(other, 'เข้าสู่ระบบ').click(); await b(other, 'โต๊ะ').click()
    await other.getByRole('button', { name: /^A01 / }).click(); await other.getByLabel('เหตุผลปิดโต๊ะ').waitFor()
    if (scenario === 'CloseOrderWins') {
      await confirm(page); await prepareOrder(other)
      let release, arrived
      const barrier = new Promise(done => { release = done }), held = new Promise(done => { arrived = done })
      await page.route(pattern, async route => { arrived(); await barrier; await route.continue() })
      const rejected = page.waitForResponse(value => value.url() === url)
      await b(page, 'ยืนยันปิดโต๊ะว่าง').click(); await held
      check((await submit(other)).status(), 200); release()
      await assertRejected(await rejected, 'TableHasRemainingItems')
      await page.unroute(pattern)
      await page.getByText('Branch ไม่รับคำขอปิดโต๊ะ กรุณาตรวจสถานะล่าสุด', { exact: true }).waitFor()
      await page.getByLabel('เหตุผลปิดโต๊ะ').waitFor({ state: 'hidden' })
      check(sent.length, 1); await invariant(false, 1, 1)
      return
    }
    if (scenario === 'CloseWinsOrder') {
      await prepareOrder(other)
      let release, arrived
      const barrier = new Promise(done => { release = done }), held = new Promise(done => { arrived = done })
      await other.route('**/api/v1/ordering/orders', async route => { arrived(); await barrier; await route.continue() })
      const submitting = submit(other); await held
      const accepted = await close(page); check(accepted.status(), 200); release()
      await assertRejected(await submitting, 'InvalidTableSessionState')
      await other.unroute('**/api/v1/ordering/orders')
      check(rows('print_jobs').length, 0); check(rows('order_batches').length, 0)
      await invariant(true, 1, 0); await reopenAndReplay(accepted.request())
      return
    }
    let accepted, rejected
    if (scenario === 'CloseConcurrent') {
      let release
      const barrier = new Promise(done => { release = done }), requests = []
      const hold = async route => { requests.push(route.request().postDataJSON()); if (requests.length === 2) release(); await barrier; await route.continue() }
      await page.route(pattern, hold); await other.route(pattern, hold)
      const responses = await Promise.all([close(page), close(other)])
      await page.unroute(pattern); await other.unroute(pattern)
      check(responses.map(value => value.status()).sort(), [200, 409])
      check(requests.map(value => value.expectedVersion), [1, 1])
      check(requests[0].context.tableSessionId, requests[1].context.tableSessionId)
      for (const key of ['requestId', 'employeeId', 'deviceId']) check(requests[0].context[key] === requests[1].context[key], false)
      accepted = responses.find(value => value.status() === 200); rejected = responses.find(value => value.status() === 409)
    } else {
      accepted = await close(other); check(accepted.status(), 200)
      rejected = await close(page)
    }
    await assertRejected(rejected, 'TableVersionConflict')
    await page.getByLabel('เหตุผลปิดโต๊ะ').waitFor({ state: 'hidden' })
    await invariant(true, 2, 0, accepted.request().postDataJSON().context.employeeId)
    const before = JSON.stringify(rows('command_receipts'))
    await reopenAndReplay(accepted.request()); await replay(rejected)
    // Reopening adds one receipt; the original accepted/rejected receipts remain immutable.
    check(JSON.stringify(rows('command_receipts').slice(0, JSON.parse(before).length)), before)
    return
  }
  const unsent = ['CloseOwnerReplacement', 'CloseUnsentRestart'].includes(scenario)
  await page.route(pattern, async route => {
    if (unsent) { await route.abort(); return }
    const actual = await route.fetch(); check(actual.status(), 200)
    if (scenario === 'CloseWrongReceipt') {
      const body = await actual.json()
      await route.fulfill({ response: actual, json: { ...body, result: { ...body.result, tableSessionId: 'OTHER-SESSION' } } })
    } else await route.abort()
  })
  await confirm(page); check(sent.length, 0); await b(page, 'ยืนยันปิดโต๊ะว่าง').click()
  await page.getByText(uncertain, { exact: true }).waitFor(); await page.unroute(pattern)
  check(sent.length, 1)
  const original = sent[0], requestId = original.postDataJSON().context.requestId
  const saved = (await readLocal(page, 'commands')).filter(row => row.command.action === 'CloseTable')
  check(saved.length, 1); check(saved[0].command.body, original.postData())
  check(/deviceCredential|employeeSessionToken/.test(JSON.stringify(saved)), false)
  check(rows('close_table_requests').length, unsent ? 0 : 1)
  check(rows('table_sessions')[0].status, unsent ? 'Ordering' : 'Closed')
  if (scenario === 'CloseRequestConflict') {
    const conflicting = { ...original.postDataJSON(), reason: 'Different request' }
    const before = JSON.stringify(rows('close_table_requests'))
    const response = await page.context().request.post(url, { headers: await replayHeaders(original), data: conflicting })
    check(response.status(), 409); check((await response.json()).errorCode, 'RequestIdConflict')
    check(response.headers()['cache-control'].includes('no-store'), true)
    check(JSON.stringify(rows('close_table_requests')), before)
  }
  if (scenario === 'CloseUnsentRestart') fixture = await restart()
  await page.reload(); await signIn(scenario === 'CloseOwnerReplacement' ? '000001' : fixture.pin)
  const checking = () => b(page, 'ตรวจผลปิดโต๊ะ ' + requestId)
  if (scenario === 'CloseOwnerReplacement') {
    await page.getByText('ให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผลปิดโต๊ะ', { exact: true }).waitFor()
    check(await checking().count(), 0); check(await b(page, 'ยืนยันส่งคำขอปิดโต๊ะเดิมซ้ำ').count(), 0)
    check(sent.length, 1); check(await readLocal(page, 'commands'), saved)
    await page.reload(); await signIn(fixture.pin)
  }
  await checking().waitFor(); check(trace, ['POST'])
  if (scenario === 'CloseStatusFailure') {
    await page.route('**/commands/*', route => route.abort())
    await checking().click(); await page.getByText(uncertain, { exact: true }).waitFor()
    check(await b(page, 'ยืนยันส่งคำขอปิดโต๊ะเดิมซ้ำ').count(), 0); check(sent.length, 1)
    check((await readLocal(page, 'commands')).filter(row => row.command.action === 'CloseTable').length, 1)
    await page.unroute('**/commands/*')
  }
  const checked = page.waitForResponse(value => value.url().endsWith('/commands/' + requestId))
  await checking().click(); check((await checked).status(), unsent ? 404 : 200)
  if (scenario === 'CloseUnsentRestart') {
    await page.getByRole('button', { name: /^A01 / }).click()
    await prepareOrder(page)
    const draft = await readLocal(page, 'baskets')
    check(draft.length, 1); check(draft[0].lines.length, 1)
    await b(page, 'กลับผังโต๊ะ').click()
    await b(page, 'ยืนยันส่งคำขอปิดโต๊ะเดิมซ้ำ').click()
    await page.getByText('ยังมีตะกร้าหรือคำขอส่งรายการค้างในเครื่อง กรุณาจัดการก่อนปิดโต๊ะ', { exact: true }).waitFor()
    check(sent.length, 1); check(await readLocal(page, 'baskets'), draft)
    check(await readLocal(page, 'commands'), saved); await invariant(false, 0, 0)
    await prepareOrder(page, false)
    await b(page, 'ลบรายการ Browser test item').click()
    await b(page, 'ส่งออเดอร์ 0 รายการ').waitFor()
    await b(page, 'กลับผังโต๊ะ').click()
    await checking().click()
  }
  if (unsent) {
    const retried = page.waitForResponse(value => value.url() === url)
    await b(page, 'ยืนยันส่งคำขอปิดโต๊ะเดิมซ้ำ').click(); check((await retried).status(), 200)
    check(sent.map(value => value.postData()), [original.postData(), original.postData()])
  } else check(sent.length, 1)
  await b(page, 'เปิดโต๊ะ Browser table A01').waitFor()
  check(trace, scenario === 'CloseUnsentRestart' ? ['POST', 'GET', 'GET', 'GET', 'GET', 'POST']
    : unsent ? ['POST', 'GET', 'GET', 'POST'] : scenario === 'CloseStatusFailure' ? ['POST', 'GET', 'GET'] : ['POST', 'GET'])
  check((await readLocal(page, 'commands')).filter(row => row.command.action === 'CloseTable').length, 0)
  await invariant(true, 1, 0); await reopenAndReplay(original)
}

module.exports = { cases, run }
