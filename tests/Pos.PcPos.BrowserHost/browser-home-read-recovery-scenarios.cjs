// Hold one genuine response in the client. Leave the Branch, the browser clock and the read deadline intact.
async function holdNext(page, path) {
  const observed = Promise.withResolvers(), release = Promise.withResolvers(), delivered = Promise.withResolvers()
  const requests = [], origin = new URL(page.url()).origin
  await page.route(url => url.origin === origin && url.pathname === path, async route => {
    requests.push(route.request())
    if (requests.length > 1) return route.continue()
    try {
      const response = await route.fetch({ maxRedirects: 0 })
      observed.resolve({ status: response.status(), cache: response.headers()['cache-control'], data: await response.json() })
      await release.promise
      await route.fulfill({ response })
    } catch {
      // Abort can discard the response after capture. A missing capture must still fail the case.
      observed.resolve(null)
    } finally {
      delivered.resolve()
    }
  })
  const timer = setTimeout(() => observed.resolve(null), 20000)
  return {
    requests,
    observed: observed.promise.finally(() => clearTimeout(timer)),
    async finish() {
      release.resolve()
      if (requests.length) await delivered.promise
    },
  }
}

async function execute({ page, setup, login, seedSoldOut, button, check, rows, fingerprint, result }) {
  const mode = result.Case, root = '/api/v1/ordering/'
  const payment = mode === 'TablesTimeout' || mode === 'PaymentDetail'
  const session = payment ? 'HOME-PAYMENT-SESSION' : 'HOME-CANCELLATION-SESSION'
  const paths = {
    Cash: root + 'home/cash-summary', Totals: root + 'home/operational-totals', Store: root + 'store-lifecycle/workspace',
    Floor: root + 'floor-plan', Queue: root + 'cancellation-queue', SoldOut: root + 'sold-out',
    Tables: root + 'table-sessions', Detail: root + 'table-sessions/' + session,
  }
  const panels = {
    Cash: ['สรุปรับชำระเงินสดของสาขา', 'อ่านยอดเงินสดใหม่', 'อ่านยอดเงินสดไม่ได้ ยอดยังไม่ทราบ', /วันธุรกิจ /],
    Totals: ['ยอดรอชำระและจำนวนยกเลิก', 'อ่านยอดรอชำระและจำนวนยกเลิกใหม่', 'อ่านยอดรอชำระและจำนวนยกเลิกไม่ได้ ยอดยังไม่ทราบ', /วันธุรกิจ /],
    Store: ['ภาพรวมร้านและกะ', 'อ่านสถานะร้านและกะใหม่', 'อ่านสถานะร้านและกะไม่ได้', /ร้านเปิด · กะเปิดอยู่/],
    Floor: ['สรุปผังโต๊ะของสาขา', 'อ่านผังโต๊ะใหม่', 'อ่านผังโต๊ะไม่ได้ จำนวนโต๊ะยังไม่ทราบ', /ทะเบียนโต๊ะรุ่น TEST/],
    Roster: ['ผังโต๊ะของสาขา', 'อ่านผังโต๊ะใหม่', 'อ่านผังโต๊ะไม่ได้ กรุณาอ่านใหม่', /ทะเบียนโต๊ะรุ่น TEST/],
    Queue: ['คำขอยกเลิกรายการ', 'อ่านคิวใหม่', 'อ่านคิวไม่ได้', /มีคำขอรอดำเนินการ/],
    SoldOut: ['รายการ Sold Out ของสาขา', 'อ่านรายการ Sold Out ใหม่', 'อ่านรายการ Sold Out ไม่ได้', /ทั้งหมด 1 รายการ/],
    Tables: ['งานชำระเงินค้าง', 'อ่านงานชำระเงินใหม่', 'อ่านงานชำระเงินไม่ได้ จำนวนยังไม่ทราบ', /พบ 1 โต๊ะในขั้นตอนชำระเงิน/],
  }
  const region = key => page.getByRole('region', { name: panels[key][0], exact: true })
  const ready = key => region(key).getByText(panels[key][3]).waitFor()
  const refresh = key => region(key).getByRole('button', { name: panels[key][1], exact: true })
  const home = () => button('หน้าหลัก').click()
  const reads = [], writes = []
  page.on('request', r => {
    if (new URL(r.url()).pathname.startsWith(root)) (r.method() === 'GET' ? reads : writes).push(r)
  })
  result.Phase = 'login'
  await login(setup)
  const table = page.getByRole('button', { name: /^A01 / })
  await table.waitFor()
  await ready('Roster')
  if (mode.startsWith('SoldOut') || mode === 'ReadOnly') {
    await seedSoldOut(reads.find(r => new URL(r.url()).pathname === paths.Tables))
  }
  const protectedNames = ['closing_report_outbox', 'closing_report_lifecycle_snapshots', 'closing_report_context_outbox',
    'manual_drawer_events', 'manual_drawer_requests', 'manual_drawer_audit', 'manual_drawer_sync_outbox', 'manual_drawer_delivery',
    'cancellation_requests', 'cancellation_request_lines', 'cancellation_request_reasons', 'cancellation_production_checks',
    'cancellation_confirmations', 'cancellation_inspection_snapshots', 'branch_sold_out_overrides', 'branch_sold_out_audit']
  const extra = () => JSON.stringify(protectedNames.map(name => [name, rows(name)]))
  const before = fingerprint(), extraBefore = extra(), writeCount = writes.length
  const count = path => reads.filter(request => new URL(request.url()).pathname === path).length
  const target = () => button(payment ? 'ตรวจโต๊ะ A01' : 'เปิดโต๊ะของคำขอ')
  const amount = page.getByTestId('net-total')
  const lock = mode === 'QueueLock', search = mode === 'SoldOutSearch', replacing = mode === 'SoldOutReplace'
  async function capture(held) {
    result.Phase = 'capture'
    const received = await held.observed
    check(received?.status === 200 && received.cache === 'no-store', 'real-no-store-source')
    const request = held.requests[0], headers = await request.allHeaders()
    check(request.method() === 'GET' && request.postData() === null && !!headers.authorization && !!headers['x-pos-employee-session'], 'authenticated-bodyless-get')
    return received.data
  }
  function sameRead(held, additionalReads = 0) {
    check(held.requests.length === 2 + additionalReads, 'one-explicit-recovery')
    check(held.requests[0].url() === held.requests[1].url(), 'exact-read-path-and-query')
  }
  function fixtureMoney(value) {
    return Number(value).toLocaleString('th-TH', { minimumFractionDigits: 2 }) + ' บาท'
  }
  async function verifyPanel(key, source) {
    const panel = region(key)
    if (search) await panel.getByText('พบ 1 รายการ', { exact: true }).waitFor()
    else await ready(key)
    const values = await panel.locator('dd').allTextContents()
    if (key === 'Cash') check(values[0] === String(source.receiptCount) && values[1] === fixtureMoney(source.appliedAmount), 'actual-recorded-cash')
    if (key === 'Totals') check(values[2] === fixtureMoney(source.outstandingAmount) && values[3] === String(source.confirmedCancelledQuantity), 'actual-recorded-totals')
    if (key === 'Store') check(values[0] === source.current.storeSessionId && values[1] === source.current.activeShiftId, 'actual-current-store-shift')
    if (key === 'Floor') check(['Available', 'Ordering', 'PaymentPending', 'PaymentInProgress', 'PartiallyPaid'].every((s, i) =>
      values[i] === String(source.tables.filter(t => t.status === s).length)), 'actual-floor-counts')
    if (key === 'Queue') check(source.requests[0].tableSessionId === session && await target().count() === 1, 'original-cancellation-target')
    if (key === 'SoldOut') check(source.totalCount === 1 && (await panel.textContent()).includes(source.items[0].sellableItemId), 'original-override')
    if (key === 'Tables') check(source.sessions.some(r => r.tableSessionId === session) && await target().count() === 1, 'original-payment-target')
  }

  async function exerciseTarget() {
    result.Phase = 'selected-table'
    // An Ordering detail also asks for transfer destinations. Wait for it before leaving Tables.
    const destination = r => r.method() === 'GET' && new URL(r.url()).pathname === paths.Tables
    await Promise.all([payment ? null : page.waitForRequest(destination), table.click()])
    await amount.waitFor()
    const original = await amount.textContent()
    await home()
    await target().waitFor()
    const isList = mode === 'CancellationList'
    const detailCount = count(paths.Detail), listCount = count(paths.Tables), first = reads.length
    const held = await holdNext(page, isList ? paths.Tables : paths.Detail)
    await target().click()
    try {
      const source = await capture(held)
      check(isList ? source.sessions.some(row => row.tableSessionId === session) : source.session.tableSessionId === session, 'exact-target-session')
      check(await amount.count() === 0, 'old-bill-hidden-at-start')
      result.Phase = 'target-deadline'
      await page.getByRole('alert').filter({ hasText: isList ? 'อ่านข้อมูลโต๊ะไม่ได้' : 'อ่านรายการไม่ได้' }).waitFor()
      check(await amount.count() === 0 && await page.getByText('โต๊ะ: A01', { exact: true }).count() === 0, 'no-stale-bill')
      check(count(paths.Detail) === detailCount + (isList ? 0 : 1), 'detail-only-after-ready-list')
      check(count(paths.Tables) === listCount + (payment ? 0 : 1), 'no-implicit-list-repeat')
      check(held.requests.length === 1 && await button('รีเฟรชข้อมูล').isEnabled(), 'table-refresh-available')
    } finally { await held.finish() }
    result.Phase = 'target-recovery'
    check(await amount.count() === 0, 'late-detail-cannot-restore-bill')
    const listBefore = count(paths.Tables)
    await Promise.all([
      payment ? null : page.waitForRequest(r => destination(r) && count(paths.Tables) === listBefore + 2),
      button('รีเฟรชข้อมูล').click(),
    ])
    await page.getByText('โต๊ะ: A01', { exact: true }).waitFor()
    await amount.waitFor()
    // Pin the complete sequence. Only the successfully restored Ordering detail can request destinations.
    const expected = payment ? [paths.Detail] : isList ? [paths.Tables] : [paths.Tables, paths.Detail]
    expected.push(paths.Tables, paths.Detail)
    if (!payment) expected.push(paths.Tables)
    const actual = reads.slice(first).map(r => new URL(r.url()).pathname).filter(p => p === paths.Tables || p === paths.Detail)
    check(JSON.stringify(actual) === JSON.stringify(expected), 'target-recovery-request-order')
    sameRead(held, isList ? 1 : 0)
    check(count(paths.Detail) === detailCount + (isList ? 1 : 2), 'original-session-detail-reread')
    check((await amount.textContent()) === original, 'recorded-bill-recovered')
  }

  async function exercisePanel() {
    const key = Object.keys(panels).find(name => mode.startsWith(name))
    const panel = region(key), roster = key === 'Roster', tables = key === 'Tables'
    const local = mode.endsWith('Refresh')
    const soldField = region('SoldOut').getByLabel('ชื่อเมนูหรือรหัสสินค้า')
    const itemField = region('SoldOut').getByLabel('รหัสสินค้าที่จะตั้ง Sold Out')
    result.Phase = 'prior-observation'
    if (roster) {
      await panel.getByLabel('ค้นรหัสหรือชื่อโต๊ะ').fill('A01')
      await panel.getByLabel('โซนของโต๊ะ').selectOption('zone:Test zone')
      await panel.getByLabel('สถานะในผังโต๊ะ').selectOption('Ordering')
    } else if (local || search || replacing || tables) {
      await home()
      await ready(key)
      if (tables) {
        await panel.getByLabel('ค้นโต๊ะหรือรอบโต๊ะที่รอชำระ').fill('A01')
        await panel.getByRole('combobox').selectOption('PaymentPending')
      }
      if (search || replacing) {
        await button('ดูรายการ Sold Out ทั้งหมด').click()
        await panel.getByRole('button', { name: /^ยกเลิก Sold Out / }).waitFor()
        await soldField.fill('ITEM-1')
        await itemField.fill('draft-item')
      }
    }
    const held = await holdNext(page, paths[roster ? 'Floor' : key])
    if (tables) await button('อ่านสรุปหน้าหลักใหม่').click()
    else if (search || replacing) await button('ค้นหา Sold Out').click()
    else if (local) await refresh(key).click()
    else await home()
    let source
    try {
      source = await capture(held)
      check(await panel.getByText(panels[key][3]).count() === 0, 'prior-observation-hidden')
      if (search || replacing) await soldField.fill('draft-search')
      if (lock || mode === 'CashLeave') {
        result.Phase = 'dispose'
        await button(lock ? 'ล็อกหน้าจอ' : 'โต๊ะ').click()
        if (lock) await button('เข้าสู่ระบบ').waitFor()
        else await table.waitFor()
        check(await panel.count() === 0, 'disposed-view-hidden')
      } else if (replacing) {
        result.Phase = 'replacement'
        await button('ค้นหา Sold Out').click()
        await panel.getByText('พบ 0 รายการ', { exact: true }).waitFor()
        check(held.requests.length === 2, 'only-explicit-replacement')
      } else {
        result.Phase = 'panel-deadline'
        await panel.getByText(panels[key][2], { exact: true }).waitFor()
        check(held.requests.length === 1, 'no-automatic-retry')
        check(await refresh(key).isEnabled(), 'explicit-read-enabled')
        check(await panel.locator('time').count() === 0, 'stale-observation-time-removed')
        if (['Cash', 'Totals', 'Floor', 'Tables'].includes(key)) {
          const values = await panel.locator('dd').allTextContents()
          check(values.length > 0 && values.every(v => v === 'ยังไม่ทราบ'), 'unknown-not-zero')
        }
        if (key === 'Store') check(await panel.locator('dd').count() === 0 && !(await panel.textContent()).includes('ร้านปิด'), 'unknown-store-not-closed')
        if (key === 'Queue') check(await target().count() === 0 && await button('พิมพ์ใบตรวจสอบ').count() === 0, 'no-unobserved-queue-actions')
        if (key === 'SoldOut') check(await panel.locator('li').count() === 0 && await panel.getByRole('button', { name: /^ยกเลิก Sold Out / }).count() === 0, 'no-unobserved-sold-out-action')
        if (key === 'Floor') check(await button('ดูโต๊ะว่าง').count() === 0, 'no-unobserved-floor-target')
        if (roster) check(await panel.locator('.table-tile').count() === 0, 'no-unobserved-roster-rows')
        if (tables) check(await target().count() === 0 && await button('อ่านสรุปหน้าหลักใหม่').isEnabled(), 'primary-home-refresh-released')
        if (!roster) await ready(key === 'Cash' ? 'Totals' : 'Cash')
      }
    } finally { await held.finish() }
    result.Phase = 'panel-recovery'
    if (lock) {
      check(await panel.count() === 0 && await amount.count() === 0, 'late-response-cannot-reopen-locked-data')
      check(held.requests.length === 1, 'no-locked-retry')
      return
    }
    if (replacing) {
      check(await panel.getByText('พบ 0 รายการ', { exact: true }).count() === 1 && await panel.locator('li').count() === 0, 'replacement-query-still-current')
      check(new URL(held.requests[1].url()).searchParams.get('search') === 'draft-search', 'replacement-query-sent')
    } else {
      if (mode === 'CashLeave') await home()
      else {
        check(await panel.getByText(panels[key][2], { exact: true }).count() === 1, 'late-panel-response-stays-unavailable')
        await refresh(key).click()
      }
      await verifyPanel(key, source)
      sameRead(held)
    }
    if (search || replacing) check(await soldField.inputValue() === 'draft-search' && await itemField.inputValue() === 'draft-item', 'drafts-preserved')
    if (roster) {
      check(await panel.getByLabel('ค้นรหัสหรือชื่อโต๊ะ').inputValue() === 'A01', 'literal-roster-query-preserved')
      check(await panel.getByLabel('โซนของโต๊ะ').inputValue() === 'zone:Test zone' && await panel.getByLabel('สถานะในผังโต๊ะ').inputValue() === 'Ordering', 'roster-filters-preserved')
      check(await panel.locator('.table-tile').count() === 1, 'filtered-roster-recovered')
    }
    if (tables) check(await panel.getByLabel('ค้นโต๊ะหรือรอบโต๊ะที่รอชำระ').inputValue() === 'A01' &&
      await panel.getByRole('combobox').inputValue() === 'PaymentPending', 'payment-filters-preserved')
  }

  if (mode === 'ReadOnly') {
    result.Phase = 'read-only'
    await home()
    for (const key of ['Cash', 'Totals', 'Store', 'Floor', 'Queue', 'SoldOut']) {
      await ready(key)
      check(count(paths[key]) > 0, 'observed-' + key)
    }
    await target().click()
    await amount.waitFor()
    check(count(paths.Tables) > 1 && count(paths.Detail) === 1, 'fresh-target')
  } else if (mode === 'PaymentDetail' || mode.startsWith('Cancellation')) await exerciseTarget()
  else await exercisePanel()

  const commands = writes.slice(writeCount)
  check(commands.length === (lock ? 1 : 0) && commands.every(r => r.method() === 'POST' && new URL(r.url()).pathname === root + 'session/end'), 'no-business-or-device-writes')
  check(reads.every(r => r.postData() === null), 'no-get-body')
  check(fingerprint() === before, 'business-ledgers-unchanged')
  check(extra() === extraBefore, 'audits-queues-and-reports-unchanged')
  result.State = 'Passed'
  result.Phase = 'completed'
  result.HomeReadRecoveryInvariantsPreserved = true
  result.HardwareFree = true
}
module.exports = { execute }
