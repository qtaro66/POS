const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createInterface } = require('node:readline')
const { resolve, join, sep, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { existsSync } = require('node:fs')
const { realpath, lstat, rm } = require('node:fs/promises')
const { once } = require('node:events')
const cases = [
  'CashTimeout', 'TotalsTimeout', 'StoreTimeout', 'FloorTimeout', 'QueueTimeout', 'SoldOutTimeout',
  'CashRefresh', 'TotalsRefresh', 'StoreRefresh', 'RosterRefresh', 'QueueRefresh', 'SoldOutSearch',
  'TablesTimeout', 'PaymentDetail', 'CancellationList', 'CancellationDetail',
  'CashLeave', 'QueueLock', 'SoldOutReplace', 'ReadOnly',
]
const origin = 'https://127.0.0.1:17443'
async function bounded(promise) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error()), 30000) })]) }
  finally { clearTimeout(timer) }
}
async function run(dist, caseName) {
  const result = { Case: caseName, State: 'Failed', EdgeVersion: null, Phase: 'arguments', Assertions: 0, HomeReadRecoveryInvariantsPreserved: false, HardwareFree: false }
  const fixtureId = randomUUID().replaceAll('-', ''), directory = join(tmpdir(), 'pc-pos-browser-' + fixtureId)
  let browser, host, page, watchdog
  const errors = [], external = []
  function check(value, phase) { try { assert.ok(value) } catch { result.Phase = phase; throw new Error(phase) } result.Assertions++ }
  function read(action) {
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(join(directory, 'branch.db'), { readOnly: true, timeout: 5000 })
    try { return action(db) } finally { db.close() }
  }
  function fingerprint() {
    return read(db => createHash('sha256').update(JSON.stringify(['simulated_cash_receipt_jobs', 'cash_sales', 'table_sessions', 'table_session_audit', 'command_receipts',
      'order_batches', 'order_lines', 'production_order_snapshots', 'print_jobs', 'print_attempts', 'rendered_print_payloads',
      'store_lifecycle_commands', 'store_lifecycle_sessions', 'store_lifecycle_cash_snapshots', 'cloud_sync_outbox', 'printer_profiles',
      'kitchen_reprint_snapshots', 'kitchen_reprint_requests', 'kitchen_reprint_audit',
      'cancel_bill_commands', 'draft_price_authorizations', 'draft_price_consumptions', 'price_override_commands', 'discount_commands', 'table_session_billing_policy', 'order_line_options', 'transfer_items_commands', 'transfer_items_lines', 'transfer_notice_events', 'transfer_notice_outbox',
      'transfer_notice_attempts', 'change_table_requests', 'master_data_table_registries', 'master_data_tables', 'master_data_packages'].map(name => [name, db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()]))).digest('hex'))
  }
  function rows(name) { return read(db => db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()) }
  async function startHost() {
    const payment = caseName === 'TablesTimeout' || caseName === 'PaymentDetail'
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('POS_BROWSER_')))
    env.POS_BROWSER_HISTORY_FIXTURE = '1'
    if (payment) env.POS_BROWSER_HOME_PAYMENT_FIXTURE = '1'
    else env.POS_BROWSER_HOME_CANCELLATION_CASE = 'Requested'
    const child = spawn('dotnet', [resolve(__dirname, 'bin/Debug/net10.0/Pos.PcPos.BrowserHost.dll'), resolve(dist), fixtureId],
      { windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] })
    host = { child, closed: once(child, 'close').catch(() => []) }
    return bounded(new Promise(done => {
      let pin, pairing, secondPairing
      const lines = createInterface({ input: child.stdout })
      lines.on('line', line => { if (line.startsWith('Fixture PIN: ')) pin = line.slice(13); if (line.startsWith('Fixture pairing: ')) pairing = line.slice(17); if (line.startsWith('Fixture second pairing: ')) secondPairing = line.slice(24); if (pin && pairing && secondPairing) done({ pin, pairing, secondPairing }) })
      child.stderr.resume(); child.on('close', () => { lines.close(); done(null) }); child.on('error', () => done(null))
    }))
  }
  async function stopHost() { if (host) { const old = host; host = null; if (old.child.exitCode === null && old.child.signalCode === null) old.child.kill(); await bounded(old.closed) } }
  const button = name => page.getByRole('button', { name, exact: true })
  async function login(setup) {
    await page.goto(origin)
    await page.getByLabel('ลิงก์จับคู่เครื่อง').fill(setup.pairing)
    await button('จับคู่เครื่อง').click()
    await page.getByLabel('PIN', { exact: true }).fill(setup.pin); await button('เข้าสู่ระบบ').click()
    await button('โต๊ะ').click()
  }

  // The seed is the only fixture write after login. Reuse the local Branch identity only in memory.
  async function seedSoldOut(request) {
    const headers = await request.allHeaders()
    const response = await page.request.post(origin + '/api/v1/ordering/sold-out/adjustments', {
      headers: { authorization: headers.authorization, 'x-pos-employee-session': headers['x-pos-employee-session'] },
      data: { operationId: randomUUID(), sellableItemId: 'ITEM-1', expectedSoldOut: false, soldOut: true },
      maxRedirects: 0,
    })
    check(response.status() === 200 && (await response.json()).outcome === 'Applied', 'synthetic-sold-out-seeded')
  }
  try {
    check(cases.includes(caseName) && existsSync(join(resolve(dist), 'index.html')), 'valid-arguments')
    result.Phase = 'fixture'; const setup = await startHost(); check(!!setup, 'fixture-ready')
    const { chromium } = require('playwright'); browser = await chromium.launch({ channel: 'msedge', headless: true }); result.EdgeVersion = browser.version()
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' })
    await context.route('**/*', route => { if (new URL(route.request().url()).origin !== origin) { external.push(1); return route.abort() } return route.continue() })
    page = await context.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', () => errors.push(1))
    const execute = async () => {
      await require('./browser-home-read-recovery-scenarios.cjs').execute({ page, setup, login, seedSoldOut, button, check, rows, fingerprint, result })
      check(!errors.length && !external.length, 'isolated-browser')
    }
    await Promise.race([execute(), new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error()), 180000) })])
  } catch (error) {
    // Classify known failures without exposing DOM, request bodies or credentials.
    if (error?.errcode === 5 || error?.errcode === 6) result.Phase += '-sqlite-busy'
    else if (typeof error?.message === 'string' && error.message.includes('strict mode violation')) result.Phase += '-ambiguous'
    else if (error?.name === 'TimeoutError') result.Phase += '-timeout'
    result.State = 'Failed'; process.exitCode = 1
  }
  finally {
    clearTimeout(watchdog)
    try { await browser?.close(); await stopHost() } catch { result.State = 'Failed'; result.Phase = 'process-cleanup'; process.exitCode = 1 }
    try { if (existsSync(directory)) { const root = await realpath(tmpdir()), target = await realpath(directory), info = await lstat(directory); check(!info.isSymbolicLink() && /^[0-9a-f]{32}$/.test(fixtureId) && target.toLowerCase().startsWith((root + sep).toLowerCase()) && basename(target) === 'pc-pos-browser-' + fixtureId, 'safe-cleanup'); await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } }
    catch { result.State = 'Failed'; result.Phase = 'directory-cleanup'; process.exitCode = 1 }
    console.log('HOME_READ_RECOVERY_RESULT_JSON: ' + JSON.stringify(result))
  }
}
if (require.main === module) run(process.argv[2], process.argv[3])
module.exports = { cases }
