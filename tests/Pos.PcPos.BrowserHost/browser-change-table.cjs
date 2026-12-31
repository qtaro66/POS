const boundaries = require('./browser-change-table-boundaries.cjs')
const cases = ['MoveFlow', 'MoveLost', 'MoveUnsent', 'MoveRestart', 'MoveOccupied',
  'MoveStatusFailure', 'MoveOwnerReplacement', 'MoveWrongReceipt', 'MoveUnsentRestart', 'MoveRequestConflict', 'MoveDeselect', 'MoveSubset', ...boundaries.cases]

async function run({ scenario, page, browser, fixture, origin, check, rows, replayHeaders, observe, restart, result }) {
  if (boundaries.cases.includes(scenario)) {
    await boundaries.run({ scenario, page, browser, fixture, origin, check, rows, replayHeaders, observe, result })
    return
  }
  const b = (tab, name) => tab.getByRole('button', { name, exact: true })
  const url = origin + '/api/v1/ordering/tables/change', pattern = '**/tables/change', posts = [], trace = []
  const recovery = ['MoveLost', 'MoveUnsent', 'MoveRestart', 'MoveStatusFailure', 'MoveOwnerReplacement', 'MoveWrongReceipt', 'MoveUnsentRestart', 'MoveRequestConflict'].includes(scenario)
  const unsent = ['MoveUnsent', 'MoveOwnerReplacement', 'MoveUnsentRestart'].includes(scenario)
  const order = async (quantity = 1) => {
    const previousReceipt = page.getByRole('button', { name: 'ปิดข้อความรับออร์เดอร์', exact: true })
    if (await previousReceipt.count()) await previousReceipt.click()
    await b(page, 'เปิดหน้ารายการ').click()
    await page.getByRole('button', { name: /Browser test item/ }).first().click(); await b(page, 'ลงตะกร้า').click()
    for (let current = 2; current <= quantity; current++) {
      await page.getByRole('button', { name: /^เพิ่มจำนวน Browser test item/ }).click()
      await page.getByLabel(/^จำนวน Browser test item/).filter({ hasText: new RegExp('^' + current + '$') }).waitFor()
    }
    if (scenario === 'MoveSubset' && quantity === 3) {
      const article = page.getByRole('article', { name: 'รายการ 1: Browser test item', exact: true })
      await article.locator('details > summary').click()
      await article.getByLabel('หมายเหตุ', { exact: true }).fill('Move note')
      await article.getByRole('button', { name: 'ใช้หมายเหตุ', exact: true }).click()
      await page.getByLabel('รับสินค้า Browser test item', { exact: true }).selectOption('Takeaway')
    }
    const submitted = page.waitForResponse(response => response.url().endsWith('/api/v1/ordering/orders'))
    await b(page, 'ส่งออเดอร์ 1 รายการ').click(); check((await submitted).status(), 200)
    await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor()
    await b(page, 'กลับผังโต๊ะ').click()
  }
  result.Phase = scenario
  await page.getByRole('heading', { name: 'โต๊ะ: A01', exact: true }).waitFor()
  const session = rows('table_sessions')[0].table_session_id
  result.Phase = 'move-first-order'; await order(scenario === 'MoveSubset' ? 3 : 1)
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
  if (['MoveDeselect', 'MoveSubset'].includes(scenario)) {
    const selection = page.getByRole('checkbox', { name: /^แจ้ง / }).first()
    check(await selection.isChecked(), true)
    if (scenario === 'MoveDeselect') { await selection.uncheck(); check(await selection.isChecked(), false) }
    else await page.getByLabel('จำนวนแจ้งรายการ 1', { exact: true }).fill('1')
  }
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
    if (!unsent) {
      const response = await route.fetch(); check(response.status(), 200)
      if (scenario === 'MoveWrongReceipt') {
        const body = await response.json()
        await route.fulfill({ response, json: { ...body, result: { ...body.result, tableSessionId: 'OTHER-SESSION' } } })
        return
      }
    }
    await route.abort()
  })
  result.Phase = 'move-confirm'
  await b(page, 'ย้ายโต๊ะ').click(); check(posts.length, 0)
  if (scenario === 'MoveSubset' || scenario === 'MoveDeselect') {
    const review = page.getByRole('region', { name: 'ตรวจสอบรายการย้ายโต๊ะ', exact: true })
    const station = rows('order_lines')[0].production_station_id
    check(await review.getByText('เหตุผล: Guests moved', { exact: true }).isVisible(), true)
    check(await review.getByRole('listitem').count(), 1)
    if (scenario === 'MoveSubset') {
      check(await review.getByText('กลับบ้าน', { exact: true }).isVisible(), true)
      check(await review.getByText('หมายเหตุ: Move note', { exact: true }).isVisible(), true)
      check(await review.getByText('แจ้ง ' + station + ' 1 จาก 3', { exact: true }).isVisible(), true)
      const count = page.getByLabel('จำนวนแจ้งรายการ 1', { exact: true })
      await count.fill('2'); await count.fill('1')
      check(await review.count(), 0); check(posts.length, 0)
      await b(page, 'ย้ายโต๊ะ').click()
      check(await review.getByText('แจ้ง ' + station + ' 1 จาก 3', { exact: true }).isVisible(), true)
    } else {
      check(await review.getByText('ไม่แจ้ง ' + station + ' · พนักงานเช็คอาหารดำเนินการ', { exact: true }).isVisible(), true)
    }
  }
  const response = recovery ? null : page.waitForResponse(value => value.url() === url)
  await b(page, 'ยืนยันย้ายโต๊ะ').click()
  result.Phase = 'move-result'
  let accepted
  if (recovery) {
    await page.getByText('ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่', { exact: true }).waitFor()
    await page.unroute(pattern); check(posts.length, 1)
    const original = posts[0].postData(), id = posts[0].postDataJSON().context.requestId
    const journal = (await boundaries.readLocal(page, 'commands')).filter(row => row.command.action === 'ChangeTable')
    check(journal.length, 1); check(journal[0].command.body, original)
    check(/deviceCredential|employeeSessionToken/.test(JSON.stringify(journal)), false)
    check(rows('table_sessions')[0].table_id, unsent ? 'A01' : 'A02')
    if (scenario === 'MoveRequestConflict') {
      const before = JSON.stringify(rows('change_table_requests'))
      const changed = { ...posts[0].postDataJSON(), destinationTableId: 'A01', reason: 'Different request' }
      const conflict = await page.context().request.post(url, { headers: await replayHeaders(posts[0]), data: changed })
      check(conflict.status(), 409); check((await conflict.json()).errorCode, 'RequestIdConflict')
      check(conflict.headers()['cache-control'].includes('no-store'), true)
      check(JSON.stringify(rows('change_table_requests')), before)
    }
    if (['MoveRestart', 'MoveUnsentRestart'].includes(scenario)) fixture = await restart()
    await page.reload(); await page.getByLabel('PIN', { exact: true }).fill(scenario === 'MoveOwnerReplacement' ? '000001' : fixture.pin)
    await b(page, 'เข้าสู่ระบบ').click(); await b(page, 'โต๊ะ').click()
    if (scenario === 'MoveOwnerReplacement') {
      await page.getByText('ให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผลย้ายโต๊ะ', { exact: true }).waitFor()
      check(await b(page, 'ตรวจผลย้ายโต๊ะ ' + id).count(), 0)
      check(await b(page, 'ยืนยันส่งคำขอย้ายโต๊ะเดิมซ้ำ').count(), 0)
      check(await boundaries.readLocal(page, 'commands'), journal)
      check(posts.length, 1)
      await page.reload(); await page.getByLabel('PIN', { exact: true }).fill(fixture.pin)
      await b(page, 'เข้าสู่ระบบ').click(); await b(page, 'โต๊ะ').click()
    }
    await b(page, 'ตรวจผลย้ายโต๊ะ ' + id).waitFor(); check(trace, ['POST'])
    if (scenario === 'MoveStatusFailure') {
      await page.route('**/commands/*', route => route.abort())
      await b(page, 'ตรวจผลย้ายโต๊ะ ' + id).click()
      await page.getByText('ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่', { exact: true }).waitFor()
      check(await b(page, 'ยืนยันส่งคำขอย้ายโต๊ะเดิมซ้ำ').count(), 0); check(posts.length, 1)
      check((await boundaries.readLocal(page, 'commands')).filter(row => row.command.action === 'ChangeTable').length, 1)
      await page.unroute('**/commands/*')
    }
    const checked = page.waitForResponse(value => value.url().endsWith('/commands/' + id))
    await b(page, 'ตรวจผลย้ายโต๊ะ ' + id).click(); check((await checked).status(), unsent ? 404 : 200)
    if (unsent) {
      const retried = page.waitForResponse(value => value.url() === url)
      await b(page, 'ยืนยันส่งคำขอย้ายโต๊ะเดิมซ้ำ').click(); accepted = await retried; check(accepted.status(), 200)
      check(posts.map(value => value.postData()), [original, original]); check(trace, ['POST', 'GET', 'GET', 'POST'])
    } else { check(posts.length, 1); check(trace, scenario === 'MoveStatusFailure' ? ['POST', 'GET', 'GET'] : ['POST', 'GET']) }
    await page.getByText('ย้ายโต๊ะแล้ว', { exact: true }).waitFor()
    check((await boundaries.readLocal(page, 'commands')).filter(row => row.command.action === 'ChangeTable').length, 0)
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
  const noticeStatus = await page.context().request.get(url + '/' + encodeURIComponent(posts[0].postDataJSON().context.requestId) + '/notices', { headers: await replayHeaders(posts[0]) })
  check(noticeStatus.status(), scenario === 'MoveOccupied' ? 404 : 200)
  check(noticeStatus.headers()['cache-control'].includes('no-store'), true)
  if (scenario !== 'MoveOccupied') {
    const notice = await noticeStatus.json()
    check(notice.dispatchEnabled, false); check(notice.tableSessionId, session)
    check(notice.sourceTableId, 'A01'); check(notice.destinationTableId, 'A02')
    const expectedJobs = scenario === 'MoveDeselect' ? 1 : 2
    check(notice.jobs.length, expectedJobs); check(new Set(notice.jobs.map(job => job.printJobId)).size, expectedJobs)
    check(notice.jobs.every(job => job.status === 'PrintQueued'), true)
    check(rows('transfer_notice_events').length, 1); check(rows('transfer_notice_outbox').length, expectedJobs)
  } else check(rows('transfer_notice_events').length, 0)
  if (['MoveDeselect', 'MoveSubset'].includes(scenario)) {
    result.Phase = 'move-notice-choice-status'
    const selected = scenario === 'MoveDeselect' ? 0 : 1
    check(posts[0].postDataJSON().notificationSelections[0].quantity, selected)
    const cashier = JSON.parse(rows('transfer_notice_outbox').find(job => job.target_station_id === null).content_json)
    check(cashier.lines[0].notifyQuantity, selected); check(cashier.lines[0].movedQuantity, scenario === 'MoveSubset' ? 3 : 1)
    let reads = 0
    page.on('request', request => { if (request.method() === 'GET' && request.url().endsWith('/notices')) reads++ })
    const readStatus = async () => {
      const checked = page.waitForResponse(response => response.url().endsWith('/notices'))
      await b(page, 'ตรวจสถานะใบแจ้งย้ายล่าสุด').click(); check((await checked).status(), 200)
      await page.getByText('แคชเชียร์: รอส่งพิมพ์', { exact: true }).waitFor()
      await page.getByText('ระบบส่งพิมพ์ใบแจ้งย้ายยังไม่เปิดใช้งาน งานที่รอส่งยังไม่ได้พิมพ์', { exact: true }).waitFor()
    }
    await b(page, 'ตรวจสถานะใบแจ้งย้ายล่าสุด').waitFor(); check(reads, 0); await readStatus(); check(reads, 1)
    await page.reload(); await page.getByLabel('PIN', { exact: true }).fill(scenario === 'MoveDeselect' ? '000001' : fixture.pin)
    await b(page, 'เข้าสู่ระบบ').click(); await b(page, 'โต๊ะ').click()
    if (scenario === 'MoveDeselect') {
      check(await b(page, 'ตรวจสถานะใบแจ้งย้ายล่าสุด').count(), 0); check(reads, 1)
      await page.reload(); await page.getByLabel('PIN', { exact: true }).fill(fixture.pin)
      await b(page, 'เข้าสู่ระบบ').click(); await b(page, 'โต๊ะ').click()
    }
    await b(page, 'ตรวจสถานะใบแจ้งย้ายล่าสุด').waitFor(); check(reads, 1); await readStatus(); check(reads, 2)
    await page.getByRole('button', { name: /^A02 / }).click(); await b(page, 'เปิดหน้ารายการ').waitFor()
    check(posts.length, 1)
  }
  result.Phase = 'move-second-order'
  if (scenario !== 'MoveOccupied') await order()
  result.Phase = 'move-settle'
  if (['MoveDeselect', 'MoveSubset'].includes(scenario)) {
    await page.getByRole('button', { name: /^A02 / }).click()
    await page.getByRole('heading', { name: 'โต๊ะ: A02', exact: true }).waitFor()
  }
  const total = scenario === 'MoveOccupied' ? 100 : scenario === 'MoveSubset' ? 400 : 200
  await b(page, 'ขอชำระเงิน').click()
  result.Phase = 'move-cash-input'
  await page.getByLabel('เงินสดที่รับ').fill(String(total + 50))
  const paid = page.waitForResponse(value => value.url().endsWith('/tables/complete-cash-sale'))
  await b(page, 'ปิดบิลเงินสด (ทดสอบ)').click()
  result.Phase = 'move-cash-response'
  const cash = await paid; check(cash.status(), 200)
  const sale = await cash.json(); check(sale.appliedAmount, total); check(sale.changeAmount, 50)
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
