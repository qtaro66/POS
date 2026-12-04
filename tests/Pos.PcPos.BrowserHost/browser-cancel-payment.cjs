const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { createInterface } = require('node:readline')
const { resolve, join, dirname, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { rm } = require('node:fs/promises')
const { randomUUID } = require('node:crypto')
const { chromium } = require('playwright')

async function run(dist, scenario) {
  assert.ok(['Flow', 'LostResponse', 'Unsent', 'BranchRestart', 'StatusFailure', 'OwnerReplacement'].includes(scenario))
  const result = { Case: scenario, State: 'Failed', Phase: 'startup', Assertions: 0, EdgeVersion: null }
  const id = randomUUID().replaceAll('-', ''), directory = join(tmpdir(), 'pc-pos-browser-' + id)
  const origin = 'https://127.0.0.1:17443', pattern = '**/tables/cancel-payment-request'
  let host, closed, browser, page, timer, posts = [], failed = false
  const check = (actual, expected) => { assert.deepEqual(actual, expected); result.Assertions++ }
  const rows = table => {
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(join(directory, 'branch.db'), { readOnly: true })
    try { return db.prepare('SELECT * FROM "' + table + '" ORDER BY rowid').all() } finally { db.close() }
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
      let pin, link
      const lines = createInterface({ input: host.stdout })
      const timeout = setTimeout(() => reject(new Error('Fixture startup timed out')), 30000)
      lines.on('line', line => {
        if (line.startsWith('Fixture PIN: ')) pin = line.slice('Fixture PIN: '.length)
        if (line.startsWith('Fixture pairing: ')) link = line.slice('Fixture pairing: '.length)
        if (pin && link) { clearTimeout(timeout); done({ pin, link }) }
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
    page.on('response', response => {
      if (response.url().startsWith(origin + '/api/v1/ordering/') && !response.headers()['cache-control']?.includes('no-store')) badCache.push('missing-no-store')
    })
    page.on('pageerror', () => errors.push('page-error'))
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
    await button('เปิดโต๊ะ Browser table A01').click()
    await order()
    await button('ขอชำระเงิน').click()
    await page.getByLabel('เงินสดที่รับ').waitFor()
    const preview = JSON.stringify(rows('bill_preview_snapshots'))
    trace.length = 0
    result.Phase = 'cancel'
    if (scenario !== 'Flow') await page.route(pattern, async route => {
      if (['LostResponse', 'BranchRestart', 'StatusFailure'].includes(scenario)) check((await route.fetch()).status(), 200)
      await route.abort()
    })
    await button('ยกเลิกคำขอชำระเงิน').click()
    check(posts.length, 0)
    check(await page.getByLabel('เงินสดที่รับ').count(), 0)
    await button('ยืนยันยกเลิกคำขอชำระเงิน').click()
    if (scenario !== 'Flow') {
      await page.getByText('ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่', { exact: true }).waitFor()
      await page.unroute(pattern)
      check(posts.length, 1)
      const original = posts[0]
      const journal = await page.evaluate(() => new Promise((done, reject) => {
        const open = indexedDB.open('pos-pc-ordering-journal', 2)
        open.onerror = () => reject(new Error('journal unavailable'))
        open.onsuccess = () => {
          const db = open.result, request = db.transaction('commands', 'readonly').objectStore('commands').getAll()
          request.onsuccess = () => { db.close(); done(request.result) }
          request.onerror = () => { db.close(); reject(new Error('journal unavailable')) }
        }
      }))
      const saved = journal.filter(entry => entry.command.action === 'CancelPaymentRequest')
      check(saved.length, 1); check(saved[0].command.body, original)
      check(/deviceCredential|employeeSessionToken/.test(JSON.stringify(saved)), false)
      result.Phase = 'reload-recovery'
      if (scenario === 'BranchRestart') { await stop(); fixture = await start() }
      await page.reload()
      await signIn(scenario === 'OwnerReplacement' ? '000001' : fixture.pin)
      await select()
      if (scenario === 'OwnerReplacement') {
        await page.getByText('มีคำขอค้างของพนักงานเดิม กรุณาให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผล', { exact: true }).waitFor()
        check(await button('ตรวจผลคำขอยกเลิกเดิม').count(), 0)
        check(posts.length, 1)
        await page.reload(); await signIn(fixture.pin); await select()
      }
      await button('ตรวจผลคำขอยกเลิกเดิม').waitFor()
      check(posts.length, 1)
      check(trace, ['POST'])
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
      check((await checked).status(), ['Unsent', 'OwnerReplacement'].includes(scenario) ? 404 : 200)
      if (['Unsent', 'OwnerReplacement'].includes(scenario)) {
        const retried = page.waitForResponse(response => response.url().endsWith('/tables/cancel-payment-request'))
        await button('ยืนยันส่งคำขอเดิมซ้ำ').click()
        check((await retried).status(), 200)
        check(posts, [original, original])
      } else check(posts.length, 1)
      check(trace, ['Unsent', 'OwnerReplacement'].includes(scenario) ? ['POST', 'GET', 'GET', 'POST']
        : scenario === 'StatusFailure' ? ['POST', 'GET', 'GET'] : ['POST', 'GET'])
    }
    await button('ขอชำระเงิน').waitFor()
    check(rows('table_sessions')[0].status, 'Ordering')
    check(rows('cancel_payment_requests').length, 1)
    check(rows('table_session_audit').filter(row => row.action === 'CancelPaymentRequest').length, 1)
    check(rows('cloud_sync_outbox').filter(row => row.action === 'CancelPaymentRequest').length, 1)
    check(JSON.stringify(rows('bill_preview_snapshots')), preview)
    check(rows('cash_sales').length, 0)
    check(rows('simulated_cash_receipt_jobs').length, 0)
    result.Phase = 'order-again-and-settle'
    await order()
    await button('ขอชำระเงิน').click()
    await page.getByLabel('เงินสดที่รับ').fill('250')
    const paid = page.waitForResponse(response => response.url().endsWith('/tables/complete-cash-sale'))
    await button('ปิดบิลเงินสด (ทดสอบ)').click()
    const response = await paid
    check(response.status(), 200)
    const sale = await response.json()
    check(sale.appliedAmount, 200); check(sale.changeAmount, 50)
    check(rows('bill_preview_snapshots').length, 2)
    check(rows('cash_sales').length, 1)
    check(rows('table_sessions')[0].status, 'Completed')
    check(rows('simulated_cash_receipt_jobs').length, 1)
    check(rows('print_attempts').length, 0); check(rows('manual_drawer_events').length, 0)
    check(badCache, []); check(errors, []); check(failed, false)
    result.State = 'Passed'; result.Phase = 'complete'
  } catch { process.exitCode = 1 }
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
