// Hold only the final read after a genuine absence, or interrupt one local write.
// Never edit fixture records or invent a Branch outcome.
const cases = [
  'OrderFirstTimeout', 'OrderFirstLock', 'RetryOrderTimeout', 'RetryOrderLock',
  'OrderResolveStorage', 'OrderApplyStorage', 'OrderLookupResolveStorage', 'OrderLookupApplyStorage',
]
const submit = 'ส่งออเดอร์ 1 รายการ', checkOrder = 'ตรวจสอบผลคำขอเดิม', retry = 'ตรวจสอบและลองส่งคำขอเดิม'
const pending = 'ยังไม่ทราบผลยืนยัน ห้ามสร้างออร์เดอร์ใหม่แทนคำขอเดิม'
const localWarning = 'มีผลยืนยันจากสาขาแล้ว แต่การบันทึกในเครื่องยังไม่สมบูรณ์ โปรดตรวจสอบคำขอเดิมอีกครั้ง'

async function instrument(page, effect) {
  return page.evaluateHandle(effect => {
    const db = 'pos-pc-ordering-journal'
    const { transaction } = IDBDatabase.prototype, { put, delete: remove } = IDBObjectStore.prototype
    let armed = false, hits = 0, late
    if (effect === 'read') {
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = Reflect.apply(transaction, this, args)
        if (armed && this.name === db && tx.mode === 'readonly' && tx.objectStoreNames.contains('commands') && tx.objectStoreNames.contains('baskets')) {
          armed = false
          tx.addEventListener('complete', event => {
            hits++
            event.stopImmediatePropagation()
            late = () => tx.oncomplete?.call(tx, event)
          }, { once: true })
        }
        return tx
      }
    } else {
      const method = effect === 'resolve' ? 'put' : 'delete'
      IDBObjectStore.prototype[method] = function (...args) {
        if (this.transaction.db.name === db && this.name === 'commands' &&
          (method === 'delete' || args[0]?.command?.action === 'SubmitOrder' && args[0].state === 'resolved')) {
          hits++
          throw new DOMException('Interrupted order write', 'InvalidStateError')
        }
        return Reflect.apply(method === 'delete' ? remove : put, this, args)
      }
    }
    return {
      arm() { armed = true },
      fired: () => hits > 0,
      release() {
        IDBDatabase.prototype.transaction = transaction
        IDBObjectStore.prototype.put = put
        IDBObjectStore.prototype.delete = remove
        late?.()
        return hits
      },
    }
  }, effect)
}

async function exercise({ page, origin, result, check, rows, fingerprint, button, basket, local, safe, change, resume, posts, orders }) {
  const mode = result.Case, retrying = mode.startsWith('Retry'), lookup = mode.startsWith('OrderLookup')
  const locking = mode.endsWith('Lock'), storage = mode.endsWith('Storage')
  const effect = storage ? mode.includes('Resolve') ? 'resolve' : 'apply' : 'read'
  const enabled = name => page.getByRole('button', { name, exact: true, disabled: false }).waitFor()
  const text = value => page.getByText(value, { exact: true })
  result.Phase = 'approve-basket'
  const approval = await change('20')
  await enabled(submit)
  const before = fingerprint(), reads = []
  const statusPath = url => url.origin === origin && url.pathname.startsWith('/api/v1/ordering/commands/')
  page.on('request', request => { if (statusPath(new URL(request.url()))) reads.push(request) })
  if (retrying || lookup) {
    result.Phase = 'lose-order-response'
    await button(submit).click()
    await text(pending).waitFor()
    check(orders.length === 1 && rows('order_lines').length === Number(lookup), 'lost-order-state')
  }

  const probe = await instrument(page, effect)
  const finalAbsence = retrying ? 3 : 1
  const delay = async route => {
    const response = await route.fetch({ maxRedirects: 0 })
    if (reads.length === finalAbsence && response.status() === 404) await probe.evaluate(value => value.arm())
    await route.fulfill({ response })
  }
  if (!storage) await page.route(statusPath, delay)
  let hits
  try {
    result.Phase = 'interrupt-order-' + effect
    await button(retrying ? retry : lookup ? checkOrder : submit).click()
    await page.waitForFunction(value => value.fired(), probe)
    if (locking) {
      await button('ล็อกหน้าจอ').click()
      await page.getByLabel('PIN', { exact: true }).waitFor()
    } else {
      if (storage) await text(localWarning).waitFor()
      await enabled(checkOrder)
    }
  } finally {
    if (!storage) await page.unroute(statusPath, delay)
    hits = await probe.evaluate(value => value.release())
    await probe.dispose()
  }
  check(hits === 1, 'one-order-interruption')
  result.Phase = 'frozen-order-after-interruption'
  if (locking) await resume()
  await enabled(checkOrder)
  const saved = await basket(), journal = await local(), entry = journal.commands[0]
  const id = saved.pendingRequestId, body = JSON.parse(entry.command.body)
  check(journal.commands.length === 1 && safe(journal) && entry.command.requestId === id &&
    entry.state === (effect === 'apply' ? 'resolved' : 'pending') && body.context.requestId === id &&
    body.lines[0].priceAuthorizationId === approval.command.commandRequestId, 'frozen-order-keeps-original-approval')
  check(await button(submit).count() === 0 && posts.length === 1, 'no-replacement-submission')
  if (storage) {
    result.Phase = 'recover-local-order-write'
    const accepted = fingerprint()
    check(rows('draft_price_consumptions').length === 1 && orders.length === 1 &&
      !await button(retry).count(), 'confirmed-order-only-allows-lookup')
    result.Phase = 'refresh-local-warning'
    await button('อ่านข้อมูลล่าสุด').click()
    await enabled(checkOrder)
    await text(localWarning).waitFor()
    check(!await button(retry).count() && reads.length === (lookup ? 2 : 1), 'refresh-keeps-known-result')
    result.Phase = 'read-order-for-cleanup'
    await button(checkOrder).click()
    await text(localWarning).waitFor({ state: 'detached' })
    await button(checkOrder).waitFor({ state: 'detached' })
    result.Phase = 'retire-cleanup-warning'
    await page.locator('.workspace-receipt').filter({ hasText: 'ข้อมูลในเครื่องยังปรับปรุงไม่ครบ' }).waitFor({ state: 'detached' })
    check(fingerprint() === accepted && orders.length === 1 && reads.length === (lookup ? 3 : 2), 'owner-get-only-local-recovery')
  } else {
    result.Phase = 'retry-frozen-order'
    check(orders.length === Number(retrying) && reads.length === finalAbsence &&
      before === fingerprint(), 'late-read-sends-nothing')
    await button(retry).click()
    await page.locator('.workspace-receipt').filter({ hasText: 'สาขารับออร์เดอร์แล้ว' }).waitFor()
    check(orders.length === 1 + Number(retrying) && reads.length === finalAbsence + 2, 'deliberate-retry-only')
  }
  result.Phase = 'verify-exact-order'
  check(reads.every(read => read.method() === 'GET' && read.url() === origin + '/api/v1/ordering/commands/' + encodeURIComponent(id) &&
    read.postData() === null) && orders.every(order => order.postData() === entry.command.body), 'same-id-and-wire-bytes')
  check(!(await basket()) && !(await local()).commands.length && posts.length === 1 &&
    rows('order_batches').length === 1 && rows('draft_price_consumptions').length === 1 &&
    rows('draft_price_consumptions')[0].authorization_id === approval.command.commandRequestId, 'one-batch-one-consumption')
}
module.exports = { cases, exercise }
