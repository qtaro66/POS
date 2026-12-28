// Disposable loopback Branch and page only. A local fault never supplies or changes a saved record.
const { createReadProbe } = require('./browser-order-read-recovery.cjs')
const recoveryCases = [
  'JournalInitial', 'JournalRetry', 'JournalPending', 'ReservationTimeout', 'ReservationLeave', 'ReservationLock',
  'StorageAdd', 'QueuedCleanup', 'RejectedCleanup', 'ObservedCleanup', 'CleanupRead', 'StatusTimeout',
  'StatusAbsent', 'StatusForeign', 'StatusLeave', 'StatusLock', 'UnknownRefresh', 'PostLeave', 'PostLock',
]

const readLocal = 'อ่านคำขอพิมพ์ครัวซ้ำในเครื่องอีกครั้ง', inspect = 'ตรวจสถานะพิมพ์ครัวซ้ำ'
const pending = 'ยังยืนยันผลคำขอพิมพ์ซ้ำไม่ได้ ห้ามสั่งซ้ำ'
const confirmed = 'สาขารับคำขอพิมพ์สำเนาแล้ว'
const warning = 'ยังปรับข้อมูลกู้สถานะในเครื่องไม่ได้'
const rejected = 'PIN ไม่ผ่าน กรุณายืนยันใหม่'
const unavailable = 'ยังอ่านข้อมูลกู้คำขอพิมพ์ซ้ำในเครื่องไม่ได้'
const unsent = 'จึงยังไม่ได้สั่งพิมพ์ซ้ำ'
const unknown = 'ไม่ทราบผล อาจมีกระดาษออกแล้ว'
const postPath = /\/production-orders\/[^/]+\/lines\/[^/]+\/reprints$/
const statusPath = id => '/api/v1/ordering/transaction-history/kitchen-reprints/' + id

// Withhold a single real read completion or fail a single add/delete transaction in this page.
// Restore the native methods before allowing another deliberate attempt.
async function interrupt(page, check, mode, action) {
  const instrument = await page.evaluateHandle(mode => {
    const transaction = IDBDatabase.prototype.transaction, remove = IDBObjectStore.prototype.delete
    const name = 'pos-kitchen-reprint-recovery'
    let count = 0, late
    if (mode === 'cleanup') {
      IDBObjectStore.prototype.delete = function (...args) {
        if (this.transaction.db.name === name && this.name === 'pending') {
          count++
          throw new DOMException('Storage unavailable', 'InvalidStateError')
        }
        return Reflect.apply(remove, this, args)
      }
    } else {
      IDBDatabase.prototype.transaction = function (...args) {
        if (this.name === name && mode === 'add' && args[0] === 'pending' && args[1] === 'readwrite') {
          count++
          throw new DOMException('Storage unavailable', 'InvalidStateError')
        }
        const tx = Reflect.apply(transaction, this, args)
        if (this.name === name && mode === 'read' && tx.mode === 'readonly' && tx.objectStoreNames.contains('pending')) {
          tx.addEventListener('complete', event => {
            count++
            event.stopImmediatePropagation()
            late = () => tx.oncomplete?.call(tx, event)
          }, { once: true })
        }
        return tx
      }
    }
    return {
      fired: () => count > 0,
      release() {
        IDBDatabase.prototype.transaction = transaction
        IDBObjectStore.prototype.delete = remove
        late?.()
        return count
      },
    }
  }, mode)
  let observed
  try {
    await action(() => page.waitForFunction(probe => probe.fired(), instrument))
  } finally {
    observed = await instrument.evaluate(probe => probe.release())
    await instrument.dispose()
  }
  check(observed === 1, 'one-scoped-journal-fault')
}

async function exerciseRecovery(options) {
  const { page, origin, check, button, text, result, fingerprint, journal, assertJournalNoSecrets, copyCount,
    recovery, login, openHistory, openForm, submit, ready, data, posts, reads, commandId } = options
  const mode = result.Case
  const locking = mode.endsWith('Lock')
  const copy = button('🔒 พิมพ์ครัวซ้ำรายการนี้').first()
  const pin = page.getByLabel('PIN ผู้มีสิทธิ์พิมพ์ครัวซ้ำ', { exact: true })
  const click = name => button(name, recovery()).click()
  const state = value => text(recovery(), value)
  const owner = async () => {
    if (locking) await login(ready.pin)
    await button('ประวัติธุรกรรม').click()
  }
  const leave = async () => {
    await button(locking ? 'ล็อกหน้าจอ' : 'หน้าหลัก').click()
    if (locking) await page.getByLabel('PIN', { exact: true }).waitFor()
    await recovery().waitFor({ state: 'detached' })
    check(await pin.count() === 0, 'left-without-approver-input')
  }
  const verifyLocal = async () => {
    const entry = await assertJournalNoSecrets(ready.pin)
    check(entry.commandRequestId === commandId(), 'local-id-matches-only-branch-copy')
    return entry
  }
  const accepted = async () => {
    await state(confirmed)
    await button('ปิดสถานะสำเนา', recovery()).waitFor()
    check((await journal()).length === 0, 'resolved-slot-empty')
  }
  const recover = async () => {
    await accepted()
    check(reads() > 0 && posts() === 1 && await pin.count() === 0, 'recovery-uses-get-without-pin-or-replay')
  }
  async function loseResponse() {
    const drop = async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      check(response.status() === 200, 'accepted-before-loss')
      await route.abort('failed')
    }
    await page.route(postPath, drop)
    try { await submit(ready.pin); await state(pending) }
    finally { await page.unroute(postPath, drop) }
    check(posts() === 1 && reads() === 0 && copyCount() === 1 && await copy.isDisabled(), 'uncertainty-blocks-replay')
    return verifyLocal()
  }

  result.Phase = mode + '-prepare'
  const before = fingerprint()
  if (mode === 'JournalInitial' || mode === 'JournalRetry') {
    const stall = action => interrupt(page, check, 'read', async () => {
      await action()
      await state(unavailable)
      check(await copy.isDisabled(), 'unavailable-journal-keeps-action-disabled')
    })
    await stall(() => openHistory(data))
    if (mode === 'JournalRetry') await stall(() => click(readLocal))
    check(fingerprint() === before && !posts() && !reads(), 'local-timeout-is-read-only')
    await click(readLocal)
    await openForm()
    check(await pin.inputValue() === '', 'empty-pin-after-journal-recovery')
    await submit(ready.pin)
    return accepted()
  }

  await openHistory(data)
  await openForm()
  result.Phase = mode + '-exercise'
  if (mode.startsWith('Reservation') || mode === 'StorageAdd') {
    const leaving = locking || mode.endsWith('Leave')
    await interrupt(page, check, mode === 'StorageAdd' ? 'add' : 'read', async fired => {
      await submit(ready.pin)
      await fired()
      if (leaving) return leave()
      await state(unsent)
      check(await pin.inputValue() === '' && await pin.isDisabled() && await copy.isDisabled(), 'pin-cleared-and-frozen')
    })
    if (leaving) {
      if (locking) await login(ready.pin)
      await openHistory(data)
    } else await click(readLocal)
    await openForm()
    check(!posts() && !reads() && !copyCount() && (await journal()).length === 0, 'no-command-before-new-confirmation')
    check(await pin.inputValue() === '' && fingerprint() === before, 'frozen-original-after-local-interruption')
    await submit(ready.pin)
    return accepted()
  }

  if (mode === 'PostLock' || mode === 'PostLeave') {
    const release = Promise.withResolvers(), saved = Promise.withResolvers(), done = Promise.withResolvers()
    const hold = async route => {
      try {
        const response = await route.fetch({ maxRedirects: 0 })
        saved.resolve(response.status())
        await release.promise
        await route.fulfill({ response })
      } catch { saved.resolve(0) } finally { done.resolve() }
    }
    await page.route(postPath, hold)
    let timer
    try {
      await submit(ready.pin)
      timer = setTimeout(() => saved.resolve(0), 15000)
      check(await saved.promise === 200 && copyCount() === 1, 'accepted-command-in-flight')
      await leave()
    } finally {
      clearTimeout(timer)
      release.resolve()
      await page.unroute(postPath, hold)
    }
    await done.promise
    await verifyLocal()
    await owner()
    return recover()
  }

  if (mode.endsWith('Cleanup') || mode === 'CleanupRead') {
    const denied = mode === 'RejectedCleanup', observed = mode === 'ObservedCleanup'
    if (observed) await loseResponse()
    const entered = denied ? (ready.pin[0] === '9' ? '8' : '9') + ready.pin.slice(1) : ready.pin
    await interrupt(page, check, 'cleanup', async () => {
      if (observed) await click(inspect)
      else await submit(entered)
      await state(warning)
      await state(denied ? rejected : confirmed)
    })
    check(await copy.isDisabled() && copyCount() === (denied ? 0 : 1), 'cleanup-preserves-outcome')
    await assertJournalNoSecrets(entered)
    const settled = fingerprint()
    if (mode === 'CleanupRead') {
      await interrupt(page, check, 'read', async () => {
        await click(readLocal)
        await state('กำลังอ่านคำขอพิมพ์ซ้ำที่ค้างอยู่')
        await state(warning)
        await state(confirmed)
      })
      await verifyLocal()
    }
    await click(readLocal)
    await button(readLocal, recovery()).waitFor({ state: 'detached' })
    check(fingerprint() === settled && posts() === 1 && reads() === Number(observed), 'local-cleanup-never-resends-or-polls')
    check((await journal()).length === 0, 'exact-identity-cleaned')
    if (denied) {
      await openForm()
      check(await pin.inputValue() === '', 'fresh-pin-required-after-denial')
      await submit(ready.pin)
    }
    return accepted()
  }

  const { hold } = createReadProbe({ page, origin, button, result, check, fingerprint })
  if (mode === 'UnknownRefresh') {
    await submit(ready.pin)
    await accepted()
    const path = statusPath(commandId())
    const responsePath = url => url.origin === origin && url.pathname === path
    const observeUnknown = async route => {
      const response = await route.fetch({ maxRedirects: 0 }), body = await response.json()
      await route.fulfill({ response, json: { ...body, status: 'Unknown', attemptCount: 1 } })
    }
    await page.route(responsePath, observeUnknown)
    try { await click(inspect); await state(unknown) }
    finally { await page.unroute(responsePath, observeUnknown) }
    await hold({ targets: [statusPath(commandId())], action: inspect, expired: () => state('ยังอ่านสถานะล่าสุดไม่ได้') })
    await state(unknown)
    await state(confirmed)
    check(reads() === 2 && posts() === 1 && await copy.isDisabled(), 'last-observation-retained-without-post')
    await click(inspect)
    await state('รอส่งงานพิมพ์')
    return recover()
  }

  const original = await loseResponse()
  const recorded = fingerprint(), path = statusPath(original.commandRequestId)
  if (mode === 'JournalPending') {
    await leave()
    await interrupt(page, check, 'read', async () => { await owner(); await state(unavailable) })
    await verifyLocal()
    check(!reads() && posts() === 1, 'no-read-or-post-until-reread')
    await click(readLocal)
  } else if (mode === 'StatusAbsent' || mode === 'StatusForeign') {
    const match = url => url.origin === origin && url.pathname === path
    const change = async route => {
      const response = await route.fetch({ maxRedirects: 0 }), body = await response.json()
      check(response.status() === 200 && body.receipt.requestId === original.commandRequestId, 'real-job-before-invalid-observation')
      if (mode === 'StatusAbsent') await route.fulfill({ status: 404, headers: { 'cache-control': 'no-store' } })
      else await route.fulfill({ response, json: { ...body, receipt: { ...body.receipt, originalPrintJobId: 'different-job' } } })
    }
    await page.route(match, change)
    try {
      await click(inspect)
      await state(pending)
      await button(inspect, recovery()).waitFor()
      check(reads() === 1 && await copy.isDisabled(), 'invalid-status-keeps-action-blocked')
    } finally { await page.unroute(match, change) }
    await verifyLocal()
    await click(inspect)
  } else {
    await hold({
      targets: [path], action: inspect, local: journal,
      expired: () => mode === 'StatusLeave' ? leave() : state(pending),
    })
    await verifyLocal()
    check(posts() === 1 && reads() === 1, 'stalled-get-does-not-replay')
    if (mode === 'StatusTimeout') await click(inspect)
    else await owner()
  }
  await recover()
  check(fingerprint() === recorded && reads() === (mode === 'JournalPending' ? 1 : 2), 'one-authoritative-get-per-check')
}

module.exports = { recoveryCases, exerciseRecovery }
