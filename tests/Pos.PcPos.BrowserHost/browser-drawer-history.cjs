const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createInterface } = require('node:readline')
const { resolve, join, sep, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { existsSync } = require('node:fs')
const { realpath, lstat, rm } = require('node:fs/promises')
const { once } = require('node:events')
const cases = ['Flow', 'Reload', 'BranchRestart', 'SourceFailure', 'OwnerIsolation']
const origin = 'https://127.0.0.1:17443'
async function bounded(promise) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error()), 30000) })]) }
  finally { clearTimeout(timer) }
}
async function run(dist, caseName) {
  const result = { Case: caseName, State: 'Failed', EdgeVersion: null, Phase: 'arguments', Assertions: 0, OriginalBusinessUnchanged: false, HardwareFree: false }
  const fixtureId = randomUUID().replaceAll('-', ''), directory = join(tmpdir(), 'pc-pos-browser-' + fixtureId)
  let browser, host, page, headersPromise, watchdog, writes = 0, lockWrites = 0
  const errors = [], external = []
  function check(value, phase) { try { assert.ok(value) } catch { result.Phase = phase; throw new Error(phase) } result.Assertions++ }
  function read(action) {
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(join(directory, 'branch.db'), { readOnly: true })
    try { return action(db) } finally { db.close() }
  }
  function fingerprint() {
    return read(db => createHash('sha256').update(JSON.stringify(['cash_sales', 'table_sessions', 'table_session_audit', 'command_receipts',
      'order_batches', 'order_lines', 'production_order_snapshots', 'print_jobs', 'print_attempts', 'rendered_print_payloads',
      'store_lifecycle_commands', 'store_lifecycle_sessions', 'store_lifecycle_cash_snapshots', 'cloud_sync_outbox', 'printer_profiles',
      'kitchen_reprint_snapshots', 'kitchen_reprint_requests', 'kitchen_reprint_audit', 'manual_drawer_events', 'manual_drawer_requests', 'manual_drawer_audit', 'manual_drawer_sync_outbox', 'manual_drawer_delivery'].map(name => [name, db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()]))).digest('hex'))
  }
  async function startHost() {
    const child = spawn('dotnet', [resolve(__dirname, 'bin/Debug/net10.0/Pos.PcPos.BrowserHost.dll'), resolve(dist), fixtureId],
      { env: { ...process.env, POS_BROWSER_HISTORY_FIXTURE: '1', POS_BROWSER_REPRINT_FIXTURE: '0', POS_BROWSER_REPRINT_HISTORY_FIXTURE: '0', POS_BROWSER_ALTERNATE_BRANCH: '0', POS_BROWSER_DRAWER_READINESS_FIXTURE: '1', POS_BROWSER_DRAWER_QUEUE_FIXTURE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
    host = { child, closed: once(child, 'close').catch(() => []) }
    return bounded(new Promise(done => {
      let pin, pairing
      const lines = createInterface({ input: child.stdout })
      lines.on('line', line => { if (line.startsWith('Fixture PIN: ')) pin = line.slice(13); if (line.startsWith('Fixture pairing: ')) pairing = line.slice(17); if (pin && pairing) done({ pin, pairing }) })
      child.stderr.resume(); child.on('close', () => { lines.close(); done(null) }); child.on('error', () => done(null))
    }))
  }
  async function stopHost() { if (host) { const old = host; host = null; if (old.child.exitCode === null && old.child.signalCode === null) old.child.kill(); await bounded(old.closed) } }
  const button = name => page.getByRole('button', { name, exact: true })
  async function login(setup, pair) {
    if (pair) { await page.goto(origin); await page.getByLabel('ลิงก์จับคู่เครื่อง').fill(setup.pairing); await button('จับคู่เครื่อง').click() }
    await page.getByLabel('PIN', { exact: true }).fill(setup.pin); await button('เข้าสู่ระบบ').click()
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/ordering/manual-drawer/readiness')
    await button('สถานะระบบ').click(); return (await response).json()
  }
  async function api(method, path, body) {
    // Only synthetic fixture credentials are used in memory; never publish them.
    const headers = await headersPromise
    return page.evaluate(async ({ method, path, body, headers }) => {
      try { const response = await fetch(path, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'omit' }); const text = await response.text(); return { status: response.status, cache: response.headers.get('cache-control'), body: text ? JSON.parse(text) : null } }
      catch { return null }
    }, { method, path, body, headers })
  }
  try {
    check(cases.includes(caseName) && existsSync(join(resolve(dist), 'index.html')), 'valid-arguments')
    result.Phase = 'fixture'; let setup = await startHost(); check(!!setup, 'fixture-ready')
    const { chromium } = require('playwright'); browser = await chromium.launch({ channel: 'msedge', headless: true }); result.EdgeVersion = browser.version()
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' })
    await context.route('**/*', route => { if (new URL(route.request().url()).origin !== origin) { external.push(1); return route.abort() } return route.continue() })
    page = await context.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', () => errors.push(1))
    page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/v1/ordering/') && request.method() !== 'GET') { if (new URL(request.url()).pathname === '/api/v1/ordering/session/end') lockWrites++; else writes++; } if (new URL(request.url()).pathname === '/api/v1/ordering/manual-drawer/readiness') headersPromise = request.allHeaders().then(all => ({ authorization: all.authorization, 'x-pos-employee-session': all['x-pos-employee-session'] })) })
    const panel = () => page.getByRole('region', { name: 'ประวัติคำขอลิ้นชักของเครื่องนี้', exact: true })
    const rows = () => panel().getByTestId('manual-drawer-history-item')
    const refresh = () => panel().getByRole('button', { name: 'อ่านประวัติคำขอลิ้นชักใหม่', exact: true }).click()
    const more = () => panel().getByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม', exact: true })
    const auditPanel = () => page.getByRole('region', { name: 'การส่งประวัติลิ้นชักไปส่วนกลาง', exact: true })
    const refreshAudit = () => auditPanel().getByRole('button', { name: 'อ่านสถานะส่งประวัติลิ้นชักใหม่', exact: true }).click()
    const auditPath = '/api/v1/ordering/manual-drawer/audit-delivery'
    const historyPath = '/api/v1/ordering/manual-drawer/history'
    const overviewPath = '/api/v1/ordering/delivery-overview'
    const overviewPanel = () => page.getByRole('region', { name: 'สรุปการส่งธุรกรรมและรายงาน', exact: true })
    const dataSidebar = () => page.getByRole('region', { name: 'สถานะข้อมูลส่วนกลาง', exact: true })
    async function inspectOverview() {
      const response = page.waitForResponse(r => new URL(r.url()).pathname === overviewPath)
      await button('อ่านสถานะใหม่').click()
      const actual = await response, body = await actual.json()
      check(actual.status() === 200 && actual.headers()['cache-control'] === 'no-store' && body.schemaVersion === 3, 'overview-version-no-store')
      check(body.snapshot.drawerAudits.totalCount === 22 && body.snapshot.drawerAudits.pendingCount === 22 &&
        body.snapshot.drawerAudits.deliveredCount === 0 && body.snapshot.state === 'Pending' &&
        body.drawerAuditDeliveryEnabled === false, 'overview-retains-drawer-pending')
      await dataSidebar().getByText(/ประวัติลิ้นชักรอ 22/).waitFor()
      const channel = overviewPanel().getByRole('region', { name: 'ประวัติลิ้นชักไปส่วนกลาง', exact: true })
      await channel.getByText('22 / 0 / 22', { exact: true }).waitFor()
      await overviewPanel().getByRole('button', { name: 'ตรวจสอบประวัติของฉันบนเครื่องนี้', exact: true }).click()
      check(await page.getByTestId('drawer-history-target').evaluate(element => element === document.activeElement), 'overview-opens-own-history-with-focus')
      check(!/"(?:pin|profile|payloadJson|contentJson|leaseOwner|host|pulse)"/i.test(JSON.stringify(body)), 'overview-public-counts-only')
    }
    async function inspect(requestId) {
      const path = '/api/v1/ordering/manual-drawer/requests/' + requestId + '/audit-delivery'
      const pending = page.waitForResponse(response => new URL(response.url()).pathname === path)
      await rows().first().getByRole('button', { name: 'ดูลำดับสถานะคำขอนี้', exact: true }).click()
      const response = await pending, detail = await response.json()
      check(response.status() === 200 && response.headers()['cache-control'] === 'no-store', 'inspection-http-no-store')
      check(detail.receipt.requestId === requestId && detail.eventStatus === 'Pending' && detail.eventAttemptCount === 0 &&
        detail.items.length === 1 && detail.items[0].deliveryStatus === 'Pending' && detail.items[0].publicationAttemptCount === 0 &&
        detail.items[0].acknowledgedAt === null, 'inspection-separates-physical-publication')
      check(!/"(?:pin|profile|payloadJson|payloadSha256|leaseId|leaseOwner|host|pulse)"/i.test(JSON.stringify(detail)), 'inspection-public-fields-only')
      await rows().first().getByRole('region', { name: 'การส่งประวัติคำขอนี้ไปส่วนกลาง', exact: true }).waitFor()
    }
    const execute = async () => {
      result.Phase = 'login'; const readiness = await login(setup, true)
      await panel().waitFor()
      const ids = []
      result.Phase = 'seed-through-api'
      for (let i = 0; i < 22; i++) {
        const id = randomUUID(); ids.push(id)
        const accepted = await api('POST', '/api/v1/ordering/manual-drawer/requests', { schemaVersion: 1, commandRequestId: id,
          storeSessionId: readiness.storeSessionId, shiftId: readiness.shiftId, pin: setup.pin })
        check(accepted?.status === 200, 'fixture-api-accepted')
      }
      const before = fingerprint(), writesBefore = writes
      result.Phase = 'delivery-overview'
      await inspectOverview()
      result.Phase = 'audit-delivery'
      await refreshAudit(); await auditPanel().getByText(/ยังไม่ยืนยันจากส่วนกลาง: 22/).waitFor()
      const audit = await api('GET', auditPath)
      check(audit?.status === 200 && audit.cache === 'no-store' && audit.body.pendingCount === 22 && audit.body.leasedCount === 0 && audit.body.deliveredCount === 0 && audit.body.lastDeliveredAt === null, 'audit-counts-are-durable-not-physical')
      result.Phase = 'history'
      await refresh(); await rows().first().waitFor()
      check(await rows().count() === 20, 'first-page-bounded')
      const publication = rows().first().getByTestId('drawer-history-publication')
      await publication.getByText(/รอยืนยัน 1/).waitFor()
      check((await publication.innerText()).includes('ยืนยันแล้ว 0'), 'history-keeps-physical-and-publication-separate')
      check((await panel().innerText()).includes(ids[21]) && !(await panel().innerText()).includes(ids[0]), 'newest-first-page')
      await more().click(); await rows().nth(21).waitFor()
      check(await rows().count() === 22 && (await panel().innerText()).includes(ids[0]), 'next-page-no-duplicates')
      result.Phase = 'publication-filter'
      await panel().getByLabel('การส่งประวัติ', { exact: true }).selectOption('Pending')
      await rows().nth(19).waitFor()
      const pendingPage = await api('GET', historyPath + '?limit=20&publication=Pending')
      check(pendingPage?.status === 200 && pendingPage.body.publication === 'Pending' && pendingPage.body.items.length === 20 &&
        pendingPage.body.items.every(item => item.auditDelivery.pendingCount > 0), 'pending-filter-is-server-confirmed')
      await more().click(); await rows().nth(21).waitFor()
      check(await rows().count() === 22, 'pending-filter-pages-remain-scoped')
      await panel().getByLabel('การส่งประวัติ', { exact: true }).selectOption('Delivered')
      await panel().getByText('ยังไม่มีรายการยืนยันครบในตัวกรองนี้', { exact: true }).waitFor()
      const deliveredPage = await api('GET', historyPath + '?limit=20&publication=Delivered')
      check(deliveredPage?.status === 200 && deliveredPage.body.publication === 'Delivered' && deliveredPage.body.items.length === 0 &&
        await rows().count() === 0, 'delivered-filter-empty-is-not-all-history')
      await panel().getByLabel('การส่งประวัติ', { exact: true }).selectOption('')
      await rows().nth(19).waitFor(); await more().click(); await rows().nth(21).waitFor()
      check(await rows().count() === 22, 'all-filter-restores-owned-pages')
      await inspect(ids[21])
      check((await rows().first().innerText()).includes('Pending'), 'durable-timeline-visible')
      if (caseName === 'Reload' || caseName === 'BranchRestart') {
        if (caseName === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'restarted-fixture') }
        await page.reload(); await login(setup, false); await rows().first().waitFor()
        check(await rows().count() === 20 && (await panel().innerText()).includes(ids[21]), 'history-restored-first-page')
        await inspect(ids[21])
        await inspectOverview()
      }
      if (caseName === 'SourceFailure') {
        await page.route('**/delivery-overview', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }))
        const unavailable = page.waitForResponse(response => new URL(response.url()).pathname === overviewPath && response.status() === 503)
        await button('อ่านสถานะใหม่').click()
        await (await unavailable).finished()
        await dataSidebar().locator('div').filter({ has: page.getByText('Data Sent', { exact: true }) }).getByText('อ่านข้อมูลไม่ได้', { exact: true }).waitFor()
        await overviewPanel().getByText('ยังยืนยันภาพรวมทุกคิวไม่ได้ ไม่ใช้เวลาธุรกรรมเดิมแทนจำนวนรายงานที่ค้างอยู่', { exact: true }).waitFor()
        check(!(await dataSidebar().innerText()).includes('ประวัติลิ้นชักรอ 22'), 'overview-failure-clears-stale-drawer-counts')
        await page.unroute('**/delivery-overview')
        await inspectOverview()
        await rows().first().waitFor()
        await inspect(ids[21])
        const detailPanel = rows().first().getByRole('region', { name: 'การส่งประวัติคำขอนี้ไปส่วนกลาง', exact: true })
        const detailGlob = '**/manual-drawer/requests/*/audit-delivery'
        await page.route(detailGlob, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }))
        await detailPanel.getByRole('button', { name: 'อ่านการส่งประวัติคำขอนี้ใหม่', exact: true }).click(); await detailPanel.getByRole('alert').waitFor()
        await page.unroute(detailGlob)
        const recovered = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/requests/' + ids[21] + '/audit-delivery'))
        await detailPanel.getByRole('button', { name: 'อ่านการส่งประวัติคำขอนี้ใหม่', exact: true }).click(); check((await recovered).status() === 200, 'inspection-recovers-after-failure')
        await page.route('**/manual-drawer/history**', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }))
        await page.route('**/manual-drawer/audit-delivery', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }))
        await refreshAudit(); await auditPanel().getByRole('alert').waitFor()
        check(!(await auditPanel().innerText()).includes('ยังไม่ยืนยันจากส่วนกลาง: 22'), 'audit-failure-clears-counts')
        await page.unroute('**/manual-drawer/audit-delivery'); await refreshAudit(); await auditPanel().getByText(/ยังไม่ยืนยันจากส่วนกลาง: 22/).waitFor()
        await refresh(); await panel().getByRole('alert').waitFor()
        check(await rows().count() === 0 && !(await panel().innerText()).includes(ids[21]), 'failure-clears-stale-history')
        await page.unroute('**/manual-drawer/history**'); await refresh(); await rows().first().waitFor()
        check(await rows().count() === 20, 'history-recovers-after-failure')
      }
      if (caseName === 'OwnerIsolation') {
        await panel().getByLabel('การส่งประวัติ', { exact: true }).selectOption('Pending'); await rows().first().waitFor()
        await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false)
        check(await panel().getByLabel('การส่งประวัติ', { exact: true }).inputValue() === '', 'new-owner-starts-unfiltered')
        const foreign = await api('GET', historyPath)
        const foreignAudit = await api('GET', auditPath)
        check(foreignAudit?.status === 200 && foreignAudit.body.pendingCount === 0 && foreignAudit.body.deliveredCount === 0, 'other-employee-audit-counts-hidden')
        await inspectOverview() // Branch aggregates remain visible without exposing another employee's requests.
        check(foreign?.status === 200 && foreign.body.items.length === 0, 'other-employee-has-no-history')
        check((await api('GET', '/api/v1/ordering/manual-drawer/requests/' + ids[0]))?.status === 404, 'other-employee-no-detail')
        check((await api('GET', '/api/v1/ordering/manual-drawer/requests/' + ids[21] + '/audit-delivery'))?.status === 404, 'foreign-inspection-hidden')
        check(!(await panel().innerText()).includes(ids[21]), 'previous-owner-hidden')
        await button('ล็อกหน้าจอ').click(); await login(setup, false); await rows().first().waitFor()
        check(await rows().count() === 20 && (await panel().innerText()).includes(ids[21]), 'original-owner-restored')
      }
      const status = await api('GET', historyPath)
      check(status?.status === 200 && status.cache === 'no-store', 'history-no-store')
      check(status.body.schemaVersion === 1 && status.body.publication === null && status.body.items.length === 20 && status.body.items.every(item =>
        item.auditDelivery?.totalCount === 1 && item.auditDelivery.pendingCount === 1 && item.auditDelivery.deliveredCount === 0 &&
        item.auditDelivery.leasedCount === 0 && item.auditDelivery.lastAcknowledgedAt === null), 'history-publication-summary-is-owned-current-evidence')
      check(!/"(?:pin|profile|host|port|pulse|workerId|leaseToken)"/i.test(JSON.stringify(status.body)), 'no-private-history-fields')
      check(writes === writesBefore, 'no-history-command-writes'); check(fingerprint() === before, 'history-business-read-only'); check(lockWrites === (caseName === 'OwnerIsolation' ? 2 : 0), 'explicit-session-locks-only')
      check(await button('🔒 เปิดลิ้นชักด้วยตนเอง').isDisabled(), 'hardware-control-stays-disabled')
      check(!errors.length && !external.length, 'isolated-browser')
      result.State = 'Passed'; result.Phase = 'completed'; result.OriginalBusinessUnchanged = true; result.HardwareFree = true
    }
    await Promise.race([execute(), new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error()), 180000) })])
  } catch { result.State = 'Failed'; process.exitCode = 1 }
  finally {
    clearTimeout(watchdog)
    try { await browser?.close(); await stopHost() } catch { result.State = 'Failed'; result.Phase = 'process-cleanup'; process.exitCode = 1 }
    try { if (existsSync(directory)) { const root = await realpath(tmpdir()), target = await realpath(directory), info = await lstat(directory); check(!info.isSymbolicLink() && /^[0-9a-f]{32}$/.test(fixtureId) && target.toLowerCase().startsWith((root + sep).toLowerCase()) && basename(target) === 'pc-pos-browser-' + fixtureId, 'safe-cleanup'); await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } }
    catch { result.State = 'Failed'; result.Phase = 'directory-cleanup'; process.exitCode = 1 }
    console.log('DRAWER_HISTORY_RESULT_JSON: ' + JSON.stringify(result))
  }
}
if (require.main === module) run(process.argv[2], process.argv[3])
module.exports = { cases }
