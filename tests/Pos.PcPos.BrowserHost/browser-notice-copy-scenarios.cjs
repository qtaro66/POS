const recovery = require('./browser-transfer-command-recovery.cjs')
const { randomUUID } = require('node:crypto')

async function execute({ page, browser, setup, login, api, button, check, rows, fingerprint, result, origin, startHost, stopHost }) {
  const scenario = result.Case, posts = []
  const journal = () => recovery.pending(page, 'pos-notice-copy-recovery')
  const deferred = ['LostResponse', 'UnsentReplay', 'BranchRestart', 'EmployeeIsolation'].includes(scenario)
  result.Phase = 'login'; await login(setup, true)
  page.on('request', request => { if (request.method() === 'POST' && /\/notices\/[^/]+\/reprints$/.test(new URL(request.url()).pathname)) posts.push(request) })
  result.Phase = 'move'
  await button('เปิดโต๊ะ Browser table A01').click(); await button('เปิดหน้ารายการ').click()
  await page.getByRole('button', { name: /Browser test item/ }).first().click(); await button('ลงตะกร้า').click()
  const submitted = page.waitForResponse(response => response.url().endsWith('/api/v1/ordering/orders'))
  await button('ส่งออเดอร์ 1 รายการ').click(); check((await submitted).status() === 200, 'order-accepted')
  await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor()
  await button('กลับผังโต๊ะ').click()
  await page.getByLabel('โต๊ะปลายทาง').selectOption('A02'); await page.getByLabel('เหตุผลย้ายโต๊ะ').fill('Browser notice copy')
  await button('ย้ายโต๊ะ').click(); const moved = page.waitForResponse(response => response.url().endsWith('/api/v1/ordering/tables/change'))
  await button('ยืนยันย้ายโต๊ะ').click(); const acceptedMove = await moved
  check(acceptedMove.status() === 200, 'move-response'); result.Phase = 'move-body'
  const moveBody = await acceptedMove.json(); check(moveBody.result.status === 'BranchAccepted', 'move-accepted')
  result.Phase = 'move-select-destination'; await page.getByRole('button', { name: /^A02 / }).click()
  result.Phase = 'move-destination-heading'
  await page.getByRole('heading', { name: 'โต๊ะ: A02', exact: true }).waitFor()
  const original = rows('transfer_notice_outbox').find(row => row.target_station_id === null)
  check(original?.status === 'Unknown', 'synthetic-original-unknown')
  const business = fingerprint(), attempts = JSON.stringify(rows('transfer_notice_attempts')), events = JSON.stringify(rows('transfer_notice_events'))
  const source = JSON.stringify(original), move = rows('transfer_notice_events')[0].request_id
  const path = '/api/v1/ordering/tables/change/' + encodeURIComponent(move) + '/notices/' + encodeURIComponent(original.print_job_id) + '/reprints'
  const form = () => page.getByRole('region', { name: 'พิมพ์สำเนาใบแจ้งย้ายที่ไม่ทราบผล', exact: true })
  async function inspect() {
    await button('ตรวจสถานะใบแจ้งย้ายล่าสุด').click()
    await button('ดูรายละเอียดการส่ง แคชเชียร์').click(); await form().waitFor()
  }
  result.Phase = 'inspect'; await inspect()
  check(await form().getByLabel('PIN', { exact: true }).count() === 0, 'no-fresh-pin')
  const send = form().getByRole('button', { name: 'ยืนยันสร้างงานสำเนาใหม่', exact: true })
  async function prepare() {
    await send.waitFor()
    check(await send.isDisabled(), 'copy-initially-guarded')
    await form().getByLabel('เหตุผลพิมพ์สำเนาใบแจ้งย้าย').fill('Inspected synthetic printer')
    await form().getByLabel('ตรวจเครื่องพิมพ์จริงแล้ว', { exact: true }).check(); check(await send.isDisabled(), 'risk-still-required')
    await form().getByLabel('ยอมรับความเสี่ยงที่กระดาษอาจพิมพ์ซ้ำ', { exact: true }).check()
  }
  await prepare()
  if (recovery.cases.includes(scenario)) {
    await recovery.exercise({ page, origin, button, check, result, rows, fingerprint, path, panel: form, posts, prepare, copy: true,
      resume: async () => { await login(setup, false); await inspect() } })
  } else {
    if (deferred) await page.route('**' + path, async route => {
      if (scenario !== 'UnsentReplay') { const accepted = await route.fetch(); check(accepted.status() === 200, 'accepted-before-response-loss') }
      await route.abort('failed')
    })
    result.Phase = 'queue'; await send.click()
    if (deferred) {
      await page.getByText('ยังยืนยันผลคำสั่งไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่', { exact: true }).waitFor()
      await page.unroute('**' + path); check(posts.length === 1, 'one-initial-post')
      const saved = await journal(); check(saved.length === 1 && saved[0].intent.commandRequestId === posts[0].postDataJSON().commandRequestId, 'durable-pending-intent')
      check(!/"(?:pin|deviceCredential|employeeSessionToken)"/i.test(JSON.stringify(saved)), 'no-persisted-credentials')
      check(rows('transfer_notice_reprints').length === (scenario === 'UnsentReplay' ? 0 : 1), 'lost-versus-unsent')
      if (scenario === 'BranchRestart') { result.Phase = 'branch-restart'; await stopHost(); setup = await startHost(); check(!!setup, 'restarted-host') }
      await page.reload(); await login(scenario === 'EmployeeIsolation' ? { ...setup, pin: '000001' } : setup, false)
      if (scenario === 'EmployeeIsolation') {
        result.Phase = 'employee-isolation'
        check(await button('ตรวจสถานะใบแจ้งย้ายล่าสุด').count() === 0, 'foreign-notice-reference-hidden')
        const hidden = await api('GET', '/api/v1/ordering/tables/change/notice-reprints/' + posts[0].postDataJSON().commandRequestId)
        check(hidden?.status === 404, 'foreign-command-owner-hidden')
        check(JSON.stringify(await journal()) === JSON.stringify(saved), 'foreign-login-preserves-owner-intent')
        await page.reload(); await login(setup, false)
      }
      result.Phase = 'recover'; await inspect(); check(posts.length === 1, 'reload-never-posts')
      await form().getByRole('button', { name: 'ตรวจสถานะคำสั่งสำเนาเดิม', exact: true }).click()
      if (scenario === 'UnsentReplay') {
        await page.getByText('ยังไม่พบคำสั่งเดิม ตรวจสถานะหรือส่งคำสั่งเดิมอีกครั้งโดยยืนยันเอง', { exact: true }).waitFor()
        check(posts.length === 1 && rows('transfer_notice_reprints').length === 0, '404-keeps-pending-without-post')
        await form().getByRole('button', { name: 'ส่งคำสั่งสำเนาเดิมอีกครั้ง', exact: true }).click()
        await page.getByText(/บันทึกงานสำเนาแล้ว:/).waitFor(); check(posts.length === 2, 'explicit-replay-only')
        check(posts[0].postData() === posts[1].postData(), 'same-saved-request-body')
      } else { await page.getByText(/บันทึกงานสำเนาแล้ว:/).waitFor(); check(posts.length === 1, 'read-recovers-without-replay') }
    } else await page.getByText(/บันทึกงานสำเนาแล้ว:/).waitFor()
  }
  const body = posts[0].postDataJSON()
  await form().getByRole('button', { name: 'อ่านคำขอสำเนาอีกครั้ง', exact: true }).waitFor({ state: 'detached' })
  check((await journal()).length === 0, 'confirmed-intent-cleared')
  check(Object.keys(body).sort().join(',') === 'commandRequestId,duplicateRiskAccepted,printerInspected,reason,schemaVersion', 'exact-no-pin-contract')
  check(body.printerInspected && body.duplicateRiskAccepted, 'operator-acknowledgements')
  check(rows('transfer_notice_reprints').length === 1 && rows('transfer_notice_reprint_audit').length === 1, 'atomic-one-copy-audit')
  if (scenario === 'TwoTerminalReplay') {
    result.Phase = 'two-terminal'
    const replays = await Promise.all([api('POST', path, body), api('POST', path, body)])
    check(replays.every(value => value?.status === 200) && JSON.stringify(replays[0].body) === JSON.stringify(replays[1].body), 'parallel-exact-replay')
    const otherContext = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' }), other = await otherContext.newPage()
    let headersPromise
    await otherContext.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    other.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/v1/ordering/')) headersPromise = request.allHeaders() })
    other.setDefaultTimeout(20000); await other.goto(origin); await other.getByLabel('ลิงก์จับคู่เครื่อง').fill(setup.secondPairing)
    await other.getByRole('button', { name: 'จับคู่เครื่อง', exact: true }).click(); await other.getByLabel('PIN', { exact: true }).fill('000001')
    await other.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click(); await other.getByRole('button', { name: 'โต๊ะ', exact: true }).click()
    await other.getByRole('button', { name: /^A02 / }).waitFor()
    const all = await headersPromise, headers = { authorization: all.authorization, 'x-pos-employee-session': all['x-pos-employee-session'] }
    const conflict = await otherContext.request.post(origin + path, { headers, data: body })
    check(conflict.status() === 409, 'foreign-device-replay-conflict')
    check((await otherContext.request.get(origin + '/api/v1/ordering/tables/change/notice-reprints/' + body.commandRequestId, { headers })).status() === 404, 'foreign-device-status-hidden')
    check((await otherContext.request.get(origin + path, { headers })).status() === 200, 'branch-operational-history-readable')
    check(rows('transfer_notice_reprints').length === 1, 'parallel-and-foreign-no-new-copy'); await otherContext.close()
  }
  if (scenario === 'HistoryPaging') {
    result.Phase = 'seed-paging'
    for (let index = 0; index < 21; index++) check((await api('POST', path, { ...body, commandRequestId: randomUUID() }))?.status === 200, 'explicit-synthetic-copy')
  }
  result.Phase = 'history'
  const postsBeforeHistory = posts.length
  const history = page.getByRole('region', { name: 'ประวัติสำเนา แคชเชียร์', exact: true })
  if (scenario === 'ReadFailure') await page.route('**' + path + '?*', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"schemaVersion":1,"errorCode":"NoticeCopiesUnavailable"}' }))
  await history.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์', exact: true }).click()
  if (scenario === 'ReadFailure') {
    await history.getByText('อ่านประวัติสำเนาไม่ได้ กรุณาตรวจใหม่', { exact: true }).waitFor(); await page.unroute('**' + path + '?*')
    await history.getByRole('button', { name: 'ลองอ่านหน้าสำเนาเดิมอีกครั้ง', exact: true }).click()
  }
  await history.getByText('จำนวนสำเนาในชุดประวัตินี้: ' + (scenario === 'HistoryPaging' ? 22 : 1), { exact: true }).waitFor()
  if (scenario === 'HistoryPaging') {
    check(await history.locator(':scope > ol > li').count() === 20, 'bounded-first-page')
    await history.getByRole('button', { name: 'ดูสำเนาก่อนหน้า', exact: true }).click()
    await history.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์ สำเนา 2', exact: true }).waitFor()
    check(await history.locator(':scope > ol > li').count() === 2, 'older-page')
  }
  await history.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์ สำเนา 1', exact: true }).click()
  await history.getByText('ยังไม่มีบันทึกความพยายามส่ง', { exact: true }).waitFor()
  await history.getByRole('button', { name: 'ตรวจประวัติการส่ง แคชเชียร์ สำเนา 1', exact: true }).click()
  await history.getByText('ไม่มีรายการในหน้าประวัตินี้', { exact: true }).waitFor()
  check(await history.getByRole('button', { name: 'ยืนยันสร้างงานสำเนาใหม่', exact: true }).count() === 0, 'no-copy-of-copy-control')
  check(await history.getByRole('button', { name: /^ตรวจประวัติสำเนา/ }).count() === 1, 'no-recursive-history')
  check(posts.length === postsBeforeHistory && rows('transfer_notice_reprints').length === (scenario === 'HistoryPaging' ? 22 : 1), 'history-never-queues-copy')
  check(rows('transfer_notice_reprint_audit').length === rows('transfer_notice_reprints').length, 'copy-audits-complete')
  check(fingerprint() === business && JSON.stringify(rows('transfer_notice_events')) === events, 'original-business-unchanged')
  check(JSON.stringify(rows('transfer_notice_attempts')) === attempts, 'reads-never-dispatch-copy')
  check(JSON.stringify(rows('transfer_notice_outbox').find(row => row.print_job_id === original.print_job_id)) === source, 'original-unknown-unchanged')
  check(rows('manual_drawer_events').length === 0 && rows('transfer_notice_leases').length === 0, 'no-hardware-work')
  result.State = 'Passed'; result.Phase = 'completed'; result.OriginalBusinessUnchanged = true; result.HardwareFree = true
}

module.exports = { execute }
