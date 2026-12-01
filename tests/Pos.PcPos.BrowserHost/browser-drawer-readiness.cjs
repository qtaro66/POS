const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createInterface } = require('node:readline')
const { resolve, join, sep, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { existsSync } = require('node:fs')
const { realpath, lstat, rm } = require('node:fs/promises')
const { once } = require('node:events')

const cases = ['Configured', 'Missing', 'Failure', 'Reload']
const origin = 'https://127.0.0.1:17443'
async function bounded(promise, phase) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(phase)), 30000) })]) }
  finally { clearTimeout(timer) }
}
async function run(dist, caseName) {
  const result = { Case: caseName, State: 'Failed', EdgeVersion: null, Phase: 'arguments', Assertions: 0, OriginalBusinessUnchanged: false, HardwareFree: false }
  const fixtureId = randomUUID().replaceAll('-', ''), directory = join(tmpdir(), 'pc-pos-browser-' + fixtureId)
  let host, browser, page, watchdog, writes = 0, reads = 0
  const errors = [], external = [], badCache = []
  function check(value, code) { try { assert.ok(value) } catch { result.Phase = code; throw new Error(code) } result.Assertions++ }
  function fingerprint() {
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(join(directory, 'branch.db'), { readOnly: true })
    const names = ['cash_sales', 'table_sessions', 'table_session_audit', 'command_receipts', 'order_batches', 'order_lines',
      'production_order_snapshots', 'print_jobs', 'print_attempts', 'rendered_print_payloads', 'store_lifecycle_commands',
      'store_lifecycle_sessions', 'store_lifecycle_cash_snapshots', 'cloud_sync_outbox', 'manual_drawer_events', 'manual_drawer_requests', 'manual_drawer_audit', 'manual_drawer_sync_outbox', 'manual_drawer_delivery', 'printer_profiles', 'printer_profile_audit',
      'kitchen_reprint_snapshots', 'kitchen_reprint_requests', 'kitchen_reprint_audit']
    try { return createHash('sha256').update(JSON.stringify(names.map(name => [name, db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()]))).digest('hex') }
    finally { db.close() }
  }
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const panel = () => page.getByRole('region', { name: 'ความพร้อมลิ้นชักเงิน', exact: true })
  async function login(pin, pairing) {
    if (pairing) { await page.goto(origin); await page.getByLabel('ลิงก์จับคู่เครื่อง').fill(pairing); await button('จับคู่เครื่อง').click() }
    await page.getByLabel('PIN', { exact: true }).fill(pin); await button('เข้าสู่ระบบ').click()
    await button('สถานะระบบ').click()
  }
  async function readyRead(action) {
    const pending = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/ordering/manual-drawer/readiness')
    await action(); const response = await pending; check(response.status() === 200, 'read-succeeded')
    return response.json()
  }
  try {
    check(cases.includes(caseName) && existsSync(join(resolve(dist), 'index.html')), 'valid-arguments')
    result.Phase = 'fixture'
    const child = spawn('dotnet', [resolve(__dirname, 'bin/Debug/net10.0/Pos.PcPos.BrowserHost.dll'), resolve(dist), fixtureId],
      { env: { ...process.env, POS_BROWSER_HISTORY_FIXTURE: '1', POS_BROWSER_REPRINT_FIXTURE: '0', POS_BROWSER_REPRINT_HISTORY_FIXTURE: '0', POS_BROWSER_ALTERNATE_BRANCH: '0', POS_BROWSER_DRAWER_READINESS_FIXTURE: caseName === 'Missing' ? '0' : '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
    host = { child, closed: once(child, 'close').catch(() => []) }
    const setup = await bounded(new Promise(done => {
      let pin, pairing
      const lines = createInterface({ input: child.stdout })
      lines.on('line', line => {
        if (line.startsWith('Fixture PIN: ')) pin = line.slice(13)
        if (line.startsWith('Fixture pairing: ')) pairing = line.slice(17)
        if (pin && pairing) done({ pin, pairing })
      })
      child.stderr.resume(); child.on('close', () => { lines.close(); done(null) }); child.on('error', () => done(null))
    }), 'fixture-timeout')
    check(!!setup, 'fixture-ready')
    const { chromium } = require('playwright')
    browser = await chromium.launch({ channel: 'msedge', headless: true }); result.EdgeVersion = browser.version()
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' })
    await context.route('**/*', route => { if (new URL(route.request().url()).origin !== origin) { external.push(1); return route.abort() } return route.continue() })
    page = await context.newPage(); page.setDefaultTimeout(20000)
    page.on('pageerror', () => errors.push(1))
    page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/v1/ordering/') && r.method() !== 'GET') writes++ })
    page.on('response', r => { if (new URL(r.url()).pathname === '/api/v1/ordering/manual-drawer/readiness') { reads++; if (r.headers()['cache-control'] !== 'no-store') badCache.push(1) } })
    const execute = async () => {
      result.Phase = 'login'
      const value = await readyRead(() => login(setup.pin, setup.pairing))
      const before = fingerprint()
      result.Phase = 'readiness'
      check(value.configurationReady === (caseName !== 'Missing') && value.commandAvailable === false && value.hardwareStatus === 'Unknown', 'configured-is-not-dispatch')
      check(value.storeOpen && value.shiftOpen, 'fixture-open-context')
      if (caseName === 'Missing') check(value.blockers.includes('CashierPrinterMissing'), 'missing-cashier-blocked')
      await button('🔒 เปิดลิ้นชักด้วยตนเอง', panel()).waitFor()
      check(await button('🔒 เปิดลิ้นชักด้วยตนเอง', panel()).isDisabled(), 'no-dispatch-action')
      check((await panel().innerText()).includes('Unknown') && (await panel().innerText()).includes('ยังไม่เปิดใช้คำสั่ง'), 'physical-unknown-explained')
      check(await panel().locator('input[type=password]').count() === 0, 'no-pin-form')
      if (caseName === 'Reload') {
        result.Phase = 'reload'; await page.reload(); await readyRead(() => login(setup.pin))
        check(await button('🔒 เปิดลิ้นชักด้วยตนเอง', panel()).isDisabled(), 'reload-remains-read-only')
      } else if (caseName === 'Failure') {
        result.Phase = 'foreign-response'
        const pattern = '**/api/v1/ordering/manual-drawer/readiness'
        await page.route(pattern, async route => {
          const response = await route.fetch(), body = await response.json(); body.branchId = 'FOREIGN'
          await route.fulfill({ status: 200, headers: { ...response.headers(), 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) })
        })
        await button('อ่านความพร้อมลิ้นชักใหม่', panel()).click(); await panel().getByRole('alert').waitFor()
        await page.unroute(pattern)
        await readyRead(() => button('อ่านความพร้อมลิ้นชักใหม่', panel()).click())
      } else await readyRead(() => button('อ่านความพร้อมลิ้นชักใหม่', panel()).click())
      result.Phase = 'invariants'
      check(reads >= 2 && writes === 0, 'get-only')
      check(fingerprint() === before, 'business-unchanged')
      check(!errors.length && !external.length && !badCache.length, 'isolated-browser')
      result.OriginalBusinessUnchanged = true; result.HardwareFree = true; result.State = 'Passed'; result.Phase = 'completed'
    }
    await Promise.race([execute(), new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error()), 180000) })])
  } catch { result.State = 'Failed'; process.exitCode = 1 }
  finally {
    clearTimeout(watchdog)
    try { await browser?.close() } catch { result.State = 'Failed'; result.Phase = 'browser-cleanup'; process.exitCode = 1 }
    try { if (host) { if (host.child.exitCode === null && host.child.signalCode === null) host.child.kill(); await bounded(host.closed, 'shutdown') } }
    catch { result.State = 'Failed'; result.Phase = 'host-cleanup'; process.exitCode = 1 }
    try {
      if (existsSync(directory)) {
        const root = await realpath(tmpdir()), target = await realpath(directory), info = await lstat(directory)
        check(!info.isSymbolicLink() && /^[0-9a-f]{32}$/.test(fixtureId) && target.toLowerCase().startsWith((root + sep).toLowerCase()) && basename(target) === 'pc-pos-browser-' + fixtureId, 'safe-cleanup')
        await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    } catch { result.State = 'Failed'; result.Phase = 'directory-cleanup'; process.exitCode = 1 }
    console.log('DRAWER_RESULT_JSON: ' + JSON.stringify(result))
  }
}
if (require.main === module) run(process.argv[2], process.argv[3])
module.exports = { cases }
