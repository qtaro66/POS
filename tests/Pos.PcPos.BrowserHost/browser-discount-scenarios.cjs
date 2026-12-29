const adjustment = require('./browser-adjustment-command-recovery.cjs')
const { randomUUID, createHash } = require('node:crypto')
const { createReadProbe } = require('./browser-order-read-recovery.cjs')
async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost, origin }) {
  const probe = createReadProbe({ page, origin, button, result, check, fingerprint })
  const unsent = result.Case === 'UnsentReplay' || result.Case === 'DiscountAbsent'
  const resume = async () => { await login(setup, false) }
  const path = '/api/v1/ordering/tables/discounts', approverPin = '000001', posts = [], reads = []
  const panel = () => page.getByRole('region', { name: 'ส่วนลดรายการและท้ายบิล', exact: true })
  const control = name => panel().getByRole('button', { name, exact: true })
  const format = value => value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  let intercept = null
  async function journal() {
    return page.evaluate(() => new Promise((resolve, reject) => {
      const opening = indexedDB.open('pos-discount-recovery', 1)
      opening.onerror = () => reject(new Error())
      opening.onsuccess = () => { const database = opening.result; if (!database.objectStoreNames.contains('pending')) { database.close(); return reject(new Error()) } const transaction = database.transaction('pending', 'readonly'), request = transaction.objectStore('pending').getAll(); request.onsuccess = () => { const value = request.result; transaction.oncomplete = () => { database.close(); resolve(value) } }; transaction.onerror = () => { database.close(); reject(new Error()) } }
    }))
  }
  function safe(value) {
    if (!value || typeof value !== 'object') return value !== approverPin && value !== setup.pin
    return Object.entries(value).every(([key, item]) => !/^(pin|deviceCredential|employeeSessionToken)$/i.test(key) && safe(item))
  }
  const routeHandler = async route => {
    const request = route.request(); if (request.method() !== 'POST') return route.continue()
    const body = request.postDataJSON(), saved = await journal()
    check(Object.keys(body).sort().join(',') === 'command,pin' && saved.length === 1 && JSON.stringify(saved[0].intent) === JSON.stringify(body.command), 'intent-reserved-before-post')
    check(safe(saved), 'saved-intent-no-pin-or-credentials')
    check(request.headers()['content-type'].startsWith('application/json'), 'json-command-envelope')
    if (intercept) return intercept(route, body)
    return route.continue()
  }
  async function prepare(kind = 'FixedAmount', value = '20', target = '') {
    await panel().getByLabel('เป้าหมายส่วนลด').selectOption(target)
    await panel().getByLabel('รูปแบบส่วนลด').selectOption(kind)
    if (kind !== 'Remove') await panel().getByLabel('ค่าส่วนลด').fill(value)
    await control('🔑 ยืนยันส่วนลด').click()
  }
  async function send(pin = approverPin) {
    const field = panel().getByLabel('PIN ผู้อนุมัติส่วนลด')
    check(await field.getAttribute('type') === 'password' && await field.inputValue() === '', 'fresh-command-local-pin')
    await field.fill(pin); await control('ยืนยัน PIN และส่งส่วนลด').click()
    await field.waitFor({ state: 'detached' })
  }
  async function accepted(response) {
    check(response.status() === 200, 'discount-accepted')
    const receipt = await response.json(), after = receipt.after
    await panel().getByText(`ฐานที่ลดได้ ${format(after.eligibleBase)} · จำนวนที่ขอ ${format(after.requestedAmount)} · ใช้จริง ${format(after.appliedAmount)} บาท`, { exact: true }).waitFor()
    await control('ตรวจผลส่วนลดที่ค้าง').waitFor({ state: 'detached' })
    check((await journal()).length === 0, 'accepted-intent-cleared')
    check(receipt.requesterEmployeeId === 'TEST-EMPLOYEE' && receipt.initiatorEmployeeId === 'TEST-EMPLOYEE' && receipt.approverEmployeeId === 'TEST-EMPLOYEE-B', 'requester-and-approver-separated')
    return receipt
  }
  async function change(kind, value, target) {
    await prepare(kind, value, target)
    const response = page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === 'POST')
    await send(); return accepted(await response)
  }
  async function getPending() {
    const response = page.waitForResponse(r => new URL(r.url()).pathname.startsWith(path + '/') && r.request().method() === 'GET')
    await control('ตรวจผลส่วนลดที่ค้าง').click(); return response
  }
  async function retry(pin = approverPin) { await control('🔑 ตรวจยืนยันคำสั่งเดิมกับสาขา').click(); await send(pin) }
  result.Phase = 'login'; await login(setup, true)
  page.on('request', request => { const pathname = new URL(request.url()).pathname; if (pathname === path && request.method() === 'POST') posts.push(request); if (pathname.startsWith(path + '/') && request.method() === 'GET') reads.push(request) })
  await page.route('**' + path, routeHandler)
  if (result.Case === 'Flow') {
    await page.locator('select[name=operation]').selectOption('open'); await page.getByLabel('เงินตั้งต้นหรือยอดนับจริง').fill('100'); await page.getByLabel('ยืนยัน PIN').fill(setup.pin); await button('บันทึกกะทดสอบ').click(); await page.getByText('เปิดกะทดสอบแล้ว', { exact: true }).waitFor()
  }
  result.Phase = 'order-open'; await button('เปิดโต๊ะ Browser table A01').click(); await button('เปิดหน้ารายการ').click()
  result.Phase = 'order-selection'
  await page.getByRole('button', { name: /Browser test item/ }).first().click(); await button('ลงตะกร้า').click()
  for (let count = 1; count < 3; count++) await page.getByRole('button', { name: /^เพิ่มจำนวน Browser test item/ }).click()
  result.Phase = 'order-submit'
  const order = page.waitForResponse(r => r.url().endsWith('/api/v1/ordering/orders'))
  await button('ส่งออเดอร์ 1 รายการ').click(); check((await order).status() === 200, 'order-accepted')
  result.Phase = 'accepted-order-status'
  await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor()
  result.Phase = 'return-to-floor'; await button('กลับผังโต๊ะ').click()
  result.Phase = 'capture-order-baseline'
  const session = rows('table_sessions')[0].table_session_id, line = rows('order_lines')[0].order_line_id, production = JSON.stringify(rows('production_order_snapshots'))
  const frozenLines = rows('order_lines').map(line => [line.order_line_id, line.unit_price, line.active_quantity, line.original_quantity, line.fulfillment_type, line.comment]), options = JSON.stringify(rows('order_line_options'))
  const policy = rows('table_session_billing_policy').map(({ bill_discount_kind, bill_discount_requested_value, ...frozen }) => frozen)
  const compete = async (route, body) => {
    intercept = null
    const competing = { command: { ...body.command, commandRequestId: randomUUID(), requestedValue: 5 }, pin: approverPin }
    check((await route.fetch({ postData: JSON.stringify(competing) })).status() === 200, 'competing-discount-accepted')
    const before = fingerprint(), rejected = await route.fetch(); check(rejected.status() === 409 && (await rejected.json()).errorCode === 'TableVersionConflict' && fingerprint() === before, 'stale-discount-rejected-atomically'); await route.fulfill({ response: rejected })
  }
  if (adjustment.cases.includes(result.Case)) {
    await adjustment.exercise({ kind: 'discount', page, origin, path, button, check, result, rows, fingerprint, panel, posts, reads,
      prepare, send, journal, resume, compete, intercept: handler => { intercept = handler } })
  } else if (result.Case === 'Flow') {
    result.Phase = 'discount-flow'
    await change('FixedAmount', '20', line); check(rows('order_lines')[0].discount_requested_value === '20', 'line-fixed-projection')
    await change('Percentage', '10', line); check(rows('order_lines')[0].discount_kind === 'Percentage', 'line-percentage-replaces')
    await change('Remove', '', line); check(rows('order_lines')[0].discount_kind === null, 'line-discount-removed')
    const capped = await change('FixedAmount', '500', ''); check(capped.after.requestedAmount === 500 && capped.after.appliedAmount === 300 && capped.afterTotals.amountDue === 0, 'bill-requested-over-base-capped')
    await change('Percentage', '10', ''); await change('Remove', '', '')
    await change('Percentage', '10', line); const final = await change('FixedAmount', '20', '')
    check(final.after.eligibleBase === 270 && final.afterTotals.amountDue === 250 && rows('discount_commands').length === 8, 'line-before-bill-financial-total')
    result.Phase = 'payment-cash'; await button('ขอชำระเงิน').click(); await page.getByLabel('เงินสดที่รับ').fill('300')
    check(await control('🔑 ยืนยันส่วนลด').isDisabled(), 'payment-lock-disables-new-discounts')
    const cash = page.waitForResponse(r => r.url().endsWith('/tables/complete-cash-sale')); await button('ปิดบิลเงินสด (ทดสอบ)').click()
    const paid = await cash, payment = await paid.json(); check(paid.status() === 200 && payment.appliedAmount === 250 && payment.changeAmount === 50, 'cash-matches-discounted-snapshot')
    const snapshot = JSON.parse(rows('bill_preview_snapshots').at(-1).content_json)
    check(snapshot.billDiscount.requestedAmount === 20 && snapshot.billDiscount.appliedAmount === 20 && snapshot.items[0].discount.requestedValue === 10 && snapshot.netTotal === 250, 'payment-captures-discount-requested-applied')
    const before = fingerprint(), history = await api('GET', '/api/v1/ordering/transaction-history/cash-sales/' + encodeURIComponent(rows('cash_sales')[0].request_id) + '/events?source=Session&limit=50')
    check(history?.status === 200 && history.body.events.filter(event => event.session?.action === 'ApplyDiscount').length === 8 && fingerprint() === before, 'cash-history-discount-audit-read-only')
  } else if (result.Case === 'DeniedPin') {
    result.Phase = 'invalid-and-unauthorized-pin'; await prepare()
    const invalid = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 401); await send('invalid-fixture-pin'); await invalid
    check(rows('discount_commands').length === 0 && (await journal()).length === 1, 'invalid-pin-keeps-intent-without-writes')
    check((await getPending()).status() === 404, 'uncommitted-intent-not-found')
    const denied = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 403); await retry(setup.pin); await denied
    check(rows('discount_commands').length === 0 && (await journal()).length === 1, 'general-pos-permission-does-not-grant-discount')
    check((await getPending()).status() === 404, 'denied-intent-not-found')
    const success = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 200); await retry(); await accepted(await success)
    check(posts.length === 3 && posts.every(p => JSON.stringify(p.postDataJSON().command) === JSON.stringify(posts[0].postDataJSON().command)), 'fresh-pins-share-only-original-command')
  } else if (result.Case === 'StaleVersion') {
    result.Phase = 'stale-original'
    intercept = compete
    await prepare(); const rejected = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 409); await send(); await rejected; result.Phase = 'stale-message'
    await panel().getByText('โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่', { exact: true }).waitFor()
    await panel().getByText(/^มีคำสั่งส่วนลดค้างของโต๊ะ/).waitFor({ state: 'detached' })
    check((await journal()).length === 0, 'authoritative-rejection-retires-intent'); result.Phase = 'stale-new-edit'
    await change('FixedAmount', '30', ''); check(rows('discount_commands').length === 2 && posts.length === 2, 'fresh-version-explicit-new-command')
  } else {
    result.Phase = 'uncertain-command'
    intercept = async route => { if (!unsent) check((await route.fetch()).status() === 200, 'accepted-before-lost-response'); await route.abort('failed') }
    await prepare(); await send(); await panel().getByText('ยังยืนยันผลส่วนลดไม่ได้ ตรวจผลคำสั่งเดิมก่อน ห้ามสร้างคำสั่งทดแทน', { exact: true }).waitFor(); intercept = null
    const saved = (await journal())[0].intent, expectedRows = unsent ? 0 : 1
    check(posts.length === 1 && rows('discount_commands').length === expectedRows && safe(await journal()), 'uncertainty-keeps-pin-free-original')
    if (result.Case === 'BranchRestart') { result.Phase = 'branch-restart'; await stopHost(); setup = await startHost(); check(!!setup, 'branch-restarted-with-same-database') }
    if (result.Case === 'OwnerIsolation') {
      result.Phase = 'owner-isolation'; await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: approverPin }, false)
      check(await control('ตรวจผลส่วนลดที่ค้าง').count() === 0, 'other-employee-cannot-see-prior-intent')
      const before = fingerprint(), other = await api('GET', path + '/' + saved.commandRequestId); check(other?.status === 404 && fingerprint() === before, 'other-employee-cannot-read-receipt')
      await button('ล็อกหน้าจอ').click(); await login(setup, false)
    } else { await page.reload(); await login(setup, false) }
    await control('ตรวจผลส่วนลดที่ค้าง').waitFor()
    check(posts.length === 1 && reads.length === (result.Case === 'OwnerIsolation' ? 1 : 0), 'reload-never-posts-or-auto-recovers')
    if (result.Case === 'MalformedRecovery') {
      result.Phase = 'corrupt-response'
      await page.route('**' + path + '/*', async route => { const response = await route.fetch(), body = await response.json(); body.afterTotals.amountDue += 99; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }) })
      const before = fingerprint(); await getPending(); await panel().getByText('อ่านผลส่วนลดไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจใหม่', { exact: true }).waitFor()
      check((await journal()).length === 1 && posts.length === 1 && fingerprint() === before, 'corrupt-response-no-repair-or-new-command'); await page.unroute('**' + path + '/*')
    }
    if (['DiscountLookup', 'DiscountAbsent', 'DiscountLock'].includes(result.Case)) {
      await probe.pendingPrice({
        path, command: saved, action: 'ตรวจผลส่วนลดที่ค้าง',
        error: 'อ่านผลส่วนลดไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจใหม่',
        retryPin: '🔑 ตรวจยืนยันคำสั่งเดิมกับสาขา', local: journal, resume,
      })
    }
    result.Phase = 'explicit-owner-recovery'; const before = fingerprint(), recovered = await getPending()
    check(fingerprint() === before && recovered.request().postData() === null, 'get-recovery-is-pin-free-read-only')
    if (unsent) {
      check(recovered.status() === 404 && posts.length === 1 && rows('discount_commands').length === 0, '404-does-not-post-or-retire')
      const response = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 200); await retry(); await accepted(await response)
      check(posts.length === 2 && JSON.stringify(posts[1].postDataJSON().command) === JSON.stringify(saved), 'explicit-retry-preserves-original-id-target-version-value')
    } else { await accepted(recovered); check(posts.length === 1, 'accepted-recovery-never-reposts') }
  }
  result.Phase = 'immutable-evidence'
  const committed = rows('discount_commands'), audits = rows('table_session_audit').filter(r => r.action === 'ApplyDiscount'), facts = rows('cloud_sync_outbox').filter(r => r.action === 'ApplyDiscount')
  check(committed.length > 0 && committed.length === audits.length && committed.length === facts.length, 'one-audit-and-cloud-fact-per-committed-discount')
  for (const record of committed) {
    const receipt = JSON.parse(record.receipt_json), command = JSON.parse(record.request_json)
    check(createHash('sha256').update(record.evidence_json).digest('hex').toUpperCase() === record.evidence_sha256 && JSON.stringify(JSON.parse(record.evidence_json).Receipt) === record.receipt_json, 'immutable-evidence-hash-and-receipt')
    const before = fingerprint(), recovered = await api('GET', path + '/' + record.request_id)
    const camel = value => Array.isArray(value) ? value.map(camel) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key[0].toLowerCase() + key.slice(1), camel(item)])) : value
    check(recovered?.status === 200 && JSON.stringify(recovered.body) === JSON.stringify(camel(receipt)) && fingerprint() === before, 'all-historical-receipts-frozen-read-only')
    check(safe(JSON.parse(record.evidence_json)) && record.approver_employee_id === 'TEST-EMPLOYEE-B' && record.requester_employee_id === 'TEST-EMPLOYEE' && receipt.TableVersion === command.ExpectedVersion + 1, 'immutable-approver-requester-and-version')
    check(rows('command_receipts').filter(r => r.request_id === record.request_id && r.outcome === 'BranchAccepted').length === 1, 'shared-accepted-receipt-reserved-once')
    check(audits.filter(r => r.request_id === record.request_id && r.employee_id === 'TEST-EMPLOYEE' && r.table_session_id === session).length === 1, 'generic-audit-keeps-requester')
  }
  check(JSON.stringify(rows('production_order_snapshots')) === production && JSON.stringify(rows('table_session_billing_policy').map(({ bill_discount_kind, bill_discount_requested_value, ...frozen }) => frozen)) === JSON.stringify(policy), 'frozen-production-prices-and-policy-preserved')
  check(JSON.stringify(rows('order_lines').map(line => [line.order_line_id, line.unit_price, line.active_quantity, line.original_quantity, line.fulfillment_type, line.comment])) === JSON.stringify(frozenLines) && JSON.stringify(rows('order_line_options')) === options, 'captured-line-prices-options-and-quantities-preserved')
  check(rows('print_attempts').length === 0 && rows('transfer_notice_attempts').length === 0 && rows('manual_drawer_events').length === 0 && rows('transfer_items_commands').length === 0, 'no-hardware-drawer-or-transfer-side-effects')
  result.State = 'Passed'; result.Phase = 'completed'; result.DiscountInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
