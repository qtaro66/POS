const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createInterface } = require('node:readline')
const { resolve, join, sep, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { existsSync } = require('node:fs')
const { realpath, lstat, rm } = require('node:fs/promises')
const { once } = require('node:events')
const cases = ['Queue', 'Replay', 'LostResponse', 'BranchRestart']
const origin = 'https://127.0.0.1:17443'
async function bounded(promise) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error()), 30000) })]) }
  finally { clearTimeout(timer) }
}
async function run(dist, caseName) {
  const result = { Case: caseName, State: 'Failed', EdgeVersion: null, Phase: 'arguments', Assertions: 0, OriginalBusinessUnchanged: false, HardwareFree: false }
  const fixtureId = randomUUID().replaceAll('-', ''), directory = join(tmpdir(), 'pc-pos-browser-' + fixtureId)
  let browser, host, page, headersPromise, watchdog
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
      'kitchen_reprint_snapshots', 'kitchen_reprint_requests', 'kitchen_reprint_audit'].map(name => [name, db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()]))).digest('hex'))
  }
  function counts() { return read(db => ['manual_drawer_events', 'manual_drawer_requests', 'manual_drawer_audit', 'manual_drawer_sync_outbox', 'manual_drawer_delivery'].map(name => db.prepare('SELECT count(*) AS n FROM ' + name).get().n)) }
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
    page.on('request', request => { if (new URL(request.url()).pathname === '/api/v1/ordering/manual-drawer/readiness') headersPromise = request.allHeaders().then(all => ({ authorization: all.authorization, 'x-pos-employee-session': all['x-pos-employee-session'] })) })
    const execute = async () => {
      result.Phase = 'login'; const readiness = await login(setup, true)
      check(readiness.configurationReady && !readiness.commandAvailable && readiness.hardwareStatus === 'Unknown', 'queue-is-not-live-hardware')
      check(await button('🔒 เปิดลิ้นชักด้วยตนเอง').isDisabled(), 'ui-remains-disabled')
      const before = fingerprint(), commandId = randomUUID()
      const request = { schemaVersion: 1, commandRequestId: commandId, storeSessionId: readiness.storeSessionId, shiftId: readiness.shiftId, pin: setup.pin }
      const path = '/api/v1/ordering/manual-drawer/requests'
      result.Phase = 'queue'
      if (caseName === 'LostResponse') {
        await page.route('**' + path, async route => { const response = await route.fetch(); check(response.status() === 200, 'accepted-before-response-loss'); await route.abort('failed') })
        check(await api('POST', path, request) === null, 'response-lost'); await page.unroute('**' + path)
      } else {
        const accepted = await api('POST', path, request); check(accepted?.status === 200 && accepted.cache === 'no-store', 'queue-accepted')
        check(accepted.body.requestId === commandId && accepted.body.storeSessionId === readiness.storeSessionId && accepted.body.shiftId === readiness.shiftId, 'receipt-bound')
        if (caseName === 'Replay') { const replay = await api('POST', path, { ...request, commandRequestId: commandId.toUpperCase() }); check(replay?.status === 200 && JSON.stringify(replay.body) === JSON.stringify(accepted.body), 'replay-same-receipt') }
      }
      if (caseName === 'BranchRestart') { result.Phase = 'branch-restart'; await stopHost(); setup = await startHost(); check(!!setup, 'restarted-fixture'); await page.reload(); await login(setup, false) }
      else if (caseName === 'LostResponse') { await page.reload(); await login(setup, false) }
      result.Phase = 'status'
      const status = await api('GET', path + '/' + commandId)
      check(status?.status === 200 && status.cache === 'no-store' && status.body.status === 'Pending' && status.body.attemptCount === 0 && status.body.receipt.requestId === commandId, 'pending-status-recovered')
      check(counts().every(n => n === 1), 'one-atomic-event-ledger-audit-outbox')
      const publicJson = JSON.stringify(status.body)
      check(!/"(?:pin|profile|host|port|pulse|workerId|leaseToken)"/i.test(publicJson), 'no-private-response-fields')
      check(fingerprint() === before, 'original-business-unchanged')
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
    console.log('DRAWER_QUEUE_RESULT_JSON: ' + JSON.stringify(result))
  }
}
if (require.main === module) run(process.argv[2], process.argv[3])
module.exports = { cases }
