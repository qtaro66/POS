const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createInterface } = require('node:readline')
const { resolve, join, sep, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { existsSync } = require('node:fs')
const { realpath, lstat, rm } = require('node:fs/promises')
const { once } = require('node:events')
const cases = ['MixedPaging', 'Reload', 'BranchRestart', 'SourceFailure', 'FilterRace', 'OwnerIsolation']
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
  const errors = [], external = [], historyReads = []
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
      { env: { ...process.env, POS_BROWSER_HISTORY_FIXTURE: '1', POS_BROWSER_REPRINT_FIXTURE: '0', POS_BROWSER_REPRINT_HISTORY_FIXTURE: '0', POS_BROWSER_ALTERNATE_BRANCH: '0', POS_BROWSER_DRAWER_READINESS_FIXTURE: '1', POS_BROWSER_DRAWER_QUEUE_FIXTURE: '1', POS_BROWSER_DRAWER_PUBLICATION_FIXTURE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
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
    page.on('request', request => { const url = new URL(request.url()); if (url.pathname === '/api/v1/ordering/manual-drawer/history') historyReads.push(url.searchParams.get('publication')); if (url.pathname.startsWith('/api/v1/ordering/') && request.method() !== 'GET') { if (url.pathname === '/api/v1/ordering/session/end') lockWrites++; else writes++; } if (url.pathname === '/api/v1/ordering/manual-drawer/readiness') headersPromise = request.allHeaders().then(all => ({ authorization: all.authorization, 'x-pos-employee-session': all['x-pos-employee-session'] })) })
    const panel = () => page.getByRole('region', { name: 'ประวัติคำขอลิ้นชักของเครื่องนี้', exact: true })
    const rows = () => panel().getByTestId('manual-drawer-history-item')
    async function refresh() {
      const response = page.waitForResponse(r => new URL(r.url()).pathname === historyPath)
      await panel().getByRole('button', { name: 'อ่านประวัติคำขอลิ้นชักใหม่', exact: true }).click()
      await (await response).finished()
    }
    const more = () => panel().getByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม', exact: true })
    const auditPath = '/api/v1/ordering/manual-drawer/audit-delivery'
    const historyPath = '/api/v1/ordering/manual-drawer/history'
    const overviewPath = '/api/v1/ordering/delivery-overview'
    const selector = () => panel().getByLabel('การส่งประวัติ', { exact: true })
    const outcome = () => panel().getByLabel('สถานะคำสั่งลิ้นชัก', { exact: true })
    const id = index => '10000000-0000-4000-8000-' + String(index).padStart(12, '0')
    const range = (high, low) => Array.from({ length: high - low + 1 }, (_, index) => id(high - index))
    const idsOnPage = () => rows().evaluateAll(elements => elements.map(element => element.textContent.match(/10000000-0000-4000-8000-\d{12}/)[0]))
    const filtered = publication => historyPath + '?limit=20&publication=' + publication
    async function choose(publication) {
      const response = page.waitForResponse(r => new URL(r.url()).pathname === historyPath &&
        new URL(r.url()).searchParams.get('publication') === (publication || null))
      await selector().selectOption(publication)
      const actual = await response
      await actual.finished()
      return actual
    }
    async function expectRows(expected, phase) {
      if (expected.length) await rows().nth(expected.length - 1).waitFor()
      if (expected.length) await rows().first().getByText(new RegExp(expected[0])).waitFor()
      check(JSON.stringify(await idsOnPage()) === JSON.stringify(expected), phase)
    }
    async function pages(publication, high, low) {
      const selectedStatus = await outcome().inputValue()
      const response = await choose(publication), body = await response.json()
      check(response.status() === 200 && response.headers()['cache-control'] === 'no-store' &&
        body.schemaVersion === 1 && body.publication === (publication || null) && body.status === (selectedStatus || null) && body.items.length === 20, 'filtered-wire-echo-no-store')
      check(body.items.every(item => item.status === 'Unknown' && item.attemptCount === 1 && item.transitions.length === 3 &&
        (publication !== 'Delivered' || item.auditDelivery.pendingCount === 0 && item.auditDelivery.deliveredCount === 3) &&
        (publication !== 'Pending' || item.auditDelivery.pendingCount > 0)), 'wire-publication-is-not-physical-outcome')
      await expectRows(range(high, high - 19), 'first-page-membership-before-limit')
      let cursor = body.nextCursor, loaded = body.items.length
      while (await more().count()) {
        const response = page.waitForResponse(r => new URL(r.url()).pathname === historyPath &&
          new URL(r.url()).searchParams.get('cursor') === cursor &&
          new URL(r.url()).searchParams.get('publication') === (publication || null))
        await more().click()
        const actual = await response, next = await actual.json()
        check(actual.status() === 200 && actual.headers()['cache-control'] === 'no-store' && next.publication === (publication || null) && next.status === (selectedStatus || null) &&
          next.items.length > 0 && next.items.length <= 20 && next.nextCursor !== cursor, 'subsequent-page-keeps-filter-cursor-no-store')
        const last = Math.max(low, high - loaded - next.items.length + 1)
        check(JSON.stringify(next.items.map(item => item.receipt.requestId)) === JSON.stringify(range(high - loaded, last)), 'subsequent-wire-membership')
        loaded += next.items.length; cursor = next.nextCursor
        await page.waitForFunction(() => !document.querySelector('section[aria-label="ประวัติคำขอลิ้นชักของเครื่องนี้"]')?.getAttribute('aria-busy')?.includes('true'))
      }
      await expectRows(range(high, low), 'complete-filter-pages-without-duplicates')
      check(await more().count() === 0 && await selector().inputValue() === publication, 'filter-retained-to-end')
      return body
    }
    async function inspectDelivered(requestId) {
      const path = '/api/v1/ordering/manual-drawer/requests/' + requestId + '/audit-delivery'
      const response = page.waitForResponse(r => new URL(r.url()).pathname === path)
      await rows().first().getByRole('button', { name: 'ดูลำดับสถานะคำขอนี้', exact: true }).click()
      const actual = await response, body = await actual.json()
      check(actual.status() === 200 && body.eventStatus === 'Unknown' && body.eventAttemptCount === 1 &&
        body.items.length === 3 && body.items.every(item => item.deliveryStatus === 'Delivered' && item.acknowledgedAt !== null), 'unknown-detail-has-all-acknowledgements')
      await rows().first().getByText('อาจส่งคำสั่งแล้ว จึงไม่ส่งซ้ำอัตโนมัติ', { exact: true }).waitFor()
      await rows().first().getByTestId('drawer-history-publication').getByText(/รอยืนยัน 0 · ยืนยันแล้ว 3/).waitFor()
      check(await rows().first().getByRole('button').count() === 2, 'inspection-has-no-retry-action')
    }
    const execute = async () => {
      result.Phase = 'login'; await login(setup, true); await rows().nth(19).waitFor()
      const before = fingerprint(), writesBefore = writes
      check(read(db => db.prepare('SELECT COUNT(*) AS count FROM manual_drawer_requests').get().count) === 46, 'seed-exactly-once')
      check(read(db => db.prepare("SELECT COUNT(*) AS count FROM manual_drawer_events WHERE status='Unknown' AND attempt_count=1").get().count) === 46, 'synthetic-unknown-ledger-only')
      check(read(db => db.prepare('SELECT COUNT(*) AS count FROM manual_drawer_audit').get().count) === 138, 'three-transitions-per-request')
      check(await selector().inputValue() === '', 'default-is-all')
      result.Phase = 'mixed-paging'
      const pending = await pages('Pending', 46, 24)
      const partial = rows().last().getByTestId('drawer-history-publication')
      await partial.getByText(/รอยืนยัน 2 · ยืนยันแล้ว 1 · อยู่ระหว่างส่ง 1/).waitFor()
      const delivered = await pages('Delivered', 23, 1)
      await inspectDelivered(id(23))
      await pages('', 46, 1)
      result.Phase = 'combined-outcome-filter'
      let selected = page.waitForResponse(r => new URL(r.url()).pathname === historyPath && new URL(r.url()).searchParams.get('status') === 'Unknown')
      await outcome().selectOption('Unknown'); await (await selected).finished()
      await expectRows(range(46, 27), 'unknown-outcome-selects-current-ledger')
      await pages('Pending', 46, 24); await pages('Delivered', 23, 1)
      await refresh(); await expectRows(range(23, 4), 'combined-refresh-retains-first-page')
      check(await outcome().inputValue() === 'Unknown' && await selector().inputValue() === 'Delivered', 'combined-refresh-retains-both-filters')
      const combined = await api('GET', filtered('Delivered') + '&status=Unknown')
      check(combined?.status === 200 && combined.body.status === 'Unknown' && combined.body.publication === 'Delivered', 'combined-wire-echo')
      check((await api('GET', filtered('Delivered') + '&cursor=' + encodeURIComponent(combined.body.nextCursor)))?.status === 400, 'outcome-cursor-cannot-drop-status')
      selected = page.waitForResponse(r => new URL(r.url()).pathname === historyPath && new URL(r.url()).searchParams.get('status') === 'Pending')
      await outcome().selectOption('Pending'); const empty = await (await selected).json()
      await panel().getByText('ยังไม่มีรายการตามสถานะคำสั่งและตัวกรองที่เลือก', { exact: true }).waitFor()
      check(empty.status === 'Pending' && empty.publication === 'Delivered' && empty.items.length === 0 && await rows().count() === 0, 'combined-empty-is-not-unfiltered-history')
      await panel().getByRole('button', { name: 'ล้างตัวกรองประวัติ', exact: true }).click()
      await expectRows(range(46, 27), 'explicit-clear-restores-all')
      check(await outcome().inputValue() === '' && await selector().inputValue() === '', 'explicit-clear-resets-both-filters')
      const totals = await api('GET', auditPath)
      check(totals?.status === 200 && totals.cache === 'no-store' && totals.body.pendingCount === 68 &&
        totals.body.deliveredCount === 70 && totals.body.leasedCount === 1, 'owned-transition-counts-not-request-counts')
      const overview = await api('GET', overviewPath)
      check(overview?.status === 200 && overview.body.drawerAuditDeliveryEnabled === false &&
        overview.body.snapshot.drawerAudits.totalCount === 138 && overview.body.snapshot.drawerAudits.pendingCount === 68 &&
        overview.body.snapshot.drawerAudits.deliveredCount === 70, 'branch-overview-does-not-enable-sender')
      for (const [cursor, publication] of [[pending.nextCursor, 'Delivered'], [delivered.nextCursor, 'Pending'], [delivered.nextCursor, '']]) {
        const rejected = await api('GET', historyPath + '?limit=20&cursor=' + encodeURIComponent(cursor) + (publication ? '&publication=' + publication : ''))
        check(rejected?.status === 400 && rejected.cache === 'no-store', 'cross-filter-cursor-rejected')
      }
      result.Phase = 'filtered-refresh'
      await choose('Delivered'); await expectRows(range(23, 4), 'delivered-first-page-restored')
      await refresh(); await expectRows(range(23, 4), 'refresh-restarts-filtered-first-page')
      check(await selector().inputValue() === 'Delivered', 'local-refresh-retains-filter')
      await button('อ่านสถานะใหม่').click(); await expectRows(range(46, 27), 'global-refresh-starts-new-all-observation')
      check(await selector().inputValue() === '', 'global-refresh-clears-filter')
      await choose('Delivered'); await expectRows(range(23, 4), 'delivered-selected-after-global-refresh')
      if (caseName === 'Reload' || caseName === 'BranchRestart') {
        result.Phase = 'restart'
        if (caseName === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'restarted-host') }
        await page.reload(); await login(setup, false); await expectRows(range(46, 27), 'reload-starts-all')
        check(await selector().inputValue() === '' && await outcome().inputValue() === '', 'reload-clears-filter')
        const continued = await api('GET', filtered('Delivered') + '&cursor=' + encodeURIComponent(delivered.nextCursor))
        check(continued?.status === 200 && continued.body.publication === 'Delivered' &&
          JSON.stringify(continued.body.items.map(item => item.receipt.requestId)) === JSON.stringify(range(3, 1)), 'filtered-cursor-survives-restart')
        await pages('Delivered', 23, 1)
        check(fingerprint() === before, 'restart-does-not-reseed-ledger')
      }
      if (caseName === 'SourceFailure') {
        result.Phase = 'filter-failures'
        for (const fault of ['503', '400', 'missing-echo', 'wrong-echo', 'wrong-membership']) {
          await choose('Pending'); await expectRows(range(46, 27), 'pending-before-fault')
          const glob = '**/manual-drawer/history**'
          await page.route(glob, async route => {
            if (new URL(route.request().url()).searchParams.get('publication') !== 'Delivered') return route.continue()
            if (fault === '503' || fault === '400') return route.fulfill({ status: Number(fault), contentType: 'application/json', body: '{}' })
            const response = await route.fetch(), body = await response.json()
            if (fault === 'missing-echo') delete body.publication
            if (fault === 'wrong-echo') body.publication = 'Pending'
            if (fault === 'wrong-membership') { body.items[0].auditDelivery.pendingCount = 1; body.items[0].auditDelivery.deliveredCount = 2 }
            return route.fulfill({ response, json: body })
          })
          const start = historyReads.length
          await choose('Delivered'); await panel().getByRole('alert').waitFor()
          check(await rows().count() === 0 && await selector().inputValue() === 'Delivered', 'failed-filter-clears-stale-rows')
          check(historyReads.slice(start).length === 1 && historyReads[start] === 'Delivered', 'failed-filter-does-not-fallback-or-retry')
          await page.unroute(glob)
          await refresh(); await expectRows(range(23, 4), 'explicit-filtered-refresh-recovers')
        }
        for (const fault of ['missing-status', 'wrong-status', 'wrong-status-membership']) {
          const glob = '**/manual-drawer/history**'
          await page.route(glob, async route => {
            if (new URL(route.request().url()).searchParams.get('status') !== 'Unknown') return route.continue()
            const response = await route.fetch(), body = await response.json()
            if (fault === 'missing-status') delete body.status
            if (fault === 'wrong-status') body.status = 'Pending'
            if (fault === 'wrong-status-membership') {
              const item = body.items[0]; item.status = 'Pending'; item.attemptCount = 0; item.transitions = [item.transitions[0]]
              item.auditDelivery.totalCount = 1; item.auditDelivery.deliveredCount = 1
            }
            return route.fulfill({ response, json: body })
          })
          await outcome().selectOption('Unknown'); await panel().getByRole('alert').waitFor()
          check(await rows().count() === 0 && await outcome().inputValue() === 'Unknown', 'invalid-outcome-evidence-is-not-successful-history')
          await page.unroute(glob)
          await panel().getByRole('button', { name: 'ล้างตัวกรองประวัติ', exact: true }).click()
          await expectRows(range(46, 27), 'clear-recovers-unsupported-outcome')
          await choose('Delivered'); await expectRows(range(23, 4), 'publication-recovers-after-outcome-fault')
        }
      }
      if (caseName === 'FilterRace') {
        result.Phase = 'late-filter-response'
        let release, observed
        const held = new Promise(done => { release = done }), seen = new Promise(done => { observed = done })
        const glob = '**/manual-drawer/history**'
        let completed
        const finished = new Promise(done => { completed = done })
        await page.route(glob, async route => {
          if (new URL(route.request().url()).searchParams.get('publication') !== 'Pending') return route.continue()
          try { const response = await route.fetch(); observed(); await held; await route.fulfill({ response }) }
          catch { /* The retired browser request can be cancelled by AbortController. */ }
          finally { completed() }
        })
        await selector().selectOption('Pending'); await bounded(seen)
        check(await selector().isEnabled(), 'busy-filter-can-be-replaced')
        await choose('Delivered'); await expectRows(range(23, 4), 'new-filter-finishes-first')
        release(); await bounded(finished); await page.unroute(glob)
        await expectRows(range(23, 4), 'late-response-does-not-restore-old-filter')
        check(await selector().inputValue() === 'Delivered', 'late-filter-selection-unchanged')
      }
      if (caseName === 'OwnerIsolation') {
        result.Phase = 'owner-isolation'
        await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false)
        await panel().getByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้', { exact: true }).waitFor()
        check(await selector().inputValue() === '' && await outcome().inputValue() === '' && await rows().count() === 0, 'new-owner-resets-and-hides-rows')
        for (const publication of ['Pending', 'Delivered']) {
          const other = await api('GET', filtered(publication))
          check(other?.status === 200 && other.body.publication === publication && other.body.items.length === 0 && other.body.nextCursor === null, 'foreign-filter-is-empty')
          const cursor = await api('GET', filtered(publication) + '&cursor=' + encodeURIComponent(publication === 'Pending' ? pending.nextCursor : delivered.nextCursor))
          check(cursor?.status === 400, 'foreign-filtered-cursor-rejected')
        }
        check((await api('GET', '/api/v1/ordering/manual-drawer/requests/' + id(23) + '/audit-delivery'))?.status === 404, 'foreign-delivered-detail-hidden')
        await button('ล็อกหน้าจอ').click(); await login(setup, false); await expectRows(range(46, 27), 'original-owner-restored-all')
        check(await selector().inputValue() === '', 'original-owner-also-resets-filter')
        await pages('Delivered', 23, 1)
      }
      result.Phase = 'final-read-only'
      const status = await api('GET', filtered('Delivered'))
      check(status?.status === 200 && status.body.items.length === 20 && status.body.items.every(item => item.status === 'Unknown' && item.auditDelivery.deliveredCount === 3), 'final-evidence-still-acknowledged-unknown')
      check(!/"(?:pin|profile|host|port|pulse|payloadJson|contentJson|leaseToken|leaseOwner)"/i.test(JSON.stringify(status.body)), 'no-private-history-fields')
      check(writes === writesBefore && writes === 0, 'no-ordering-command-writes')
      check(fingerprint() === before, 'history-and-filters-business-read-only')
      check(lockWrites === (caseName === 'OwnerIsolation' ? 2 : 0), 'only-explicit-session-locks')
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
    console.log('DRAWER_FILTER_RESULT_JSON: ' + JSON.stringify(result))
  }
}
if (require.main === module) run(process.argv[2], process.argv[3])
module.exports = { cases }
