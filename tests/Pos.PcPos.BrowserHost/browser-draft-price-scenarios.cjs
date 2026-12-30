const { randomUUID, createHash } = require('node:crypto')
const { createReadProbe, orderCases } = require('./browser-order-read-recovery.cjs')
const submission = require('./browser-basket-submission-recovery.cjs')
const recovery = require('./browser-draft-price-command-recovery.cjs')
async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost, origin }) {
  const probe = createReadProbe({ page, origin, button, result, check, fingerprint })
  const unsent = result.Case === 'UnsentReplay' || result.Case === 'DraftAbsent'
  const resume = async () => { await login(setup, false); await enter() }
  const path = '/api/v1/ordering/draft-price-authorizations', pin = '000001', posts = [], reads = [], orders = []
  let intercept = null
  const price = (index = 1) => page.getByRole('region', { name: `ราคาตะกร้ารายการ ${index}`, exact: true })
  const pending = () => page.getByRole('region', { name: 'คำสั่งราคาตะกร้าที่ค้าง', exact: true })
  async function local() {
    return page.evaluate(() => new Promise((resolve, reject) => {
      const opening = indexedDB.open('pos-pc-ordering-journal', 2)
      opening.onerror = () => reject(new Error())
      opening.onsuccess = () => {
        const database = opening.result, transaction = database.transaction(['baskets', 'commands'], 'readonly'), baskets = transaction.objectStore('baskets').getAll(), commands = transaction.objectStore('commands').getAll()
        transaction.oncomplete = () => { database.close(); resolve({ baskets: baskets.result, commands: commands.result }) }; transaction.onerror = () => { database.close(); reject(new Error()) }
      }
    }))
  }
  const basket = async () => (await local()).baskets.find(value => value.employeeId === 'TEST-EMPLOYEE')
  function safe(value) {
    if (!value || typeof value !== 'object') return value !== pin && value !== setup.pin
    return Object.entries(value).every(([key, item]) => !/^(pin|deviceCredential|employeeSessionToken)$/i.test(key) && safe(item))
  }
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname
    if (pathname === path && request.method() === 'POST') posts.push(request)
    if (pathname.startsWith(path + '/') && request.method() === 'GET') reads.push(request)
    if (pathname === '/api/v1/ordering/orders' && request.method() === 'POST') orders.push(request)
  })
  const guardPrice = async route => {
    if (route.request().method() !== 'POST') return route.continue()
    const body = route.request().postDataJSON(), saved = await basket()
    check(saved?.formatVersion === 2 && JSON.stringify(saved.pendingPrice) === JSON.stringify(body.command) && Object.keys(body).sort().join(',') === 'command,pin', 'atomic-intent-before-post')
    check(safe(await local()) && saved.pendingRequestId === null && saved.lines.every(line => line.priceAuthorizationId === undefined), 'local-price-journal-no-pin-or-raw-grants')
    if (intercept) return intercept(route, body)
    return route.continue()
  }
  await page.route('**' + path, guardPrice)
  await page.route('**/api/v1/ordering/orders', async route => {
    const saved = await basket(), body = route.request().postDataJSON(), stored = await local()
    check(saved?.pendingRequestId === body.context.requestId && stored.commands.some(entry => entry.command.requestId === body.context.requestId && JSON.stringify(JSON.parse(entry.command.body)) === JSON.stringify(body)), 'priced-order-frozen-before-post')
    check(safe(stored) && body.lines.every(line => !('unitPrice' in line) && !('draftLineId' in line) && !('receipt' in line)), 'submit-only-approval-id-not-price')
    if (result.Case.startsWith('Retry') && orders.length === 1) return route.abort('failed')
    if (result.Case === 'SubmitLostResponse' || result.Case === 'SubmitRecovery' || result.Case.startsWith('OrderLookup')) { check((await route.fetch()).status() === 200, 'order-accepted-before-loss'); await route.abort('failed'); return }
    return route.continue()
  })
  async function enter() { await page.getByRole('button', { name: /^A01 / }).click(); await button('เปิดหน้ารายการ').click() }
  async function add() { await page.getByRole('button', { name: 'เลือกเมนู Browser test item', exact: true }).click(); await button('ลงตะกร้า').click() }
  async function prepare(value = '20', index = 1, reason = '') {
    await price(index).getByLabel(`ราคาใหม่รายการ ${index}`, { exact: true }).fill(value)
    if (reason) await price(index).getByLabel(`เหตุผลราคาตะกร้ารายการ ${index} (ไม่บังคับ)`).fill(reason)
    await price(index).getByRole('button', { name: `🔑 ยืนยันราคาตะกร้ารายการ ${index}`, exact: true }).click()
  }
  async function send(value = pin) {
    const field = page.getByLabel('PIN ผู้อนุมัติราคาตะกร้า', { exact: true })
    check(await field.getAttribute('type') === 'password' && await field.inputValue() === '', 'fresh-empty-command-pin')
    await field.fill(value); await button('ยืนยัน PIN ราคาตะกร้า').click(); await field.waitFor({ state: 'detached' })
  }
  async function accepted(response, index = 1) {
    check(response.status() === 200, 'draft-price-accepted'); const value = await response.json()
    const amount = value.effectiveUnitPrice.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 20 })
    await price(index).getByText(`ราคาอนุมัติ ${amount} บาทต่อหน่วย · ผู้อนุมัติ TEST-EMPLOYEE-B`, { exact: true }).waitFor()
    const saved = await basket()
    check(!saved.pendingPrice && saved.draftPrices[index - 1].receipt.command.commandRequestId === value.command.commandRequestId && safe(await local()), 'accepted-receipt-associated-atomically')
    check(value.requesterEmployeeId === 'TEST-EMPLOYEE' && value.initiatorEmployeeId === 'TEST-EMPLOYEE' && value.approverEmployeeId === 'TEST-EMPLOYEE-B', 'distinct-requester-and-approver')
    return value
  }
  async function change(value, index = 1, reason = '') {
    await prepare(value, index, reason); const response = page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === 'POST'); await send(); return accepted(await response, index)
  }
  async function getPending() {
    const response = page.waitForResponse(r => new URL(r.url()).pathname.startsWith(path + '/') && r.request().method() === 'GET')
    await pending().getByRole('button', { name: 'ตรวจผลราคาตะกร้าที่ค้าง', exact: true }).click(); return response
  }
  async function retry(value = pin) { await button('🔑 ใช้ PIN ใหม่กับคำสั่งราคาเดิม').click(); await send(value) }
  async function submit(count = 1) {
    const response = page.waitForResponse(r => r.url().endsWith('/api/v1/ordering/orders') && r.request().method() === 'POST')
    await button(`ส่งออเดอร์ ${count} รายการ`).click(); const value = await response; check(value.status() === 200, 'priced-order-accepted')
    await page.locator('.workspace-receipt').filter({ hasText: 'สาขารับออร์เดอร์แล้ว' }).waitFor()
    check(!(await basket()) && (await local()).commands.length === 0, 'accepted-order-clears-basket-and-journal')
  }
  const compete = async (route, body) => {
    intercept = null
    check((await route.fetch({ postData: JSON.stringify({ command: { ...body.command, commandRequestId: randomUUID(), draftLineId: randomUUID(), newUnitPrice: 5 }, pin }) })).status() === 200, 'competing-approval-committed')
    const before = fingerprint(), rejected = await route.fetch(); check(rejected.status() === 409 && (await rejected.json()).errorCode === 'TableVersionConflict' && before === fingerprint(), 'stale-original-rejected-atomically'); await route.fulfill({ response: rejected })
  }
  async function replaceHead(approved) {
    await page.unroute('**' + path, guardPrice)
    try {
      const replacement = await api('POST', path, { command: { ...approved.command, commandRequestId: randomUUID(), expectedVersion: approved.tableVersion, previousAuthorizationId: approved.command.commandRequestId, newUnitPrice: 25 }, pin })
      check(replacement?.status === 200, 'server-head-changed-outside-client')
      return replacement.body
    } finally { await page.route('**' + path, guardPrice) }
  }
  result.Phase = 'login'; await login(setup, true)
  if (result.Case === 'Flow') {
    await page.locator('select[name=operation]').selectOption('open'); await page.getByLabel('เงินตั้งต้นหรือยอดนับจริง').fill('100'); await page.getByLabel('ยืนยัน PIN').fill(setup.pin); await button('บันทึกกะทดสอบ').click(); await page.getByText('เปิดกะทดสอบแล้ว', { exact: true }).waitFor()
  }
  result.Phase = 'create-local-basket'; await button('เปิดโต๊ะ Browser table A01').click(); await button('เปิดหน้ารายการ').click(); await add()
  check(rows('order_lines').length === 0 && rows('draft_price_authorizations').length === 0 && posts.length === 0, 'draft-starts-local-and-catalog-priced')
  if (submission.cases.includes(result.Case)) {
    await submission.exercise({ page, origin, result, check, rows, fingerprint, button, basket, local, safe, change, resume, posts, orders })
  } else if (recovery.cases.includes(result.Case)) {
    await recovery.exercise({
      page, result, check, rows, fingerprint, origin, path, button, price, pending, basket, local, safe,
      prepare, send, change, submit, getPending, accepted, retry, probe, resume, posts, reads, orders,
      compete, replaceHead, intercept: handler => { intercept = handler },
    })
  } else if (result.Case === 'Flow') {
    result.Phase = 'price-edit-flow'
    const first = await change('150.125', 1, 'Manager draft price'); await change('0'); const last = await change('20')
    check(first.command.draftLineId === last.command.draftLineId && last.previousUnitPrice === 0 && last.masterUnitPrice === 100, 'stable-line-price-replacements-and-zero')
    check(rows('production_order_snapshots').length === 0 && rows('print_jobs').length === 0 && rows('order_lines').length === 0, 'approval-does-not-submit-or-print')
    result.Phase = 'discard-price-proposal'
    const approvedBasket = await basket()
    await prepare('0', 1, 'Temporary replacement')
    const pricePin = page.getByLabel('PIN ผู้อนุมัติราคาตะกร้า', { exact: true })
    await pricePin.fill(pin)
    await button('กลับผังโต๊ะ').click()
    const leave = page.getByRole('alertdialog', { name: 'มีรายการที่ยังไม่ได้ยืนยัน' })
    await leave.waitFor()
    check(await button('อยู่หน้าเดิม').evaluate(item => item === document.activeElement) &&
      await pricePin.count() === 0 && !(await leave.textContent()).includes('Temporary replacement'), 'leave-warning-clears-pin-and-focuses-stay')
    await button('อยู่หน้าเดิม').press('Escape')
    check(await price(1).getByLabel('ราคาใหม่รายการ 1', { exact: true }).inputValue() === '0' &&
      orders.length === 0 && posts.length === 3, 'cancel-leave-preserves-proposal-without-command')
    await button('🔑 ยืนยันราคาตะกร้ารายการ 1').click()
    check(await pricePin.inputValue() === '', 'staying-requires-new-pin')
    await pricePin.fill(pin)
    check(await button('ส่งออเดอร์ 1 รายการ').isDisabled() && await button('เลือกเมนู Browser test item').isDisabled(), 'unconfirmed-price-blocks-send-and-add')
    await page.getByRole('tab', { name: 'ส่งแล้ว', exact: true }).click()
    check(await pricePin.count() === 0, 'hidden-basket-clears-price-pin')
    await page.getByRole('tab', { name: 'ตะกร้า (1)', exact: true }).click()
    check(await price(1).getByLabel('ราคาใหม่รายการ 1', { exact: true }).inputValue() === '0', 'proposed-zero-retained-without-pin')
    await button('🔑 ยืนยันราคาตะกร้ารายการ 1').click()
    check(await pricePin.inputValue() === '', 'reopened-price-prompt-starts-empty')
    await pricePin.press('Escape')
    check(await button('ส่งออเดอร์ 1 รายการ').isDisabled(), 'pin-cancel-alone-does-not-release-order')
    await button('ยกเลิกแก้ราคา รายการ 1').click()
    const retainedBasket = await basket()
    check(await button('ส่งออเดอร์ 1 รายการ').isEnabled() && approvedBasket.revision === retainedBasket.revision &&
      retainedBasket.draftPrices[0].receipt.command.commandRequestId === last.command.commandRequestId &&
      orders.length === 0 && posts.length === 3 && safe(await local()), 'discard-price-preserves-grant-without-post-or-staged-intent')
    result.Phase = 'carry-price-through-edits'
    await page.getByRole('button', { name: 'เพิ่มจำนวน Browser test item', exact: true }).click(); await page.getByRole('button', { name: 'เพิ่มจำนวน Browser test item', exact: true }).click()
    await page.getByLabel('รับสินค้า Browser test item', { exact: true }).selectOption('Takeaway')
    const article = page.getByRole('article', { name: 'รายการ 1: Browser test item', exact: true })
    const note = article.getByLabel('หมายเหตุ', { exact: true })
    await article.locator('details > summary').click()
    await note.click()
    const beforeNote = await basket()
    await note.fill('Unconfirmed')
    check(await button('ส่งออเดอร์ 1 รายการ').isDisabled() && await button('แก้ตัวเลือก Browser test item').isDisabled(), 'pending-note-blocks-order-and-option-edit')
    await article.locator('details > summary').click()
    await button('กลับไปแก้หมายเหตุ รายการ 1 Browser test item').click()
    check(await note.evaluate(input => input === document.activeElement), 'return-to-pending-note-focuses-input')
    await note.press('Escape')
    const discarded = await basket()
    check(await button('ส่งออเดอร์ 1 รายการ').isEnabled() && discarded.revision === beforeNote.revision &&
      discarded.lines[0].comment === beforeNote.lines[0].comment && posts.length === 3 && orders.length === 0, 'discard-note-does-not-save-or-send')
    await note.fill('Changed after approval')
    await article.getByRole('button', { name: 'ใช้หมายเหตุ', exact: true }).click()
    const optionTrigger = button('แก้ตัวเลือก Browser test item'), topping = page.getByLabel('จำนวน Browser price topping', { exact: true })
    await optionTrigger.click()
    const beforeOptions = await basket()
    await topping.fill('2')
    await topping.press('End')
    await topping.press('e')
    check(await topping.evaluate(input => input.validity.badInput) && await topping.getAttribute('aria-invalid') === 'true' &&
      await button('ยืนยันแก้ตัวเลือก').isDisabled() && (await basket()).revision === beforeOptions.revision &&
      posts.length === 3 && orders.length === 0, 'unfinished-topping-keeps-approved-line-unsaved')
    await topping.press('Backspace')
    check(await topping.inputValue() === '2' && await button('ยืนยันแก้ตัวเลือก').isEnabled(), 'corrected-topping-can-be-confirmed')
    check(await optionTrigger.isDisabled() && await button('ส่งออเดอร์ 1 รายการ').isDisabled(), 'option-edit-blocks-reentry-and-submit')
    await button('กลับไปแก้ตัวเลือก').click()
    check(await page.getByRole('dialog', { name: 'เลือก Topping' }).evaluate(el => document.activeElement === el) &&
      await topping.inputValue() === '2' && orders.length === 0 && posts.length === 3, 'resume-options-keeps-unsaved-topping-without-post')
    await button('ยืนยันแก้ตัวเลือก').click()
    await button('กลับไปแก้ตัวเลือก').waitFor({ state: 'detached' })
    check(await optionTrigger.evaluate(el => document.activeElement === el), 'confirmed-options-restore-original-trigger')
    const saved = await basket(); check(saved.lines[0].quantity === 3 && saved.lines[0].fulfillmentType === 'Takeaway' && saved.lines[0].comment === 'Changed after approval' && saved.lines[0].options[0].quantity === 2 && saved.draftPrices[0].receipt.command.commandRequestId === last.command.commandRequestId && posts.length === 3, 'all-four-edits-retain-approved-price-without-pin')
    await page.reload(); await login(setup, false); await enter(); await price().getByText('ราคาอนุมัติ 20.00 บาทต่อหน่วย · ผู้อนุมัติ TEST-EMPLOYEE-B', { exact: true }).waitFor()
    result.Phase = 'pending-menu-before-submit'
    const menuItem = button('เลือกเมนู Browser test item')
    await menuItem.click()
    const sendOrder = button('ส่งออเดอร์ 1 รายการ')
    check(await sendOrder.isDisabled() && await button('แก้ตัวเลือก Browser test item').isDisabled(), 'pending-menu-blocks-partial-order-and-competing-edit')
    await topping.press('Control+a')
    await topping.press('-')
    check(await topping.evaluate(input => input.validity.badInput) && await button('ลงตะกร้า').isDisabled() &&
      await sendOrder.isDisabled() && (await basket()).revision === saved.revision && orders.length === 0 && posts.length === 3,
      'unfinished-optional-topping-cannot-be-added-as-zero')
    await topping.press('Backspace')
    check(await topping.inputValue() === '0' && await button('ลงตะกร้า').isEnabled(), 'explicit-clear-restores-optional-zero')
    await topping.fill('1')
    await menuItem.press('Enter')
    const pendingDialog = page.getByRole('dialog', { name: 'เลือก Topping' })
    check(await topping.inputValue() === '1' && await pendingDialog.evaluate(el => document.activeElement === el),
      'same-menu-keyboard-resumes-current-topping')
    await button('กลับไปเลือกเมนูที่ค้างอยู่').click()
    check(await pendingDialog.evaluate(el => document.activeElement === el) && await topping.inputValue() === '1' &&
      await sendOrder.isDisabled() && (await basket()).revision === saved.revision && orders.length === 0 && posts.length === 3,
      'basket-resumes-proposal-without-saving-or-sending')
    await button('ปิดตัวเลือก Topping').click()
    const afterCancel = await basket()
    check(await sendOrder.isEnabled() && await menuItem.evaluate(item => item === document.activeElement), 'cancel-menu-restores-send-and-menu-focus')
    check(afterCancel.revision === saved.revision && afterCancel.lines.length === 1 && afterCancel.lines[0].options[0].quantity === 2 &&
      afterCancel.draftPrices[0].receipt.command.commandRequestId === last.command.commandRequestId &&
      orders.length === 0 && posts.length === 3, 'cancel-menu-preserves-approved-line-without-post')
    result.Phase = 'submit-and-cash'; await submit(); await button('กลับผังโต๊ะ').click()
    await enter()
    await menuItem.click(); await button('ปิดตัวเลือก Topping').click()
    const sentTab = page.getByRole('tab', { name: 'ส่งแล้ว', exact: true })
    await sentTab.click(); await button('ขอชำระเงิน').click()
    await page.getByLabel('เงินสดที่รับ').waitFor()
    await page.getByRole('tab', { name: 'ตะกร้า (0)', exact: true }).click()
    await page.getByText(/โต๊ะนี้ยังไม่อนุญาตให้เพิ่มหรือแก้รายการ/).waitFor()
    check(await menuItem.isDisabled() && !(await basket()) && orders.length === 1 && posts.length === 3,
      'sent-payment-lock-protects-open-basket-without-resubmission')
    await sentTab.click(); await page.getByLabel('เงินสดที่รับ').fill('145')
    const notice = page.locator('.workspace-receipt')
    check((await notice.innerText()).includes(orders[0].postDataJSON().context.requestId), 'same-session-keeps-order-acceptance')
    const cash = page.waitForResponse(r => r.url().endsWith('/tables/complete-cash-sale')); await button('ปิดบิลเงินสด (ทดสอบ)').click(); const response = await cash, value = await response.json()
    check(response.status() === 200 && value.appliedAmount === 120 && value.changeAmount === 25, 'cash-uses-approved-base-and-current-options')
    await button('รีเฟรชข้อมูล').click()
    await notice.waitFor({ state: 'detached' })
    check(orders.length === 1, 'closed-session-retires-notice-without-another-order')
    const snapshot = JSON.parse(rows('bill_preview_snapshots').at(-1).content_json)
    check(snapshot.items[0].unitPrice === 20 && snapshot.items[0].quantity === 3 && snapshot.items[0].options[0].unitPrice === 10 && snapshot.netTotal === 120, 'frozen-payment-snapshot-keeps-approved-price')
    check(rows('order_lines')[0].fulfillment_type === 'Takeaway' && rows('order_lines')[0].comment === 'Changed after approval' && rows('order_line_options')[0].quantity_per_item === 2, 'accepted-line-keeps-edited-fields')
    const before = fingerprint(), history = await api('GET', '/api/v1/ordering/transaction-history/cash-sales/' + encodeURIComponent(rows('cash_sales')[0].request_id) + '/events?source=Session&limit=50')
    check(history?.status === 200 && history.body.events.filter(e => e.session?.action === 'OverrideItemPrice').length === 3 && fingerprint() === before, 'draft-price-history-is-read-only')
  } else if (result.Case === 'LineIsolation') {
    result.Phase = 'line-association'; await add(); const approved = await change('20', 2); await add()
    await page.getByRole('article', { name: 'รายการ 1: Browser test item', exact: true }).getByRole('button', { name: 'ลบรายการ Browser test item', exact: true }).click()
    const saved = await basket(); check(saved.lines.length === 2 && saved.draftPrices[0].draftLineId === approved.command.draftLineId && saved.draftPrices[1] === null, 'removing-earlier-row-does-not-move-price-to-another-line')
    await submit(2); const lines = orders[0].postDataJSON().lines
    check(lines[0].priceAuthorizationId === approved.command.commandRequestId && !('priceAuthorizationId' in lines[1]) && rows('order_lines').map(line => line.unit_price).join(',') === '20,100', 'new-identical-line-does-not-copy-approval')
  } else if (result.Case === 'DeniedPin') {
    result.Phase = 'denied-pin'; await prepare(); const invalid = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 401); await send('invalid-fixture-pin'); await invalid
    check(rows('draft_price_authorizations').length === 0 && !!(await basket()).pendingPrice, 'invalid-pin-keeps-original-without-writes'); check((await getPending()).status() === 404, 'invalid-pin-not-found')
    const denied = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 403); await retry(setup.pin); await denied; check(rows('draft_price_authorizations').length === 0, 'general-pos-pin-does-not-grant-draft-price'); check((await getPending()).status() === 404, 'denied-price-not-found')
    const success = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 200); await retry(); await accepted(await success)
    check(posts.length === 3 && posts.every(post => JSON.stringify(post.postDataJSON().command) === JSON.stringify(posts[0].postDataJSON().command)), 'fresh-pins-use-exact-original-command'); await submit()
  } else if (result.Case === 'StaleVersion') {
    result.Phase = 'stale-price-target'
    intercept = compete
    await prepare(); const rejected = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 409); await send(); await rejected
    await page.getByText('ข้อมูลโต๊ะหรือราคาเปลี่ยนแล้ว อ่านข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่', { exact: true }).waitFor(); check(!(await basket()).pendingPrice, 'known-rejection-retires-only-original-intent'); await change('30'); await submit()
  } else if (orderCases.includes(result.Case)) {
    await probe.order({ change, basket, local, orders, posts, submitOrder: submit, resume, rows })
  } else if (result.Case === 'SubmitLostResponse' || result.Case === 'SubmitRecovery') {
    result.Phase = 'lost-submit-response'; await change('20'); await button('ส่งออเดอร์ 1 รายการ').click(); await page.getByText('ยังไม่ทราบผลยืนยัน ห้ามสร้างออร์เดอร์ใหม่แทนคำขอเดิม', { exact: true }).waitFor()
    const saved = await basket(); check(!!saved.pendingRequestId && orders.length === 1 && rows('draft_price_consumptions').length === 1, 'lost-order-keeps-original-grant-bound-journal')
    await page.reload(); await login(setup, false); await enter(); check(posts.length === 1 && orders.length === 1 && reads.length === 0, 'reload-never-resends-approval-or-order')
    if (result.Case === 'SubmitRecovery') await probe.acceptedOrder({ id: saved.pendingRequestId, local })
    await button('ตรวจสอบผลคำขอเดิม').click(); await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว' }).first().waitFor()
    check(!(await basket()) && (await local()).commands.length === 0 && posts.length === 1 && orders.length === 1, 'owner-command-get-clears-priced-order-without-repost')
  } else if (result.Case === 'RejectedSubmission' || result.Case.startsWith('Head')) {
    result.Phase = 'rejected-old-grant'; const approved = await change('20')
    await page.unroute('**' + path)
    const replacement = await api('POST', path, { command: { ...approved.command, commandRequestId: randomUUID(), expectedVersion: approved.tableVersion, previousAuthorizationId: approved.command.commandRequestId, newUnitPrice: 25 }, pin })
    check(replacement?.status === 200, 'server-head-changed-outside-client')
    const rejected = page.waitForResponse(r => r.url().endsWith('/api/v1/ordering/orders') && r.status() === 409); await button('ส่งออเดอร์ 1 รายการ').click(); await rejected
    await page.getByText('การอนุมัติราคาเดิมใช้ไม่ได้ ตรวจรายการหรือยืนยันราคาใหม่ก่อนส่ง', { exact: true }).waitFor()
    const saved = await basket(); check(saved.pendingRequestId === null && saved.draftPrices[0].invalid === true && saved.draftPrices[0].receipt.effectiveUnitPrice === 20 && (await local()).commands.length === 0 && rows('order_lines').length === 0 && rows('draft_price_consumptions').length === 0, 'rejected-grant-never-falls-back-or-sticks-to-order-journal')
    check(await button('ส่งออเดอร์ 1 รายการ').isDisabled() && orders.length === 1, 'rejected-grant-requires-review-no-auto-resubmit')
    if (result.Case.startsWith('Head')) {
      await button('อ่านข้อมูลล่าสุด').click()
      const headPath = path + '/heads/' + encodeURIComponent(approved.command.tableSessionId) + '/' + approved.command.draftLineId
      const review = () => page.getByRole('region', { name: 'ราคาอนุมัติล่าสุดจากสาขา', exact: true })
      const inspect = () => button('ตรวจราคาล่าสุดจากสาขารายการ 1').click()
      if (result.Case === 'HeadConsumed') {
        await page.unroute('**/api/v1/ordering/orders')
        const context = { ...orders[0].postDataJSON().context, requestId: randomUUID() }
        const external = await api('POST', '/api/v1/ordering/orders', { ...orders[0].postDataJSON(), context, lines: [{ ...orders[0].postDataJSON().lines[0], priceAuthorizationId: replacement.body.command.commandRequestId }] })
        check(external?.status === 200, 'external-owner-order-consumes-latest-grant')
      }
      if (result.Case === 'HeadRestart') {
        result.Phase = 'head-branch-restart'; await stopHost(); setup = await startHost(); check(!!setup, 'head-branch-restarted'); await page.reload(); await login(setup, false); await enter()
        check(reads.length === 0 && (await basket()).draftPrices[0].invalid === true, 'restart-keeps-invalid-without-auto-lookup')
      }
      if (result.Case === 'HeadMalformed') {
        await page.route('**' + headPath, async route => { const response = await route.fetch(), value = await response.json(); value.receipt.requesterEmployeeId = 'FOREIGN'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) }) })
        const before = fingerprint(), response = page.waitForResponse(r => new URL(r.url()).pathname === headPath); await inspect(); await response
        await page.getByText('ยังตรวจราคาล่าสุดไม่ได้ เก็บราคาเดิมไว้แล้ว กรุณาตรวจใหม่', { exact: true }).waitFor()
        check((await basket()).draftPrices[0].invalid === true && await review().count() === 0 && fingerprint() === before, 'foreign-head-keeps-invalid-without-repair'); await page.unroute('**' + headPath)
      }
      if (result.Case === 'HeadOwner') {
        await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin }, false); await enter(); const before = fingerprint()
        check((await api('GET', headPath))?.status === 404 && fingerprint() === before, 'foreign-owner-head-hidden-read-only')
        await button('ล็อกหน้าจอ').click(); await login(setup, false); await enter()
      }
      if (result.Case === 'HeadLookup') await probe.head({ path: headPath, local, review })
      result.Phase = 'head-explicit-preview'; const before = fingerprint(), postCount = posts.length, orderCount = orders.length
      const observation = page.waitForResponse(r => new URL(r.url()).pathname === headPath)
      await inspect(); check((await observation).status() === 200, 'head-observation-success'); result.Phase = 'head-review-render'; await review().waitFor(); check(fingerprint() === before && (await basket()).draftPrices[0].invalid === true && await page.getByLabel('PIN ผู้อนุมัติราคาตะกร้า').count() === 0 && posts.length === postCount && orders.length === orderCount, 'head-preview-read-only-no-pin-no-adoption')
      await review().getByText(/ราคาในเครื่อง 20.00 → สาขาล่าสุด 25.00/).waitFor()
      if (result.Case === 'HeadConsumed') {
        await review().getByText(/การอนุมัตินี้ถูกใช้ส่งออเดอร์แล้ว/).waitFor()
        check(await button('ยืนยันรับราคาล่าสุดกับรายการเดิม').count() === 0 && (await basket()).draftPrices[0].invalid === true, 'consumed-head-cannot-be-reused')
      } else {
        if (result.Case === 'HeadChanged') {
          const latest = replacement.body
          check((await api('POST', path, { command: { ...latest.command, commandRequestId: randomUUID(), expectedVersion: latest.tableVersion, previousAuthorizationId: latest.command.commandRequestId, newUnitPrice: 30 }, pin }))?.status === 200, 'head-changes-during-preview')
          await button('ยืนยันรับราคาล่าสุดกับรายการเดิม').click(); await page.getByText('สถานะหรือราคาเปลี่ยนอีกครั้ง กรุณาตรวจราคาล่าสุดใหม่', { exact: true }).waitFor()
          check((await basket()).draftPrices[0].invalid === true && await review().count() === 0, 'changed-head-never-adopted'); await inspect(); await review().waitFor()
        }
        if (result.Case === 'HeadRestart') {
          const count = reads.length; await page.reload(); await login(setup, false); await enter()
          check(reads.length === count && await review().count() === 0 && (await basket()).draftPrices[0].invalid === true, 'preview-not-persisted-or-replayed'); await inspect(); await review().waitFor()
        }
        if (result.Case === 'HeadConfirm') await probe.head({ path: headPath, local, review })
        result.Phase = 'head-confirm'; const unchanged = fingerprint(), count = reads.length; await button('ยืนยันรับราคาล่าสุดกับรายการเดิม').click(); await review().waitFor({ state: 'detached' })
        check(fingerprint() === unchanged && reads.length === count + 1 && !(await basket()).draftPrices[0].invalid && (await basket()).draftPrices[0].receipt.effectiveUnitPrice === (result.Case === 'HeadChanged' ? 30 : 25), 'explicit-confirm-rechecks-and-only-updates-local-price')
        await submit(); check(rows('order_lines')[0].unit_price === (result.Case === 'HeadChanged' ? '30' : '25'), 'normal-submit-uses-reconciled-head')
      }
    }
  } else {
    result.Phase = 'uncertain-price'
    intercept = async route => { if (!unsent) check((await route.fetch()).status() === 200, 'price-committed-before-loss'); await route.abort('failed') }
    await prepare(); await send(); await page.getByText('ยังยืนยันผลราคาไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจผลก่อนส่งออเดอร์', { exact: true }).waitFor(); intercept = null
    const original = (await basket()).pendingPrice
    check(!!original && safe(await local()) && posts.length === 1 && await button('ส่งออเดอร์ 1 รายการ').isDisabled(), 'unknown-price-blocks-new-send')
    if (result.Case === 'BranchRestart') { result.Phase = 'branch-restart'; await stopHost(); setup = await startHost(); check(!!setup, 'same-database-branch-restart') }
    if (result.Case === 'OwnerIsolation') {
      result.Phase = 'owner-isolation'; await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin }, false); await enter()
      check(await pending().count() === 0, 'other-employee-cannot-see-original-pending-price'); const before = fingerprint(); check((await api('GET', path + '/' + original.commandRequestId))?.status === 404 && fingerprint() === before, 'other-employee-cannot-read-original-price')
      await button('ล็อกหน้าจอ').click(); await login(setup, false); await enter()
    } else { await page.reload(); await login(setup, false); await enter() }
    await pending().waitFor(); check(posts.length === 1 && reads.length === (result.Case === 'OwnerIsolation' ? 1 : 0), 'reload-never-automatically-posts-or-gets-price')
    if (result.Case === 'MalformedRecovery') {
      result.Phase = 'corrupt-owner-response'; await page.route('**' + path + '/*', async route => { const response = await route.fetch(), body = await response.json(); body.effectiveUnitPrice++; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }) })
      const before = fingerprint(); await getPending(); await page.getByText('ยังยืนยันผลราคาไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจผลก่อนส่งออเดอร์', { exact: true }).waitFor()
      check((await basket()).pendingPrice.commandRequestId === original.commandRequestId && fingerprint() === before && posts.length === 1, 'corrupt-response-keeps-original-without-repair'); await page.unroute('**' + path + '/*')
    }
    if (['DraftLookup', 'DraftAbsent', 'DraftLock'].includes(result.Case)) {
      await probe.pendingPrice({
        path, command: original, action: 'ตรวจผลราคาตะกร้าที่ค้าง',
        error: 'ยังยืนยันผลราคาไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจผลก่อนส่งออเดอร์',
        retryPin: '🔑 ใช้ PIN ใหม่กับคำสั่งราคาเดิม', local, resume,
      })
    }
    result.Phase = 'explicit-price-recovery'; const before = fingerprint(), recovered = await getPending(); check(fingerprint() === before && recovered.request().postData() === null, 'price-get-is-read-only-and-pin-free')
    if (unsent) {
      check(recovered.status() === 404 && (await basket()).pendingPrice.commandRequestId === original.commandRequestId && posts.length === 1, '404-never-posts-or-retires'); const response = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 200); await retry(); await accepted(await response); check(JSON.stringify(posts[1].postDataJSON().command) === JSON.stringify(original), 'retry-keeps-id-version-line-price-reason')
    } else { await accepted(recovered); check(posts.length === 1, 'accepted-recovery-does-not-repeat-price-post') }
    await submit()
  }
  result.Phase = 'immutable-draft-price-evidence'
  const grants = rows('draft_price_authorizations'), consumed = rows('draft_price_consumptions'), audits = rows('table_session_audit').filter(value => value.action === 'OverrideItemPrice'), facts = rows('cloud_sync_outbox').filter(value => value.action === 'OverrideItemPrice')
  check(grants.length > 0 && grants.length === audits.length && grants.length === facts.length, 'one-audit-and-cloud-fact-per-price')
  const camel = value => Array.isArray(value) ? value.map(camel) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key[0].toLowerCase() + key.slice(1), camel(item)])) : value
  for (const grant of grants) {
    const receipt = JSON.parse(grant.receipt_json), before = fingerprint(), recovered = await api('GET', path + '/' + grant.request_id)
    check(createHash('sha256').update(grant.receipt_json).digest('hex').toUpperCase() === grant.receipt_sha256 && receipt.MasterUnitPrice === 100 && receipt.EffectiveUnitPrice === receipt.Command.NewUnitPrice && receipt.TableVersion === receipt.Command.ExpectedVersion + 1, 'immutable-price-hash-origin-and-version')
    check(recovered?.status === 200 && JSON.stringify(recovered.body) === JSON.stringify(camel(receipt)) && fingerprint() === before, 'historical-owner-price-get-never-mutates')
    check(receipt.ApproverEmployeeId === 'TEST-EMPLOYEE-B' && receipt.RequesterEmployeeId === 'TEST-EMPLOYEE' && safe(receipt) && rows('command_receipts').filter(value => value.request_id === grant.request_id && value.outcome === 'BranchAccepted').length === 1, 'price-actors-private-fields-and-shared-receipt')
  }
  const expectedOrders = result.Case === 'RejectedSubmission' ? 0 : result.Case === 'LineIsolation' ? 2 : 1
  check(rows('order_lines').length === expectedOrders && rows('order_lines').every(line => line.master_unit_price === '100') && consumed.length === (expectedOrders ? 1 : 0) && new Set(consumed.map(row => row.authorization_id)).size === consumed.length, 'approved-price-consumed-once-preserves-master')
  check(rows('master_data_sellable_items').filter(item => item.sellable_item_id === 'ITEM-1').every(item => item.resolved_price === '100') && rows('order_line_options').every(option => option.unit_price === '10'), 'catalog-and-option-prices-not-rewritten')
  check(rows('print_attempts').length === 0 && rows('transfer_notice_attempts').length === 0 && rows('manual_drawer_events').length === 0 && rows('transfer_items_commands').length === 0 && rows('price_override_commands').length === 0, 'no-hardware-transfer-or-accepted-price-side-effects')
  check(safe(await local()), 'final-journal-keeps-no-pin-or-credentials')
  result.State = 'Passed'; result.Phase = 'completed'; result.DraftPriceInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
