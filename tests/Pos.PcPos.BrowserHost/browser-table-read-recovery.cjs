// The shared transfer fixture runs a disposable HTTPS Branch. Only its test API writes SQLite.
const cases = [
  'OpenChoices', 'DestinationChoices', 'OpenLookup', 'OpenAbsent', 'MoveLookup', 'CloseLookup', 'TransferLookup',
  'TransferHistory', 'TransferDetails', 'TransferFilter', 'NoticeStatus', 'NoticeInspection', 'NoticePages', 'CopyLookup', 'NoticeLock',
]
const base = '/api/v1/ordering/'
const move = base + 'tables/change', transfers = base + 'tables/transfer-items'

async function execute({ page, origin, setup, login, button, check, rows, fingerprint, result }) {
  const mode = result.Case
  const region = name => page.getByRole('region', { name, exact: true })
  const text = value => page.getByText(value, { exact: true })
  const input = name => page.getByLabel(name, { exact: true })
  const open = table => button('เปิดโต๊ะ Browser table ' + table)
  const heading = table => page.getByRole('heading', { name: 'โต๊ะ: ' + table, exact: true })
  const transfersPanel = region('ย้ายรายการข้ามโต๊ะ')
  const history = region('ประวัติย้ายรายการของฉันบนเครื่องนี้')
  const notice = 'ตรวจสถานะใบแจ้งย้ายล่าสุด', inspect = 'ดูรายละเอียดการส่ง แคชเชียร์'
  const writes = []
  result.Phase = 'login'
  await login(setup, true)
  await open('A01').waitFor()
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && request.method() !== 'GET') writes.push(path)
  })

  // Hold authentic GET responses, including responses from clients that do not abort promptly.
  // The observer records only counts and URLs in memory. Nothing from a response enters the report.
  async function hold(path, expected = 200, multiple = false) {
    const first = Promise.withResolvers(), release = Promise.withResolvers()
    const seen = [], replies = []
    let pass = false, finished = 0
    await page.route(url => url.origin === origin && url.pathname === path, async route => {
      const request = route.request()
      if (request.method() !== 'GET') return route.continue()
      seen.push(request.url())
      if (pass) return route.continue()
      const done = Promise.withResolvers()
      replies.push(done.promise)
      try {
        const response = await route.fetch({ maxRedirects: 0 })
        const headers = await request.allHeaders()
        const valid = !request.postData() && !!headers.authorization && !!headers['x-pos-employee-session'] && response.status() === expected
        first.resolve(valid)
        await release.promise
        await route.fulfill({ response })
      } catch {
        // An expired request may no longer accept its captured response.
        first.resolve(false)
      } finally { finished++; done.resolve() }
    })
    return {
      async captured() {
        const timer = setTimeout(() => first.resolve(false), 16000)
        try { check(await first.promise, 'authenticated-get-captured') } finally { clearTimeout(timer) }
      },
      async finish() {
        check(multiple ? seen.length >= 1 : seen.length === 1, 'no-automatic-retry')
        pass = true
        release.resolve()
        await Promise.all(replies)
        check(finished === replies.length, 'released-delayed-responses')
      },
      retried() {
        check(seen.length === replies.length + 1 && seen.at(-1) === seen[0], 'one-explicit-reread-of-same-target')
      },
    }
  }

  // The one explicit POST is either accepted before transport loss or kept entirely off the wire.
  async function lost(path, action, message, unsent = false) {
    let id, status
    await page.route(url => url.origin === origin && url.pathname === path, async route => {
      if (route.request().method() !== 'POST') return route.continue()
      const body = route.request().postDataJSON()
      id = body.commandRequestId ?? body.context.requestId
      if (!unsent) status = (await route.fetch({ maxRedirects: 0 })).status()
      await route.abort('failed')
    }, { times: 1 })
    await button(action).click()
    await text(message).waitFor()
    check(!!id && status === (unsent ? undefined : 200) && writes.filter(value => value === path).length === 1, 'one-command-before-loss')
    return id
  }
  function snapshot() {
    const before = fingerprint(), count = writes.length
    return () => {
      const extra = writes.slice(count)
      check(mode === 'NoticeLock' ? extra.every(path => path === base + 'session/end') && extra.length <= 1 : !extra.length, 'no-unrequested-write')
      check(fingerprint() === before, 'unchanged-orders-ledger-receipts-notices-and-jobs')
    }
  }
  async function pendingLookup(path, action, message, done, unsent = false) {
    const unchanged = snapshot()
    const pause = await hold(path, unsent ? 404 : 200)
    result.Phase = mode + '-read'
    await button(action).click()
    await pause.captured()
    check(await button(action).isDisabled(), 'read-busy')
    result.Phase = mode + '-expire'
    await text(message).waitFor()
    check(await button(action).isEnabled(), 'pending-request-still-actionable')
    await pause.finish()
    unchanged()
    if (unsent) {
      check(rows('table_sessions').length === 0 && rows('command_receipts').length === 0, 'late-absence-cannot-open')
      await page.reload()
      await login(setup, false)
      await button(action).waitFor()
      check(writes.filter(path => path === base + 'tables/open').length === 1 && rows('table_sessions').length === 0, 'reload-keeps-uncertain-open')
      return
    }
    result.Phase = mode + '-reread'
    await button(action).click()
    await done.waitFor()
    await button(action).waitFor({ state: 'detached' })
    pause.retried()
    unchanged()
  }

  async function opening() {
    if (mode === 'OpenChoices') {
      const unchanged = snapshot(), pause = await hold(base + 'floor-plan', 200, true)
      await button('รีเฟรชข้อมูล').click()
      await pause.captured()
      await text('อ่านผังโต๊ะไม่ได้').waitFor()
      check(await open('A01').count() === 0, 'no-stale-available-table')
      await pause.finish()
      await button('อ่านโต๊ะว่างอีกครั้ง').click()
      await open('A01').waitFor()
      pause.retried()
      unchanged()
    } else {
      const unsent = mode === 'OpenAbsent', message = 'ยังยืนยันผลเปิดโต๊ะไม่ได้'
      const id = await lost(base + 'tables/open', 'เปิดโต๊ะ Browser table A01', message, unsent)
      await pendingLookup(base + 'commands/' + id, 'กู้คำขอเปิดโต๊ะเดิม', message, heading('A01'), unsent)
    }
  }

  async function destinations() {
    await open('A02').click()
    await heading('A02').waitFor()
    await transfersPanel.getByRole('option', { name: 'A01' }).waitFor({ state: 'attached' })
    const unchanged = snapshot()
    const empty = await hold(base + 'floor-plan'), occupied = await hold(base + 'table-sessions')
    await page.getByRole('button', { name: /^A01 / }).click()
    await heading('A01').waitFor()
    await Promise.all([empty.captured(), occupied.captured()])
    await input('เหตุผลย้ายโต๊ะ').fill('Move')
    await input('เหตุผลย้ายรายการ').fill('Split')
    await button('อ่านโต๊ะปลายทางอีกครั้ง').waitFor()
    await button('อ่านโต๊ะรับรายการอีกครั้ง').waitFor()
    check(await button('ย้ายโต๊ะ').isDisabled() && await button('แสดงยอดทั้งสองโต๊ะก่อนย้าย').isDisabled(), 'no-operation-on-unavailable-choices')
    await empty.finish()
    await occupied.finish()
    await button('อ่านโต๊ะปลายทางอีกครั้ง').click()
    await text('อ่านโต๊ะปลายทางไม่ได้ กรุณารีเฟรชข้อมูล').waitFor({ state: 'detached' })
    check(await button('อ่านโต๊ะรับรายการอีกครั้ง').count() === 1, 'independent-retry')
    await button('อ่านโต๊ะรับรายการอีกครั้ง').click()
    await transfersPanel.getByRole('option', { name: 'A02' }).waitFor({ state: 'attached' })
    empty.retried()
    occupied.retried()
    check(await input('เหตุผลย้ายโต๊ะ').inputValue() === 'Move' && await input('เหตุผลย้ายรายการ').inputValue() === 'Split', 'drafts-preserved')
    check(await page.getByRole('combobox', { name: 'โต๊ะปลายทาง', exact: true }).inputValue() === '' && await transfersPanel.getByRole('combobox', { name: 'โต๊ะรับรายการ', exact: true }).inputValue() === '', 'no-inherited-choice')
    unchanged()
  }

  async function order() {
    await button('เปิดหน้ารายการ').click()
    await page.getByRole('button', { name: /Browser test item/ }).first().click()
    await button('ลงตะกร้า').click()
    await button('ส่งออเดอร์ 1 รายการ').click()
    await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor()
    await button('กลับผังโต๊ะ').click()
    check(rows('order_lines').length === 1, 'one-source-item')
  }

  async function moveTable() {
    await page.getByRole('combobox', { name: 'โต๊ะปลายทาง', exact: true }).selectOption('A02')
    await input('เหตุผลย้ายโต๊ะ').fill('Move')
    await button('ย้ายโต๊ะ').click()
    if (mode === 'MoveLookup') {
      const message = 'ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่'
      const id = await lost(move, 'ยืนยันย้ายโต๊ะ', message)
      await pendingLookup(base + 'commands/' + id, 'ตรวจผลย้ายโต๊ะ ' + id, message, button(notice))
      return
    }
    const response = page.waitForResponse(r => r.url() === origin + move)
    await button('ยืนยันย้ายโต๊ะ').click()
    check((await response).status() === 200, 'move-committed')
    await heading('A02').waitFor()
    await button(notice).waitFor()
    const original = rows('transfer_notice_outbox').find(job => job.target_station_id === null)
    check(original?.status === 'Unknown', 'fixture-simulates-unknown-without-hardware')
    const notices = move + '/' + encodeURIComponent(rows('transfer_notice_events')[0].request_id) + '/notices'
    const job = notices + '/' + encodeURIComponent(original.print_job_id)
    const form = region('พิมพ์สำเนาใบแจ้งย้ายที่ไม่ทราบผล')
    const unchanged = snapshot()
    if (mode === 'NoticeStatus' || mode === 'NoticeLock') {
      const pause = await hold(notices)
      await button(notice).click()
      await pause.captured()
      if (mode === 'NoticeLock') {
        await button('ล็อกหน้าจอ').click()
        await input('PIN').waitFor()
        await pause.finish()
        check(await button(inspect).count() === 0 && await button(notice).count() === 0 && await form.count() === 0, 'lock-hides-late-notice')
      } else {
        await text('อ่านสถานะใบแจ้งย้ายไม่ได้ กรุณาลองตรวจอีกครั้ง').waitFor()
        await pause.finish()
        check(await button(inspect).count() === 0, 'no-stale-notice')
        await button(notice).click()
        await button(inspect).waitFor()
        pause.retried()
      }
      unchanged()
      return
    }
    await button(notice).click()
    if (mode === 'NoticeInspection') {
      const pause = await hold(job + '/inspection')
      await button(inspect).click()
      await pause.captured()
      await text('อ่านรายละเอียดการส่งไม่ได้ กรุณาตรวจใหม่').waitFor()
      await pause.finish()
      check(await form.count() === 0, 'no-stale-copy-form')
      await button(inspect).click()
      await form.waitFor()
      pause.retried()
      unchanged()
      return
    }
    await button(inspect).click()
    await form.waitFor()
    if (mode === 'NoticePages') {
      const attempts = await hold(job + '/attempts'), copies = await hold(job + '/reprints')
      await button('ตรวจประวัติการส่ง แคชเชียร์').click()
      await button('ตรวจประวัติสำเนา แคชเชียร์').click()
      await Promise.all([attempts.captured(), copies.captured()])
      await text('อ่านประวัติการส่งไม่ได้ กรุณาตรวจใหม่').waitFor()
      await text('อ่านประวัติสำเนาไม่ได้ กรุณาตรวจใหม่').waitFor()
      check(await text('ยังไม่มีงานสำเนา').count() === 0, 'unavailable-is-not-empty')
      await attempts.finish()
      await copies.finish()
      await button('ลองอ่านหน้าประวัติเดิมอีกครั้ง').click()
      await text('จำนวนครั้งในชุดประวัตินี้: 1').waitFor()
      check(await button('ลองอ่านหน้าสำเนาเดิมอีกครั้ง').count() === 1, 'independent-notice-pages')
      await button('ลองอ่านหน้าสำเนาเดิมอีกครั้ง').click()
      await text('ยังไม่มีงานสำเนา').waitFor()
      attempts.retried()
      copies.retried()
      unchanged()
      return
    }
    check(mode === 'CopyLookup', 'known-notice-mode')
    await input('เหตุผลพิมพ์สำเนาใบแจ้งย้าย').fill('Synthetic fixture')
    await input('ตรวจเครื่องพิมพ์จริงแล้ว').check()
    await input('ยอมรับความเสี่ยงที่กระดาษอาจพิมพ์ซ้ำ').check()
    const message = 'ยังยืนยันผลคำสั่งไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่'
    const id = await lost(job + '/reprints', 'ยืนยันสร้างงานสำเนาใหม่', message)
    await pendingLookup(move + '/notice-reprints/' + id, 'ตรวจสถานะคำสั่งสำเนาเดิม', message, page.getByText(/บันทึกงานสำเนาแล้ว:/))
    check(rows('transfer_notice_reprints').length === 1, 'one-explicit-copy')
  }

  async function transfer() {
    await open('A02').click()
    await heading('A02').waitFor()
    await page.getByRole('button', { name: /^A01 / }).click()
    await heading('A01').waitFor()
    const destination = rows('table_sessions').find(row => row.table_id === 'A02')
    await transfersPanel.getByRole('combobox', { name: 'โต๊ะรับรายการ', exact: true }).selectOption(destination.table_session_id)
    await input('เหตุผลย้ายรายการ').fill('Split')
    await input('จำนวนย้ายรายการ 1').fill('1')
    await button('แสดงยอดทั้งสองโต๊ะก่อนย้าย').click()
    if (mode === 'TransferLookup') {
      const message = 'ยังยืนยันผลย้ายรายการไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่'
      const id = await lost(transfers, 'ยืนยันย้ายรายการตามยอดนี้', message)
      await pendingLookup(transfers + '/' + id, 'ตรวจผลย้ายรายการเดิม', message, transfersPanel.getByRole('button', { name: notice }))
      check(rows('transfer_items_commands').length === 1, 'one-accepted-transfer')
      return
    }
    await button('ยืนยันย้ายรายการตามยอดนี้').click()
    await transfersPanel.getByRole('button', { name: notice }).waitFor()
    const command = rows('transfer_items_commands')[0].request_id
    const unchanged = snapshot()
    const article = history.getByRole('article', { name: 'การย้าย ' + command })
    const search = 'ตรวจประวัติย้ายรายการ'
    if (mode === 'TransferHistory' || mode === 'TransferFilter') {
      const pause = await hold(transfers + '/history')
      await button(search).click()
      await pause.captured()
      if (mode === 'TransferFilter') {
        await input('กรองตาม Session').fill('OTHER')
        await pause.finish()
        await button(search).click()
        await text('ไม่พบประวัติตรงกับตัวกรองนี้').waitFor()
        check(await article.count() === 0, 'changed-filter-retires-response')
      } else {
        await text('อ่านประวัติย้ายรายการไม่ได้ กรุณาตรวจใหม่').waitFor()
        await pause.finish()
        check(await article.count() === 0 && await text('ยังไม่มีประวัติย้ายรายการของฉันบนเครื่องนี้').count() === 0, 'no-false-history')
        await button('ลองอ่านหน้าประวัติเดิมอีกครั้ง').click()
        await article.waitFor()
        pause.retried()
      }
    } else {
      check(mode === 'TransferDetails', 'known-history-mode')
      await button(search).click()
      await article.waitFor()
      const details = await hold(transfers + '/' + command + '/details'), notices = await hold(move + '/' + command + '/notices')
      const read = 'ตรวจรายละเอียดรายการที่ย้าย', readNotice = 'ตรวจใบแจ้งของประวัตินี้'
      await button(read).click()
      await button(readNotice).click()
      await Promise.all([details.captured(), notices.captured()])
      await text('อ่านรายละเอียดรายการที่ย้ายไม่ได้ กรุณาตรวจอีกครั้ง').waitFor()
      await text('อ่านใบแจ้งไม่ได้ กรุณาตรวจอีกครั้ง').waitFor()
      await details.finish()
      await notices.finish()
      await button(read).click()
      await text('ข้อมูลที่บันทึกก่อนย้ายครั้งนี้ ราคาและตัวเลือกไม่อ้างอิงเมนูปัจจุบัน').waitFor()
      check(await article.count() === 1 && await text('อ่านใบแจ้งไม่ได้ กรุณาตรวจอีกครั้ง').count() === 1, 'independent-transfer-detail')
      await button(readNotice).click()
      await article.getByText('แคชเชียร์: รอส่งพิมพ์', { exact: true }).waitFor()
      details.retried()
      notices.retried()
    }
    unchanged()
  }

  result.Phase = mode
  if (mode.startsWith('Open')) await opening()
  else {
    await open('A01').click()
    await heading('A01').waitFor()
    if (mode === 'DestinationChoices') await destinations()
    else if (mode === 'CloseLookup') {
      await input('เหตุผลปิดโต๊ะ').fill('Empty')
      await button('ปิดโต๊ะว่าง').click()
      const message = 'ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่'
      const id = await lost(base + 'tables/close', 'ยืนยันปิดโต๊ะว่าง', message)
      await pendingLookup(base + 'commands/' + id, 'ตรวจผลปิดโต๊ะ ' + id, message, open('A01'))
    } else {
      await order()
      if (mode.startsWith('Transfer')) await transfer()
      else await moveTable()
    }
  }
  check(!rows('manual_drawer_events').length && !rows('print_attempts').length, 'no-hardware-attempt')
  result.TransferInvariantsPreserved = true
  result.HardwareFree = true
  result.State = 'Passed'
  result.Phase = 'completed'
}
module.exports = { cases, execute }
