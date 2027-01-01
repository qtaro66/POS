const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { createInterface } = require('node:readline')
const { resolve, join, dirname, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { rm } = require('node:fs/promises')
const { paymentCases, missingPayment, paymentRead } = require('./browser-cancellation-read-recovery.cjs')
const { randomUUID } = require('node:crypto')
const { chromium } = require('playwright')
const closeAcceptance = require('./browser-close-acceptance.cjs')
const changeTable = require('./browser-change-table.cjs')
const tableCommands = require('./browser-table-command-recovery.cjs')

async function run(dist, scenario) {
  const readCase = paymentCases.includes(scenario)
  const recoveryCase = readCase || ['LostResponse', 'Unsent', 'BranchRestart', 'StatusFailure', 'OwnerReplacement'].includes(scenario)
  const unsent = ['Unsent', 'OwnerReplacement', ...missingPayment].includes(scenario)
  const terminalCase = ['SecondTerminal', 'ConcurrentCancel', 'StaleVersion', 'CashWins'].includes(scenario)
  const cashFaultCase = ['CashWrongOwner', 'CashWrongAmounts', 'CashMalformed200', 'CashMalformed409'].includes(scenario)
  const closeCase = ['CloseEmpty', 'CloseLost', 'CloseUnsent', 'CloseRestart'].includes(scenario)
  const extendedCloseCase = closeAcceptance.cases.includes(scenario)
  const moveCase = changeTable.cases.includes(scenario)
  const commandCase = tableCommands.cases.includes(scenario)
  assert.ok(commandCase || scenario === 'Flow' || recoveryCase || terminalCase || cashFaultCase || closeCase || extendedCloseCase || moveCase)
  const result = { Case: scenario, State: 'Failed', Phase: 'startup', Assertions: 0, EdgeVersion: null }
  const id = randomUUID().replaceAll('-', ''), directory = join(tmpdir(), 'pc-pos-browser-' + id)
  const origin = 'https://127.0.0.1:17443', pattern = '**/tables/cancel-payment-request'
  let host, closed, browser, page, timer, posts = [], failed = false
  const check = (actual, expected) => { assert.deepEqual(actual, expected); result.Assertions++ }
  const replayHeaders = async request => Object.fromEntries(Object.entries(await request.allHeaders())
    .filter(([name]) => ['authorization', 'x-pos-employee-session', 'content-type'].includes(name.toLowerCase())))
  const rows = table => {
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(join(directory, 'branch.db'), { readOnly: true })
    try {
      db.exec('PRAGMA busy_timeout = 5000')
      return db.prepare('SELECT * FROM "' + table + '" ORDER BY rowid').all()
    } finally { db.close() }
  }
  async function stop() {
    if (host && host.exitCode === null && host.signalCode === null) host.kill()
    if (closed) await closed
    host = null
  }
  async function start() {
    host = spawn('dotnet', [resolve(__dirname, 'bin/Debug/net10.0/Pos.PcPos.BrowserHost.dll'), resolve(dist), id],
      { env: { ...process.env, POS_BROWSER_HISTORY_FIXTURE: '0', POS_BROWSER_ALTERNATE_BRANCH: '0' }, stdio: ['ignore', 'pipe', 'pipe'] })
    closed = once(host, 'close')
    host.stderr.resume()
    return new Promise((done, reject) => {
      let pin, link, secondLink
      const lines = createInterface({ input: host.stdout })
      const timeout = setTimeout(() => reject(new Error('Fixture startup timed out')), 30000)
      lines.on('line', line => {
        if (line.startsWith('Fixture PIN: ')) pin = line.slice('Fixture PIN: '.length)
        if (line.startsWith('Fixture pairing: ')) link = line.slice('Fixture pairing: '.length)
        if (line.startsWith('Fixture second pairing: ')) secondLink = line.slice('Fixture second pairing: '.length)
        if (pin && link && secondLink) { clearTimeout(timeout); done({ pin, link, secondLink }) }
      })
      host.once('close', () => { clearTimeout(timeout); lines.close(); reject(new Error('Fixture stopped')) })
      host.once('error', reject)
    })
  }
  const button = name => page.getByRole('button', { name, exact: true })
  async function signIn(pin) {
    await page.getByLabel('PIN', { exact: true }).fill(pin)
    await button('เข้าสู่ระบบ').click()
    await button('โต๊ะ').click()
  }
  async function select() { await page.getByRole('button', { name: /^A01 / }).click() }
  async function reviewCancellation(tab) {
    const cancel = tab.getByRole('button', { name: 'ยกเลิกคำขอชำระเงิน', exact: true })
    await cancel.click()
    const review = tab.getByRole('region', { name: 'ตรวจสอบก่อนยกเลิกคำขอชำระเงิน', exact: true })
    await review.waitFor()
    check(await review.getByText(/โต๊ะ A01 · ยกเลิกคำขอชำระเงิน/).count(), 1)
    check(await review.getByText('รายการที่ยังอยู่ในบิล 1 รายการ', { exact: true }).count(), 1)
    check(await review.getByText('ยอดสุทธิ 100.00 บาท', { exact: true }).count(), 1)
    check(await tab.getByLabel('เงินสดที่รับ').count(), 0)
  }
  async function order() {
    await button('เปิดหน้ารายการ').click()
    await page.getByRole('button', { name: /Browser test item/ }).first().click()
    await button('ลงตะกร้า').click()
    const submitted = page.waitForResponse(response => response.url().endsWith('/api/v1/ordering/orders'))
    await button('ส่งออเดอร์ 1 รายการ').click()
    check((await submitted).status(), 200)
    await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor()
    await button('กลับผังโต๊ะ').click()
  }
  try {
    let fixture = await start()
    browser = await chromium.launch({ channel: 'msedge' })
    result.EdgeVersion = browser.version()
    const context = await browser.newContext({ ignoreHTTPSErrors: true })
    page = await context.newPage(); page.setDefaultTimeout(15000)
    timer = setTimeout(() => { failed = true; void browser.close() }, 180000)
    const errors = [], badCache = [], trace = []
    const observe = tab => {
      tab.on('response', response => {
        if (response.url().startsWith(origin + '/api/v1/ordering/') && !response.headers()['cache-control']?.includes('no-store')) badCache.push('missing-no-store')
      })
      tab.on('pageerror', () => errors.push('page-error'))
    }
    observe(page)
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/tables/cancel-payment-request')) { posts.push(request.postData()); trace.push('POST') }
      if (request.method() === 'GET' && request.url().includes('/api/v1/ordering/commands/')) trace.push('GET')
    })
    result.Phase = 'pairing'
    await page.goto(origin)
    await page.getByLabel('ลิงก์จับคู่เครื่อง').fill(fixture.link)
    await button('จับคู่เครื่อง').click()
    await signIn(fixture.pin)
    await page.locator('select[name=operation]').selectOption('open')
    await page.getByLabel('เงินตั้งต้นหรือยอดนับจริง').fill('500')
    await page.getByLabel('ยืนยัน PIN').fill(fixture.pin)
    await button('บันทึกกะทดสอบ').click()
    await page.getByText('เปิดกะทดสอบแล้ว', { exact: true }).waitFor()
    if (commandCase) {
      await tableCommands.run({ scenario, page, origin, button, result, check, rows, order,
        resume: () => signIn(fixture.pin), select })
      check(badCache, []); check(errors, []); check(failed, false)
      result.State = 'Passed'; result.Phase = 'complete'; return
    }
    await button('เปิดโต๊ะ Browser table A01').click()
    if (extendedCloseCase || moveCase) {
      await (moveCase ? changeTable : closeAcceptance).run({ scenario, page, browser, fixture, origin, check, rows, replayHeaders, observe, result,
        restart: async () => { await stop(); return start() } })
      check(badCache, []); check(errors, []); check(failed, false)
      result.State = 'Passed'; result.Phase = 'complete'; return
    }
    if (closeCase) {
      result.Phase = 'close-empty-table'
      await page.getByRole('heading', { name: 'โต๊ะ: A01', exact: true }).waitFor()
      const originalSession = rows('table_sessions')[0].table_session_id
      const closePosts = [], closeTrace = [], closePattern = '**/tables/close'
      page.on('request', request => {
        if (request.method() === 'POST' && request.url().endsWith('/tables/close')) { closePosts.push(request.postData()); closeTrace.push('POST') }
        if (request.method() === 'GET' && closePosts.length && request.url().endsWith('/commands/' + JSON.parse(closePosts[0]).context.requestId)) closeTrace.push('GET')
      })
      await page.getByLabel('เหตุผลปิดโต๊ะ').waitFor()
      check(await button('ปิดโต๊ะว่าง').isDisabled(), true)
      if (scenario !== 'CloseEmpty') await page.route(closePattern, async route => {
        if (scenario !== 'CloseUnsent') check((await route.fetch()).status(), 200)
        await route.abort()
      })
      await page.getByLabel('เหตุผลปิดโต๊ะ').fill('Opened wrong table')
      await button('ปิดโต๊ะว่าง').click()
      check(closePosts.length, 0)
      await button('ยืนยันปิดโต๊ะว่าง').click()
      if (scenario !== 'CloseEmpty') {
        await page.getByText('ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่', { exact: true }).waitFor()
        await page.unroute(closePattern)
        if (scenario === 'CloseRestart') { await stop(); fixture = await start() }
        await page.reload(); await signIn(fixture.pin)
        const requestId = JSON.parse(closePosts[0]).context.requestId
        const checkButton = button('ตรวจผลปิดโต๊ะ ' + requestId)
        await checkButton.waitFor()
        check(closeTrace, ['POST'])
        const checked = page.waitForResponse(value => value.url().endsWith('/commands/' + requestId))
        await checkButton.click()
        check((await checked).status(), scenario === 'CloseUnsent' ? 404 : 200)
        if (scenario === 'CloseUnsent') {
          const retried = page.waitForResponse(value => value.url().endsWith('/tables/close'))
          await button('ยืนยันส่งคำขอปิดโต๊ะเดิมซ้ำ').click()
          check((await retried).status(), 200)
          check(closePosts[1], closePosts[0]); check(closeTrace, ['POST', 'GET', 'GET', 'POST'])
        } else check(closeTrace, ['POST', 'GET'])
      }
      await button('เปิดโต๊ะ Browser table A01').waitFor()
      check(rows('table_sessions')[0].status, 'Closed')
      check(rows('table_sessions')[0].version, 2)
      const audit = rows('table_session_audit').filter(row => row.action === 'CloseTable')
      check(audit.length, 1); check(audit[0].reason, 'Opened wrong table')
      check(audit[0].table_session_id, originalSession); check(audit[0].employee_id, 'TEST-EMPLOYEE')
      check(rows('close_table_requests').length, 1)
      check(rows('cloud_sync_outbox').filter(row => row.action === 'CloseTable').length, 1)
      check(rows('order_lines').length, 0); check(rows('bill_preview_snapshots').length, 0)
      check(rows('cash_sales').length, 0); check(rows('print_jobs').length, 0)
      const reopened = page.waitForResponse(value => value.url().endsWith('/tables/open'))
      await button('เปิดโต๊ะ Browser table A01').click()
      const opened = await reopened; check(opened.status(), 200)
      const nextSession = (await opened.json()).result.tableSessionId
      check(nextSession === originalSession, false)
      const replayed = await context.request.post(origin + '/api/v1/ordering/tables/close', { headers: await replayHeaders(opened.request()), data: closePosts[0] })
      check(replayed.status(), 200)
      const replay = (await replayed.json()).result
      check(replay.tableSessionId, originalSession); check(replay.tableSessionStatus, 'Closed')
      check(rows('table_sessions').find(row => row.table_session_id === nextSession).status, 'Ordering')
      check(rows('table_session_audit').filter(row => row.action === 'CloseTable').length, 1)
      check(rows('print_attempts').length, 0); check(rows('manual_drawer_events').length, 0)
      check(badCache, []); check(errors, []); check(failed, false)
      result.State = 'Passed'; result.Phase = 'complete'; return
    }
    await order()
    await button('ขอชำระเงิน').click()
    await page.getByLabel('เงินสดที่รับ').waitFor()
    const preview = JSON.stringify(rows('bill_preview_snapshots'))
    let retainedPreview = preview
    trace.length = 0
    result.Phase = 'cancel'
    let expectedCancels = 1, expectedPreviews = 2, terminalHandled = false
    if (terminalCase) {
      result.Phase = 'two-terminal'
      const otherContext = await browser.newContext({ ignoreHTTPSErrors: true })
      const other = await otherContext.newPage(); other.setDefaultTimeout(15000); observe(other)
      const otherButton = name => other.getByRole('button', { name, exact: true })
      await other.goto(origin)
      await other.getByLabel('ลิงก์จับคู่เครื่อง').fill(fixture.secondLink)
      await otherButton('จับคู่เครื่อง').click()
      await other.getByLabel('PIN', { exact: true }).fill('000001')
      await otherButton('เข้าสู่ระบบ').click(); await otherButton('โต๊ะ').click()
      await other.getByRole('button', { name: /^A01 / }).click()
      await otherButton('ยกเลิกคำขอชำระเงิน').waitFor()
      async function cancelOn(tab) {
        const b = name => tab.getByRole('button', { name, exact: true })
        await reviewCancellation(tab)
        const response = tab.waitForResponse(value => value.url().endsWith('/tables/cancel-payment-request'))
        await b('ยืนยันยกเลิกคำขอชำระเงิน').click()
        const value = await response
        const body = await value.json(), request = value.request()
        return { status: value.status(), body, request: request.postDataJSON(), replay: async () => {
          const replay = await tab.context().request.post(request.url(), { headers: await replayHeaders(request), data: request.postData() })
          check(replay.status(), value.status()); check(await replay.json(), body)
          check(replay.headers()['cache-control'].includes('no-store'), true)
        } }
      }
      if (scenario === 'ConcurrentCancel') {
        let release
        const barrier = new Promise(done => { release = done }), requests = []
        const hold = async route => { requests.push(route.request().postDataJSON()); if (requests.length === 2) release(); await barrier; await route.continue() }
        await page.route(pattern, hold); await other.route(pattern, hold)
        const responses = await Promise.all([cancelOn(page), cancelOn(other)])
        await page.unroute(pattern); await other.unroute(pattern)
        check(responses.map(value => value.status).sort(), [200, 409])
        check(requests.map(value => value.expectedVersion), [2, 2])
        check(requests[0].context.tableSessionId, requests[1].context.tableSessionId)
        check(requests[0].context.requestId === requests[1].context.requestId, false)
        check(requests[0].context.deviceId === requests[1].context.deviceId, false)
        check(requests[0].context.employeeId === requests[1].context.employeeId, false)
        check(responses.find(value => value.status === 409).body.result.errorCode, 'TableVersionConflict')
        await responses.find(value => value.status === 409).replay()
        terminalHandled = true
      } else if (scenario === 'CashWins') {
        await other.getByLabel('เงินสดที่รับ').fill('150')
        const payment = other.waitForResponse(value => value.url().endsWith('/tables/complete-cash-sale'))
        await otherButton('ปิดบิลเงินสด (ทดสอบ)').click()
        const paid = await payment; check(paid.status(), 200)
        const sale = await paid.json(); check(sale.appliedAmount, 100); check(sale.changeAmount, 50)
        const rejected = await cancelOn(page)
        check(rejected.status, 409); check(rejected.body.result.errorCode, 'TableVersionConflict')
        check(rejected.request.expectedVersion, 2)
        await rejected.replay()
        const cashReplay = await otherContext.request.post(paid.request().url(), { headers: await replayHeaders(paid.request()), data: paid.request().postData() })
        check(cashReplay.status(), 200); check(await cashReplay.json(), sale)
        check(cashReplay.headers()['cache-control'].includes('no-store'), true)
        await page.getByRole('heading', { name: 'โต๊ะ: A01', exact: true }).waitFor({ state: 'hidden' })
        check(await button('ยกเลิกคำขอชำระเงิน').count(), 0); check(await page.getByLabel('เงินสดที่รับ').count(), 0)
        check(rows('table_sessions')[0].status, 'Completed'); check(rows('table_sessions')[0].version, 4)
        check(rows('cancel_payment_requests').length, 1)
        check(rows('table_session_audit').filter(row => row.action === 'CancelPaymentRequest').length, 0)
        check(rows('cloud_sync_outbox').filter(row => row.action === 'CancelPaymentRequest').length, 0)
        const receipts = rows('command_receipts').filter(row => row.request_id === rejected.request.context.requestId)
        check(receipts.length, 1); check(receipts[0].outcome, 'Rejected')
        check(JSON.stringify(rows('bill_preview_snapshots')), preview)
        check(rows('cash_sales').length, 1); check(rows('simulated_cash_receipt_jobs').length, 1)
        check(JSON.parse(rows('cash_sales')[0].result_json).EmployeeId, 'TEST-EMPLOYEE-B')
        check(rows('print_attempts').length, 0); check(rows('manual_drawer_events').length, 0)
        check(posts.length, 1); check(badCache, []); check(errors, []); check(failed, false)
        result.State = 'Passed'; result.Phase = 'complete'; return
      } else {
        const accepted = await cancelOn(other)
        check(accepted.status, 200); check(accepted.request.expectedVersion, 2)
        await otherButton('ขอชำระเงิน').waitFor()
        if (scenario === 'StaleVersion') {
          const requested = other.waitForResponse(value => value.url().endsWith('/tables/request-payment'))
          await otherButton('ขอชำระเงิน').click()
          check((await requested).status(), 200)
          await other.getByLabel('เงินสดที่รับ').waitFor()
          expectedCancels = 2; expectedPreviews = 3
          retainedPreview = JSON.stringify(rows('bill_preview_snapshots'))
        }
        const stale = await cancelOn(page)
        check(stale.status, 409); check(stale.body.result.errorCode, 'TableVersionConflict')
        check(stale.request.expectedVersion, 2)
        await stale.replay()
        if (scenario === 'StaleVersion') {
          await button('ยกเลิกคำขอชำระเงิน').waitFor()
          const fresh = await cancelOn(page)
          check(fresh.status, 200); check(fresh.request.expectedVersion, 4)
          check(fresh.request.context.requestId === stale.request.context.requestId, false)
        }
        terminalHandled = true
      }
    }
    if (recoveryCase) await page.route(pattern, async route => {
      if (!unsent) check((await route.fetch()).status(), 200)
      await route.abort()
    })
    if (!terminalHandled) {
      await reviewCancellation(page)
      if (scenario === 'Flow') {
        await button('กลับ').click()
        await page.getByLabel('เงินสดที่รับ').waitFor()
        check(rows('cancel_payment_requests').length, 0)
        check(JSON.stringify(rows('bill_preview_snapshots')), preview)
        await reviewCancellation(page)
      }
      check(posts.length, 0)
      await button('ยืนยันยกเลิกคำขอชำระเงิน').click()
    }
    if (recoveryCase) {
      await page.getByText('ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่', { exact: true }).waitFor()
      await page.unroute(pattern)
      check(posts.length, 1)
      const original = posts[0]
      const local = () => page.evaluate(() => new Promise((done, reject) => {
        const open = indexedDB.open('pos-pc-ordering-journal', 2)
        open.onerror = () => reject(new Error('journal unavailable'))
        open.onsuccess = () => {
          const db = open.result, request = db.transaction('commands', 'readonly').objectStore('commands').getAll()
          request.onsuccess = () => { db.close(); done(request.result) }
          request.onerror = () => { db.close(); reject(new Error('journal unavailable')) }
        }
      }))
      const saved = (await local()).filter(entry => entry.command.action === 'CancelPaymentRequest')
      check(saved.length, 1); check(saved[0].command.body, original)
      check(/deviceCredential|employeeSessionToken/.test(JSON.stringify(saved)), false)
      result.Phase = 'reload-recovery'
      if (scenario === 'BranchRestart') { await stop(); fixture = await start() }
      await page.reload()
      await signIn(scenario === 'OwnerReplacement' ? '000001' : fixture.pin)
      if (!readCase) await select()
      if (scenario === 'OwnerReplacement') {
        await page.getByText('มีคำขอค้างของพนักงานเดิม กรุณาให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผล', { exact: true }).waitFor()
        check(await button('ตรวจผลคำขอยกเลิกเดิม').count(), 0)
        check(posts.length, 1)
        await page.reload(); await signIn(fixture.pin); await select()
      }
      check(trace, ['POST'])
      let extraGets = 0
      if (readCase) {
        // Delivery retries run independently in this fixture. Compare every immutable outbox event field.
        const fingerprint = () => JSON.stringify({
          business: [
            'table_sessions', 'order_batches', 'order_lines', 'cancel_payment_requests', 'bill_preview_snapshots',
            'command_receipts', 'cash_sales', 'simulated_cash_receipt_jobs', 'table_session_audit',
            'print_jobs', 'print_attempts', 'manual_drawer_events',
          ].map(rows),
          events: rows('cloud_sync_outbox').map(row => [
            row.outbox_id, row.branch_id, row.request_id, row.table_session_id,
            row.action, row.table_version, row.created_at, row.branch_sequence,
          ]),
        })
        extraGets = await paymentRead({
          page, origin, button, result, fingerprint, local, posts, trace, original, select,
          resume: async () => { await signIn(fixture.pin); await select() },
          check: (passed, phase) => { if (!passed) result.Phase = phase; check(passed, true) },
        })
      }
      await button('ตรวจผลคำขอยกเลิกเดิม').waitFor()
      check(posts.length, 1)
      check(trace, ['POST', ...Array(extraGets).fill('GET')])
      check(await page.getByLabel('เงินสดที่รับ').count(), 0)
      if (scenario === 'StatusFailure') {
        await page.route('**/commands/*', route => route.abort())
        await button('ตรวจผลคำขอยกเลิกเดิม').click()
        await page.getByText('ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่', { exact: true }).waitFor()
        check(await button('ยืนยันส่งคำขอเดิมซ้ำ').count(), 0)
        check(posts.length, 1)
        await page.unroute('**/commands/*')
      }
      const checked = page.waitForResponse(response => response.url().includes('/api/v1/ordering/commands/'))
      await button('ตรวจผลคำขอยกเลิกเดิม').click()
      check((await checked).status(), unsent ? 404 : 200)
      if (unsent) {
        const retried = page.waitForResponse(response => response.url().endsWith('/tables/cancel-payment-request'))
        await button('ยืนยันส่งคำขอเดิมซ้ำ').click()
        check((await retried).status(), 200)
        check(posts, [original, original])
      } else check(posts.length, 1)
      const resolution = unsent ? ['GET', 'GET', 'POST'] : scenario === 'StatusFailure' ? ['GET', 'GET'] : ['GET']
      check(trace, ['POST', ...Array(extraGets).fill('GET'), ...resolution])
    }
    await button('ขอชำระเงิน').waitFor()
    check(rows('table_sessions')[0].status, 'Ordering')
    check(rows('cancel_payment_requests').length, terminalCase ? expectedCancels + 1 : 1)
    check(rows('table_session_audit').filter(row => row.action === 'CancelPaymentRequest').length, expectedCancels)
    check(rows('cloud_sync_outbox').filter(row => row.action === 'CancelPaymentRequest').length, expectedCancels)
    check(JSON.stringify(rows('bill_preview_snapshots').slice(0, expectedPreviews - 1)), retainedPreview)
    check(rows('cash_sales').length, 0)
    check(rows('simulated_cash_receipt_jobs').length, 0)
    result.Phase = 'order-again-and-settle'
    await order()
    await button('ขอชำระเงิน').click()
    await page.getByLabel('เงินสดที่รับ').fill('250')
    const cashPosts = []
    page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/tables/complete-cash-sale')) cashPosts.push(request.postData()) })
    if (cashFaultCase) await page.route('**/tables/complete-cash-sale', async route => {
      const original = await route.fetch(); check(original.status(), 200)
      const captured = await original.json()
      const changed = scenario === 'CashWrongOwner' ? { ...captured, employeeId: 'OTHER' }
        : scenario === 'CashWrongAmounts' ? { ...captured, appliedAmount: 175 }
          : scenario === 'CashMalformed200' ? { receiptNumber: captured.receiptNumber }
            : { schemaVersion: 1, errorCode: 'Unexpected' }
      await route.fulfill({ response: original, status: scenario === 'CashMalformed409' ? 409 : 200, json: changed })
    })
    const paid = page.waitForResponse(response => response.url().endsWith('/tables/complete-cash-sale'))
    if (scenario === 'Flow') {
      let release
      const barrier = new Promise(done => { release = done })
      await page.route('**/tables/complete-cash-sale', async route => { await barrier; await route.continue() })
      const started = page.waitForRequest(request => request.url().endsWith('/tables/complete-cash-sale'))
      try {
        await button('ปิดบิลเงินสด (ทดสอบ)').click()
        await started
        check(await button('ปิดบิลเงินสด (ทดสอบ)').isDisabled(), true)
        check(await button('ยกเลิกคำขอชำระเงิน').count(), 0)
      } finally { release() }
    } else await button('ปิดบิลเงินสด (ทดสอบ)').click()
    let response = await paid
    if (cashFaultCase) {
      result.Phase = 'cash-response-recovery'
      check(response.status(), scenario === 'CashMalformed409' ? 409 : 200)
      await page.getByText('ยังยืนยันผลไม่ได้ ตรวจสอบสถานะก่อนทำรายการใหม่', { exact: true }).waitFor()
      check(await page.getByText(/ใบเสร็จทดสอบ/).count(), 0)
      check(await button('ยกเลิกคำขอชำระเงิน').count(), 0)
      const saved = await page.evaluate(() => Object.entries(sessionStorage).find(([key]) => key.startsWith('pos-pending-cash:'))?.[1])
      check(typeof saved, 'string')
      const originalArgs = JSON.parse(saved), originalBody = JSON.parse(cashPosts[0])
      check(originalArgs.slice(1, 5), [originalBody.context.tableSessionId, originalBody.expectedVersion, originalBody.context.requestId, originalBody.context.clientCreatedAt])
      check(originalArgs[5], 250)
      const review = page.getByRole('region', { name: 'ตรวจสอบคำขอรับเงินสดเดิม', exact: true })
      const checkSavedTender = async () => {
        check(await review.getByText('เงินสดตามคำขอเดิม 250.00 บาท', { exact: true }).count(), 1)
        check(await review.getByText('คำขอ ' + originalArgs[3], { exact: true }).count(), 1)
        check(await page.getByLabel('เงินสดที่รับ').count(), 0)
      }
      await checkSavedTender()
      await page.unroute('**/tables/complete-cash-sale')
      await page.reload(); await signIn(fixture.pin)
      await button('กู้ผลรับเงินจากคำขอเดิม').waitFor()
      await checkSavedTender()
      check(cashPosts.length, 1)
      const recovered = page.waitForResponse(value => value.url().endsWith('/tables/complete-cash-sale'))
      await button('กู้ผลรับเงินจากคำขอเดิม').click()
      response = await recovered
      check(cashPosts.length, 2); check(cashPosts[1], cashPosts[0])
    }
    check(response.status(), 200)
    const sale = await response.json()
    result.Phase = 'cash-completion'
    const overlay = page.getByRole('status', { name: 'เงินทอนจากการรับเงินสด' })
    await overlay.getByText('50.00 บาท', { exact: true }).waitFor()
    check(await overlay.getByText('ใบเสร็จ ' + sale.receiptNumber, { exact: true }).count(), 1)
    // Response headers can arrive before the validated receipt retires the saved command.
    if (cashFaultCase) check(await page.evaluate(() => Object.keys(sessionStorage).some(key => key.startsWith('pos-pending-cash:'))), false)
    check(await overlay.getByText(cashFaultCase ? /กู้ผลรับเงินสด/ : /โต๊ะ A01/).count(), 1)
    check(await overlay.getByRole('button').count(), 0)
    check(await overlay.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
    check(await button('ยกเลิกคำขอชำระเงิน').count(), 0)
    check(await button('จำลองพิมพ์สำเร็จ').count(), 1)
    await button('เปิดโต๊ะ Browser table A01').waitFor()
    if (scenario === 'Flow') {
      await overlay.waitFor({ state: 'detached' })
      await button('จำลองพิมพ์ล้มเหลว').click()
      await page.getByText('พิมพ์ใบเสร็จไม่สำเร็จ', { exact: true }).waitFor()
      await button('สถานะระบบ').click()
      const issues = page.getByRole('region', { name: 'ใบเสร็จที่ต้องตรวจสอบ' })
      check((await issues.innerText()).includes(sale.receiptNumber), true)
      await button('โต๊ะ').click()
      await page.getByText('พิมพ์ใบเสร็จไม่สำเร็จ', { exact: true }).waitFor()
      check(cashPosts.length, 1)
    }
    if (scenario === 'CashMalformed200' || scenario === 'CashMalformed409') {
      result.Phase = 'receipt-outcome-recovery'
      const failPrint = scenario === 'CashMalformed409'
      const requestId = JSON.parse(cashPosts[0]).context.requestId
      const evidencePath = '/transaction-history/cash-sales/' + encodeURIComponent(requestId) + '/receipt-evidence'
      const commands = [], reads = []
      page.on('request', request => {
        if (request.method() === 'POST' && request.url().startsWith(origin + '/api/v1/ordering/')) commands.push(new URL(request.url()).pathname)
        if (request.url().endsWith('/receipt-evidence')) reads.push([request.method(), new URL(request.url()).pathname])
      })
      // Lose the reply only after Branch has persisted the simulation.
      await page.route('**/receipts/*/simulate', async route => {
        const original = await route.fetch()
        check(original.status(), 200)
        await route.abort()
      })
      await button(failPrint ? 'จำลองพิมพ์ล้มเหลว' : 'จำลองพิมพ์สำเร็จ').click()
      const review = button('ตรวจผลจำลองใบเสร็จ ' + sale.receiptNumber)
      await review.waitFor()
      const before = rows('test_receipt_simulation_results')
      check(before.length, 1)
      check(before[0].receipt_number, sale.receiptNumber)
      check(before[0].status, failPrint ? 'Failed' : 'Simulated')
      check(reads.length, 0)
      if (failPrint) await button('สถานะระบบ').click()
      const evidence = '**/cash-sales/*/receipt-evidence'
      await page.route(evidence, async route => {
        const original = await route.fetch()
        await route.fulfill({ response: original, json: { ...await original.json(), receiptNumber: 'WRONG' } })
      }, { times: 1 })
      await review.click()
      await page.getByText('ยังอ่านผลจำลองที่ตรงกับใบเสร็จนี้ไม่ได้', { exact: true }).waitFor()
      check(await review.isEnabled(), true)
      await review.click()
      const confirmed = page.getByText('สาขาบันทึกผลจำลองสำเร็จ · ใบเสร็จ ' + sale.receiptNumber, { exact: true })
      if (failPrint) {
        await page.getByText('พิมพ์ใบเสร็จไม่สำเร็จ', { exact: true }).waitFor()
        await button('โต๊ะ').click()
        await page.getByText('จำลองพิมพ์ล้มเหลว · บิลปิดแล้ว', { exact: true }).waitFor()
      } else {
        await confirmed.waitFor()
        check(await page.locator('.cash-completed pre').textContent(), before[0].content)
        await button('สถานะระบบ').click()
        await confirmed.waitFor()
        await button('โต๊ะ').click()
      }
      check(await review.count(), 0)
      check(await button('จำลองพิมพ์สำเร็จ').count(), 0)
      check(await button('จำลองพิมพ์ล้มเหลว').count(), 0)
      const read = ['GET', '/api/v1/ordering' + evidencePath]
      check(reads, [read, read])
      check(commands, ['/api/v1/ordering/test-cash-cycle/receipts/' + encodeURIComponent(sale.receiptNumber) + '/simulate'])
      check(rows('test_receipt_simulation_results'), before)
      check(cashPosts.length, 2)
    }
    if (['Flow', 'CashMalformed200', 'CashMalformed409'].includes(scenario)) {
      result.Phase = 'receipt-history-link'
      if (scenario === 'CashMalformed409') await button('สถานะระบบ').click()
      const listPath = '/api/v1/ordering/transaction-history/cash-sales'
      const detailPath = listPath + '/' + encodeURIComponent(JSON.parse(cashPosts[0]).context.requestId)
      const lists = [], details = [], writes = []
      const simulations = rows('test_receipt_simulation_results')
      page.on('request', request => {
        const url = new URL(request.url())
        if (url.origin !== origin || !url.pathname.startsWith('/api/v1/ordering/')) return
        if (request.method() !== 'GET') writes.push(url.pathname)
        if (url.pathname === listPath) lists.push(url.searchParams)
        if (url.pathname === detailPath) details.push(request.method())
      })
      await button('ดูประวัติใบเสร็จ ' + sale.receiptNumber).click()
      const detail = page.getByRole('region', { name: 'รายละเอียดธุรกรรมเงินสด', exact: true })
      await detail.getByRole('heading', { name: sale.receiptNumber, exact: true }).waitFor()
      check(lists.length, 1)
      for (const key of ['businessDate', 'tableSessionId', 'receiptNumber']) check(lists[0].getAll(key), [sale[key]])
      check(details, ['GET'])
      await button('กลับไปรายการเงินสด').click()
      check(await detail.count(), 0)
      check(await page.evaluate(() => document.activeElement?.querySelector('strong')?.textContent), sale.receiptNumber)
      check(writes, [])
      check(rows('test_receipt_simulation_results'), simulations)
    }
    check(sale.appliedAmount, 200); check(sale.changeAmount, 50)
    check(rows('bill_preview_snapshots').length, expectedPreviews)
    check(rows('cash_sales').length, 1)
    check(rows('table_sessions')[0].status, 'Completed')
    check(rows('simulated_cash_receipt_jobs').length, 1)
    check(rows('print_attempts').length, 0); check(rows('manual_drawer_events').length, 0)
    check(badCache, []); check(errors, []); check(failed, false)
    result.State = 'Passed'; result.Phase = 'complete'
  } catch (error) {
    const category = error.message?.includes('database is locked') ? 'database-busy'
      : error.code === 'ERR_ASSERTION' ? 'assertion' : error.name === 'TimeoutError' ? 'timeout' : 'runner-error'
    result.Phase += '-' + category
    process.exitCode = 1
  }
  finally {
    clearTimeout(timer)
    try { await browser?.close(); await stop() }
    catch { result.State = 'Failed'; result.Phase = 'cleanup'; process.exitCode = 1 }
    try {
      assert.equal(dirname(resolve(directory)), resolve(tmpdir()))
      assert.match(basename(directory), /^pc-pos-browser-[0-9a-f]{32}$/)
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
    } catch { result.State = 'Failed'; result.Phase = 'cleanup'; process.exitCode = 1 }
    console.log('CANCEL_PAYMENT_RESULT_JSON: ' + JSON.stringify(result))
  }
}
run(process.argv[2], process.argv[3]).catch(() => { console.error('Cancellation runner failed'); process.exitCode = 1 })
