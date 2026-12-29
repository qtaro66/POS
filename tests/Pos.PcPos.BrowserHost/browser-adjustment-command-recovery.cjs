// Run on the isolated loopback Branch. Each fault delays a real response or interrupts local storage.
const { interruptJournal } = require('./browser-journal-interruption.cjs')
const { createReadProbe } = require('./browser-order-read-recovery.cjs')

const cases = [
  'StorageAdd', 'ReservationTimeout', 'ReservationLock', 'AbsentReadTimeout', 'AbsentReadLock',
  'ReplayTimeout', 'ReplayLock', 'PostCleanup', 'LookupCleanup', 'CleanupRead', 'CleanupLock',
  'PostLock', 'LookupLock', 'RejectedCleanup',
]
const cleanup = 'ล้างคำขอที่ทราบผลแล้วในเครื่อง'
const stale = 'โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่'
const specs = {
  discount: {
    pending: /^มีคำสั่งส่วนลดค้างของโต๊ะ/,
    db: 'pos-discount-recovery', records: 'discount_commands', action: 'ApplyDiscount',
    pin: 'PIN ผู้อนุมัติส่วนลด', lookup: 'ตรวจผลส่วนลดที่ค้าง', retry: '🔑 ตรวจยืนยันคำสั่งเดิมกับสาขา',
    start: '🔑 ยืนยันส่วนลด', reload: 'อ่านคำสั่งส่วนลดอีกครั้ง', receipt: 'ผลส่วนลดที่ยืนยันแล้ว', rejected: stale,
  },
  price: {
    pending: /^มีคำสั่งราคาเดิมค้างของโต๊ะ/,
    db: 'pos-price-override-recovery', records: 'price_override_commands', action: 'OverrideItemPrice',
    pin: 'PIN ผู้อนุมัติเปลี่ยนราคา', lookup: 'ตรวจผลเปลี่ยนราคาที่ค้าง', retry: '🔑 ตรวจยืนยันราคาเดิมกับสาขา',
    start: '🔑 ยืนยันเปลี่ยนราคา', reload: 'อ่านคำสั่งราคาอีกครั้ง', receipt: 'ผลเปลี่ยนราคาที่บันทึกแล้ว', rejected: stale,
  },
  bill: {
    pending: /^มีคำขอยกเลิกบิลเดิมค้าง/,
    db: 'pos-cancel-bill-recovery', records: 'cancel_bill_commands', action: 'CancelBill',
    pin: 'PIN ผู้อนุมัติยกเลิกบิล', lookup: 'ตรวจผลยกเลิกบิลที่ค้าง', retry: '🔑 ใช้ PIN ใหม่กับคำขอยกเลิกบิลเดิม',
    start: '🔑 ยืนยันยกเลิกทั้งบิล', reload: 'อ่านคำขอยกเลิกบิลอีกครั้ง', receipt: 'ผลยกเลิกบิลที่บันทึกแล้ว',
    rejected: 'ยังยกเลิกบิลไม่ได้ ตรวจรายการ D06 คำขอชำระ และสถานะโต๊ะล่าสุดก่อนเริ่มคำขอใหม่',
  },
}
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)

async function exercise({ kind, page, origin, path, button, check, result, rows, fingerprint, panel, posts, reads,
  prepare, send, journal, intercept, resume, compete }) {
  const spec = specs[kind], mode = result.Case
  const lock = mode.endsWith('Lock'), rejected = mode === 'RejectedCleanup'
  const replay = mode.startsWith('Replay'), absence = mode.startsWith('AbsentRead')
  const control = name => panel().getByRole('button', { name, exact: true })
  const enabled = name => panel().getByRole('button', { name, exact: true, disabled: false }).waitFor()
  const field = panel().getByLabel(spec.pin, { exact: true })
  const receipt = panel().getByRole('region', { name: spec.receipt, exact: true })
  const interrupt = (effect, action) => interruptJournal(page, check, spec.db, effect, action)
  const verified = async () => {
    if (rejected) await panel().getByText(spec.rejected, { exact: true }).waitFor()
    else await receipt.waitFor()
  }
  const leave = async () => {
    await button('ล็อกหน้าจอ').click()
    await page.getByLabel('PIN', { exact: true }).waitFor()
    check(await panel().count() === 0 && await field.count() === 0, 'lock-hides-approval')
  }
  const noPin = async () => {
    check(await field.count() === 0, 'approval-input-cleared')
    check(await control(spec.retry).count() === 0, 'no-retry-without-new-absence')
  }
  const stored = async () => {
    const entries = await journal()
    check(entries.length === 1 && entries[0].version === 1, 'one-v1-reservation')
    const entry = entries[0]
    check(!/"(?:pin|deviceCredential|employeeSessionToken)"\s*:/i.test(JSON.stringify(entry)), 'no-local-credentials')
    const scope = JSON.parse(entry.scopeKey)
    check(scope.length === 4 && scope[0] === origin && scope[3] === 'TEST-EMPLOYEE', 'scoped-to-signed-in-owner')
    if (posts.length) check(equal(entry.intent, posts[0].postDataJSON().command), 'posted-exact-reservation')
    return entry.intent
  }
  const session = rows('table_sessions')[0]
  const before = fingerprint()
  const originalProduction = JSON.stringify(rows('production_order_snapshots'))
  let expectedReads = 0, original
  const lookup = async () => {
    await control(spec.lookup).click()
    expectedReads++
  }
  const allowRetry = async () => {
    await lookup()
    await enabled(spec.retry)
    check(await field.count() === 0 && fingerprint() === before, 'absence-needs-fresh-approval')
    check(equal(await stored(), original), 'same-intent-after-absence')
    await control(spec.retry).click()
  }
  // The existing route validates the PIN-free reservation before invoking this handler.
  async function lose(unsent) {
    let valid = false
    intercept(async route => {
      valid = unsent || (await route.fetch({ maxRedirects: 0 })).status() === 200
      await route.abort('failed')
    })
    try {
      await send()
      await panel().getByRole('alert').filter({ hasText: /^ยังยืนยันผล/ }).waitFor()
    } finally { intercept(null) }
    check(valid && posts.length === 1 && !reads.length, 'one-interrupted-post')
    await noPin()
    original = await stored()
  }

  result.Phase = mode + '-prepare'
  await prepare()
  if (mode === 'StorageAdd') {
    await interrupt('add', async () => { await send(); await enabled(spec.reload) })
    await noPin()
    check(!posts.length && !reads.length && !(await journal()).length && fingerprint() === before, 'failed-add-no-dispatch')
    await control(spec.reload).click()
    await prepare()
    check(!posts.length && !reads.length, 'reread-does-not-retry')
    await send()
  } else if (mode.startsWith('Reservation') || absence || replay) {
    if (absence || replay) await lose(true)
    if (replay) await allowRetry()
    result.Phase = mode + '-interrupt'
    await interrupt('read', async fired => {
      if (absence) await lookup()
      else await send()
      await fired()
      if (lock) await leave()
      else await enabled(spec.reload)
    })
    await noPin()
    const saved = await stored()
    if (original) check(equal(original, saved), 'interrupted-original-retained')
    original = saved
    const expectedPosts = Number(absence || replay)
    check(fingerprint() === before && posts.length === expectedPosts && reads.length === expectedReads, 'late-read-no-mutation')
    result.Phase = mode + '-restore'
    if (lock) await resume()
    else await control(spec.reload).click()
    await enabled(spec.lookup)
    await noPin()
    check(posts.length === expectedPosts && reads.length === expectedReads && equal(await stored(), original), 'restore-only-local')
    await allowRetry()
    check(posts.length === expectedPosts, 'new-pin-required-before-exact-replay')
    await send()
  } else if (mode === 'PostLock' || mode === 'LookupLock') {
    result.Phase = mode + '-hold'
    if (mode === 'PostLock') {
      const received = Promise.withResolvers(), release = Promise.withResolvers(), done = Promise.withResolvers()
      intercept(async route => {
        try {
          const response = await route.fetch({ maxRedirects: 0 })
          received.resolve(response.status())
          await release.promise
          await route.fulfill({ response })
        } catch { received.resolve(0) } finally { done.resolve() }
      })
      const timer = setTimeout(() => received.resolve(0), 16000)
      try {
        await send()
        check(await received.promise === 200, 'real-branch-acceptance')
        await leave()
      } finally { clearTimeout(timer); release.resolve(); intercept(null) }
      await done.promise
      original = await stored()
    } else {
      await lose(false)
      const probe = createReadProbe({ page, origin, button, result, check, fingerprint })
      await probe.hold({ targets: [path + '/' + original.commandRequestId], action: spec.lookup, local: journal })
      expectedReads++
    }
    const recorded = fingerprint()
    check(rows(spec.records).length === 1 && posts.length === 1, 'committed-once-before-lock')
    result.Phase = mode + '-restore'
    await resume()
    await enabled(spec.lookup)
    await noPin()
    check(!await receipt.count() && reads.length === expectedReads && equal(await stored(), original), 'fresh-owner-manual-lookup')
    await lookup()
    await verified()
    check(fingerprint() === recorded, 'no-second-command-after-lock')
  } else {
    const observed = mode === 'LookupCleanup'
    check(observed || rejected || ['PostCleanup', 'CleanupRead', 'CleanupLock'].includes(mode), 'supported-cleanup-mode')
    if (observed) await lose(false)
    if (rejected) intercept(compete)
    result.Phase = mode + '-delete'
    await interrupt('cleanup', async () => {
      if (observed) await lookup()
      else await send()
      await enabled(cleanup)
      await verified()
    })
    await noPin()
    check(!await control(spec.start).count(), 'no-new-command-during-cleanup')
    original = await stored()
    const recorded = fingerprint()
    if (mode === 'CleanupRead' || mode === 'CleanupLock') {
      result.Phase = mode + '-reread'
      await interrupt('read', async fired => {
        await control(cleanup).click()
        await fired()
        if (lock) await leave()
        else await enabled(cleanup)
      })
      check(equal(await stored(), original) && fingerprint() === recorded, 'late-cleanup-no-deletion')
    }
    if (lock) {
      await resume()
      await enabled(spec.lookup)
      await noPin()
      check(!await receipt.count() && !await control(cleanup).count(), 'no-prior-result-after-lock')
      await lookup()
    } else {
      await verified()
      await control(cleanup).click()
    }
    await verified()
    check(fingerprint() === recorded, 'local-cleanup-preserves-branch')
  }

  result.Phase = mode + '-verify'
  await verified()
  await panel().getByText(spec.pending).waitFor({ state: 'detached' })
  await control(spec.lookup).waitFor({ state: 'detached' })
  await control(cleanup).waitFor({ state: 'detached' })
  await noPin()
  check(!(await journal()).length, 'matching-local-intent-cleared')
  check(posts.length === 1 + Number(absence || replay), 'exact-post-count')
  const intent = posts[0].postDataJSON().command
  if (original) check(equal(original, intent), 'original-command-preserved')
  check(posts.every(r => equal(r.postDataJSON().command, intent)), 'one-original-command-across-posts')
  check(reads.length === expectedReads && reads.every(request =>
    request.url() === origin + path + '/' + intent.commandRequestId && request.postData() === null), 'manual-owner-get-only')
  check(intent.tableSessionId === session.table_session_id && intent.expectedVersion === session.version, 'original-bill-and-version')
  const current = rows('table_sessions')
  // The competing SubmitOrder adds a line without advancing the session version.
  const competingOrder = rejected && kind === 'bill'
  check(current.length === 1 && current[0].table_session_id === session.table_session_id &&
    current[0].version === session.version + (competingOrder ? 0 : 1), 'expected-table-version')
  check(current[0].status === (kind === 'bill' && !rejected ? 'Cancelled' : 'Ordering'), 'expected-table-state')
  const byId = table => rows(table).filter(row => row.request_id === intent.commandRequestId)
  const expected = rejected ? 0 : 1
  const records = byId(spec.records), audit = byId('table_session_audit'), facts = byId('cloud_sync_outbox')
  check(records.length === expected && byId('command_receipts').length === expected, 'one-or-no-adjustment')
  check(audit.length === expected && audit.every(row => row.action === spec.action && row.employee_id === 'TEST-EMPLOYEE'), 'matching-audit')
  check(facts.length === expected && facts.every(row => row.action === spec.action && row.table_version === current[0].version), 'matching-outbox')
  if (!rejected) {
    const value = JSON.parse(records[0].receipt_json)
    check(value.Command.CommandRequestId === intent.commandRequestId && value.TableVersion === current[0].version &&
      value.RequesterEmployeeId === 'TEST-EMPLOYEE' && value.ApproverEmployeeId === 'TEST-EMPLOYEE-B', 'verified-actors-and-receipt')
    if (kind === 'discount') check(value.After.AppliedAmount === 20 && value.AfterTotals.AmountDue === 280, 'discount-applied-once')
    if (kind === 'price') check(value.EffectiveUnitPrice === 20 && value.AfterTotals.AmountDue === 60, 'price-applied-once')
    if (kind === 'bill') check(value.Status === 'Cancelled' && value.PreviousAmountDue === 0, 'eligible-unpaid-bill')
  }
  if (competingOrder) {
    const lines = rows('order_lines'), orders = rows('cloud_sync_outbox').filter(row => row.action === 'SubmitOrder')
    check(lines.length === 1 && lines[0].status === 'Active' && lines[0].active_quantity === 1 &&
      lines[0].table_session_id === session.table_session_id, 'competing-order-survives')
    check(orders.length === 1 && orders[0].table_version === session.version, 'competing-order-outbox')
  } else check(JSON.stringify(rows('production_order_snapshots')) === originalProduction, 'production-unchanged')
  check(!rows('cash_sales').length && !rows('manual_drawer_events').length && !rows('print_attempts').length, 'no-payment-or-physical-output')
}

module.exports = { cases, exercise }
