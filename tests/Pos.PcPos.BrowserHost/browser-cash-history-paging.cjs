const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createInterface } = require('node:readline')
const { resolve, join, sep, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { existsSync } = require('node:fs')
const { rm, realpath, lstat } = require('node:fs/promises')
const { once } = require('node:events')

const cases = ['Paging', 'Filters', 'Reload', 'BranchRestart', 'SourceFailure', 'StaleRead', 'OwnerReplacement']
const origin = 'https://127.0.0.1:17443'
const businessTables = ['cash_sales', 'cash_sale_open_shifts', 'simulated_cash_receipt_jobs', 'test_receipt_simulation_results',
  'table_sessions', 'table_session_audit', 'command_receipts', 'order_batches', 'order_lines', 'order_line_options',
  'table_session_billing_policy', 'bill_preview_snapshots', 'production_order_snapshots', 'print_jobs', 'print_attempts', 'rendered_print_payloads',
  'cancellation_requests', 'cancellation_request_lines', 'cancellation_request_reasons', 'cancellation_confirmations',
  'cancellation_production_checks', 'cancellation_inspection_snapshots', 'printer_profiles', 'printer_profile_audit',
  'store_lifecycle_commands', 'store_lifecycle_sessions', 'store_lifecycle_cash_snapshots', 'cloud_sync_outbox', 'manual_drawer_events', 'manual_drawer_requests', 'manual_drawer_audit', 'manual_drawer_sync_outbox',
  'closing_report_outbox', 'closing_report_lifecycle_snapshots', 'closing_report_context_outbox',
  'kitchen_reprint_snapshots', 'kitchen_reprint_requests', 'kitchen_reprint_audit']
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
async function bounded(promise, phase, milliseconds = 30000) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(phase)), milliseconds) })]) }
  finally { clearTimeout(timer) }
}

async function run(dist, caseName) {
  const result = { Case: caseName, State: 'Failed', EdgeVersion: null, CashHistoryPagingInvariantsPreserved: false, HardwareFree: false, Phase: 'arguments', Assertions: 0 }
  const fixtureId = randomUUID().replaceAll('-', '')
  const directory = join(tmpdir(), 'pc-pos-browser-' + fixtureId)
  const databasePath = join(directory, 'branch.db')
  let host, browser, context, page, before, watchdog
  let expectedSessionEnd = false, sessionEnds = 0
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
  function startHost() {
    const child = spawn('dotnet', [resolve(__dirname, 'bin/Debug/net10.0/Pos.PcPos.BrowserHost.dll'), resolve(dist), fixtureId],
      { env: { ...process.env, POS_BROWSER_HISTORY_FIXTURE: '1', POS_BROWSER_ALTERNATE_BRANCH: '0', POS_BROWSER_CASH_PAGING_FIXTURE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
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
  async function hasText(root, text) { await root.getByText(text, { exact: false }).first().waitFor(); check((await root.innerText()).includes(text), 'expected visible history text') }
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
  const listPath = '/api/v1/ordering/transaction-history/cash-sales'
  const applied = () => history().getByTestId('cash-history-applied-search')
  const detail = () => history().getByRole('region', { name: 'รายละเอียดธุรกรรมเงินสด', exact: true })
  const rows = () => list().locator(':scope > ol > li')
  const more = () => button(list(), 'อ่านธุรกรรมเพิ่มเติม')
  let authHeaders, reads = 0
  const records = () => readDatabase(db => db.prepare('SELECT request_id,result_json,bill_snapshot_json FROM cash_sales ORDER BY rowid DESC').all()
    .map(row => ({ requestId: row.request_id, sale: JSON.parse(row.result_json), bill: JSON.parse(row.bill_snapshot_json) })))
  const receipts = values => values.map(value => value.sale.ReceiptNumber)
  const visible = () => rows().locator('button > strong').allTextContents()
  async function expectRows(values, phase) {
    if (values.length) { await rows().nth(values.length - 1).waitFor(); await rows().first().getByText(values[0].sale.ReceiptNumber, { exact: true }).waitFor() }
    else await hasText(list(), 'ไม่พบธุรกรรมตามตัวกรองนี้')
    equal(JSON.stringify(await visible()), JSON.stringify(receipts(values)), phase)
  }
  async function search(refresh = false) {
    const pending = page.waitForResponse(response => new URL(response.url()).pathname === listPath)
    await button(history(), refresh ? 'อ่านประวัติใหม่' : 'ค้นหาธุรกรรม').click()
    const response = await pending, body = await response.json()
    return { response, body, url: response.url() }
  }
  function wire(value, expected, phase) {
    const url = new URL(value.url), query = url.searchParams, body = value.body
    equal(value.response.status(), 200, phase + '-http')
    equal(value.response.headers()['cache-control'], 'no-store', phase + '-cache')
    equal(JSON.stringify(body.items.map(item => item.receiptNumber)), JSON.stringify(receipts(expected)), phase + '-wire-order')
    equal(JSON.stringify(body.items.map(item => item.requestId)), JSON.stringify(expected.map(row => row.requestId)), phase + '-wire-request-identities')
    const criteria = { businessDate: query.get('businessDate'), receiptNumber: query.get('receiptNumber'), tableSessionId: query.get('tableSessionId'),
      tableId: query.get('tableId'), orderBatchId: query.get('orderBatchId'), paymentMethod: query.get('paymentMethod') ?? 'All',
      status: query.get('status') ?? 'All', limit: Number(query.get('limit') ?? 20) }
    if (query.has('receiptOutcome')) criteria.receiptOutcome = query.get('receiptOutcome')
    equal(Object.keys(body.criteria).length, Object.keys(criteria).length, phase + '-criteria-shape')
    check(body.items.every(item => item.receiptOutcome === criteria.receiptOutcome), phase + '-receipt-outcome')
    check(Object.entries(criteria).every(([key, actual]) => body.criteria[key] === actual), phase + '-criteria-match')
    check(body.items.every((item, index) => item.paymentMethod === 'Cash' && item.status === 'Completed' &&
      item.tenderedAmount - item.changeAmount === item.appliedAmount && item.businessDate === body.businessDate &&
      item.appliedAmount === expected[index].sale.AppliedAmount && item.tenderedAmount === expected[index].sale.TenderedAmount &&
      item.changeAmount === expected[index].sale.ChangeAmount), phase + '-cash-evidence')
  }
  async function continuePage(expected) {
    const pending = page.waitForResponse(response => new URL(response.url()).pathname === listPath && new URL(response.url()).searchParams.has('cursor'))
    await more().press('Enter'); const response = await pending, body = await response.json()
    const value = { response, body, url: response.url() }; wire(value, expected, 'continuation'); return value
  }
  async function holdContinuation() {
    const entered = deferred(), release = deferred(), done = deferred(), pattern = /\/cash-sales\?[^#]*cursor=/
    const handler = async route => {
      try { const response = await route.fetch(); entered.resolve(); await release.promise; await route.fulfill({ response }) }
      catch { /* Retired requests can be cancelled by the browser. */ } finally { done.resolve() }
    }
    await page.route(pattern, handler); holds.push(() => release.resolve())
    return { entered: () => bounded(entered.promise, 'held continuation entered'),
      release: async () => { release.resolve(); await bounded(done.promise, 'held continuation released'); await page.unroute(pattern, handler) } }
  }
  try {
    check(cases.includes(caseName) && existsSync(join(resolve(dist), 'index.html')), 'valid paging arguments')
    stage('fixture'); let ready = await startHost(); const data = records()
    equal(data.length, 25, 'twenty-five captures exist')
    const expectedIds = Array.from({ length: 23 }, (_, index) => 'HISTORY-CASH-PAGING-' + String(23 - index).padStart(2, '0')).concat(['HISTORY-CASH-TWO', 'HISTORY-CASH-ONE'])
    equal(JSON.stringify(data.map(row => row.requestId)), JSON.stringify(expectedIds), 'fixture capture order is explicit')
    equal(new Set(receipts(data)).size, 25, 'all receipt identities unique')
    equal(data.reduce((sum, row) => sum + row.sale.AppliedAmount, 0), 4900, 'captured amounts retain original two and added sales')
    const day = data[0].sale.BusinessDate
    check(data.every(row => row.sale.BusinessDate === day), 'one historical Branch day')
    // Every capture except the oldest has a failed simulation, including four on page two.
    const failed = data.slice(0, -1)
    const outcome = () => history().getByRole('combobox', { name: 'ผลจำลองใบเสร็จ', exact: true })
    async function failedSearch() {
      await outcome().selectOption('Failed')
      const value = await search()
      wire(value, failed.slice(0, 20), 'failed-first')
      equal(value.body.criteria.receiptOutcome, 'Failed', 'failed filter reached Branch')
      await hasText(applied(), 'ผลจำลองใบเสร็จเมื่อเริ่มค้นหา · จำลองไม่สำเร็จ')
      await expectRows(failed.slice(0, 20), 'failed-first-dom')
      return value
    }
    stage('browser-launch'); const { chromium } = require('playwright')
    browser = await chromium.launch({ channel: 'msedge', headless: true }); result.EdgeVersion = browser.version()
    context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' })
    await context.route('**/*', route => { if (new URL(route.request().url()).origin !== origin) { external.push(1); return route.abort() } return route.continue() })
    page = await context.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', () => pageErrors.push(1))
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (path === listPath) { reads++; authHeaders = request.allHeaders().then(headers => ({ authorization: headers.authorization, 'x-pos-employee-session': headers['x-pos-employee-session'] })) }
      if (path === '/api/v1/ordering/session/end' && request.method() === 'POST' && expectedSessionEnd) sessionEnds++
      else if (path.startsWith('/api/v1/ordering/') && request.method() !== 'GET') businessWrites.push(1)
    })
    page.on('response', response => { if (new URL(response.url()).pathname.includes('/transaction-history/') && response.headers()['cache-control'] !== 'no-store') badCache.push(1) })
    await signIn(ready.pin, ready.links[0]); before = fingerprint()
    const execute = async () => {
      stage('open-history')
      const initial = page.waitForResponse(response => new URL(response.url()).pathname === listPath)
      await button(page, 'ประวัติธุรกรรม').click(); const defaultBody = await (await initial).json()
      equal(defaultBody.criteria.businessDate, null, 'default date is Branch selected')
      await history().getByLabel('วันธุรกิจ', { exact: true }).fill(day)
      const first = await search(); wire(first, data.slice(0, 20), 'first'); await expectRows(data.slice(0, 20), 'first-page-dom')
      check(first.body.nextCursor !== null, 'real cash list has continuation')
      const observed = await applied().locator('time').getAttribute('datetime'), readCount = reads
      await history().getByLabel('เลขใบเสร็จ', { exact: true }).fill('UNSENT-PAGING')
      await hasText(history(), 'ยังไม่ได้ใช้ตัวกรองที่แก้ไข'); equal(reads, readCount, 'editing draft does not search')
      const second = await continuePage(data.slice(20)); await expectRows(data, 'complete-cash-list')
      equal(new URL(second.url).searchParams.get('receiptNumber'), null, 'continuation retains applied query not edited draft')
      equal(JSON.stringify(second.body.criteria), JSON.stringify(first.body.criteria), 'criteria retained across actual cash pages')
      equal(await applied().locator('time').getAttribute('datetime'), observed, 'continuation retains first observation time')
      equal(await more().count(), 0, 'last page has no continuation')
      await require('./history-navigation-checks.cjs').checkAppendedBills({
        list: list(), rows: rows().getByRole('button'), start: 20, total: data.length, check,
      })
      await history().getByLabel('เลขใบเสร็จ', { exact: true }).fill('')
      stage('second-page-detail')
      const oldest = data[24], captured = page.waitForResponse(response => new URL(response.url()).pathname === listPath + '/' + encodeURIComponent(oldest.requestId))
      await rows().last().getByRole('button').click(); const capturedBody = await (await captured).json()
      equal(capturedBody.transaction.receiptNumber, oldest.sale.ReceiptNumber, 'second-page selection opens exact receipt')
      equal(capturedBody.transaction.appliedAmount, 100, 'oldest captured payment remains unchanged')
      await detail().getByRole('heading', { name: oldest.sale.ReceiptNumber, exact: true }).waitFor()
      await detail().getByRole('region', { name: 'รายการสินค้าจากใบคิดเงินเดิม', exact: true }).waitFor()
      check(!(await detail().innerText()).includes('CURRENT-MENU-NAME'), 'second-page detail does not reprice current master data')
      if (caseName === 'Paging') {
        stage('return-to-receipt')
        const beforeNavigation = reads
        await require('./history-navigation-checks.cjs').checkHistoryNavigation({
          page, list: list(), detail: detail(), row: rows().last().getByRole('button'),
          closeName: 'กลับไปรายการเงินสด', firstPageSize: 20, check,
        })
        stage('restore-receipt-filters')
        await rows().last().getByRole('button').press('Enter')
        const receiptHeading = detail().getByRole('heading', { name: oldest.sale.ReceiptNumber, exact: true })
        await receiptHeading.waitFor()
        const dates = history().getByRole('combobox', { name: /^ช่วงวันธุรกรรมเงินสด/ })
        const session = history().getByLabel('รหัสรอบโต๊ะ', { exact: true })
        stage('edit-receipt-day')
        await dates.selectOption('All')
        await require('./history-navigation-checks.cjs').checkLongHistoryFilter({
          input: history().getByLabel('เลขใบเสร็จ', { exact: true }), value: 'R'.repeat(129),
          submit: history().getByRole('button', { name: 'ค้นหาธุรกรรม', exact: true }), check, name: 'receipt-number',
        })
        stage('edit-receipt-session')
        await session.fill('X'.repeat(257))
        await history().getByRole('button', { name: 'ค้นหาธุรกรรม', exact: true }).click()
        stage('validate-receipt-draft')
        await history().getByText(/^ตรวจวันธุรกิจ เลขใบเสร็จ/).waitFor()
        stage('discard-receipt-draft')
        await history().getByRole('button', { name: 'คืนค่าตัวกรองเงินสดที่ใช้ค้นหา' }).press('Enter')
        check(await dates.evaluate(el => document.activeElement === el), 'restored-cash-filter-focus')
        equal(await session.inputValue(), '', 'invalid session discarded')
        equal(await dates.inputValue(), 'Date', 'explicit date mode restored')
        equal(await history().getByLabel('วันธุรกิจ', { exact: true }).inputValue(), day, 'applied day restored')
        check(await receiptHeading.count() === 1 && await rows().last().getByRole('button').getAttribute('aria-pressed') === 'true', 'selected receipt preserved')
        equal(await applied().locator('time').getAttribute('datetime'), observed, 'original observation preserved')
        equal(reads, beforeNavigation, 'navigation and filter recovery do not reload the search')
        await expectRows(data, 'all pages retained after return')
      }
      if (caseName === 'Filters') {
        stage('filtered-paging')
        await history().getByRole('combobox', { name: /^ช่องทางชำระ/ }).selectOption('Cash')
        await history().getByRole('combobox', { name: /^สถานะธุรกรรม/ }).selectOption('Completed')
        const filtered = await search(); wire(filtered, data.slice(0, 20), 'filtered-first')
        await continuePage(data.slice(20)); await expectRows(data, 'filtered-complete')
        stage('filtered-receipt-pages')
        const failures = await failedSearch()
        await outcome().selectOption('Simulated')
        await hasText(history(), 'ยังไม่ได้ใช้ตัวกรองที่แก้ไข')
        const remaining = await continuePage(failed.slice(20))
        equal(JSON.stringify(remaining.body.criteria), JSON.stringify(failures.body.criteria), 'outcome survives draft edit')
        await expectRows(failed, 'failed-receipts-only')
        equal(await more().count(), 0, 'failed receipt search is complete')
        await rows().last().getByRole('button').click()
        await hasText(detail(), 'ผลจำลองที่บันทึก: จำลองไม่สำเร็จ')
        wire(await search(), [oldest], 'successful-only')
        await expectRows([oldest], 'success-after-draft-submission')
        await outcome().selectOption('Unrecorded')
        wire(await search(), [], 'unrecorded-empty')
        await expectRows([], 'all-receipts-have-recorded-results')
        await outcome().selectOption('All')
        await history().getByLabel('รหัสโต๊ะ ณ คิดเงิน', { exact: true }).fill('A01')
        const byTable = data.filter(row => row.bill.tableId === 'A01'), tablePage = await search()
        equal(byTable.length, 13, 'known original table group'); wire(tablePage, byTable, 'table'); await expectRows(byTable, 'table-dom')
        await history().getByLabel('รหัสโต๊ะ ณ คิดเงิน', { exact: true }).fill('')
        await history().getByLabel('เลขใบเสร็จ', { exact: true }).fill('NO-MATCH-PAGING')
        const empty = await search(); wire(empty, [], 'empty'); await expectRows([], 'empty-dom')
      }
      if (caseName === 'Reload' || caseName === 'BranchRestart') {
        const filtered = await failedSearch()
        stage('restart')
        if (caseName === 'BranchRestart') { await stopHost(); ready = await startHost() }
        await page.reload(); await page.getByLabel('PIN', { exact: true }).waitFor(); await signIn(ready.pin)
        const reset = page.waitForResponse(response => new URL(response.url()).pathname === listPath)
        await button(page, 'ประวัติธุรกรรม').click(); await (await reset).finished()
        equal(await history().getByLabel('วันธุรกิจ', { exact: true }).inputValue(), '', 'reload resets date draft')
        const headers = await authHeaders
        const continuation = new URL(first.url); continuation.searchParams.set('cursor', first.body.nextCursor)
        const fetchSaved = url => page.evaluate(async ({ path, headers }) => {
          const response = await fetch(path, { headers, cache: 'no-store', credentials: 'omit' })
          return { status: response.status, body: await response.json() }
        }, { path: url.pathname + url.search, headers })
        const restored = await fetchSaved(continuation)
        equal(restored.status, 200, 'saved actual cash cursor survives restart')
        equal(JSON.stringify(restored.body.items.map(item => item.receiptNumber)), JSON.stringify(receipts(data.slice(20))), 'saved continuation retains remaining five')
        equal(await outcome().inputValue(), 'All', 'reload clears outcome')
        const saved = new URL(filtered.url)
        saved.searchParams.set('cursor', filtered.body.nextCursor)
        const resumed = await fetchSaved(saved)
        equal(resumed.status, 200, 'filtered cursor survives restart')
        equal(resumed.body.criteria.receiptOutcome, 'Failed', 'filtered criteria restored')
        equal(JSON.stringify(resumed.body.items.map(item => item.receiptNumber)), JSON.stringify(receipts(failed.slice(20))), 'remaining four failures after restart')
        saved.searchParams.set('receiptOutcome', 'Simulated')
        equal((await fetchSaved(saved)).status, 400, 'changed outcome cannot reuse saved cursor')
        equal(records().length, 25, 'restart does not seed again')
      }
      if (caseName === 'SourceFailure') {
        await failedSearch()
        for (const fault of ['http', 'criteria', 'duplicate', 'cursor', 'day', 'receipt', 'empty', 'outcome', 'wrong-filter']) {
          stage('continuation-' + fault)
          const fresh = await search(true); await expectRows(data.slice(0, 20), 'fresh-twenty-before-fault')
          const pattern = /\/cash-sales\?[^#]*cursor=/
          const handler = async route => {
            if (fault === 'http') return route.fulfill({ status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: '{}' })
            const response = await route.fetch(), body = await response.json()
            if (fault === 'criteria') delete body.criteria
            if (fault === 'duplicate') body.items[0] = fresh.body.items[0]
            if (fault === 'cursor') body.nextCursor = fresh.body.nextCursor
            if (fault === 'receipt') body.items[1].receiptNumber = fresh.body.items[0].receiptNumber
            if (fault === 'empty') body.items = []
            if (fault === 'outcome') body.items[1].receiptOutcome = 'Simulated'
            if (fault === 'wrong-filter') body.criteria.receiptOutcome = 'Unrecorded'
            if (fault === 'day') { body.businessDate = '2000-01-01'; for (const item of body.items) item.businessDate = body.businessDate }
            await route.fulfill({ response, json: body })
          }
          await page.route(pattern, handler); const attempted = reads
          await more().click(); await hasText(list(), 'ยังอ่านหน้าถัดไปไม่ได้')
          await expectRows(data.slice(0, 20), 'invalid-continuation-not-appended')
          check(await more().evaluate(node => document.activeElement === node), 'cash-retry-retains-focus')
          equal(reads, attempted + 1, 'failed continuation does not auto-retry')
          await hasText(applied(), day); await page.unroute(pattern, handler)
          await hasText(applied(), 'ผลจำลองใบเสร็จเมื่อเริ่มค้นหา · จำลองไม่สำเร็จ')
          await continuePage(failed.slice(20)); await expectRows(failed, 'explicit-continuation-recovers')
        }
      }
      if (caseName === 'StaleRead' || caseName === 'OwnerReplacement') {
        stage('retired-continuation')
        await failedSearch()
        const held = await holdContinuation(); await more().click(); await held.entered()
        if (caseName === 'StaleRead') {
          await outcome().selectOption('Simulated')
          await history().getByLabel('เลขใบเสร็จ', { exact: true }).fill(oldest.sale.ReceiptNumber)
          await search(); await expectRows([oldest], 'new-search-before-old-page')
          await held.release(); await expectRows([oldest], 'old-page-cannot-append-to-new-search')
          await hasText(applied(), 'ผลจำลองใบเสร็จเมื่อเริ่มค้นหา · จำลองสำเร็จ')
        } else {
          expectedSessionEnd = true; await button(page, 'ล็อกหน้าจอ').click(); await page.getByLabel('PIN', { exact: true }).waitFor()
          await held.release(); equal(await history().count(), 0, 'lock-hides-old-observation')
          await signIn('000001'); const reset = page.waitForResponse(response => new URL(response.url()).pathname === listPath)
          await button(page, 'ประวัติธุรกรรม').click(); await (await reset).finished()
          equal(await history().getByLabel('เลขใบเสร็จ', { exact: true }).inputValue(), '', 'replacement owner has no old draft')
          equal(await outcome().inputValue(), 'All', 'replacement owner has no previous receipt filter')
          await history().getByLabel('วันธุรกิจ', { exact: true }).fill(day)
          await search(); await expectRows(data.slice(0, 20), 'new-owner-starts-first-page-of-branch-history')
          await continuePage(data.slice(20)); await expectRows(data, 'new-owner-has-independent-cursor-sequence')
        }
      }
      stage('read-only-check')
      equal(fingerprint(), before, 'paging preserves business and schema')
      equal(businessWrites.length, 0, 'paging has no ordering commands')
      equal(sessionEnds, caseName === 'OwnerReplacement' ? 1 : 0, 'only explicit lock changes session')
      equal(badCache.length, 0, 'all history reads no-store'); equal(external.length, 0, 'loopback only'); equal(pageErrors.length, 0, 'no page errors')
      result.CashHistoryPagingInvariantsPreserved = true; result.HardwareFree = true; result.State = 'Passed'; result.Phase = 'completed'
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
    console.log('CASH_PAGING_RESULT_JSON: ' + JSON.stringify(result))
  }
}

if (require.main === module) run(process.argv[2], process.argv[3])
module.exports = { cases }
