// Disposable Edge fixtures only. Delay genuine reads and observe the operator's explicit next action.
const { createReadProbe } = require('./browser-order-read-recovery.cjs')

const billCases = ['BillLookup', 'BillAbsent', 'BillLock', 'BillAbsentLock', 'BillRetryPrompt', 'BillJournal', 'BillRetryJournal']
const paymentCases = ['PaymentLookup', 'PaymentAbsent', 'PaymentLock', 'PaymentAbsentLock', 'PaymentRetry', 'PaymentRetryLock', 'PaymentJournal', 'PaymentRetryJournal']
const missingBill = ['BillAbsent', 'BillAbsentLock', 'BillRetryPrompt', 'BillRetryJournal']
const missingPayment = ['PaymentAbsent', 'PaymentAbsentLock', 'PaymentRetry', 'PaymentRetryLock', 'PaymentJournal', 'PaymentRetryJournal']

// Withhold one completion notification in this page. IndexedDB still performs the real read.
// The fixture never intercepts a write, fabricates records or changes the database schema.
async function stallJournal({ page, check, database, store, ordinal, action, expired }) {
  const restore = await page.evaluateHandle(({ database, store, ordinal }) => {
    const original = IDBDatabase.prototype.transaction
    let reads = 0, withheld = 0
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = Reflect.apply(original, this, args)
      if (this.name === database && tx.mode === 'readonly' && tx.objectStoreNames.contains(store) && ++reads === ordinal) {
        tx.addEventListener('complete', event => { event.stopImmediatePropagation(); withheld++ }, { once: true })
      }
      return tx
    }
    return () => {
      IDBDatabase.prototype.transaction = original
      return { reads, withheld }
    }
  }, { database, store, ordinal })
  let observed
  try {
    await action()
    await expired()
  } finally {
    observed = await restore.evaluate(reset => reset())
    await restore.dispose()
  }
  check(observed.reads === ordinal && observed.withheld === 1, 'one-stalled-local-read-no-auto-retry')
}

async function billRead(options) {
  const { page, button, result, check, fingerprint, path, original, login, inspect, local, send, posts, reads } = options
  const mode = result.Case
  const read = 'ตรวจผลยกเลิกบิลที่ค้าง', retry = '🔑 ใช้ PIN ใหม่กับคำขอยกเลิกบิลเดิม'
  const reload = 'อ่านคำขอยกเลิกบิลอีกครั้ง', pin = page.getByLabel('PIN ผู้อนุมัติยกเลิกบิล', { exact: true })
  const missing = missingBill.includes(mode), prompt = mode.startsWith('BillRetry')
  const before = fingerprint(), stored = JSON.stringify(await local())
  result.Phase = mode + '-prepare'
  if (mode !== 'BillJournal') await login()
  if (prompt) {
    check((await inspect()).status() === 404, 'confirmed-absence-before-pin')
    await button(retry).click()
    if (mode === 'BillRetryPrompt') await pin.fill('000001')
  }
  if (mode === 'BillJournal' || mode === 'BillRetryJournal') {
    result.Phase = mode + '-journal'
    await stallJournal({
      page, check, database: 'pos-cancel-bill-recovery', store: 'pending', ordinal: 1,
      action: mode === 'BillJournal' ? login : () => send(),
      expired: () => button(reload).waitFor(),
    })
    check(await pin.count() === 0 && await button(retry).count() === 0, 'unreadable-bill-never-keeps-pin')
    check(await page.getByRole('button', { name: '🔑 ยืนยันยกเลิกทั้งบิล', disabled: false }).count() === 0, 'no-replacement-bill')
    await button(reload).click()
  } else {
    await createReadProbe(options).hold({
      targets: [path + '/' + original.commandRequestId], status: missing ? 404 : 200, action: read, local,
      expired: () => page.getByText('อ่านผลยกเลิกบิลไม่ได้ เก็บคำขอเดิมไว้ กรุณาตรวจใหม่', { exact: true }).waitFor(),
    })
    if (mode.endsWith('Lock')) await login()
  }
  result.Phase = mode + '-verify'
  await page.getByRole('button', { name: read, exact: true, disabled: false }).waitFor()
  check(await pin.count() === 0 && await button(retry).count() === 0, 'explicit-lookup-required-before-bill-pin')
  check(await page.getByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' }).count() === 0, 'no-late-bill-receipt')
  check(reads.length === (mode.endsWith('Journal') ? 0 : 1) + Number(prompt) && posts.length === 1, 'no-implicit-bill-read-or-post')
  check(JSON.stringify(await local()) === stored && fingerprint() === before, 'same-bill-evidence-after-interruption')
}

async function paymentRead(options) {
  const { page, button, result, check, fingerprint, local, posts, trace, original, select, resume } = options
  const mode = result.Case
  const read = 'ตรวจผลคำขอยกเลิกเดิม', retry = 'ยืนยันส่งคำขอเดิมซ้ำ'
  const reload = 'อ่านคำขอยกเลิกการชำระอีกครั้ง'
  const missing = missingPayment.includes(mode), retrying = mode.startsWith('PaymentRetry')
  const path = '/api/v1/ordering/commands/' + encodeURIComponent(JSON.parse(original).context.requestId)
  const cashBlocked = async () => {
    check(await page.getByLabel('เงินสดที่รับ').count() === 0, 'no-cash-while-unresolved')
    check(await button('ยกเลิกคำขอชำระเงิน').count() === 0, 'no-replacement-payment-request')
  }
  const before = fingerprint(), stored = JSON.stringify(await local())
  const expired = () => page.getByText('ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่', { exact: true }).waitFor()
  result.Phase = mode + '-prepare'
  if (mode !== 'PaymentJournal') await select()
  if (retrying) {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === 'GET')
    await button(read).click()
    check((await response).status() === 404, 'confirmed-absence-before-explicit-replay')
    await button(retry).waitFor()
    await cashBlocked()
  }
  if (mode === 'PaymentJournal' || mode === 'PaymentRetryJournal') {
    result.Phase = mode + '-journal'
    await stallJournal({
      page, check, database: 'pos-pc-ordering-journal', store: 'commands', ordinal: retrying ? 2 : 1,
      action: retrying ? () => button(retry).click() : select,
      expired: retrying ? expired : () => button(reload).waitFor(),
    })
    await cashBlocked()
    if (!retrying) await button(reload).click()
  } else {
    await createReadProbe(options).hold({
      targets: [path], status: missing ? 404 : 200, action: retrying ? retry : read, local, expired,
    })
    if (mode.endsWith('Lock')) await resume()
  }
  result.Phase = mode + '-verify'
  await page.getByRole('button', { name: read, exact: true, disabled: false }).waitFor()
  await cashBlocked()
  check(await button(retry).count() === 0, 'no-late-permission-to-replay')
  check(await page.getByText('ยกเลิกคำขอชำระเงินแล้ว', { exact: true }).count() === 0, 'no-late-acceptance')
  const gets = mode === 'PaymentJournal' ? 0 : retrying ? 2 : 1
  check(posts.length === 1 && trace.join(',') === ['POST', ...Array(gets).fill('GET')].join(','), 'no-implicit-check-or-post')
  check(JSON.stringify(await local()) === stored, 'same-local-payment-request')
  check(fingerprint() === before, 'unchanged-cancellation-business-and-outbox-events')
  return gets
}

module.exports = { billCases, paymentCases, missingBill, missingPayment, billRead, paymentRead }
