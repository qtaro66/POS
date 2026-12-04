const cases = ['MoveFlow', 'MoveLost', 'MoveUnsent', 'MoveRestart', 'MoveOccupied']

async function run({ scenario, page, browser, fixture, origin, check, rows, replayHeaders, observe, restart, result }) {
  const b = (tab, name) => tab.getByRole('button', { name, exact: true })
  const url = origin + '/api/v1/ordering/tables/change', pattern = '**/tables/change', posts = [], trace = []
  const recovery = ['MoveLost', 'MoveUnsent', 'MoveRestart'].includes(scenario)
  const order = async () => {
    await b(page, 'เปิดหน้ารายการ').click()
    await page.getByRole('button', { name: /Browser test item/ }).first().click(); await b(page, 'ลงตะกร้า').click()
    const submitted = page.waitForResponse(response => response.url().endsWith('/api/v1/ordering/orders'))
    await b(page, 'ส่งออเดอร์ 1 รายการ').click(); check((await submitted).status(), 200)
    await b(page, 'กลับผังโต๊ะ').click()
  }
  result.Phase = scenario
  await page.getByRole('heading', { name: 'โต๊ะ: A01', exact: true }).waitFor()
  const session = rows('table_sessions')[0].table_session_id
  result.Phase = 'move-first-order'; await order()
  const frozen = JSON.stringify(rows('production_order_snapshots'))
  const sessionPolicy = () => rows('table_session_billing_policy').filter(row => row.table_session_id === session)
  const policy = JSON.stringify(sessionPolicy())
  check(rows('order_lines').length, 1); check(rows('table_sessions')[0].version, 1)
  page.on('request', request => {
    if (request.method() === 'POST' && request.url() === url) { posts.push(request); trace.push('POST') }
    if (request.method() === 'GET' && posts.length && request.url().endsWith('/commands/' + posts[0].postDataJSON().context.requestId)) trace.push('GET')
  })
  result.Phase = 'move-destination'
  await page.getByRole('option', { name: 'Browser table A02' }).waitFor({ state: 'attached' })
  await page.getByLabel('โต๊ะปลายทาง').selectOption('A02'); await page.getByLabel('เหตุผลย้ายโต๊ะ').fill('Guests moved')
  if (scenario === 'MoveOccupied') {
    const otherContext = await browser.newContext({ ignoreHTTPSErrors: true }), other = await otherContext.newPage()
    other.setDefaultTimeout(15000); observe(other)
    await other.goto(origin); await other.getByLabel('ลิงก์จับคู่เครื่อง').fill(fixture.secondLink)
    await b(other, 'จับคู่เครื่อง').click(); await other.getByLabel('PIN', { exact: true }).fill('000001')
    await b(other, 'เข้าสู่ระบบ').click(); await b(other, 'โต๊ะ').click()
    const opening = other.waitForResponse(value => value.url().endsWith('/tables/open'))
    await b(other, 'เปิดโต๊ะ Browser table A02').click(); check((await opening).status(), 200)
  }
  if (recovery) await page.route(pattern, async route => {
    if (scenario !== 'MoveUnsent') check((await route.fetch()).status(), 200)
    await route.abort()
  })
  result.Phase = 'move-confirm'
  await b(page, 'ย้ายโต๊ะ').click(); check(posts.length, 0)
  const response = recovery ? null : page.waitForResponse(value => value.url() === url)
  await b(page, 'ยืนยันย้ายโต๊ะ').click()
  result.Phase = 'move-result'
  let accepted
  if (recovery) {
    await page.getByText('ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่', { exact: true }).waitFor()
    await page.unroute(pattern); check(posts.length, 1)
    const original = posts[0].postData(), id = posts[0].postDataJSON().context.requestId
    if (scenario === 'MoveRestart') fixture = await restart()
    await page.reload(); await page.getByLabel('PIN', { exact: true }).fill(fixture.pin)
    await b(page, 'เข้าสู่ระบบ').click(); await b(page, 'โต๊ะ').click()
    await b(page, 'ตรวจผลย้ายโต๊ะ ' + id).waitFor(); check(trace, ['POST'])
    const checked = page.waitForResponse(value => value.url().endsWith('/commands/' + id))
    await b(page, 'ตรวจผลย้ายโต๊ะ ' + id).click(); check((await checked).status(), scenario === 'MoveUnsent' ? 404 : 200)
    if (scenario === 'MoveUnsent') {
      const retried = page.waitForResponse(value => value.url() === url)
      await b(page, 'ยืนยันส่งคำขอย้ายโต๊ะเดิมซ้ำ').click(); accepted = await retried; check(accepted.status(), 200)
      check(posts.map(value => value.postData()), [original, original]); check(trace, ['POST', 'GET', 'GET', 'POST'])
    } else { check(posts.length, 1); check(trace, ['POST', 'GET']) }
  } else {
    accepted = await response
    check(accepted.status(), scenario === 'MoveOccupied' ? 409 : 200)
  }
  if (scenario === 'MoveOccupied') {
    check((await accepted.json()).result.errorCode, 'DestinationTableMustBeAvailable')
    await page.getByText('Branch ไม่รับคำขอย้ายโต๊ะ กรุณาตรวจสถานะล่าสุด', { exact: true }).waitFor()
    const replay = await page.context().request.post(url, { headers: await replayHeaders(posts[0]), data: posts[0].postData() })
    check(replay.status(), 409); check(await replay.json(), await accepted.json())
    check(rows('table_sessions').find(row => row.table_session_id === session).table_id, 'A01')
    check(rows('table_sessions').length, 2)
  } else {
    result.Phase = 'move-destination-detail'
    await page.getByRole('button', { name: /^A02 / }).click()
    await page.getByRole('heading', { name: 'โต๊ะ: A02', exact: true }).waitFor()
    check(rows('table_sessions').length, 1)
    check(rows('table_sessions')[0].table_session_id, session); check(rows('table_sessions')[0].table_id, 'A02')
    check(rows('table_sessions')[0].version, 2)
    await b(page, 'เปิดโต๊ะ Browser table A01').waitFor()
    check(await b(page, 'เปิดโต๊ะ Browser table A01').count(), 1)
  }
  result.Phase = 'move-retained-history'
  check(JSON.stringify(rows('production_order_snapshots')), frozen)
  check(JSON.stringify(sessionPolicy()), policy)
  const audits = rows('table_session_audit').filter(row => row.action === 'ChangeTable')
  check(audits.length, scenario === 'MoveOccupied' ? 0 : 1)
  if (audits.length) {
    check(audits[0].previous_table_id, 'A01'); check(audits[0].current_table_id, 'A02')
    check(audits[0].table_session_id, session); check(audits[0].employee_id, 'TEST-EMPLOYEE'); check(audits[0].reason, 'Guests moved')
  }
  check(rows('cloud_sync_outbox').filter(row => row.action === 'ChangeTable').length, audits.length)
  check(rows('change_table_requests').length, 1); check(rows('bill_preview_snapshots').length, 0); check(rows('cash_sales').length, 0)
  result.Phase = 'move-second-order'
  if (scenario !== 'MoveOccupied') await order()
  result.Phase = 'move-settle'
  await b(page, 'ขอชำระเงิน').click(); await page.getByLabel('เงินสดที่รับ').fill(scenario === 'MoveOccupied' ? '150' : '250')
  const paid = page.waitForResponse(value => value.url().endsWith('/tables/complete-cash-sale'))
  await b(page, 'ปิดบิลเงินสด (ทดสอบ)').click()
  const cash = await paid; check(cash.status(), 200)
  const sale = await cash.json(); check(sale.appliedAmount, scenario === 'MoveOccupied' ? 100 : 200); check(sale.changeAmount, 50)
  check(rows('table_sessions').find(row => row.table_session_id === session).status, 'Completed')
  check(rows('cash_sales').length, 1); check(rows('simulated_cash_receipt_jobs').length, 1)
  check(rows('order_lines').length, scenario === 'MoveOccupied' ? 1 : 2)
  if (scenario !== 'MoveOccupied') {
    const replay = await page.context().request.post(url, { headers: await replayHeaders(posts[0]), data: posts[0].postData() })
    check(replay.status(), 200); check((await replay.json()).result.tableVersion, 2)
    check(rows('table_sessions')[0].status, 'Completed'); check(rows('change_table_requests').length, 1)
  }
  check(rows('print_attempts').length, 0); check(rows('manual_drawer_events').length, 0)
}

module.exports = { cases, run }
