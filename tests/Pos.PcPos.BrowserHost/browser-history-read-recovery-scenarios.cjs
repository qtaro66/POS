// Capture real authenticated responses and release them after the UI deadline, replacement or disposal.
async function hold(page, origin, match) {
  const received = Promise.withResolvers(), release = Promise.withResolvers(), finished = Promise.withResolvers()
  const requests = []
  await page.route(url => url.origin === origin && match(url), async route => {
    requests.push(route.request())
    if (requests.length > 1) return route.continue()
    try {
      const response = await route.fetch({ maxRedirects: 0 })
      received.resolve({ status: response.status(), cache: response.headers()['cache-control'], data: await response.json() })
      await release.promise
      await route.fulfill({ response })
    } catch {
      // A cancelled route may drop the released response. Missing capture still fails the case.
      received.resolve(null)
    } finally { finished.resolve() }
  })
  const timer = setTimeout(() => received.resolve(null), 18000)
  return {
    requests,
    response: received.promise.finally(() => clearTimeout(timer)),
    async finish() { release.resolve(); if (requests.length) await finished.promise },
  }
}

async function execute({ page, button, check, rows, fingerprint, result, origin }) {
  const mode = result.Case, cancelled = mode.startsWith('Cancelled'), lock = mode.endsWith('Lock')
  const root = '/api/v1/ordering/transaction-history/', path = root + (cancelled ? 'cancelled-bills' : 'cash-sales')
  const id = cancelled ? '11111111-2222-4333-8444-555555555555' : mode === 'CashMovePage' ? 'CASH-TABLE-CHANGE-HISTORY' : 'HISTORY-CASH-ONE'
  const target = path + '/' + id, orders = target + '/production-orders'
  const region = name => page.getByRole('region', { name, exact: true })
  const list = region(cancelled ? 'ประวัติบิลยกเลิกก่อนชำระ' : 'รายการธุรกรรมเงินสด')
  const detail = region(cancelled ? 'รายละเอียดบิลยกเลิก' : 'รายละเอียดธุรกรรมเงินสด')
  const entries = cancelled ? list.getByRole('button', { name: /^ดูบิลยกเลิก / }) : list.locator('.cash-history-list > li > button')
  const production = region(cancelled ? 'ออร์เดอร์ต้นฉบับของบิลยกเลิก' : 'งานผลิตที่บันทึกตอนส่ง')
  const orderRows = cancelled ? production.locator('.cancelled-bill-orders-list button') : production.getByRole('button', { name: /^ดูงานผลิตเดิม / })
  const orderDetail = region(cancelled ? 'รายละเอียดออร์เดอร์บิลยกเลิก' : 'รายละเอียดงานผลิตเดิม')
  const print = region(cancelled ? 'หลักฐานงานพิมพ์บิลยกเลิก' : 'หลักฐานงานพิมพ์จากข้อมูลตอนส่ง')
  const attempts = region(cancelled ? 'ประวัติการส่งงานพิมพ์บิลยกเลิก' : 'ครั้งที่พยายามส่งงานพิมพ์')
  const moves = region('ประวัติเปลี่ยนโต๊ะ' + (cancelled ? 'ของบิลยกเลิก' : 'ของบิลเงินสด'))
  const refreshList = () => button(cancelled ? 'อ่านประวัติบิลยกเลิกใหม่' : 'อ่านประวัติใหม่').click()
  const history = () => button('ประวัติธุรกรรม').click()
  const requests = [], writes = []
  page.on('request', r => {
    if (r.method() !== 'GET') writes.push(r)
    if (new URL(r.url()).pathname.startsWith(root)) requests.push(r)
  })
  const before = fingerprint()
  const intercept = match => hold(page, origin, match)
  const exact = source => intercept(url => url.pathname === source)
  const command = () => button('ดูบิลยกเลิก ' + id)
  const receipt = () => JSON.parse(rows('cash_sales').find(r => r.request_id === id).result_json).ReceiptNumber
  const select = () => cancelled ? command().click() : list.getByText(receipt(), { exact: true }).click()
  const isDetail = () => cancelled ? detail.getByText(/สถานะก่อนยกเลิก/).waitFor() :
    detail.getByRole('heading', { name: receipt(), exact: true }).waitFor()
  async function capture(pause, label) {
    const source = await pause.response, first = pause.requests[0]
    check(source?.status === 200 && source.cache === 'no-store' && source.data.schemaVersion === 1, label + '-real-source')
    const headers = await first.allHeaders()
    check(first.method() === 'GET' && !first.postData() && !!headers.authorization && !!headers['x-pos-employee-session'], label + '-authenticated-get')
    return source.data
  }
  function sameRead(pause, label) {
    check(pause.requests.length === 2 && pause.requests[1].url() === pause.requests[0].url(), label + '-single-explicit-reread')
  }
  async function timeout(pause, area, label) {
    result.Phase = label + '-timeout'
    const alert = area.getByRole('alert').first()
    await alert.waitFor()
    check(pause.requests.length === 1, label + '-no-auto-retry')
    await pause.finish()
    check(await alert.isVisible(), label + '-late-result-ignored')
  }
  async function listRead() {
    const pause = await exact(path)
    await history()
    const source = await capture(pause, 'list')
    check(source.items.length > 0, 'nonempty-source')
    const draft = cancelled ? list.getByLabel(/ค้นในเหตุผลเดิม/) : page.getByLabel('เลขใบเสร็จ', { exact: true })
    await draft.fill('unsaved-draft')
    await timeout(pause, list, 'list')
    check(await entries.count() === 0 && await detail.count() === 0, 'no-stale-selection')
    check(!(await list.innerText()).includes(cancelled ? 'ไม่พบบิลยกเลิก' : 'ไม่พบธุรกรรม'), 'unknown-not-empty')
    await refreshList()
    await entries.first().waitFor()
    sameRead(pause, 'list')
    check(await draft.inputValue() === 'unsaved-draft' && await entries.count() === source.items.length, 'applied-list-preserves-draft')
  }
  async function detailRead() {
    const pause = await exact(target)
    await select()
    await capture(pause, 'detail')
    if (lock || mode.endsWith('Leave')) {
      await button(lock ? 'ล็อกหน้าจอ' : 'โต๊ะ').click()
      if (lock) await button('เข้าสู่ระบบ').waitFor()
      else await region('ผังโต๊ะของสาขา').waitFor()
      await pause.finish()
      check(await detail.count() === 0 && await list.count() === 0, 'disposed-history-hidden')
      check(pause.requests.length === 1 && await orderRows.count() === 0, 'disposed-no-retry-or-children')
    } else if (mode === 'CashReplace') {
      const other = JSON.parse(rows('cash_sales').find(r => r.request_id === 'HISTORY-CASH-TWO').result_json).ReceiptNumber
      await list.getByText(other, { exact: true }).click()
      const active = detail.getByRole('heading', { name: other, exact: true })
      await active.waitFor()
      await pause.finish()
      check(await active.isVisible() && await detail.getByText(receipt(), { exact: true }).count() === 0, 'late-selection-discarded')
      check(!requests.some(r => new URL(r.url()).pathname.startsWith(target + '/')), 'no-old-detail-children')
    } else if (mode === 'CancelledClose') {
      await button('ปิดรายละเอียดบิลยกเลิก').click()
      await pause.finish()
      check(await detail.count() === 0 && await command().isVisible(), 'closed-detail-stays-closed')
      check(!requests.some(r => new URL(r.url()).pathname.startsWith(target + '/')), 'no-closed-detail-children')
    } else {
      await timeout(pause, detail, 'detail')
      check(await production.count() === 0 && await print.count() === 0, 'no-actions-without-detail')
      if (cancelled) {
        await button('อ่านหลักฐานบิลยกเลิกนี้ใหม่').press('Enter')
        check(await detail.locator(':scope > header > h3').evaluate(el => document.activeElement === el), 'retry-focus-on-detail')
      } else await button('อ่านรายละเอียดธุรกรรมนี้ใหม่').click()
      await isDetail()
      sameRead(pause, 'detail')
      check(requests.filter(r => new URL(r.url()).pathname === path).length === 1, 'detail-retry-preserves-list')
    }
  }

  async function independentEvidence() {
    const suffix = cancelled ? 'บิลยกเลิก' : 'ธุรกรรมเงินสด'
    const specs = [
      ['production-orders', production, cancelled ? 'อ่านออร์เดอร์เดิมใหม่' : 'อ่านงานผลิตเดิมใหม่'],
      ['table-changes', moves, 'อ่านประวัติเปลี่ยนโต๊ะใหม่'],
      ['transfers', region('ประวัติการย้ายของ' + suffix), 'อ่านหลักฐานการย้ายใหม่'],
      [cancelled ? 'adjustments' : 'price-history', region('ประวัติส่วนลดและราคาของ' + suffix), 'อ่านหลักฐานส่วนลดและราคาใหม่'],
      ['events', detail.getByRole('region', { name: 'หลักฐานเหตุการณ์ที่เกี่ยวข้อง', exact: true }), 'อ่านหลักฐานใหม่'],
    ]
    if (cancelled) specs.push(['draft-prices', region('ประวัติอนุมัติราคาก่อนส่งของบิลยกเลิก'), 'อ่านประวัติอนุมัติราคาใหม่'])
    else specs.push(['shift-context', region('หลักฐานรอบร้านและกะ'), 'อ่านหลักฐานกะใหม่'],
      ['receipt-evidence', region('หลักฐานผลจำลองใบเสร็จ'), 'อ่านหลักฐานใบเสร็จใหม่'])
    const held = []
    for (const [key, area, refresh] of specs) held.push({ key, area, refresh, pause: await exact(target + '/' + key) })
    await select()
    await isDetail()
    for (const item of held) await capture(item.pause, item.key)
    for (const { key, area, pause } of held) await timeout(pause, area, key)
    await isDetail()
    check(await orderRows.count() === 0, 'no-unverified-orders')
    for (const { key, area, pause, refresh } of held) {
      result.Phase = key + '-recovery'
      const response = page.waitForResponse(r => r.url() === pause.requests[0].url())
      await area.getByRole('button', { name: refresh, exact: true }).click()
      check((await response).status() === 200, key + '-refresh-response')
      await area.getByRole('alert').first().waitFor({ state: 'hidden' })
      sameRead(pause, key)
    }
    await orderRows.first().waitFor()
    check(await detail.getByRole('alert').count() === 0, 'all-independent-subpanels-recovered')
    check(requests.filter(r => new URL(r.url()).pathname === target).length === 1, 'original-detail-preserved')
  }
  async function orderOrPrint() {
    await select()
    await isDetail()
    await orderRows.first().waitFor()
    const order = mode.endsWith('Order')
    const pause = await intercept(url => url.pathname.startsWith(orders + '/') &&
      (order ? !url.pathname.slice(orders.length + 1).includes('/') : url.pathname.endsWith('/print-evidence')))
    await orderRows.first().click()
    await capture(pause, 'order')
    await timeout(pause, order ? orderDetail : print, order ? 'order-detail' : 'print-evidence')
    await isDetail()
    check(await attempts.count() === 0, 'no-stale-print-attempts')
    result.Phase = 'original-recovery'
    if (order) {
      await button(cancelled ? 'อ่านรายละเอียดออร์เดอร์นี้ใหม่' : 'อ่านรายละเอียดงานผลิตนี้ใหม่').press('Enter')
      check(await orderDetail.locator('h5').first().evaluate(node => document.activeElement === node), 'retry-focuses-original-order')
    } else {
      check(await orderDetail.isVisible(), 'original-order-still-visible')
      await button(cancelled ? 'อ่านหลักฐานงานพิมพ์เดิมใหม่' : 'อ่านหลักฐานงานพิมพ์ใหม่').click()
    }
    result.Phase = 'attempts-after-recovery'
    await attempts.getByRole('listitem').first().waitFor()
    sameRead(pause, 'order')
    check(await orderDetail.getByRole('alert').count() === 0, 'original-print-evidence-recovered')
    await button('ปิดรายละเอียดออร์เดอร์').press('Enter')
    await orderDetail.waitFor({ state: 'detached' })
    check(await orderRows.first().evaluate(node => document.activeElement === node && node.getAttribute('aria-pressed') === 'false'),
      'close-returns-to-order-row')
    await isDetail()
  }
  async function pagination() {
    const move = mode.endsWith('MovePage'), ordersPage = mode === 'CancelledOrdersPage', sending = mode.endsWith('AttemptsPage')
    const nested = move || ordersPage || sending
    if (nested) { await select(); await isDetail() }
    if (sending) await orderRows.first().click()
    const area = move ? moves : ordersPage ? production : sending ? attempts : list
    const more = move ? 'อ่านประวัติเปลี่ยนโต๊ะเพิ่มเติม' : ordersPage ? 'อ่านออร์เดอร์เพิ่มเติม'
      : sending ? cancelled ? 'อ่านประวัติการส่งเพิ่มเติม' : 'อ่านครั้งที่พยายามส่งเพิ่มเติม'
      : cancelled ? 'อ่านบิลยกเลิกหน้าถัดไป' : 'อ่านธุรกรรมเพิ่มเติม'
    const visible = move ? area.locator('.table-change-history-list > li') : ordersPage ? orderRows :
      sending ? area.locator(cancelled ? '.cancelled-print-attempts > li' : ':scope > ol > li') : entries
    const expected = move ? 10 : 20
    result.Phase = 'paging-first'
    await visible.nth(expected - 1).waitFor()
    const original = await visible.allTextContents()
    check(original.length === expected, 'first-page-only')
    const pause = await intercept(url => url.searchParams.has('cursor') && (sending
      ? url.pathname.startsWith(orders + '/') && url.pathname.endsWith('/attempts')
      : url.pathname === (move ? target + '/table-changes' : ordersPage ? orders : path)))
    await button(more).click()
    const continuation = await capture(pause, 'paging')
    if (mode === 'CancelledPage') {
      check(continuation.items.length === 11 && continuation.nextCursor === null, 'remaining-eleven-cancellations')
    }
    check(!await button(more).count() || await button(more).isDisabled(), 'single-continuation')
    await timeout(pause, area, 'paging')
    check(JSON.stringify(await visible.allTextContents()) === JSON.stringify(original), 'first-page-intact')
    if (mode === 'CancelledPage') {
      await list.getByLabel(/ค้นในเหตุผลเดิม/).fill('unapplied')
      check(await button(more).isEnabled(), 'cancelled-page-retry-available')
    } else if (cancelled || move) {
      check(await button(more).isDisabled(), 'restart-required')
      if (move) await button('อ่านประวัติเปลี่ยนโต๊ะใหม่').click()
      else if (ordersPage) await button('อ่านออร์เดอร์เดิมใหม่').click()
      else await button('อ่านหลักฐานงานพิมพ์เดิมใหม่').click()
      await visible.nth(expected - 1).waitFor()
      check(await button(more).isEnabled(), 'fresh-first-page')
    } else check(await button(more).isEnabled(), 'retry-available')
    result.Phase = 'paging-recovery'
    await button(more).click()
    const total = move ? 11 : ordersPage ? 23 : sending ? cancelled ? 23 : 22 : cancelled ? 31 : 25
    await visible.nth(total - 1).waitFor()
    check(await visible.count() === total && await button(more).count() === 0, 'complete-page-without-duplicates')
    check(await area.getByRole('alert').count() === 0, 'page-recovered')
    if (ordersPage) {
      const focused = locator => locator.evaluate(node => document.activeElement === node)
      check(await focused(orderRows.nth(expected)) && !await orderDetail.count(), 'paging-focus-without-order-selection')
      const listReads = () => requests.filter(r => new URL(r.url()).pathname === orders).length
      const readsBefore = listReads()
      await orderRows.nth(expected).press('Enter')
      for (const [index, action] of [[20, null], [19, 'ออร์เดอร์ก่อนหน้า'], [20, 'ออร์เดอร์ถัดไป']]) {
        if (action) await button(action).press('Enter')
        await orderDetail.getByText('ออร์เดอร์ที่ ' + (index + 1) + ' จาก 23 ที่โหลดแล้ว', { exact: true }).waitFor()
        await orderDetail.locator(':scope > ol > li').first().waitFor()
        check(await focused(orderDetail.locator('h5').first()) &&
          await orderRows.nth(index).getAttribute('aria-pressed') === 'true', 'loaded-order-selected-and-focused')
      }
      await button('ปิดรายละเอียดออร์เดอร์').press('Enter')
      check(await focused(orderRows.nth(expected)) && listReads() === readsBefore, 'return-without-order-list-request')
    }
    if (mode === 'CancelledPage') {
      sameRead(pause, 'paging')
      const recovered = await visible.allTextContents()
      const expectedRows = original.concat(continuation.items.map(item => 'ดูบิลยกเลิก ' + item.command.commandRequestId))
      check(new Set(recovered).size === 31 && JSON.stringify(recovered) === JSON.stringify(expectedRows), 'exact-recovered-row-order')
      check(requests.filter(r => new URL(r.url()).pathname === path).length === 3, 'no-first-page-reload')
      check(await list.getByLabel(/ค้นในเหตุผลเดิม/).inputValue() === 'unapplied', 'retry-preserves-draft')
    } else if (!cancelled && !move) sameRead(pause, 'paging')
    else check(pause.requests.length === 2, 'explicit-restart-then-next')
    if (nested) await isDetail()
  }

  result.Phase = 'open-history'
  if (mode.endsWith('List')) await listRead()
  else {
    await history()
    if (mode === 'CashPage') {
      const sales = rows('cash_sales'), days = new Set(sales.map(row => JSON.parse(row.result_json).BusinessDate))
      check(days.size === 1 && sales.length === 25, 'single-historical-day')
      await page.getByLabel('วันธุรกิจ', { exact: true }).fill([...days][0])
      await button('ค้นหาธุรกรรม').click()
    }
    await entries.first().waitFor()
    result.Phase = 'selection'
    if (mode.endsWith('Page')) await pagination()
    else if (mode.endsWith('Evidence')) await independentEvidence()
    else if (mode.endsWith('Order') || mode.endsWith('Print')) await orderOrPrint()
    else if (mode === 'ReadOnly') {
      await select()
      await isDetail()
      await orderRows.first().click()
      await attempts.getByRole('listitem').first().waitFor()
      check(await orderDetail.isVisible(), 'original-and-attempts')
    } else await detailRead()
  }
  result.Phase = 'isolation'
  check(requests.length > 0 && requests.every(r => r.method() === 'GET' && r.postData() === null &&
    !new URL(r.url()).searchParams.has('pin')), 'history-reads-only')
  check(writes.length === (lock ? 1 : 0) && writes.every(r => r.method() === 'POST' &&
    new URL(r.url()).pathname === '/api/v1/ordering/session/end'), 'no-command-replay')
  check(fingerprint() === before, 'no-report-audit-cash-print-drawer-or-business-writes')
  result.State = 'Passed'
  result.Phase = 'completed'
  result.HistoryReadRecoveryInvariantsPreserved = true
  result.HardwareFree = true
}
module.exports = { execute }
