// Hold one actual journal read or abort one transaction on the disposable Edge page.
// No substitute command, receipt or status is returned by this fixture.
const { readLocal } = require('./browser-change-table-boundaries.cjs')

const commands = {
  Open: {
    action: 'OpenTable', path: 'open', submit: 'เปิดโต๊ะ Browser table A01',
    check: () => 'กู้คำขอเปิดโต๊ะเดิม', reload: 'อ่านคำขอเปิดโต๊ะอีกครั้ง',
    accepted: 'เปิดโต๊ะแล้ว', uncertain: 'ยังยืนยันผลเปิดโต๊ะไม่ได้',
  },
  Move: {
    action: 'ChangeTable', path: 'change', submit: 'ยืนยันย้ายโต๊ะ',
    check: id => 'ตรวจผลย้ายโต๊ะ ' + id, reload: 'อ่านคำขอย้ายโต๊ะอีกครั้ง', retry: 'ยืนยันส่งคำขอย้ายโต๊ะเดิมซ้ำ',
    accepted: 'ย้ายโต๊ะแล้ว', uncertain: 'ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่',
  },
  Close: {
    action: 'CloseTable', path: 'close', submit: 'ยืนยันปิดโต๊ะว่าง',
    check: id => 'ตรวจผลปิดโต๊ะ ' + id, reload: 'อ่านคำขอปิดโต๊ะอีกครั้ง', retry: 'ยืนยันส่งคำขอปิดโต๊ะเดิมซ้ำ',
    accepted: 'ปิดโต๊ะว่างแล้ว', uncertain: 'ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่',
  },
  Payment: {
    action: 'CancelPaymentRequest', path: 'cancel-payment-request', submit: 'ยืนยันยกเลิกคำขอชำระเงิน',
    check: () => 'ตรวจผลคำขอยกเลิกเดิม', reload: 'อ่านคำขอยกเลิกการชำระอีกครั้ง', retry: 'ยืนยันส่งคำขอเดิมซ้ำ',
    accepted: 'ยกเลิกคำขอชำระเงินแล้ว', uncertain: 'ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่',
  },
}
const common = ['StorageAdd', 'ReservationTimeout', 'ReservationLock', 'PostRecord', 'LookupCleanup', 'PostLock']
const tableOnly = ['ReplayRead', 'CleanupRead', 'LookupLock']
const cases = Object.keys(commands).flatMap(name =>
  (name === 'Payment' ? common : [...common, ...tableOnly]).map(mode => name + mode))
const cleanup = 'ล้างคำขอที่ทราบผลแล้วในเครื่อง'
const warning = 'สาขาบันทึกผลแล้ว แต่ยังล้างคำขอในเครื่องไม่ได้'
const paymentWarning = 'สาขาบันทึกผลแล้ว แต่บันทึกในเครื่องยังไม่ครบ ตรวจผลคำขอเดิมอีกครั้ง'

async function interrupt(page, check, action, operation, run, ordinal = 1) {
  const probe = await page.evaluateHandle(({ action, operation, ordinal }) => {
    const transact = IDBDatabase.prototype.transaction
    let reads = 0, count = 0, release
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = Reflect.apply(transact, this, args)
      if (this.name !== 'pos-pc-ordering-journal' || !tx.objectStoreNames.contains('commands')) return tx
      const store = tx.objectStore('commands')
      const reading = operation === 'get' && tx.mode === 'readonly'
      let matched = false
      if (reading || operation === 'delete') {
        const get = store.get
        store.get = function (...keys) {
          const request = Reflect.apply(get, this, keys)
          request.addEventListener('success', () => { matched = request.result?.command.action === action })
          return request
        }
      }
      if (reading) {
        tx.addEventListener('complete', event => {
          if (!matched || ++reads !== ordinal) return
          count++
          event.stopImmediatePropagation()
          release = () => tx.oncomplete?.call(tx, event)
        }, { once: true })
      } else if (operation !== 'get' && tx.mode === 'readwrite') {
        const write = store[operation]
        store[operation] = function (...values) {
          if (operation === 'delete' ? matched : values[0]?.command.action === action) {
            count++
            tx.abort()
            return
          }
          return Reflect.apply(write, this, values)
        }
      }
      return tx
    }
    return {
      intercepted: () => count === 1,
      reset() {
        IDBDatabase.prototype.transaction = transact
        release?.()
        return { count, reads }
      },
    }
  }, { action, operation, ordinal })
  let observed
  try { await run(() => page.waitForFunction(probe => probe.intercepted(), probe)) }
  finally { observed = await probe.evaluate(handle => handle.reset()); await probe.dispose() }
  check(observed.count, 1)
  if (operation === 'get') check(observed.reads, ordinal)
}

// Release the authenticated response only after the signed-in view has retired.
async function lockDuring(page, check, url, click, lock) {
  const ready = Promise.withResolvers(), release = Promise.withResolvers(), done = Promise.withResolvers()
  const hold = async route => {
    try {
      const response = await route.fetch({ maxRedirects: 0 })
      ready.resolve(response.status())
      await release.promise
      await route.fulfill({ response })
    } catch { ready.resolve(0) } finally { done.resolve() }
  }
  await page.route(url, hold)
  const timer = setTimeout(() => ready.resolve(0), 15000)
  try {
    await click()
    check(await ready.promise, 200)
    await lock()
  } finally {
    clearTimeout(timer)
    release.resolve()
    await page.unroute(url, hold)
  }
  await done.promise
}

async function run({ scenario, page, origin, button, result, check, rows, order, resume, select }) {
  const name = Object.keys(commands).find(prefix => scenario.startsWith(prefix))
  const spec = commands[name], mode = scenario.slice(name.length)
  const open = name === 'Open', move = name === 'Move', close = name === 'Close', payment = name === 'Payment'
  const base = origin + '/api/v1/ordering/', url = base + 'tables/' + spec.path
  const message = value => page.getByText(value, { exact: true })
  const ready = label => page.getByRole('button', { name: label, exact: true, disabled: false }).waitFor()
  const heading = id => page.getByRole('heading', { name: 'โต๊ะ: ' + id, exact: true }).waitFor()
  const local = async () => (await readLocal(page, 'commands')).filter(row => row.command.action === spec.action)
  const submit = () => button(spec.submit).click()
  const lock = async () => {
    await button('ล็อกหน้าจอ').click()
    await page.getByLabel('PIN', { exact: true }).waitFor()
    check(await button(spec.submit).count(), 0)
    check(await button(cleanup).count(), 0)
  }
  async function unlock() {
    await resume()
    if (payment) await select()
  }
  async function prompt() {
    if (move) {
      await page.getByRole('option', { name: 'Browser table A02' }).waitFor({ state: 'attached' })
      await page.getByLabel('โต๊ะปลายทาง').selectOption('A02')
      await page.getByLabel('เหตุผลย้ายโต๊ะ').fill('Guests moved')
      await button('ย้ายโต๊ะ').click()
    } else if (close) {
      await page.getByLabel('เหตุผลปิดโต๊ะ').fill('Opened wrong table')
      await button('ปิดโต๊ะว่าง').click()
    } else if (payment) await button('ยกเลิกคำขอชำระเงิน').click()
    await ready(spec.submit)
  }

  result.Phase = 'table-prepare'
  if (!open) {
    await button(commands.Open.submit).click()
    await heading('A01')
    if (payment || move) await order()
    if (payment) {
      await button('ขอชำระเงิน').click()
      await page.getByLabel('เงินสดที่รับ').waitFor()
    }
  }
  await prompt()
  check(await local(), [])
  const original = rows('table_sessions')[0]
  check(original?.status, open ? undefined : payment ? 'PaymentPending' : 'Ordering')
  const frozen = JSON.stringify([rows('order_lines'), rows('production_order_snapshots'), rows('bill_preview_snapshots')])
  const fingerprint = () => JSON.stringify({
    rows: ['table_sessions', 'table_session_audit', 'command_receipts', 'order_lines', 'cash_sales',
      'cancel_payment_requests', 'close_table_requests', 'change_table_requests', 'transfer_notice_events',
      'transfer_notice_outbox', 'print_jobs', 'print_attempts', 'manual_drawer_events'].map(rows),
    events: rows('cloud_sync_outbox').map(event => [event.request_id, event.action, event.table_version, event.outbox_id]),
  })
  const initial = fingerprint()
  const posts = [], gets = [], extra = []
  page.on('request', request => {
    const target = request.url()
    if (request.method() === 'POST' && target === url) posts.push(request.postData())
    else if (request.method() === 'GET' && target.startsWith(base + 'commands/')) gets.push(target)
    else if (target.startsWith(base) && request.method() !== 'GET' && target !== base + 'session/end') extra.push(1)
  })
  const assertSaved = async state => {
    const entries = await local()
    check(entries.length, 1)
    const saved = entries[0]
    check(saved.state, state)
    check(saved.command.employeeId, 'TEST-EMPLOYEE')
    check(saved.command.serviceOrigin, origin)
    check(saved.command.requestId, JSON.parse(saved.command.body).context.requestId)
    check(/deviceCredential|employeeSessionToken/.test(JSON.stringify(saved)), false)
    if (posts.length) check(saved.command.body, posts[0])
    return saved.command
  }
  const lookup = entry => button(spec.check(entry.requestId)).click()
  const watch = async entry => {
    await ready(spec.check(entry.requestId))
    if (open) await message('คำขอเปิดโต๊ะ A01 · ' + entry.requestId).waitFor()
  }
  const observeLoss = async () => {
    let status
    const lose = async route => {
      const response = await route.fetch({ maxRedirects: 0 })
      status = response.status()
      await route.abort('failed')
    }
    await page.route(url, lose)
    try { await submit(); await message(spec.uncertain).waitFor() }
    finally { await page.unroute(url, lose) }
    check(status, 200)
    check(posts.length, 1)
    check(gets.length, 0)
    return assertSaved('pending')
  }

  result.Phase = 'table-' + mode
  let expectedGets = 0, intent
  if (mode === 'StorageAdd') {
    await interrupt(page, check, spec.action, 'add', async () => {
      await submit()
      await ready(spec.reload)
    })
    check(posts.length, 0); check(gets.length, 0); check(await local(), [])
    check(fingerprint(), initial)
    if (payment) check(await page.getByLabel('เงินสดที่รับ').count(), 0)
    await button(spec.reload).click()
    await prompt()
    check(posts.length, 0); check(gets.length, 0)
    await submit()
  } else if (mode === 'ReservationTimeout' || mode === 'ReservationLock' || mode === 'ReplayRead') {
    const locking = mode === 'ReservationLock'
    await interrupt(page, check, spec.action, 'get', async fired => {
      await submit()
      await fired()
      if (locking) await lock()
      else await ready(spec.reload)
    })
    check(posts.length, 0); check(gets.length, 0); check(fingerprint(), initial)
    intent = await assertSaved('pending')
    if (locking) await unlock()
    else await button(spec.reload).click()
    await watch(intent)
    check(posts.length, 0); check(gets.length, 0)
    if (payment) check(await page.getByLabel('เงินสดที่รับ').count(), 0)
    const inspect = async () => {
      if (!open) {
        await lookup(intent)
        await ready(spec.retry)
        expectedGets++
        check(gets.length, expectedGets)
        check(posts.length, 0)
      }
    }
    const replay = () => open ? lookup(intent) : button(spec.retry).click()
    await inspect()
    if (mode === 'ReplayRead') {
      result.Phase = 'table-second-local-read'
      await interrupt(page, check, spec.action, 'get', async fired => {
        await replay()
        await fired()
        await message(spec.uncertain).waitFor()
        await watch(intent)
      }, 2)
      expectedGets++
      check(gets.length, expectedGets); check(posts.length, 0); check(fingerprint(), initial)
      check(await assertSaved('pending'), intent)
      if (!open) check(await button(spec.retry).count(), 0)
      await inspect()
    }
    await replay()
    expectedGets++
  } else if (mode === 'PostLock' || mode === 'LookupLock') {
    if (mode === 'LookupLock') {
      intent = await observeLoss()
      await lockDuring(page, check, base + 'commands/' + intent.requestId, () => lookup(intent), lock)
      expectedGets++
    } else await lockDuring(page, check, url, submit, lock)
    intent = await assertSaved('pending')
    const recorded = fingerprint()
    await unlock()
    await watch(intent)
    check(posts.length, 1); check(gets.length, expectedGets)
    check(await assertSaved('pending'), intent)
    check(fingerprint(), recorded)
    await lookup(intent)
    expectedGets++
  } else {
    const fromLookup = mode === 'LookupCleanup'
    if (fromLookup) intent = await observeLoss()
    const operation = mode === 'PostRecord' ? 'put' : 'delete'
    await interrupt(page, check, spec.action, operation, async () => {
      if (fromLookup) { await lookup(intent); expectedGets++ }
      else await submit()
      await message(payment ? paymentWarning : warning).waitFor()
      await message(spec.accepted).waitFor()
    })
    check(gets.length, expectedGets); check(posts.length, 1)
    const state = operation === 'put' ? 'pending' : 'resolved'
    intent = await assertSaved(state)
    const recorded = fingerprint()
    if (payment) {
      check(await page.getByLabel('เงินสดที่รับ').count(), 0)
      check(await button(spec.retry).count(), 0)
      await lookup(intent)
      expectedGets++
    } else {
      check(await message('ผลของคำขอ ' + intent.requestId).count(), 1)
      check(await button(spec.check(intent.requestId)).count(), 0)
      check(await button(spec.submit).count(), 0)
      if (move) await button('ตรวจสถานะใบแจ้งย้ายล่าสุด').waitFor()
      if (mode === 'CleanupRead') {
        result.Phase = 'table-local-cleanup-timeout'
        await interrupt(page, check, spec.action, 'get', async fired => {
          await button(cleanup).click()
          await fired()
          check(await button(cleanup).isDisabled(), true)
          await ready(cleanup)
        })
        check(await assertSaved(state), intent)
        await message(spec.accepted).waitFor()
        await message(warning).waitFor()
        check(fingerprint(), recorded)
      }
      await button(cleanup).click()
      await button(cleanup).waitFor({ state: 'detached' })
    }
    if (!payment) check(fingerprint(), recorded)
  }
  result.Phase = 'table-verify'
  if (open) await heading('A01')
  else if (move) {
    // Lock returns to the floor. Recovery can finish with no table selected.
    result.Phase = 'table-verified-move'
    await message(spec.accepted).waitFor()
    await button('ตรวจสถานะใบแจ้งย้ายล่าสุด').waitFor()
    result.Phase = 'table-destination'
    const destination = page.getByRole('button', { name: /^A02 / })
    await destination.waitFor()
    if (mode.endsWith('Lock')) await destination.click()
    await heading('A02')
  } else if (close) {
    // After unlock the free tile may predate the local receipt lookup.
    await message(spec.accepted).waitFor()
    await ready(commands.Open.submit)
  } else await ready('ขอชำระเงิน')
  result.Phase = 'table-network'
  check(posts.length, 1)
  check(extra, [])
  result.Phase = 'table-journal'
  check(await local(), [])
  if (intent) check(posts[0], intent.body)
  const payload = JSON.parse(posts[0]), context = payload.context
  check(gets, Array(expectedGets).fill(base + 'commands/' + context.requestId))
  check(context.employeeId, 'TEST-EMPLOYEE')
  result.Phase = 'table-branch'
  const sessions = rows('table_sessions')
  check(sessions.length, 1)
  const session = sessions[0]
  check(session.table_session_id, context.tableSessionId)
  check(session.status, close ? 'Closed' : 'Ordering')
  check(session.table_id, move ? 'A02' : 'A01')
  check(session.version, open ? 1 : original.version + 1)
  if (!open) {
    check(session.table_session_id, original.table_session_id)
    check(payload.expectedVersion, original.version)
  }
  const byId = table => rows(table).filter(row => row.request_id === context.requestId)
  const receipt = byId('command_receipts'), audit = byId('table_session_audit'), events = byId('cloud_sync_outbox')
  check(receipt.length, 1); check(receipt[0].outcome, 'BranchAccepted')
  check(receipt[0].device_id, context.deviceId)
  check(receipt[0].table_session_id, session.table_session_id)
  check(audit.length, 1); check(audit[0].action, spec.action)
  check(audit[0].employee_id, context.employeeId)
  check(events.length, 1); check(events[0].action, spec.action)
  check(events[0].table_version, session.version)
  check(JSON.stringify([rows('order_lines'), rows('production_order_snapshots'), rows('bill_preview_snapshots')]), frozen)
  if (move) {
    check(payload.destinationTableId, 'A02')
    check(payload.notificationSelections.length, 1)
    check(payload.notificationSelections[0].quantity, 1)
    check(rows('transfer_notice_events').length, 1)
    check(rows('transfer_notice_outbox').length, 2)
    check(rows('transfer_notice_outbox').every(job => job.status === 'PrintQueued'), true)
  }
  check(rows('cash_sales').length, 0); check(rows('simulated_cash_receipt_jobs').length, 0)
  check(rows('print_attempts').length, 0); check(rows('manual_drawer_events').length, 0)
}

module.exports = { cases, run }
