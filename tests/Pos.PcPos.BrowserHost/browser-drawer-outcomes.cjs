const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { createInterface } = require('node:readline')
const { resolve, join, sep, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { existsSync } = require('node:fs')
const { realpath, lstat, rm } = require('node:fs/promises')
const { once } = require('node:events')
const cases = ['Matrix', 'Reload', 'BranchRestart', 'SourceFailure', 'FilterRace', 'OwnerIsolation']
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
      { env: { ...process.env, POS_BROWSER_HISTORY_FIXTURE: '1', POS_BROWSER_REPRINT_FIXTURE: '0', POS_BROWSER_REPRINT_HISTORY_FIXTURE: '0', POS_BROWSER_ALTERNATE_BRANCH: '0', POS_BROWSER_DRAWER_READINESS_FIXTURE: '1', POS_BROWSER_DRAWER_QUEUE_FIXTURE: '1', POS_BROWSER_DRAWER_PUBLICATION_FIXTURE: '1', POS_BROWSER_DRAWER_OUTCOME_FIXTURE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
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
    const outcome = () => panel().getByLabel('สถานะคำสั่งลิ้นชัก', { exact: true })
    const publication = () => panel().getByLabel('การส่งประวัติ', { exact: true })
    const states = ['Unknown', 'Dispatched', 'Failed', 'Dispatching', 'Pending']
    const totals = [3, 3, 2, 2, 1]
    const id = (code, index) => '2000000' + code + '-0000-4000-8000-' + String(index).padStart(12, '0')
    const plan = []
    for (let code = 0; code < 4; code++) for (let index = 1; index <= (code === 0 ? 23 : 3); index++) plan.push({ code, index, delivered: true })
    for (let code = 0; code < 4; code++) for (let index = code === 0 ? 24 : 4; index <= (code === 0 ? 46 : 6); index++) plan.push({ code, index, delivered: false })
    for (let index = 1; index <= 6; index++) plan.push({ code: 4, index, delivered: false })
    const expected = (status = '', pub = '') => [...plan].reverse().filter(row => (!status || states[row.code] === status) &&
      (!pub || row.delivered === (pub === 'Delivered')))
    const ids = values => values.map(row => id(row.code, row.index))
    const rowIds = () => rows().evaluateAll(elements => elements.map(element => element.textContent.match(/2000000[0-4]-0000-4000-8000-\d{12}/)[0]))
    const query = (status, pub, cursor) => historyPath + '?' + new URLSearchParams({ limit: '20',
      ...(status ? { status } : {}), ...(pub ? { publication: pub } : {}), ...(cursor ? { cursor } : {}) })
    async function select(control, value) {
      if (await control().inputValue() === value) return
      const response = page.waitForResponse(r => new URL(r.url()).pathname === historyPath)
      await control().selectOption(value); await (await response).finished()
    }
    async function filters(status, pub) {
      await select(outcome, status); await select(publication, pub)
      const response = page.waitForResponse(r => new URL(r.url()).pathname === historyPath)
      await refresh(); return (await response)
    }
    async function expectRows(values, phase) {
      if (values.length) {
        await rows().nth(values.length - 1).waitFor()
        await rows().first().getByText(new RegExp(id(values[0].code, values[0].index))).waitFor()
      } else await panel().getByText('ยังไม่มีรายการตามสถานะคำสั่งและตัวกรองที่เลือก', { exact: true }).waitFor()
      check(JSON.stringify(await rowIds()) === JSON.stringify(ids(values)), phase)
    }
    function wire(response, body, status, pub, values) {
      check(response.status() === 200 && response.headers()['cache-control'] === 'no-store' && body.schemaVersion === 1 &&
        body.status === (status || null) && body.publication === (pub || null), 'matrix-wire-echo-no-store')
      check(JSON.stringify(body.items.map(item => item.receipt.requestId)) === JSON.stringify(ids(values)), 'matrix-wire-exact-membership')
      check(body.items.every((item, index) => {
        const row = values[index], total = totals[row.code], ack = row.delivered ? total : row.code === 0 && row.index === 24 ? 1 : 0
        return item.status === states[row.code] && item.attemptCount === (row.code === 2 || row.code === 4 ? 0 : 1) &&
          item.transitions.length === total && item.auditDelivery.totalCount === total && item.auditDelivery.deliveredCount === ack &&
          item.auditDelivery.pendingCount === total - ack && item.auditDelivery.leasedCount === (row.code === 0 && row.index === 24 ? 1 : 0) &&
          (item.auditDelivery.lastAcknowledgedAt === null) === (ack === 0)
      }), 'matrix-separates-command-attempts-transitions-and-acks')
      check(!/"(?:pin|profile|pulse|leaseId|leaseOwner|payloadJson|contentJson|workerId|host|port)"/i.test(JSON.stringify(body)), 'matrix-exposes-public-history-only')
    }
    async function matrixPage(status, pub) {
      const values = expected(status, pub), response = await filters(status, pub), first = await response.json()
      wire(response, first, status, pub, values.slice(0, 20))
      let loaded = first.items.length, cursor = first.nextCursor
      await expectRows(values.slice(0, loaded), 'matrix-first-page-dom')
      while (cursor !== null) {
        const pending = page.waitForResponse(r => new URL(r.url()).pathname === historyPath && new URL(r.url()).searchParams.get('cursor') === cursor)
        await more().click(); const actual = await pending, next = await actual.json()
        wire(actual, next, status, pub, values.slice(loaded, loaded + 20))
        check(next.items.length > 0 && next.nextCursor !== cursor, 'matrix-paging-makes-progress')
        loaded += next.items.length; cursor = next.nextCursor
        await expectRows(values.slice(0, loaded), 'matrix-paged-dom')
      }
      check(loaded === values.length && await more().count() === 0 && await outcome().inputValue() === status && await publication().inputValue() === pub, 'matrix-complete-with-selected-filters')
      if (status === 'Unknown' && pub === 'Pending') await rows().last().getByTestId('drawer-history-publication').getByText(/รอยืนยัน 2 · ยืนยันแล้ว 1 · อยู่ระหว่างส่ง 1/).waitFor()
      return first
    }
    async function inspect(code) {
      const status = states[code], pub = code === 4 ? 'Pending' : 'Delivered'
      await filters(status, pub); await expectRows(expected(status, pub).slice(0, 20), 'detail-source-membership')
      const requestId = id(code, code === 0 ? 23 : code === 4 ? 6 : 3)
      const path = '/api/v1/ordering/manual-drawer/requests/' + requestId + '/audit-delivery'
      const pending = page.waitForResponse(r => new URL(r.url()).pathname === path)
      await rows().first().getByRole('button', { name: 'ดูลำดับสถานะคำขอนี้', exact: true }).click()
      const response = await pending, body = await response.json()
      check(response.status() === 200 && response.headers()['cache-control'] === 'no-store' && body.eventStatus === status &&
        body.eventAttemptCount === (code === 2 || code === 4 ? 0 : 1) && body.items.length === totals[code] &&
        body.items.every(item => item.deliveryStatus === (code === 4 ? 'Pending' : 'Delivered')), 'all-five-states-have-independent-delivery-detail')
      await rows().first().getByRole('region', { name: 'การส่งประวัติคำขอนี้ไปส่วนกลาง', exact: true }).waitFor()
      check(await rows().first().getByRole('button').count() === 2, 'detail-has-no-device-retry')
      if (code === 0) await rows().first().getByText('อาจส่งคำสั่งแล้ว จึงไม่ส่งซ้ำอัตโนมัติ', { exact: true }).waitFor()
      if (code === 1) await rows().first().getByText('ส่งคำสั่งแล้ว ไม่ยืนยันว่าลิ้นชักเปิดจริง', { exact: true }).waitFor()
    }
    const execute = async () => {
      result.Phase = 'login'; await login(setup, true); await rows().nth(19).waitFor()
      const before = fingerprint()
      check(read(db => db.prepare('SELECT COUNT(*) AS count FROM manual_drawer_requests').get().count) === 70, 'fixture-has-seventy-requests')
      check(read(db => db.prepare('SELECT COUNT(*) AS count FROM manual_drawer_audit').get().count) === 186, 'fixture-has-exact-transitions')
      result.Phase = 'outcome-publication-matrix'
      let savedCursor
      for (const status of ['', ...states]) for (const pub of ['', 'Pending', 'Delivered']) {
        const first = await matrixPage(status, pub)
        if (status === 'Unknown' && pub === 'Delivered') savedCursor = first.nextCursor
      }
      result.Phase = 'outcome-details'
      for (let code = 0; code < states.length; code++) await inspect(code)
      const audit = await api('GET', auditPath), overview = await api('GET', overviewPath)
      check(audit?.status === 200 && audit.body.pendingCount === 95 && audit.body.deliveredCount === 91 && audit.body.leasedCount === 1, 'audit-counts-are-transitions-not-requests')
      check(overview?.status === 200 && overview.body.drawerAuditDeliveryEnabled === false && overview.body.snapshot.drawerAudits.totalCount === 186 &&
        overview.body.snapshot.drawerAudits.pendingCount === 95 && overview.body.snapshot.drawerAudits.deliveredCount === 91, 'overview-keeps-sender-disabled')
      if (caseName === 'Reload' || caseName === 'BranchRestart') {
        result.Phase = 'restart'
        if (caseName === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'restarted-host') }
        await page.reload(); await login(setup, false); await expectRows(expected().slice(0, 20), 'restart-starts-all')
        check(await outcome().inputValue() === '' && await publication().inputValue() === '', 'restart-resets-both-filters')
        const next = await api('GET', query('Unknown', 'Delivered', savedCursor))
        check(next?.status === 200 && next.body.status === 'Unknown' && next.body.publication === 'Delivered' &&
          JSON.stringify(next.body.items.map(item => item.receipt.requestId)) === JSON.stringify(ids(expected('Unknown', 'Delivered').slice(20))), 'combined-cursor-survives-restart')
        for (const status of states) { const current = await api('GET', query(status, '')); check(current?.status === 200 && current.body.items.length === Math.min(20, expected(status).length), 'all-states-survive-restart') }
        check(fingerprint() === before, 'restart-does-not-reseed')
      }
      if (caseName === 'SourceFailure') {
        result.Phase = 'source-failures'
        for (const fault of ['503', 'ignored-status', 'missing-status', 'wrong-publication']) {
          await filters('Failed', 'Delivered'); await expectRows(expected('Failed', 'Delivered'), 'valid-failed-before-fault')
          const glob = '**/manual-drawer/history**'
          await page.route(glob, async route => {
            if (fault === '503') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
            const url = new URL(route.request().url()); if (fault === 'ignored-status') url.searchParams.delete('status')
            const response = await route.fetch({ url: url.toString() }), body = await response.json()
            if (fault === 'missing-status') delete body.status
            if (fault === 'wrong-publication') body.publication = 'Pending'
            return route.fulfill({ response, json: body })
          })
          const start = historyReads.length
          await refresh(); await panel().getByRole('alert').waitFor()
          check(await rows().count() === 0 && await outcome().inputValue() === 'Failed' && await publication().inputValue() === 'Delivered', 'failure-clears-stale-mixed-evidence')
          check(historyReads.length === start + 1, 'failure-does-not-fallback-or-auto-retry')
          await page.unroute(glob); await refresh(); await expectRows(expected('Failed', 'Delivered'), 'explicit-recovery-retains-both')
        }
      }
      if (caseName === 'FilterRace') {
        result.Phase = 'stale-outcome-response'
        await filters('Unknown', 'Pending')
        let release, observed, complete
        const held = new Promise(done => { release = done }), seen = new Promise(done => { observed = done }), completed = new Promise(done => { complete = done })
        const glob = '**/manual-drawer/history**'
        await page.route(glob, async route => {
          if (new URL(route.request().url()).searchParams.get('status') !== 'Dispatching') return route.continue()
          try { const response = await route.fetch(); observed(); await held; await route.fulfill({ response }) }
          catch { /* A retired fetch may be cancelled by AbortController. */ } finally { complete() }
        })
        await outcome().selectOption('Dispatching'); await bounded(seen)
        await filters('Failed', 'Delivered'); await expectRows(expected('Failed', 'Delivered'), 'new-status-wins-race')
        release(); await bounded(completed); await page.unroute(glob)
        await expectRows(expected('Failed', 'Delivered'), 'old-dispatching-response-cannot-restore-rows')
        check(await outcome().inputValue() === 'Failed' && await publication().inputValue() === 'Delivered', 'new-criteria-survive-late-response')
      }
      if (caseName === 'OwnerIsolation') {
        result.Phase = 'owner-isolation'
        await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false)
        await panel().getByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้', { exact: true }).waitFor()
        check(await rows().count() === 0 && await outcome().inputValue() === '' && await publication().inputValue() === '', 'replacement-owner-starts-empty-all')
        for (const status of states) for (const pub of ['', 'Pending', 'Delivered']) {
          const foreign = await api('GET', query(status, pub))
          check(foreign?.status === 200 && foreign.body.status === status && foreign.body.publication === (pub || null) && foreign.body.items.length === 0 && foreign.body.nextCursor === null, 'all-combinations-hide-foreign-owner')
        }
        check((await api('GET', query('Unknown', 'Delivered', savedCursor)))?.status === 400, 'foreign-combined-cursor-rejected')
        check((await api('GET', '/api/v1/ordering/manual-drawer/requests/' + id(1, 3) + '/audit-delivery'))?.status === 404, 'foreign-dispatched-detail-hidden')
        const owned = await api('GET', auditPath), aggregate = await api('GET', overviewPath)
        check(owned?.status === 200 && owned.body.pendingCount === 0 && owned.body.deliveredCount === 0 &&
          aggregate?.status === 200 && aggregate.body.snapshot.drawerAudits.totalCount === 186, 'branch-total-does-not-grant-foreign-owned-history')
        await button('ล็อกหน้าจอ').click(); await login(setup, false); await expectRows(expected().slice(0, 20), 'original-owner-returns-without-reseed')
      }
      result.Phase = 'read-only-boundary'
      check(writes === 0 && lockWrites === (caseName === 'OwnerIsolation' ? 2 : 0), 'no-command-writes-only-explicit-locks')
      check(fingerprint() === before, 'matrix-does-not-change-business-drawer-or-lease-evidence')
      check(await button('🔒 เปิดลิ้นชักด้วยตนเอง').isDisabled(), 'hardware-control-disabled')
      check(!errors.length && !external.length, 'loopback-only-browser')
      result.State = 'Passed'; result.Phase = 'completed'; result.OriginalBusinessUnchanged = true; result.HardwareFree = true
    }
    await Promise.race([execute(), new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Error()), 180000) })])
  } catch { result.State = 'Failed'; process.exitCode = 1 }
  finally {
    clearTimeout(watchdog)
    try { await browser?.close(); await stopHost() } catch { result.State = 'Failed'; result.Phase = 'process-cleanup'; process.exitCode = 1 }
    try { if (existsSync(directory)) { const root = await realpath(tmpdir()), target = await realpath(directory), info = await lstat(directory); check(!info.isSymbolicLink() && /^[0-9a-f]{32}$/.test(fixtureId) && target.toLowerCase().startsWith((root + sep).toLowerCase()) && basename(target) === 'pc-pos-browser-' + fixtureId, 'safe-cleanup'); await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } }
    catch { result.State = 'Failed'; result.Phase = 'directory-cleanup'; process.exitCode = 1 }
    console.log('DRAWER_OUTCOME_RESULT_JSON: ' + JSON.stringify(result))
  }
}
if (require.main === module) run(process.argv[2], process.argv[3])
module.exports = { cases }
