// Native Edge, synthetic Branch and disposable browser profile only.
const { interruptJournal } = require('./browser-journal-interruption.cjs')
const { createReadProbe } = require('./browser-order-read-recovery.cjs')

const cases = [
  'StorageAdd', 'ReservationTimeout', 'ReservationLock', 'ReplayTimeout', 'ReplayLock',
  'PostCleanup', 'LookupCleanup', 'CleanupRead', 'PostLock', 'LookupLock',
]
const transfer = {
  database: 'pos-transfer-items-recovery', records: 'transfer_items_commands', lookup: '/api/v1/ordering/tables/transfer-items/',
  send: 'ยืนยันย้ายรายการตามยอดนี้', replay: 'ยืนยันส่งคำสั่งย้ายรายการเดิมซ้ำ', read: 'ตรวจผลย้ายรายการเดิม', local: 'อ่านคำขอย้ายรายการอีกครั้ง',
  confirmed: /^ย้ายรายการแล้ว · A01 → A02$/, uncertain: /^ยังยืนยันผลย้ายรายการไม่ได้/,
}
const copy = {
  database: 'pos-notice-copy-recovery', records: 'transfer_notice_reprints', lookup: '/api/v1/ordering/tables/change/notice-reprints/',
  send: 'ยืนยันสร้างงานสำเนาใหม่', replay: 'ส่งคำสั่งสำเนาเดิมอีกครั้ง', read: 'ตรวจสถานะคำสั่งสำเนาเดิม', local: 'อ่านคำขอสำเนาอีกครั้ง',
  confirmed: /^บันทึกงานสำเนาแล้ว:/, uncertain: /^ยังยืนยันผลคำสั่งไม่ได้/,
}

function pending(page, database) {
  return page.evaluate(name => new Promise((resolve, reject) => {
    const open = indexedDB.open(name, 1)
    open.onupgradeneeded = () => open.transaction.abort()
    open.onerror = () => reject(new Error('Journal unavailable'))
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('pending', 'readonly'), request = tx.objectStore('pending').getAll()
      tx.oncomplete = () => { db.close(); resolve(request.result) }
      tx.onabort = () => { db.close(); reject(new Error('Journal unavailable')) }
    }
  }), database)
}

// Hold a genuine accepted POST response across a lock, or lose it before an explicit lookup.
async function loseResponse({ page, check, path, submit, lock, unsent }) {
  const released = Promise.withResolvers(), accepted = Promise.withResolvers(), done = Promise.withResolvers()
  const intercept = async route => {
    try {
      const request = route.request(), headers = await request.allHeaders()
      if (request.method() !== 'POST' || !headers.authorization || !headers['x-pos-employee-session']) { accepted.resolve(false); return }
      const response = unsent ? null : await route.fetch({ maxRedirects: 0 })
      const valid = unsent || response.status() === 200
      if (lock) {
        accepted.resolve(valid)
        await released.promise
        await route.fulfill({ response })
      } else {
        await route.abort('failed')
        accepted.resolve(valid)
      }
    } catch { accepted.resolve(false) } finally { done.resolve() }
  }
  const origin = new URL(page.url()).origin
  const match = url => url.origin === origin && url.pathname === path && !url.search
  await page.route(match, intercept)
  let timer
  try {
    await submit()
    timer = setTimeout(() => accepted.resolve(false), 16000)
    check(await accepted.promise, 'authenticated-original-post')
    if (lock) await lock()
  } finally {
    clearTimeout(timer)
    released.resolve()
    await page.unroute(match, intercept)
  }
  await done.promise
}

async function exercise(options) {
  const { page, origin, path, button, check, result, rows, fingerprint, posts, panel, prepare, resume } = options
  const spec = options.copy ? copy : transfer, mode = result.Case
  const lock = mode.endsWith('Lock'), replay = mode.startsWith('Replay'), reservation = mode.startsWith('Reservation')
  const reads = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname.startsWith(spec.lookup) && /^[0-9a-f-]{36}$/.test(url.pathname.slice(spec.lookup.length))) reads.push(url.pathname)
  })
  const count = () => rows(spec.records).length
  const snapshot = () => JSON.stringify([fingerprint(), rows('transfer_notice_reprints'), rows('transfer_notice_reprint_audit'), rows('transfer_notice_outbox')])
  const control = name => panel().getByRole('button', { name, exact: true })
  const waitForUncertain = async () => {
    result.Phase = mode + '-pending'
    await panel().getByRole('alert').filter({ hasText: spec.uncertain }).waitFor()
  }
  const enabled = name => panel().getByRole('button', { name, exact: true, disabled: false }).waitFor()
  // Once cleanup succeeds a transfer refresh can replace the table detail immediately.
  // Its confirmed notice link remains visible across that refresh.
  const acceptedView = async () => {
    if (options.copy) {
      await panel().getByText(spec.confirmed).waitFor()
      await control(spec.local).waitFor({ state: 'detached' })
    } else await control('ตรวจสถานะใบแจ้งย้ายล่าสุด').waitFor()
  }
  const journal = () => pending(page, spec.database)
  const stored = async () => {
    const entries = await journal()
    check(entries.length === 1 && entries[0].version === 1 && !/"(?:pin|deviceCredential|employeeSessionToken)"/i.test(JSON.stringify(entries)), 'one-safe-intent')
    const intent = entries[0].intent
    if (posts.length) check(posts.at(-1).postData() === JSON.stringify(intent), 'exact-intent-and-post')
    return intent
  }
  const leave = async () => {
    await button('ล็อกหน้าจอ').click()
    await page.getByLabel('PIN', { exact: true }).waitFor()
    check(await panel().count() === 0, 'locked-command-hidden')
  }
  const interrupt = (effect, action) => interruptJournal(page, check, spec.database, effect, action)
  const send = () => control(spec.send).click()
  const before = snapshot()
  let expectedReads = 0
  result.Phase = mode + '-prepare'
  if (mode === 'StorageAdd') {
    await interrupt('add', async () => { await send(); await enabled(spec.local) })
    check(!(await journal()).length && !posts.length && !reads.length && snapshot() === before, 'save-failure-does-not-send')
    await control(spec.local).click()
    await prepare()
    check(!posts.length && !reads.length && snapshot() === before, 'new-confirmation-required')
    await send()
  } else if (reservation || replay) {
    if (replay) {
      await loseResponse({ page, check, path, submit: send, unsent: true })
      await waitForUncertain()
      await enabled(spec.replay)
    }
    result.Phase = mode + '-hold'
    await interrupt('read', async fired => {
      await control(replay ? spec.replay : spec.send).click()
      await fired()
      if (lock) await leave()
      else await enabled(spec.local)
    })
    result.Phase = mode + '-reservation'
    const intent = await stored()
    check(posts.length === Number(replay) && !reads.length && !count() && snapshot() === before, 'late-local-read-never-posts')
    result.Phase = mode + '-recover'
    if (lock) await resume()
    else await control(spec.local).click()
    await enabled(spec.read)
    check(posts.length === Number(replay) && !reads.length && JSON.stringify(await stored()) === JSON.stringify(intent), 'restore-only-reads-saved-intent')
    await control(spec.read).click()
    await panel().getByText(/^ยังไม่พบคำสั่งเดิม/).waitFor()
    expectedReads++
    check(!count() && snapshot() === before && JSON.stringify(await stored()) === JSON.stringify(intent), 'absent-keeps-same-reservation')
    result.Phase = mode + '-resend'
    await control(spec.replay).click()
    await acceptedView()
    check(posts.at(-1).postData() === JSON.stringify(intent), 'only-explicit-exact-replay')
  } else if (mode === 'PostLock' || mode === 'LookupLock') {
    await loseResponse({ page, check, path, submit: send, lock: mode === 'PostLock' ? leave : null })
    if (mode === 'LookupLock') {
      await waitForUncertain()
      const entry = await stored()
      const probe = createReadProbe({ page, origin, button, check, result, fingerprint: snapshot })
      await probe.hold({ targets: [spec.lookup + entry.commandRequestId], action: spec.read, local: journal })
      expectedReads++
    }
    check(count() === 1 && posts.length === 1 && reads.length === expectedReads, 'accepted-before-lock')
    const original = await stored(), accepted = snapshot()
    result.Phase = mode + '-resume'
    await resume()
    await enabled(spec.read)
    check(posts.length === 1 && reads.length === expectedReads && JSON.stringify(await stored()) === JSON.stringify(original), 'lock-preserves-only-pending')
    await control(spec.read).click()
    expectedReads++
    await acceptedView()
    check(snapshot() === accepted, 'manual-recovery-preserves-accepted-state')
  } else {
    const rejected = mode === 'RejectedCleanup', observed = mode === 'LookupCleanup'
    check(rejected || observed || mode === 'PostCleanup' || mode === 'CleanupRead', 'known-cleanup-case')
    if (observed) {
      await loseResponse({ page, check, path, submit: send })
      await waitForUncertain()
      expectedReads++
    }
    const outcome = rejected ? /^Branch ปฏิเสธการย้าย/ : spec.confirmed
    result.Phase = mode + '-delete'
    await interrupt('cleanup', async () => {
      if (observed) await control(spec.read).click()
      else await send()
      await enabled(spec.local)
      await panel().getByText(outcome).waitFor()
    })
    const original = await stored(), accepted = snapshot()
    check(!await control(spec.send).count() && !await control(spec.replay).count() && !await control(spec.read).count(), 'cleanup-blocks-all-commands')
    if (mode === 'CleanupRead') {
      result.Phase = mode + '-reread'
      await interrupt('read', async fired => {
        await control(spec.local).click()
        await fired()
        await enabled(spec.local)
      })
      check(JSON.stringify(await stored()) === JSON.stringify(original) && !await control(spec.replay).count(), 'late-cleanup-cannot-replay')
      await panel().getByText(outcome).waitFor()
    }
    result.Phase = mode + '-finish'
    await control(spec.local).click()
    await control(spec.local).waitFor({ state: 'detached' })
    check(snapshot() === accepted && (!rejected || accepted === before), 'local-cleanup-only')
    if (rejected) {
      check(posts.length === 2 && !reads.length && !(await journal()).length && !await control(spec.send).count(), 'rejected-needs-new-preview')
      return
    }
  }
  result.Phase = mode + '-verified'
  await acceptedView()
  check(posts.length === 1 + Number(replay) && count() === 1, 'one-committed-command')
  check(reads.length === expectedReads && reads.every(value => value === spec.lookup + posts[0].postDataJSON().commandRequestId), 'manual-owner-lookups-only')
  check(!(await journal()).length && !await control(spec.replay).count(), 'resolved-journal-empty')
}

module.exports = { cases, exercise, pending }
