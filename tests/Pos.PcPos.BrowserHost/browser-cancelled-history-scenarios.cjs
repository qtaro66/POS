const { randomUUID } = require('node:crypto')
async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const path = '/api/v1/ordering/transaction-history/cancelled-bills', queries = [], mutations = []
  let openingBody
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname
    if (pathname === '/api/v1/ordering/tables/open' && request.method() === 'POST') openingBody = request.postDataJSON()
    if (pathname.startsWith(path)) queries.push(request)
    if (request.method() !== 'GET') mutations.push(request)
  })
  const panel = () => page.getByRole('region', { name: 'ประวัติบิลยกเลิกก่อนชำระ', exact: true })
  const detail = () => page.getByRole('region', { name: 'รายละเอียดบิลยกเลิก', exact: true })
  const rowButtons = () => panel().getByRole('button', { name: /^ดูบิลยกเลิก / })
  async function listReady() { await panel().waitFor(); await page.waitForFunction(() => !Array.from(document.querySelectorAll('[role=status]')).some(value => value.textContent === 'กำลังอ่านประวัติบิลยกเลิก')) }
  async function inspect(id) { await panel().getByRole('button', { name: 'ดูบิลยกเลิก ' + id, exact: true }).click(); await detail().getByText('บิลนี้ไม่มีรายการที่เคยส่ง', { exact: true }).waitFor() }
  async function seed(index) {
    const body = structuredClone(openingBody); body.context = { ...body.context, requestId: randomUUID(), tableSessionId: randomUUID(), clientCreatedAt: new Date().toISOString() }
    check((await api('POST', '/api/v1/ordering/tables/open', body))?.status === 200, 'seed-open-through-branch')
    const command = { schemaVersion: 1, commandRequestId: randomUUID(), tableSessionId: body.context.tableSessionId, expectedVersion: 1, reason: 'Recorded history ' + index }
    const response = await api('POST', '/api/v1/ordering/tables/cancel-bill', { command, pin: '000001' }); check(response?.status === 200, 'seed-cancel-through-branch'); return response.body
  }
  result.Phase = 'setup'; await login(setup, true)
  const opening = page.waitForResponse(r => r.url().endsWith('/tables/open')); await button('เปิดโต๊ะ Browser table A01').click(); check((await opening).status() === 200, 'initial-open')
  let receipt
  if (result.Case !== 'Empty') {
    await button('เปิดหน้ารายการ').click(); await page.getByLabel('เหตุผลยกเลิกบิล (ไม่บังคับ)').fill('Recorded first cancellation'); await button('🔑 ยืนยันยกเลิกทั้งบิล').click(); await page.getByLabel('PIN ผู้อนุมัติยกเลิกบิล').fill('000001')
    const accepted = page.waitForResponse(r => r.url().endsWith('/tables/cancel-bill') && r.request().method() === 'POST'); await button('ยืนยัน PIN และยกเลิกบิล').click(); const response = await accepted; check(response.status() === 200, 'initial-cancel'); receipt = await response.json(); await page.getByRole('region', { name: 'ผลยกเลิกบิลที่บันทึกแล้ว' }).waitFor()
  }
  if (result.Case === 'Paging') for (let index = 1; index < 12; index++) await seed(index)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'history-branch-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  if (result.Case === 'MalformedList' || result.Case === 'TransportFailure') {
    await page.route('**' + path + '?*', async route => {
      if (result.Case === 'TransportFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      const response = await route.fetch(), value = await response.json(); value.branchId = 'FOREIGN'; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) })
    })
  }
  result.Phase = 'read-history'; const before = fingerprint(), writes = mutations.length
  if (result.Case === 'Flow' || result.Case === 'Filters') {
    result.Phase = 'open-recorded-cancellation'
    if (result.Case === 'Filters') {
      await page.route('**' + path + '?*', async route => {
        const response = await route.fetch(), value = await response.json()
        value.items[0].approverEmployeeId = 'CHANGED'
        await route.fulfill({ response, json: value })
      }, { times: 1 })
    }
    await button('ดูประวัติบิลที่ยกเลิก').click()
    if (result.Case === 'Filters') {
      await panel().getByText('ยังยืนยันบิลที่ยกเลิกไม่ได้ กรุณาอ่านประวัติบิลยกเลิกใหม่', { exact: true }).waitFor()
      check(await rowButtons().count() === 0 && await detail().count() === 0 && queries.length === 1, 'changed-receipt-never-opens')
      await button('อ่านประวัติบิลยกเลิกใหม่').click()
    }
    await detail().getByText('บิลนี้ไม่มีรายการที่เคยส่ง', { exact: true }).waitFor()
    const urls = queries.map(request => new URL(request.url()))
    const lists = urls.filter(url => url.pathname === path)
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(receipt.committedAt))
    const expected = { tableId: receipt.tableId, tableSessionId: receipt.command.tableSessionId,
      commandRequestId: receipt.command.commandRequestId, businessDate: day, limit: '20' }
    check(lists.length === (result.Case === 'Filters' ? 2 : 1) && lists.every(url => url.href === lists[0].href), 'same-target-on-explicit-refresh')
    check(lists[0].searchParams.size === 5 && Object.entries(expected).every(([k, v]) => lists[0].searchParams.get(k) === v), 'exact-branch-day-and-original-ids-only')
    check(urls.filter(url => url.pathname === path + '/' + expected.commandRequestId).length === 1, 'original-detail-once')
    check(await rowButtons().count() === 1 && await rowButtons().first().getAttribute('aria-pressed') === 'true', 'one-matching-cancellation-selected')
    await button('ปิดรายละเอียดบิลยกเลิก').click()
    check(await rowButtons().first().evaluate(el => document.activeElement === el), 'linked-return-focus')
    check(fingerprint() === before && mutations.length === writes, 'link-is-read-only')
  } else await button('ประวัติธุรกรรม').click()
  await panel().waitFor()
  if (result.Case === 'MalformedList' || result.Case === 'TransportFailure') {
    await panel().getByText('อ่านประวัติบิลยกเลิกไม่ได้ กรุณาอ่านใหม่', { exact: true }).waitFor(); check(await rowButtons().count() === 0 && fingerprint() === before, 'failed-history-never-displays-foreign-or-stale-rows'); await page.unroute('**' + path + '?*'); await panel().getByRole('button', { name: 'อ่านประวัติบิลยกเลิกใหม่', exact: true }).click()
  }
  await listReady()
  if (result.Case === 'Empty') {
    await panel().getByText('ไม่พบบิลยกเลิกตามเงื่อนไข', { exact: true }).waitFor(); check(await rowButtons().count() === 0 && rows('cancel_bill_commands').length === 0, 'empty-history-does-not-invent-cancellation')
  } else {
    await panel().getByRole('button', { name: 'ดูบิลยกเลิก ' + receipt.command.commandRequestId, exact: true }).waitFor()
    if (result.Case === 'Filters') {
      await panel().getByLabel('รหัสโต๊ะตอนยกเลิก').fill('A02'); check(await rowButtons().count() === 1, 'draft-filter-does-not-change-results'); await panel().getByRole('button', { name: 'ค้นหาบิลยกเลิก', exact: true }).click(); await panel().getByText('ไม่พบบิลยกเลิกตามเงื่อนไข', { exact: true }).waitFor()
      await panel().getByLabel('รหัสโต๊ะตอนยกเลิก').fill('A01'); await panel().getByLabel('รอบโต๊ะที่ยกเลิก').fill(receipt.command.tableSessionId); await panel().getByLabel('รหัสคำขอยกเลิกบิล').fill(receipt.command.commandRequestId); await panel().getByRole('button', { name: 'ค้นหาบิลยกเลิก', exact: true }).click(); await listReady(); check(await rowButtons().count() === 1, 'exact-filters-match-recorded-cancellation')
    }
    if (result.Case === 'Paging') {
      await panel().getByLabel('จำนวนบิลยกเลิกต่อหน้า').selectOption('10'); await panel().getByRole('button', { name: 'ค้นหาบิลยกเลิก', exact: true }).click(); await panel().getByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป', exact: true }).waitFor(); check(await rowButtons().count() === 10, 'bounded-first-page')
      const newer = await seed(13), afterSeed = fingerprint(), afterWrites = mutations.length
      result.Phase = 'interrupted-continuation'
      const more = panel().getByRole('button', { name: 'อ่านบิลยกเลิกหน้าถัดไป', exact: true })
      const attempts = () => queries.map(r => new URL(r.url())).filter(url => url.pathname === path && url.searchParams.has('cursor'))
      await page.route('**' + path + '?*', route => route.abort('failed'), { times: 1 })
      await more.click()
      await panel().getByText(/^อ่านหน้าถัดไปไม่สำเร็จ/).waitFor()
      check(await more.isEnabled() && await rowButtons().count() === 10 && attempts().length === 1, 'interrupted-page-remains-retryable')
      check(await more.evaluate(node => document.activeElement === node), 'cancelled-retry-retains-focus')
      await more.press('Enter'); await listReady()
      await require('./history-navigation-checks.cjs').checkAppendedBills({
        list: panel().getByRole('region', { name: 'รายการบิลยกเลิก', exact: true }),
        rows: rowButtons(), start: 10, total: 12, check,
      })
      check(await rowButtons().count() === 12 && await panel().getByRole('button', { name: 'ดูบิลยกเลิก ' + newer.command.commandRequestId, exact: true }).count() === 0 && fingerprint() === afterSeed && mutations.length === afterWrites, 'stable-pages-exclude-later-cancellation-with-no-writes')
      check(attempts().length === 2 && attempts()[0].href === attempts()[1].href, 'retry-same-cursor-and-pinned-day')
      result.Phase = 'return-to-cancellation'
      const listReads = () => queries.filter(request => new URL(request.url()).pathname === path).length
      const beforeNavigation = listReads()
      await inspect(receipt.command.commandRequestId)
      await require('./history-navigation-checks.cjs').checkHistoryNavigation({
        page, list: panel().getByRole('region', { name: 'รายการบิลยกเลิก', exact: true }), detail: detail(),
        row: rowButtons().last(), closeName: 'ปิดรายละเอียดบิลยกเลิก', firstPageSize: 10, check,
      })
      result.Phase = 'restore-cancellation-filters'
      await inspect(receipt.command.commandRequestId)
      const dates = panel().getByLabel('ช่วงวันของบิลยกเลิก')
      const pageSize = panel().getByLabel('จำนวนบิลยกเลิกต่อหน้า')
      const requestId = panel().getByLabel('รหัสคำขอยกเลิกบิล')
      await dates.selectOption('All')
      await pageSize.selectOption('50')
      await require('./history-navigation-checks.cjs').checkLongHistoryFilter({
        input: requestId, value: receipt.command.commandRequestId + '-extra',
        submit: panel().getByRole('button', { name: 'ค้นหาบิลยกเลิก', exact: true }), check, name: 'cancelled-request',
      })
      await requestId.fill('incomplete')
      await panel().getByRole('button', { name: 'ค้นหาบิลยกเลิก', exact: true }).click()
      await panel().getByText(/^ตรวจวันธุรกิจ รหัสค้นหา/).waitFor()
      await panel().getByRole('button', { name: 'คืนค่าตัวกรองบิลยกเลิกที่ใช้ค้นหา' }).press('Enter')
      check(await dates.evaluate(el => document.activeElement === el), 'restored-cancellation-filter-focus')
      check(await dates.inputValue() === 'Today' && await pageSize.inputValue() === '10' && await requestId.inputValue() === '', 'restore-branch-day-and-applied-limit')
      check(await detail().count() === 1 && await rowButtons().last().getAttribute('aria-pressed') === 'true', 'selected-cancellation-preserved')
      check(listReads() === beforeNavigation && await rowButtons().count() === 12, 'return-preserves-cancellation-pages')
      check(fingerprint() === afterSeed && mutations.length === afterWrites, 'navigation-never-writes')
      await panel().getByRole('button', { name: 'อ่านประวัติบิลยกเลิกใหม่', exact: true }).click(); await panel().getByRole('button', { name: 'ดูบิลยกเลิก ' + newer.command.commandRequestId, exact: true }).waitFor(); check(await rowButtons().count() === 10, 'fresh-search-includes-new-head')
    } else {
      if (result.Case === 'MalformedDetail') {
        await page.route('**' + path + '/*', async route => { const response = await route.fetch(), value = await response.json(); value.receipt.approverEmployeeId = 'CHANGED'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) }) })
        await panel().getByRole('button', { name: 'ดูบิลยกเลิก ' + receipt.command.commandRequestId, exact: true }).click(); await detail().getByText('อ่านหลักฐานบิลยกเลิกไม่ได้ กรุณาค้นหาใหม่', { exact: true }).waitFor(); check(await detail().getByText('บิลนี้ไม่มีรายการที่เคยส่ง', { exact: true }).count() === 0, 'changed-detail-never-displays-proof'); await page.unroute('**' + path + '/*')
      }
      if (result.Case === 'TransportFailure') {
        result.Phase = 'interrupted-detail'
        const target = path + '/' + receipt.command.commandRequestId
        const details = () => queries.filter(r => new URL(r.url()).pathname === target).length
        await page.route('**' + target, route => route.abort('failed'), { times: 1 })
        await rowButtons().first().click()
        const retry = detail().getByRole('button', { name: 'อ่านหลักฐานบิลยกเลิกนี้ใหม่', exact: true })
        await retry.waitFor()
        check(details() === 1 && await detail().getByText('บิลนี้ไม่มีรายการที่เคยส่ง').count() === 0, 'no-auto-retry-or-unverified-detail')
        await retry.press('Enter')
        await detail().getByText('บิลนี้ไม่มีรายการที่เคยส่ง', { exact: true }).waitFor()
        check(details() === 2 && await retry.count() === 0, 'same-cancellation-recovered-on-request')
      } else await inspect(receipt.command.commandRequestId)
      check((await detail().textContent()).includes(receipt.approverEmployeeId) && (await detail().textContent()).includes(receipt.requesterEmployeeId) && (await detail().textContent()).includes('Recorded first cancellation'), 'recorded-actors-reason-and-empty-evidence')
      if (result.Case === 'StaffIsolation') check((await api('GET', '/api/v1/ordering/tables/cancel-bill/' + receipt.command.commandRequestId))?.status === 404, 'branch-history-does-not-expand-private-command-recovery')
      await detail().getByRole('button', { name: 'ปิดรายละเอียดบิลยกเลิก', exact: true }).click(); check(await detail().count() === 0, 'explicit-detail-close')
    }
  }
  result.Phase = 'read-only-invariants'
  if (result.Case !== 'Paging') check(fingerprint() === before && mutations.length === writes, 'history-never-writes-audit-outbox-or-mutations')
  check(queries.length > 0 && queries.every(request => request.method() === 'GET' && request.postData() === null && !new URL(request.url()).searchParams.has('pin')) && await page.locator('input[type=password]').count() === 0, 'history-get-only-without-pin')
  check(rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0 && rows('cash_sales').length === 0, 'no-print-drawer-payment-side-effects')
  result.State = 'Passed'; result.Phase = 'completed'; result.CancelledHistoryInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
