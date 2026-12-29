const adjustment = require('./browser-adjustment-command-recovery.cjs')
const { randomUUID, createHash } = require('node:crypto')
const { billCases, missingBill, billRead } = require('./browser-cancellation-read-recovery.cjs')
async function execute({ page, origin, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const path = '/api/v1/ordering/tables/cancel-bill', posts = [], reads = []
  const unsent = ['UnsentReplay', 'DeniedPin', ...missingBill].includes(result.Case)
  const panel = () => page.getByRole('region', { name: 'ยกเลิกทั้งบิลก่อนชำระ', exact: true })
  async function local() {
    return page.evaluate(() => new Promise((resolve, reject) => {
      const opening = indexedDB.open('pos-cancel-bill-recovery', 1)
      opening.onerror = () => reject(new Error())
      opening.onsuccess = () => { const db = opening.result, tx = db.transaction('pending', 'readonly'), read = tx.objectStore('pending').getAll(); tx.oncomplete = () => { db.close(); resolve(read.result) }; tx.onerror = () => { db.close(); reject(new Error()) } }
    }))
  }
  const own = async () => (await local()).find(value => JSON.parse(value.scopeKey)[3] === 'TEST-EMPLOYEE')?.intent
  const privateFree = value => !/"(?:pin|deviceCredential|employeeSessionToken)"\s*:/.test(JSON.stringify(value))
  page.on('request', request => { const pathname = new URL(request.url()).pathname; if (pathname === path && request.method() === 'POST') posts.push(request); if (pathname.startsWith(path + '/') && request.method() === 'GET') reads.push(request) })
  let intercept
  await page.route('**' + path, async route => {
    const body = route.request().postDataJSON()
    check(JSON.stringify(await own()) === JSON.stringify(body.command) && Object.keys(body).sort().join(',') === 'command,pin' && privateFree(await local()), 'intent-before-post-no-stored-pin')
    if (intercept) return intercept(route, body)
    return route.continue()
  })
  async function prepare(reason = '') { if (reason) await panel().getByLabel('เหตุผลยกเลิกบิล (ไม่บังคับ)').fill(reason); await button('🔑 ยืนยันยกเลิกทั้งบิล').click() }
  async function send(pin = '000001') { const field = page.getByLabel('PIN ผู้อนุมัติยกเลิกบิล', { exact: true }); check(await field.getAttribute('type') === 'password' && await field.inputValue() === '', 'fresh-empty-pin'); await field.fill(pin); await button('ยืนยัน PIN และยกเลิกบิล').click(); await field.waitFor({ state: 'detached' }) }
  async function inspect() { const response = page.waitForResponse(r => new URL(r.url()).pathname.startsWith(path + '/') && r.request().method() === 'GET'); await button('ตรวจผลยกเลิกบิลที่ค้าง').click(); return response }
  async function accepted(response) {
    check(response.status() === 200, 'cancel-bill-accepted')
    await page.getByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' }).waitFor()
    // The receipt is visible while the local delete is still committing.
    await button('ตรวจผลยกเลิกบิลที่ค้าง').waitFor({ state: 'detached' })
    check(!(await own()), 'accepted-cancellation-clears-only-own-intent')
  }
  async function enter() { await page.getByRole('button', { name: /^A01 / }).click(); await button('เปิดหน้ารายการ').click() }
  result.Phase = 'fixture-login'; await login(setup, true); await button('เปิดโต๊ะ Browser table A01').click(); await button('เปิดหน้ารายการ').click()
  const compete = async (route, body) => {
    intercept = null
    const response = await api('POST', '/api/v1/ordering/orders', { schemaVersion: 1, context: { requestId: randomUUID(), branchId: rows('table_sessions')[0].branch_id, deviceId: rows('table_session_audit')[0].device_id, employeeId: 'TEST-EMPLOYEE', tableSessionId: body.command.tableSessionId, clientCreatedAt: new Date().toISOString() }, lines: [{ sellableItemId: 'ITEM-1', quantity: 1, fulfillmentType: 'DineIn', comment: null, options: [] }] })
    check(response?.status === 200, 'competing-order-accepted'); const before = fingerprint(), rejected = await route.fetch(); check(rejected.status() === 409 && fingerprint() === before, 'stale-cancel-no-side-effects'); await route.fulfill({ response: rejected })
  }
  if (adjustment.cases.includes(result.Case)) {
    await adjustment.exercise({ kind: 'bill', page, origin, path, button, check, result, rows, fingerprint, panel, posts, reads,
      prepare, send, journal: local, resume: () => login(setup, false), compete, intercept: handler => { intercept = handler } })
  } else if (result.Case === 'ActiveItems' || result.Case === 'PaymentPending') {
    await button('เลือกเมนู Browser test item').click(); await button('ลงตะกร้า').click(); await button('ส่งออเดอร์ 1 รายการ').click(); await page.locator('.workspace-receipt').filter({ hasText: 'สาขารับออร์เดอร์แล้ว' }).waitFor()
    const row = rows('table_sessions')[0], request = { schemaVersion: 1, commandRequestId: randomUUID(), tableSessionId: row.table_session_id, expectedVersion: row.version, reason: null }
    await page.unroute('**' + path)
    if (result.Case === 'PaymentPending') { await button('กลับผังโต๊ะ').click(); await page.getByRole('button', { name: /^A01 / }).click(); const requested = page.waitForResponse(r => r.url().endsWith('/tables/request-payment')); await button('ขอชำระเงิน').click(); check((await requested).status() === 200, 'payment-request-committed'); request.expectedVersion = rows('table_sessions')[0].version }
    result.Phase = 'guard-active-or-pending'; const before = fingerprint(), response = await api('POST', path, { command: request, pin: '000001' })
    check(response?.status === 409 && response.body.errorCode === (result.Case === 'ActiveItems' ? 'BillRequiresItemCancellation' : 'InvalidTableSessionState') && fingerprint() === before && rows('order_lines').every(line => line.status === 'Active'), 'no-shortcut-around-d06-or-payment')
    check(await button('🔑 ยืนยันยกเลิกทั้งบิล').isDisabled(), 'unsafe-cancel-button-disabled')
  } else if (result.Case === 'StaleVersion') {
    result.Phase = 'competing-order'; intercept = compete
    await prepare(); await send(); await page.getByText('ยังยกเลิกบิลไม่ได้ ตรวจรายการ D06 คำขอชำระ และสถานะโต๊ะล่าสุดก่อนเริ่มคำขอใหม่', { exact: true }).waitFor()
    await page.getByText(/^มีคำขอยกเลิกบิลเดิมค้าง/).waitFor({ state: 'detached' })
    check(!(await own()) && rows('cancel_bill_commands').length === 0 && rows('order_lines').length === 1, 'known-rejection-never-cancels-competing-order')
  } else if (result.Case === 'Flow') {
    result.Phase = 'explicit-cancel'; await prepare('  Opened by mistake  '); const response = page.waitForResponse(r => new URL(r.url()).pathname === path); await send(); await accepted(await response)
    check(rows('table_sessions')[0].status === 'Cancelled' && JSON.parse(rows('cancel_bill_commands')[0].request_json).Reason === 'Opened by mistake', 'cancelled-session-and-normalized-reason')
    result.Phase = 'open-replacement-session'; await page.reload(); await login(setup, false); const opening = page.waitForResponse(r => r.url().endsWith('/tables/open')); await button('เปิดโต๊ะ Browser table A01').click(); check((await opening).status() === 200, 'replacement-open-accepted'); check(rows('table_sessions').length === 2 && rows('table_sessions')[1].status === 'Ordering', 'available-table-can-open-new-session')
  } else {
    result.Phase = 'uncertain-cancel'; intercept = async route => { if (!unsent) check((await route.fetch()).status() === 200, 'branch-cancelled-before-response-loss'); await route.abort('failed') }
    if (result.Case === 'DeniedPin') intercept = null
    await prepare(); const rejected = result.Case === 'DeniedPin' ? page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 403) : null; await send(result.Case === 'DeniedPin' ? setup.pin : '000001'); if (rejected) await rejected
    await page.getByText(result.Case === 'DeniedPin' ? 'ผู้ยืนยันไม่มีสิทธิ์ CancelBill ล่าสุด ตรวจผลเดิมก่อนลองใหม่' : 'ยังยืนยันผลยกเลิกบิลไม่ได้ ตรวจผลคำขอเดิม ห้ามสร้างคำขอทดแทน', { exact: true }).waitFor(); await button('ตรวจผลยกเลิกบิลที่ค้าง').waitFor(); intercept = null
    const original = await own(); check(!!original && privateFree(await local()), 'uncertain-cancel-keeps-original')
    if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'cancel-branch-restarted') }
    await page.reload()
    check(posts.length === 1 && reads.length === 0, 'reload-never-posts-or-gets-cancel')
    if (billCases.includes(result.Case)) {
      await billRead({ page, origin, button, result, check, fingerprint, path, original, login: () => login(setup, false), inspect, local, send, posts, reads })
    } else {
      await login(setup, false)
      check(posts.length === 1 && reads.length === 0, 'login-never-posts-or-gets-cancel')
    }
    if (result.Case === 'OwnerIsolation') {
      await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false); check(await button('ตรวจผลยกเลิกบิลที่ค้าง').count() === 0, 'other-employee-journal-isolated')
      const before = fingerprint(); check((await api('GET', path + '/' + original.commandRequestId))?.status === 404 && fingerprint() === before, 'foreign-owner-cannot-read-cancellation'); await button('ล็อกหน้าจอ').click(); await login(setup, false)
    }
    if (result.Case === 'MalformedRecovery') {
      await page.route('**' + path + '/*', async route => { const response = await route.fetch(), value = await response.json(); value.requesterEmployeeId = 'FOREIGN'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) }) })
      const before = fingerprint(); await inspect(); await page.getByText('อ่านผลยกเลิกบิลไม่ได้ เก็บคำขอเดิมไว้ กรุณาตรวจใหม่', { exact: true }).waitFor(); check((await own()).commandRequestId === original.commandRequestId && fingerprint() === before, 'corrupt-recovery-keeps-original'); await page.unroute('**' + path + '/*')
    }
    result.Phase = 'explicit-owner-recovery'; const before = fingerprint(), response = await inspect(); check(fingerprint() === before && response.request().postData() === null, 'cancel-get-read-only-no-pin')
    if (unsent) {
      check(response.status() === 404 && (await own()).commandRequestId === original.commandRequestId, 'missing-retains-original-no-auto-retry'); await button('🔑 ใช้ PIN ใหม่กับคำขอยกเลิกบิลเดิม').click(); const acceptedResponse = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 200); await send(); await accepted(await acceptedResponse); check(JSON.stringify(posts[1].postDataJSON().command) === JSON.stringify(original), 'fresh-pin-retries-only-original-command')
    } else await accepted(response)
    check(posts.length === (unsent ? 2 : 1) && rows('cancel_bill_commands').length === 1, 'one-durable-cancellation-no-duplicate')
  }
  result.Phase = 'immutable-cancellation-evidence'
  for (const record of rows('cancel_bill_commands')) {
    const value = JSON.parse(record.receipt_json), before = fingerprint(), response = await api('GET', path + '/' + record.request_id)
    check(createHash('sha256').update(record.evidence_json).digest('hex').toUpperCase() === record.evidence_sha256 && value.RequesterEmployeeId === 'TEST-EMPLOYEE' && value.ApproverEmployeeId === 'TEST-EMPLOYEE-B' && value.PreviousAmountDue === 0 && privateFree(value), 'immutable-cancel-hash-actors-zero-balance')
    check(response?.status === 200 && fingerprint() === before && rows('table_session_audit').filter(a => a.request_id === record.request_id && a.action === 'CancelBill').length === 1 && rows('cloud_sync_outbox').filter(a => a.request_id === record.request_id && a.action === 'CancelBill').length === 1, 'one-cancel-audit-cloud-and-read-only-recovery')
  }
  check(rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0 && rows('cash_sales').length === 0 && rows('price_override_commands').length === 0 && privateFree(await local()), 'no-hardware-payment-price-or-private-journal-side-effects')
  result.State = 'Passed'; result.Phase = 'completed'; result.CancelBillInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
