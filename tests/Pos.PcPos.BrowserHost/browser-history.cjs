const { findBillItems } = require('./browser-history-item-finder.cjs')
const { traceBillLine } = require('./browser-bill-line-trace.cjs')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createInterface } = require('node:readline')
const { resolve, join, sep, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { existsSync } = require('node:fs')
const { rm, realpath, lstat } = require('node:fs/promises')
const { once } = require('node:events')

const cases = ['Flow', 'Filters', 'PrintPaging', 'Reload', 'BranchRestart', 'SourceFailure', 'StaleRead']
const origin = 'https://127.0.0.1:17443'
const businessTables = ['cash_sales', 'cash_sale_open_shifts', 'simulated_cash_receipt_jobs', 'test_receipt_simulation_results',
  'table_sessions', 'table_session_audit', 'command_receipts', 'order_batches', 'order_lines', 'order_line_options',
  'table_session_billing_policy', 'bill_preview_snapshots', 'production_order_snapshots', 'print_jobs', 'print_attempts', 'rendered_print_payloads',
  'cancellation_requests', 'cancellation_request_lines', 'cancellation_request_reasons', 'cancellation_confirmations',
  'cancellation_production_checks', 'cancellation_inspection_snapshots', 'printer_profiles', 'printer_profile_audit',
  'store_lifecycle_commands', 'store_lifecycle_sessions', 'store_lifecycle_cash_snapshots', 'cloud_sync_outbox', 'manual_drawer_events', 'manual_drawer_requests', 'manual_drawer_audit', 'manual_drawer_sync_outbox',
  'closing_report_outbox', 'closing_report_lifecycle_snapshots', 'closing_report_context_outbox',
  'kitchen_reprint_snapshots', 'kitchen_reprint_requests', 'kitchen_reprint_audit']
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
async function bounded(promise, phase, milliseconds = 30000) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(phase)), milliseconds) })]) }
  finally { clearTimeout(timer) }
}

async function run(dist, caseName) {
  const result = { Case: caseName, State: 'Failed', EdgeVersion: null, CashHistoryInvariantsPreserved: false, HardwareFree: false, Phase: 'arguments', Assertions: 0 }
  const fixtureId = randomUUID().replaceAll('-', '')
  const directory = join(tmpdir(), 'pc-pos-browser-' + fixtureId)
  const databasePath = join(directory, 'branch.db')
  let host, browser, context, page, before, watchdog
  let expectedSessionEnd = false, sessionEnds = 0, cashListReads = 0, originalReads = 0
  const holds = []
  const businessWrites = [], badCache = [], external = [], pageErrors = []
  const failedCheck = code => { result.Phase = ('check-' + code.replace(/[^A-Za-z0-9._-]+/g, '-')).slice(0, 64) }
  const check = (condition, code) => { try { assert.ok(condition, code) } catch (error) { failedCheck(code); throw error } result.Assertions++ }
  const equal = (actual, expected, code) => { try { assert.equal(actual, expected, code) } catch (error) { failedCheck(code); throw error } result.Assertions++ }
  const stage = phase => { result.Phase = phase }
  const readDatabase = action => {
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(databasePath, { readOnly: true })
    try { return action(db) } finally { db.close() }
  }
  const fingerprint = () => readDatabase(db => {
    const existing = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name))
    check(businessTables.every(name => existing.has(name)), 'all expected business fingerprint sources exist')
    const tables = [...new Set([...businessTables.filter(name => existing.has(name)),
      ...[...existing].filter(name => /^(master_data_|table_registry|branch_table|branch_catalog)/.test(name))])].sort()
    const rows = tables.map(name => [name, db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()])
    const schema = db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all()
    return createHash('sha256').update(JSON.stringify({ schema, rows }, (_, value) => typeof value === 'bigint' ? value.toString() : value)).digest('hex')
  })
  function manifest() {
    return readDatabase(db => {
      const get = request => {
        const row = db.prepare('SELECT result_json,bill_snapshot_json FROM cash_sales WHERE request_id=?').get(request)
        check(!!row, 'history capture exists')
        const sale = JSON.parse(row.result_json), bill = JSON.parse(row.bill_snapshot_json)
        const production = db.prepare('SELECT * FROM production_order_snapshots WHERE table_session_id=? ORDER BY rowid LIMIT 1').get(sale.TableSessionId)
        check(!!production, 'original production exists')
        return { sale, bill, production, payload: JSON.parse(production.content_json) }
      }
      return { one: get('HISTORY-CASH-ONE'), two: get('HISTORY-CASH-TWO') }
    })
  }
  function startHost() {
    const child = spawn('dotnet', [resolve(__dirname, 'bin/Debug/net10.0/Pos.PcPos.BrowserHost.dll'), resolve(dist), fixtureId],
      { env: { ...process.env, POS_BROWSER_HISTORY_FIXTURE: '1', POS_BROWSER_ALTERNATE_BRANCH: '0' }, stdio: ['ignore', 'pipe', 'pipe'] })
    const closed = once(child, 'close').catch(() => [])
    // Consume host output without publishing its ephemeral pairing links or PIN.
    const readiness = deferred(), links = []; let pin
    const lines = createInterface({ input: child.stdout })
    lines.on('line', line => {
      if (line.startsWith('Fixture PIN: ')) pin = line.slice('Fixture PIN: '.length)
      if (/^Fixture (second )?pairing: /.test(line)) links.push(line.slice(line.indexOf(': ') + 2))
      if (pin && links.length === 2) readiness.resolve({ pin, links })
    })
    child.stderr.resume()
    child.on('close', () => { lines.close(); readiness.resolve(null) })
    child.on('error', () => readiness.resolve(null))
    host = { child, closed }
    return bounded(readiness.promise, 'fixture readiness').then(value => { check(!!value, 'fixture ready'); return value })
  }
  async function stopHost() {
    if (!host) return
    const current = host; host = null
    if (current.child.exitCode === null && current.child.signalCode === null) current.child.kill()
    await bounded(current.closed, 'fixture shutdown')
  }
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const history = () => page.getByRole('region', { name: 'ประวัติรายการชำระเงินสด', exact: true })
  const list = () => history().getByRole('region', { name: 'รายการธุรกรรมเงินสด', exact: true })
  const detail = () => history().getByRole('region', { name: 'รายละเอียดธุรกรรมเงินสด', exact: true })
  const production = () => detail().getByRole('region', { name: 'งานผลิตที่บันทึกตอนส่ง', exact: true })
  const original = () => production().getByRole('region', { name: 'รายละเอียดงานผลิตเดิม', exact: true })
  const print = () => original().getByRole('region', { name: 'หลักฐานงานพิมพ์จากข้อมูลตอนส่ง', exact: true })
  const attempts = () => print().getByRole('region', { name: 'ครั้งที่พยายามส่งงานพิมพ์', exact: true })
  const receipt = () => detail().getByRole('region', { name: 'หลักฐานผลจำลองใบเสร็จ', exact: true })
  async function hasText(root, text) { await root.getByText(text, { exact: false }).first().waitFor(); check((await root.innerText()).includes(text), 'expected visible history text') }
  const preview = () => receipt().getByRole('region', { name: 'ตัวอย่างใบเสร็จเงินสด', exact: true })
  async function checkPreview(value) {
    await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองไม่สำเร็จ')
    equal(await preview().count(), 0, 'preview starts closed')
    const response = page.waitForResponse(r => r.url().endsWith('/cash-sales/HISTORY-CASH-TWO/receipt-preview'))
    await button(receipt(), 'ดูตัวอย่างใบเสร็จ').click()
    const result = await response
    equal(result.request().method(), 'GET', 'preview only reads')
    equal(result.status(), 200, 'preview available')
    const body = await result.json()
    equal(body.source, 'CapturedBill', 'failed simulation uses captured bill')
    equal(body.receiptNumber, value.sale.ReceiptNumber, 'bound receipt')
    await hasText(preview(), 'จากข้อมูลบิลที่บันทึกตอนขาย')
    equal(await preview().locator('pre').textContent(), body.text, 'verbatim preview')
    check(body.text.includes(value.bill.items[0].displayName), 'captured item in preview')
    check(body.text.includes('ยอดสุทธิ ' + value.sale.AppliedAmount.toFixed(2)), 'original total')
    await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองไม่สำเร็จ')
    await button(receipt(), 'ปิดตัวอย่างใบเสร็จ').click()
    equal(await preview().count(), 0, 'preview closes')
    await noCommands()
  }
  async function signIn(pin, pairing) {
    if (pairing) {
      await page.goto(origin)
      await page.getByLabel('ลิงก์จับคู่เครื่อง').fill(pairing)
      await button(page, 'จับคู่เครื่อง').click()
    }
    await page.getByLabel('PIN', { exact: true }).fill(pin)
    await button(page, 'เข้าสู่ระบบ').click()
    await button(page, 'ประวัติธุรกรรม').waitFor()
  }
  async function openHistory(data) {
    const response = page.waitForResponse(value => new URL(value.url()).pathname === '/api/v1/ordering/transaction-history/cash-sales')
    await button(page, 'ประวัติธุรกรรม').click()
    const body = await (await response).json()
    check(/^\d{4}-\d{2}-\d{2}$/.test(body.businessDate), 'default branch business date')
    // A fixture started across midnight can belong to the preceding business day.
    if (body.businessDate !== data.one.sale.BusinessDate) {
      await history().getByLabel('วันธุรกิจ', { exact: true }).fill(data.one.sale.BusinessDate)
      await button(history(), 'ค้นหาธุรกรรม').click()
    }
    await list().locator(':scope > ol > li').nth(1).waitFor()
    equal(await list().locator(':scope > ol > li').count(), 2, 'two isolated history captures')
    await hasText(history().getByTestId('cash-history-applied-search'), data.one.sale.BusinessDate)
    await hasText(history().getByTestId('cash-history-applied-search'), 'สาขายืนยันเงื่อนไขการค้นหานี้แล้ว')
    check(!(await history().innerText()).includes('ยังไม่ได้ใช้ตัวกรองที่แก้ไข'), 'initial applied search has no edited criteria')
    await hasText(history(), 'อ่านอย่างเดียว')
  }
  async function select(value) {
    await list().getByRole('button', { name: new RegExp(escaped(value.sale.ReceiptNumber)) }).click()
    await detail().getByRole('heading', { name: value.sale.ReceiptNumber, exact: true }).waitFor()
    await detail().getByRole('region', { name: 'รายการสินค้าจากใบคิดเงินเดิม', exact: true }).waitFor()
  }
  async function openProduction(value, cancellation = false) {
    let origin
    if (cancellation) {
      const events = detail().getByRole('region', { name: 'หลักฐานเหตุการณ์ที่เกี่ยวข้อง', exact: true })
      await button(events, 'หลักฐานยืนยันการยกเลิก').click()
      const cancelled = value.payload.lines.find(line => !value.bill.items.some(item => item.orderLineId === line.orderLineId))
      check(!!cancelled, 'fully cancelled original line exists')
      const row = events.getByRole('heading', { name: 'รหัสรายการ ' + cancelled.orderLineId, exact: true }).locator('..')
      origin = button(row, 'ดูข้อมูลตอนส่งรายการนี้')
      await traceBillLine({ page, root: row, line: cancelled.orderLineId, source: 'cancellation', check, missing: true })
      await origin.press('Enter')
      equal(await production().getByLabel('รหัสรายการตอนส่ง', { exact: true }).inputValue(), cancelled.orderLineId, 'cancellation focuses original line')
    } else {
      const bill = detail().getByRole('region', { name: 'รายการสินค้าจากใบคิดเงินเดิม', exact: true })
      origin = button(bill, 'ดูข้อมูลตอนส่งรายการนี้').first()
      await origin.press('Enter')
      equal(await production().getByLabel('รหัสรายการตอนส่ง', { exact: true }).inputValue(), value.bill.items[0].orderLineId, 'bill focuses original line')
    }
    check(await production().locator('h4').first().evaluate(el => document.activeElement === el), 'linked-production-heading')
    await production().getByRole('button', { name: /^ดูงานผลิตเดิม / }).click()
    await hasText(original(), 'ข้อมูลรายการตอนส่ง')
    await hasText(print(), 'สถานะงานที่อ่าน:')
    await attempts().locator(':scope > ol > li').nth(19).waitFor()
    if (caseName === 'Flow') {
      const selected = await original().elementHandle()
      const filter = production().getByLabel('รหัสรายการตอนส่ง', { exact: true })
      const applied = await filter.inputValue()
      const before = originalReads
      const lines = original().locator(':scope > ol > li')
      const index = value.payload.lines.findIndex(line => line.orderLineId === applied)
      const jump = button(original(), 'ไปยังรายการที่ค้นหา')
      const toggle = button(original(), 'แสดงเฉพาะรายการที่ค้นหา')
      const mark = original().getByText('ตรงกับรหัสรายการที่ค้นหา', { exact: true }).locator('..')
      const visibility = await attempts().elementHandle()
      const viewport = page.viewportSize()
      if (cancellation) await page.setViewportSize({ width: 620, height: 800 })
      try {
        equal(await lines.count(), 2, 'all-original-lines-initially-visible')
        await require('./history-navigation-checks.cjs').checkLongHistoryFilter({
          input: filter, value: 'L'.repeat(257), submit: button(production(), 'ค้นหางานผลิตเดิม'),
          check, name: 'cash-order-line',
        })
        await filter.fill('NOT-APPLIED')
        await jump.press('Enter')
        check(index >= 0 && await mark.evaluate((el, n) => document.activeElement === el && el.value === n, index + 1), 'applied-line-position-and-focus')
        await hasText(mark, 'รหัสรายการ ' + applied + ' ·')
        await button(mark, 'กลับไปยังตัวเลือกรายการ').press('Enter')
        check(await jump.evaluate(el => document.activeElement === el), 'back-to-line-controls')
        await toggle.press('Enter')
        equal(await lines.count(), 1, 'isolate-exact-line')
        equal(await toggle.getAttribute('aria-pressed'), 'true', 'isolation-is-visible')
        await hasText(mark, 'รหัสรายการ ' + applied + ' ·')
        if (!cancellation) {
          await findBillItems({ page, detail: detail(), check, line: applied, batch: value.bill.items[0].orderBatchId })
        }
        await traceBillLine({ page, root: mark, line: applied, source: 'order', check, missing: cancellation })
        equal(await detail().getByRole('searchbox', { name: 'ค้นหารายการในบิลเงินสด' }).inputValue(), 'NO-MATCH', 'keep-bill-search-during-order-navigation')
        equal(await filter.inputValue(), 'NOT-APPLIED', 'bill-link-retains-unapplied-filter')
        equal(await lines.count(), 1, 'bill-link-retains-isolation')
        check(await visibility.evaluate(el => el.isConnected), 'original-attempts-preserved')
        equal(await attempts().locator(':scope > ol > li').count(), 20, 'attempt-count-preserved')
        await toggle.press('Enter')
        equal(await lines.count(), 2, 'all-original-lines-restored')
        equal(originalReads, before, 'line-navigation-no-order-reads')
      } finally {
        if (cancellation) await page.setViewportSize(viewport)
      }
      await button(production(), 'คืนค่าตัวกรองงานผลิตที่ใช้ค้นหา').press('Enter')
      equal(await filter.inputValue(), applied, 'restore-linked-filter')
      await button(production(), 'กลับไปยังรายการต้นทาง').press('Enter')
      check(await origin.evaluate(el => document.activeElement === el), 'return-to-exact-cash-line')
      check(await selected.evaluate(el => el.isConnected), 'restore-preserves-open-order')
    }
  }
  async function inspectClosing(value, operation) {
    stage('flow-report-' + operation)
    const context = detail().getByRole('region', { name: 'หลักฐานรอบร้านและกะ', exact: true })
    const trigger = button(context, 'ดูรายงานปิดจากหลักฐานกะ')
    const listCount = cashListReads
    const response = page.waitForResponse(r => new URL(r.url()).pathname.startsWith('/api/v1/ordering/store-lifecycle/closing-reports/'))
    await trigger.click()
    const result = await response
    equal(result.request().method(), 'GET', 'closing report is a read')
    equal(result.status(), 200, 'original report found')
    equal(result.headers()['cache-control'], 'no-store', 'closing report not cached')
    const { snapshot } = await result.json()
    equal(snapshot.operation, operation, 'matching closing operation')
    equal(snapshot.shiftId, value.sale.ShiftId, 'matching original shift')
    equal(snapshot.storeSessionId, value.sale.StoreSessionId, 'matching original store')
    await hasText(context, 'คำขอเดิม ' + snapshot.requestId)
    const report = context.getByRole('region', { name: 'รายงานปิดที่บันทึกไว้', exact: true })
    await hasText(report.getByRole('article'), snapshot.shiftId)
    await button(report, 'ปิดรายละเอียดรายงาน').click()
    check(await trigger.evaluate(el => document.activeElement === el), 'focus returned to receipt evidence')
    equal(cashListReads, listCount, 'no cash search during inspection')
    await hasText(detail(), value.sale.ReceiptNumber)
  }
  async function noCommands() {
    const actions = await history().getByRole('button', { name: /^(?:🔒\s*)?(พิมพ์|ส่งซ้ำ|ลองส่ง|จำลองใบเสร็จ|เปิดลิ้นชัก|ยกเลิกบิล|คืนเงิน)/ }).allTextContents()
    check(actions.every(name => name === '🔒 พิมพ์ครัวซ้ำรายการนี้'), 'only explicit PIN-guarded reprint entry is offered')
  }
  async function holdNext(pattern) {
    const entered = deferred(), release = deferred(), done = deferred(); let used = false
    const handler = async route => {
      if (used) return route.continue()
      used = true
      try {
        const response = await route.fetch(), body = await response.body()
        entered.resolve(); await release.promise
        await route.fulfill({ status: response.status(), headers: response.headers(), body })
      } catch { /* The old request can be aborted after selection or lock. */ }
      finally { done.resolve() }
    }
    await page.route(pattern, handler)
    const held = { entered: () => bounded(entered.promise, 'held read entered'), release: async () => { release.resolve(); await bounded(done.promise, 'held read released'); await page.unroute(pattern, handler) } }
    holds.push(() => release.resolve())
    return held
  }
  try {
    check(cases.includes(caseName) && existsSync(join(resolve(dist), 'index.html')), 'valid runner arguments')
    stage('fixture')
    let ready = await startHost()
    const data = manifest()
    equal(data.one.sale.AppliedAmount, 100, 'first known fixture cash amount')
    equal(data.two.sale.AppliedAmount, 200, 'second known fixture cash amount')
    equal(data.one.bill.items.length, 1, 'cancelled line excluded from bill')
    equal(data.one.payload.lines.length, 2, 'original production retains both lines')
    stage('browser-launch')
    const { chromium } = require('playwright')
    browser = await chromium.launch({ channel: 'msedge', headless: true })
    result.EdgeVersion = browser.version()
    context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' })
    await context.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) { external.push('unexpected origin'); return route.abort() }
      return route.continue()
    })
    page = await context.newPage(); page.setDefaultTimeout(20000)
    page.on('pageerror', () => pageErrors.push('page error'))
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (path === '/api/v1/ordering/transaction-history/cash-sales') cashListReads++
      if (path.endsWith('/production-orders') || /\/production-orders\/[^/]+$/.test(path)) originalReads++
      if (path === '/api/v1/ordering/session/end' && request.method() === 'POST' && expectedSessionEnd) sessionEnds++
      else if (path.startsWith('/api/v1/ordering/') && request.method() !== 'GET') businessWrites.push('ordering mutation')
    })
    page.on('response', response => {
      if (new URL(response.url()).pathname.includes('/transaction-history/')) {
        if (response.headers()['cache-control'] !== 'no-store') badCache.push('missing no-store')
      }
    })
    stage('pair-login'); await signIn(ready.pin, ready.links[0])
    before = fingerprint()
    const execute = async () => {
      stage('history'); await openHistory(data)
      if (caseName === 'Flow') {
        stage('flow-bill'); await select(data.one)
        const bill = detail().getByRole('region', { name: 'รายการสินค้าจากใบคิดเงินเดิม', exact: true })
        equal(await bill.locator(':scope > ol > li').count(), 1, 'one chargeable line visible')
        await hasText(bill, 'จำนวนที่คิดเงิน 1')
        check(!(await history().innerText()).includes('CURRENT-MENU-NAME'), 'history keeps original name')
        stage('flow-receipt'); await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองสำเร็จ')
        await hasText(detail().getByRole('region', { name: 'หลักฐานรอบร้านและกะ', exact: true }), 'ไม่ได้บันทึกยอดนับเงินสด')
        await hasText(detail().getByRole('region', { name: 'หลักฐานรอบร้านและกะ', exact: true }), '600.00 บาท')
        await inspectClosing(data.one, 'CloseShift')
        stage('flow-production'); await openProduction(data.one)
        await hasText(original(), 'จำนวนตอนส่ง 2')
        stage('flow-cancellation'); await openProduction(data.one, true)
        await hasText(original(), 'จำนวนตอนส่ง 2')
        stage('flow-print'); await hasText(print(), 'ห้ามส่งซ้ำอัตโนมัติ')
        await hasText(print(), 'ยังไม่ยืนยันว่ากระดาษออกจริง')
        await noCommands()
        equal(await button(receipt(), 'ดูตัวอย่างใบเสร็จ').count(), 0, 'no duplicate preview for saved text')
        stage('flow-second-capture'); await select(data.two)
        equal(await detail().getByRole('searchbox', { name: 'ค้นหารายการในบิลเงินสด' }).inputValue(), '', 'reset-finder-on-bill-change')
        await checkPreview(data.two)
        await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองไม่สำเร็จ')
        await hasText(detail().getByRole('region', { name: 'หลักฐานรอบร้านและกะ', exact: true }), '800.00 บาท')
        await hasText(detail().getByRole('region', { name: 'หลักฐานรอบร้านและกะ', exact: true }), '790.00 บาท')
        await hasText(detail().getByRole('region', { name: 'หลักฐานรอบร้านและกะ', exact: true }), '-10.00 บาท')
        await inspectClosing(data.two, 'CloseStore')
      } else if (caseName === 'Filters') {
        stage('filters')
        const search = async () => { const response = page.waitForResponse(value => new URL(value.url()).pathname === '/api/v1/ordering/transaction-history/cash-sales'); await button(history(), 'ค้นหาธุรกรรม').click(); equal((await response).status(), 200, 'filter read succeeds') }
        await history().getByLabel('วันธุรกิจ', { exact: true }).fill(data.one.sale.BusinessDate)
        const outcome = history().getByRole('combobox', { name: 'ผลจำลองใบเสร็จ', exact: true })
        for (const [value, label, sale] of [['Failed', 'จำลองไม่สำเร็จ', data.two], ['Simulated', 'จำลองสำเร็จ', data.one], ['Unrecorded', 'ยังไม่มีผลจำลอง', null]]) {
          stage('filters-outcome-' + value)
          await outcome.selectOption(value)
          await search()
          await hasText(history().getByTestId('cash-history-applied-search'), 'ผลจำลองใบเสร็จเมื่อเริ่มค้นหา · ' + label)
          if (sale) {
            await hasText(list(), sale.sale.ReceiptNumber)
            equal(await list().locator(':scope > ol > li').count(), 1, 'only matching simulation')
            await select(sale)
            await hasText(receipt(), 'ผลจำลองที่บันทึก: ' + label)
          } else await hasText(list(), 'ไม่พบธุรกรรมตามตัวกรองนี้')
        }
        await outcome.selectOption('All')
        stage('filters-table')
        await history().getByLabel('รหัสโต๊ะ ณ คิดเงิน', { exact: true }).fill(data.one.bill.tableId)
        await hasText(history(), 'ยังไม่ได้ใช้ตัวกรองที่แก้ไข')
        check(!(await history().getByTestId('cash-history-applied-search').innerText()).includes(data.one.bill.tableId), 'draft table does not relabel existing results')
        await search(); await list().locator(':scope > ol > li').first().waitFor()
        equal(await list().locator(':scope > ol > li').count(), 1, 'original table filter')
        await hasText(history().getByTestId('cash-history-applied-search'), data.one.bill.tableId)
        check(!(await history().innerText()).includes('ยังไม่ได้ใช้ตัวกรองที่แก้ไข'), 'submitted criteria match displayed table results')
        await history().getByLabel('รหัสโต๊ะ ณ คิดเงิน', { exact: true }).fill('')
        stage('filters-batch')
        await history().getByLabel('รหัสชุดออเดอร์เดิม', { exact: true }).fill(data.two.bill.items[0].orderBatchId)
        await search(); await list().locator(':scope > ol > li').first().waitFor()
        equal(await list().locator(':scope > ol > li').count(), 1, 'original batch filter')
        await select(data.two)
        stage('filters-receipt')
        await history().getByLabel('รหัสชุดออเดอร์เดิม', { exact: true }).fill('')
        stage('filters-receipt-number')
        await history().getByLabel('เลขใบเสร็จ', { exact: true }).fill(data.one.sale.ReceiptNumber)
        stage('filters-method')
        await history().getByRole('combobox', { name: /^ช่องทางชำระ/ }).selectOption('Cash')
        stage('filters-status')
        await history().getByRole('combobox', { name: /^สถานะธุรกรรม/ }).selectOption('Completed')
        stage('filters-receipt-search')
        await search(); await list().locator(':scope > ol > li').first().waitFor()
        equal(await list().locator(':scope > ol > li').count(), 1, 'receipt method status filters')
        await hasText(history().getByTestId('cash-history-applied-search'), data.one.sale.ReceiptNumber)
        stage('filters-empty')
        await history().getByLabel('เลขใบเสร็จ', { exact: true }).fill('NO-MATCH-HISTORY')
        const refreshed = page.waitForResponse(value => new URL(value.url()).pathname === '/api/v1/ordering/transaction-history/cash-sales')
        await button(history(), 'อ่านประวัติใหม่').click()
        equal(new URL((await refreshed).url()).searchParams.get('receiptNumber'), data.one.sale.ReceiptNumber, 'refresh uses applied receipt not edited receipt')
        await list().locator(':scope > ol > li').first().waitFor()
        await hasText(history().getByTestId('cash-history-applied-search'), data.one.sale.ReceiptNumber)
        await hasText(history(), 'ยังไม่ได้ใช้ตัวกรองที่แก้ไข')
        await search(); await hasText(list(), 'ไม่พบธุรกรรมตามตัวกรองนี้')
        equal(await detail().count(), 0, 'filter refresh clears old detail')
        await hasText(history().getByTestId('cash-history-applied-search'), 'NO-MATCH-HISTORY')
        const cleared = page.waitForResponse(value => new URL(value.url()).pathname === '/api/v1/ordering/transaction-history/cash-sales')
        await button(history(), 'ล้างตัวกรองธุรกรรม').click(); const clearedBody = await (await cleared).json()
        await hasText(history().getByTestId('cash-history-applied-search'), 'วันเริ่มค้นหาจากสาขา')
        await hasText(history().getByTestId('cash-history-applied-search'), clearedBody.businessDate)
        await history().getByTestId('cash-history-applied-search').getByText('NO-MATCH-HISTORY', { exact: true }).waitFor({ state: 'hidden' })
        check(!(await history().getByTestId('cash-history-applied-search').innerText()).includes('NO-MATCH-HISTORY'), 'clear removes old applied receipt')
      } else if (caseName === 'PrintPaging') {
        stage('print-paging'); await select(data.one); await openProduction(data.one)
        equal(await attempts().locator(':scope > ol > li').count(), 20, 'initial print attempt page')
        // Split the two remaining real attempts so the third read can point back to the first cursor.
        const pattern = /\/attempts\?[^#]*cursor=/
        const more = () => button(attempts(), 'อ่านครั้งที่พยายามส่งเพิ่มเติม').click()
        const cursors = []
        let tail
        const inject = async route => {
          const cursor = new URL(route.request().url()).searchParams.get('cursor')
          cursors.push(cursor)
          if (cursors.length === 1) {
            const response = await route.fetch()
            tail = await response.json()
            equal(tail.items.length, 2, 'two genuine remaining attempts')
            await route.fulfill({ response, json: { ...tail, items: tail.items.slice(0, 1), nextCursor: 'splitPage' } })
            return
          }
          const items = cursors.length === 3 ? [] : tail.items.slice(1)
          const nextCursor = cursors.length === 2 ? cursors[0] : null
          await route.fulfill({ status: 200, headers: { 'cache-control': 'no-store' }, json: { ...tail, items, nextCursor } })
        }
        await page.route(pattern, inject)
        stage('print-cycle')
        await more()
        await attempts().locator(':scope > ol > li').nth(20).waitFor()
        const accepted = await attempts().locator(':scope > ol > li').allTextContents()
        for (const fault of ['cycle', 'empty']) {
          await more()
          await hasText(attempts(), 'ยังอ่านครั้งที่พยายามส่งเพิ่มเติมไม่ได้')
          equal(JSON.stringify(await attempts().locator(':scope > ol > li').allTextContents()), JSON.stringify(accepted), fault + ' retains accepted attempts')
          equal(cursors.length, fault === 'cycle' ? 2 : 3, fault + ' no automatic read')
        }
        stage('print-read-recovery')
        await more()
        await attempts().locator(':scope > ol > li').nth(21).waitFor()
        await page.unroute(pattern, inject)
        check(cursors.length === 4 && cursors.slice(1).every(cursor => cursor === 'splitPage'), 'only the rejected read is retried')
        equal(await attempts().getByRole('alert').count(), 0, 'valid read clears attempt error')
        equal(await attempts().locator(':scope > ol > li').count(), 22, 'all recorded print attempts')
        const numbers = await attempts().locator(':scope > ol > li > p:first-child').allTextContents()
        equal(new Set(numbers.map(text => /^ครั้งที่ (\d+)/.exec(text)?.[1])).size, 22, 'no duplicated attempt numbers')
        equal(await button(attempts(), 'อ่านครั้งที่พยายามส่งเพิ่มเติม').count(), 0, 'last attempt page has no continuation')
        await noCommands()
      } else if (caseName === 'Reload' || caseName === 'BranchRestart') {
        stage('before-reload'); await select(data.one); await openProduction(data.one)
        if (caseName === 'BranchRestart') { stage('branch-restart'); await stopHost(); ready = await startHost() }
        stage('reload-login'); await page.reload(); await page.getByLabel('PIN', { exact: true }).waitFor()
        equal(await page.getByLabel('ลิงก์จับคู่เครื่อง').count(), 0, 'pairing survives reload/restart')
        await signIn(ready.pin); await openHistory(data); await select(data.one); await openProduction(data.one)
        await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองสำเร็จ')
        equal(await attempts().locator(':scope > ol > li').count(), 20, 'original attempts survive reload/restart')
        await select(data.two)
        await checkPreview(data.two)
      } else if (caseName === 'SourceFailure') {
        stage('source-http-failure')
        const receiptPattern = /\/cash-sales\/HISTORY-CASH-ONE\/receipt-evidence$/
        const fail = route => route.fulfill({ status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: '{}' })
        await page.route(receiptPattern, fail); await select(data.one)
        await hasText(receipt(), 'ยังอ่านหลักฐานใบเสร็จไม่ได้')
        await hasText(detail(), 'ชำระเงินสดสำเร็จ')
        await hasText(detail().getByRole('region', { name: 'หลักฐานรอบร้านและกะ', exact: true }), '600.00 บาท')
        await openProduction(data.one)
        stage('source-corrupt-response')
        const printPattern = /\/print-evidence$/
        const corrupt = async route => { const response = await route.fetch(), body = await response.json(); body.cashRequestId = 'MISMATCH-RESPONSE'; await route.fulfill({ response, json: body }) }
        await page.route(printPattern, corrupt); await button(print(), 'อ่านหลักฐานงานพิมพ์ใหม่').click()
        await hasText(print(), 'ยังอ่านหลักฐานงานพิมพ์ไม่ได้')
        await hasText(original(), 'จำนวนตอนส่ง 2'); await hasText(detail(), 'ชำระเงินสดสำเร็จ')
        await page.unroute(printPattern, corrupt); await page.unroute(receiptPattern, fail)
        await button(print(), 'อ่านหลักฐานงานพิมพ์ใหม่').click(); await hasText(print(), 'ห้ามส่งซ้ำอัตโนมัติ')
        await button(receipt(), 'อ่านหลักฐานใบเสร็จใหม่').click(); await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองสำเร็จ')
        stage('source-preview')
        await select(data.two)
        const previewPattern = /\/cash-sales\/HISTORY-CASH-TWO\/receipt-preview$/
        await page.route(previewPattern, corrupt)
        await button(receipt(), 'ดูตัวอย่างใบเสร็จ').click()
        await hasText(receipt(), 'ยังอ่านตัวอย่างใบเสร็จไม่ได้')
        equal(await preview().count(), 0, 'mismatched preview is hidden')
        await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองไม่สำเร็จ')
        await page.unroute(previewPattern, corrupt)
        await button(receipt(), 'อ่านตัวอย่างใบเสร็จใหม่').click()
        await hasText(preview(), data.two.sale.ReceiptNumber)
        await button(receipt(), 'อ่านหลักฐานใบเสร็จใหม่').click()
        await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองไม่สำเร็จ')
        equal(await preview().count(), 0, 'receipt refresh retires preview')
        stage('source-empty-criteria')
        const listPath = '/api/v1/ordering/transaction-history/cash-sales'
        await history().getByLabel('วันธุรกิจ', { exact: true }).fill(data.one.sale.BusinessDate)
        await history().getByLabel('เลขใบเสร็จ', { exact: true }).fill('CRITERIA-NO-MATCH')
        const searched = page.waitForResponse(value => new URL(value.url()).pathname === listPath)
        await button(history(), 'ค้นหาธุรกรรม').click(); const searchedBody = await (await searched).json()
        await hasText(list(), 'ไม่พบธุรกรรมตามตัวกรองนี้')
        check(searchedBody.items.length === 0 && searchedBody.criteria.receiptNumber === 'CRITERIA-NO-MATCH' &&
          searchedBody.criteria.businessDate === data.one.sale.BusinessDate && searchedBody.criteria.limit === 20 &&
          Object.keys(searchedBody.criteria).length === 8, 'empty filtered page has complete applied criteria')
        await hasText(history().getByTestId('cash-history-applied-search'), 'สาขายืนยันเงื่อนไขการค้นหานี้แล้ว')
        for (const fault of ['missing-criteria', 'wrong-criteria', 'null-criteria', 'ignored-receipt']) {
          stage('source-' + fault)
          const pattern = /\/transaction-history\/cash-sales\?/
          const corruptCriteria = async route => {
            const url = new URL(route.request().url()); if (fault === 'ignored-receipt') url.searchParams.delete('receiptNumber')
            const response = await route.fetch({ url: url.toString() }), body = await response.json()
            if (fault === 'missing-criteria') delete body.criteria
            if (fault === 'wrong-criteria') body.criteria.receiptNumber = 'OTHER'
            if (fault === 'null-criteria') body.criteria = null
            await route.fulfill({ response, json: body })
          }
          await page.route(pattern, corruptCriteria)
          const reads = cashListReads
          await button(history(), 'อ่านประวัติใหม่').click(); await hasText(list(), 'ยังอ่านประวัติธุรกรรมไม่ได้')
          equal(await history().getByTestId('cash-history-applied-search').count(), 0, 'invalid criteria is not a successful empty result')
          equal(cashListReads, reads + 1, 'invalid criteria does not retry or fall back')
          await page.unroute(pattern, corruptCriteria)
          await button(history(), 'อ่านประวัติใหม่').click(); await hasText(list(), 'ไม่พบธุรกรรมตามตัวกรองนี้')
          await hasText(history().getByTestId('cash-history-applied-search'), 'สาขายืนยันเงื่อนไขการค้นหานี้แล้ว')
        }
      } else if (caseName === 'StaleRead') {
        stage('stale-search-criteria')
        const oldSearch = await holdNext(/\/cash-sales\?[^#]*receiptNumber=OLD-SEARCH/)
        await history().getByLabel('เลขใบเสร็จ', { exact: true }).fill('OLD-SEARCH')
        await button(history(), 'ค้นหาธุรกรรม').click(); await oldSearch.entered()
        await history().getByLabel('เลขใบเสร็จ', { exact: true }).fill(data.one.sale.ReceiptNumber)
        await button(history(), 'ค้นหาธุรกรรม').click()
        await list().locator(':scope > ol > li').first().waitFor()
        await hasText(history().getByTestId('cash-history-applied-search'), data.one.sale.ReceiptNumber)
        await oldSearch.release()
        check(!(await history().getByTestId('cash-history-applied-search').innerText()).includes('OLD-SEARCH'), 'late old search cannot relabel current result')
        const cleared = page.waitForResponse(value => new URL(value.url()).pathname === '/api/v1/ordering/transaction-history/cash-sales')
        await button(history(), 'ล้างตัวกรองธุรกรรม').click(); const clearedBody = await (await cleared).json()
        if (clearedBody.businessDate !== data.one.sale.BusinessDate) {
          await history().getByLabel('วันธุรกิจ', { exact: true }).fill(data.one.sale.BusinessDate)
          await button(history(), 'ค้นหาธุรกรรม').click()
        }
        await list().locator(':scope > ol > li').nth(1).waitFor()
        stage('stale-selection'); await select(data.one); await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองสำเร็จ')
        const held = await holdNext(/\/cash-sales\/HISTORY-CASH-ONE\/receipt-evidence$/)
        await button(receipt(), 'อ่านหลักฐานใบเสร็จใหม่').click(); await held.entered()
        await select(data.two); await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองไม่สำเร็จ'); await held.release()
        check(!(await detail().innerText()).includes(data.one.sale.ReceiptNumber), 'old receipt cannot reappear after selection')
        stage('stale-preview')
        const heldPreview = await holdNext(/\/cash-sales\/HISTORY-CASH-TWO\/receipt-preview$/)
        await button(receipt(), 'ดูตัวอย่างใบเสร็จ').click()
        await heldPreview.entered()
        await select(data.one)
        await hasText(receipt(), 'ผลจำลองที่บันทึก: จำลองสำเร็จ')
        await heldPreview.release()
        equal(await preview().count(), 0, 'old preview cannot replace recorded text')
        check(!(await receipt().innerText()).includes(data.two.sale.ReceiptNumber), 'old preview remains isolated')
        stage('stale-lock'); await openProduction(data.one)
        const pagination = await holdNext(/\/attempts\?[^#]*cursor=/)
        await button(attempts(), 'อ่านครั้งที่พยายามส่งเพิ่มเติม').click(); await pagination.entered()
        expectedSessionEnd = true
        await button(page, 'ล็อกหน้าจอ').click(); await page.getByLabel('PIN', { exact: true }).waitFor(); await pagination.release()
        equal(await history().count(), 0, 'lock removes history evidence')
        await signIn(ready.pin); expectedSessionEnd = false
        await openHistory(data); await select(data.one); await openProduction(data.one)
        equal(await attempts().locator(':scope > ol > li').count(), 20, 'old continuation cannot reappear after lock')
        check(await button(attempts(), 'อ่านครั้งที่พยายามส่งเพิ่มเติม').isEnabled(), 'new continuation loading state released')
      }
      stage('read-only-check')
      equal(fingerprint(), before, 'business rows and schema unchanged by history')
      equal(businessWrites.length, 0, 'history sends no ordering commands')
      equal(sessionEnds, caseName === 'StaleRead' ? 1 : 0, 'only explicit lock ends an authentication session')
      equal(badCache.length, 0, 'history responses use no-store')
      equal(external.length, 0, 'browser fixture remains loopback only')
      equal(pageErrors.length, 0, 'no uncaught browser errors')
      result.CashHistoryInvariantsPreserved = true; result.HardwareFree = true; result.State = 'Passed'; result.Phase = 'completed'
    }
    await Promise.race([execute(), new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error('case timeout')), 180000) })])
  } catch {
    // Do not print Playwright call logs, which can contain ephemeral fixture PINs.
    result.State = 'Failed'
    process.exitCode = 1
  } finally {
    clearTimeout(watchdog)
    for (const release of holds) release()
    try { await browser?.close() } catch { result.State = 'Failed'; result.Phase = 'browser-cleanup'; process.exitCode = 1 }
    try { await stopHost() } catch { result.State = 'Failed'; result.Phase = 'fixture-cleanup'; process.exitCode = 1 }
    try {
      if (existsSync(directory)) {
        const root = await realpath(tmpdir()), target = await realpath(directory), info = await lstat(directory)
        check(/^[0-9a-f]{32}$/.test(fixtureId) && !info.isSymbolicLink() &&
          target.toLowerCase().startsWith((root + sep).toLowerCase()) && basename(target) === 'pc-pos-browser-' + fixtureId, 'safe isolated fixture cleanup')
        await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    } catch { result.State = 'Failed'; result.Phase = 'directory-cleanup'; process.exitCode = 1 }
    console.log('HISTORY_RESULT_JSON: ' + JSON.stringify(result))
  }
}

if (require.main === module) run(process.argv[2], process.argv[3])
module.exports = { cases }
