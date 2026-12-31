const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { resolve, join } = require('node:path')
const { tmpdir } = require('node:os')
const { rm } = require('node:fs/promises')
const { once } = require('node:events')
const { chromium } = require('playwright')

async function run() {
  const scenarios = {
    Balanced: { tender: 250, counted: 700, difference: 0 },
    Short: { tender: 200, counted: 690, difference: -10 },
    Over: { tender: 250, counted: 710, difference: 10 },
  }
  const scenario = process.argv[3] ?? 'Balanced'
  assert.ok(Object.hasOwn(scenarios, scenario), 'Expected Balanced, Short, or Over')
  const { tender, counted, difference } = scenarios[scenario]
  const origin = 'https://127.0.0.1:17443'
  const fixtureId = crypto.randomUUID().replaceAll('-', '')
  const startBranch = () => spawn('dotnet', [resolve(__dirname, 'bin/Debug/net10.0/Pos.PcPos.BrowserHost.dll'), resolve(process.argv[2]), fixtureId])
  let host = startBranch()
  let stopped = once(host, 'close')
  let alternateHost
  let central
  let browser
  let timeout
  async function waitForBranch(fixture = host) {
    let pin
    const links = []
    await Promise.race([
      (async () => {
        for await (const line of createInterface({ input: fixture.stdout })) {
          if (line.startsWith('Fixture PIN: ')) pin = line.slice('Fixture PIN: '.length)
          if (/^Fixture (second )?pairing: /.test(line)) links.push(line.split(': ')[1])
          if (pin && links.length === 2) return
        }
        throw new Error('Branch fixture stopped before reporting readiness')
      })(),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Branch fixture startup timed out')), 15000) }),
    ])
    clearTimeout(timeout)
    return { pin, links }
  }

  const orderRequestIds = []
  async function verifyCentral(browser, context, recoveredHeaders, ...outboxIds) {
    const centralOrigin = 'https://127.0.0.1:17444'
    central = spawn('dotnet', [resolve(__dirname, 'bin/Debug/net10.0/Pos.PcPos.BrowserHost.dll'), '--central', fixtureId],
      { stdio: 'ignore' })
    const centralRequest = await browser.newContext({ ignoreHTTPSErrors: true })
    const deadline = Date.now() + 60000
    let confirmed = false
    while (Date.now() < deadline && central.exitCode === null) {
      try {
        const response = await centralRequest.request.get(centralOrigin + '/fixture-events', { timeout: 1500 })
        if (response.ok()) {
          const received = await response.json()
          const pending = await context.request.get(origin + '/api/v1/ordering/cloud-outbox-status', {
            headers: recoveredHeaders,
            timeout: 1500,
          })
          if (pending.ok() && (await pending.json()).summary.unacknowledgedCount === 0 &&
              received.events.length === outboxIds.length * 4 && received.duplicates === 1) {
            assert.deepEqual(received.events.map(event => event.branchSequence), Array.from({ length: outboxIds.length * 4 }, (_, index) => index + 1))
            assert.deepEqual(received.events.filter(event => event.action === 'CompletePayment').map(event => event.eventId),
              outboxIds)
            assert.deepEqual(received.events.filter(event => event.action === 'SubmitOrder').map(event => event.requestId),
              orderRequestIds)
            confirmed = true
            break
          }
        }
      } catch (error) {
        if (error instanceof assert.AssertionError) throw error
      }
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    assert.ok(confirmed, 'Expected Central to acknowledge all four events after retrying the cash event')
  }

  try {
    let { pin, links } = await waitForBranch()
    browser = await chromium.launch({ channel: 'msedge' })
    const button = (page, name) => page.getByRole('button', { name, exact: true })
    if (process.argv[4] === 'BranchIsolation') {
      alternateHost = spawn('dotnet', [resolve(__dirname, 'bin/Debug/net10.0/Pos.PcPos.BrowserHost.dll'), resolve(process.argv[2])],
        { env: { ...process.env, POS_BROWSER_ALTERNATE_BRANCH: '1' } })
      const alternate = await waitForBranch(alternateHost)
      const context = await browser.newContext({ ignoreHTTPSErrors: true })
      const page = await context.newPage()
      page.setDefaultTimeout(8000)

      async function enter(branchOrigin, employeePin, pairing) {
        await page.goto(branchOrigin)
        if (pairing) {
          await page.getByLabel('ลิงก์จับคู่เครื่อง').fill(pairing)
          await button(page, 'จับคู่เครื่อง').click()
        }
        await page.getByLabel('PIN', { exact: true }).fill(employeePin)
        await button(page, 'เข้าสู่ระบบ').click()
        await button(page, 'โต๊ะ').click()
      }

      async function transition(operation, amount, employeePin) {
        await page.locator('select[name=operation]').selectOption(operation)
        await page.getByLabel('เงินตั้งต้นหรือยอดนับจริง').fill(String(amount))
        await page.getByLabel('ยืนยัน PIN').fill(employeePin)
        const pending = page.waitForResponse(reply => reply.url().endsWith('/test-cash-cycle'))
        await button(page, 'บันทึกกะทดสอบ').click()
        const response = await pending
        assert.equal(response.status(), 200)
        return response.request().postDataJSON().shiftId
      }

      async function status(message) {
        await button(page, 'ตรวจสอบสถานะกะ').click()
        await page.getByText(message, { exact: true }).waitFor()
      }

      async function sell(shiftId, tender, change) {
        await button(page, 'เปิดโต๊ะ Browser table A01').click()
        await button(page, 'เปิดหน้ารายการ').click()
        await page.getByRole('button', { name: /Browser test item/ }).first().click()
        await button(page, 'ลงตะกร้า').click()
        await button(page, 'ส่งออเดอร์ 1 รายการ').click()
        await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor()
        await button(page, 'กลับผังโต๊ะ').click()
        await button(page, 'ขอชำระเงิน').click()
        await page.getByLabel('เงินสดที่รับ').fill(String(tender))
        const paid = page.waitForResponse(reply => reply.url().endsWith('/tables/complete-cash-sale'))
        await button(page, 'ปิดบิลเงินสด (ทดสอบ)').click()
        const response = await paid
        assert.equal(response.status(), 200)
        const sale = await response.json()
        assert.equal(sale.shiftId, shiftId)
        assert.equal(sale.changeAmount, change)
        assert.ok(sale.receiptNumber)
        const requestHeaders = await response.request().allHeaders()
        return {
          number: sale.receiptNumber,
          headers: {
            Authorization: requestHeaders.authorization,
            'X-POS-Employee-Session': requestHeaders['x-pos-employee-session'],
          },
        }
      }

      const alternateOrigin = 'https://127.0.0.1:17445'
      await enter(origin, pin, links[0])
      const firstShift = await transition('open', 300, pin)
      const firstReceipt = await sell(firstShift, 120, 20)
      await enter(alternateOrigin, alternate.pin, alternate.links[0])
      await status('ไม่มีกะเปิดอยู่')
      const secondShift = await transition('open', 700, alternate.pin)
      assert.notEqual(secondShift, firstShift)
      const secondReceipt = await sell(secondShift, 150, 50)
      assert.notEqual(firstReceipt.number, secondReceipt.number)
      for (const [service, own, foreign, tendered] of [
        [origin, firstReceipt, secondReceipt, /120\.00/],
        [alternateOrigin, secondReceipt, firstReceipt, /150\.00/],
      ]) {
        const receiptBase = service + '/api/v1/ordering/test-cash-cycle/receipts/'
        const ownResponse = await context.request.get(receiptBase + encodeURIComponent(own.number), { headers: own.headers })
        assert.equal(ownResponse.status(), 200)
        assert.match((await ownResponse.json()).text, tendered)
        const foreignResponse = await context.request.get(receiptBase + encodeURIComponent(foreign.number), { headers: own.headers })
        assert.equal(foreignResponse.status(), 404)
      }
      assert.equal(await transition('close', 790, alternate.pin), secondShift)
      await page.getByText('ปิดกะแล้ว · ยอดที่ควรมี 800 · ยอดนับ 790 · ผลต่าง -10', { exact: true }).waitFor()
      await enter(origin, pin)
      await status('มีกะเปิดอยู่ · เงินตั้งต้น 300')
      assert.equal(await transition('close', 400, pin), firstShift)
      await page.getByText('ปิดกะแล้ว · ยอดที่ควรมี 400 · ยอดนับ 400 · ผลต่าง 0', { exact: true }).waitFor()
      await enter(alternateOrigin, alternate.pin)
      await status('ไม่มีกะเปิดอยู่')
      console.log('Same Edge tab kept two Branch sales, shifts and close totals isolated: PASS')
      return
    }
    const devices = []
    for (const link of links) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true })
      const page = await context.newPage()
      page.setDefaultTimeout(8000)
      await page.goto(origin)
      await page.getByLabel('ลิงก์จับคู่เครื่อง').fill(link)
      const paired = page.waitForResponse(r => r.url().endsWith('/pairing/redemptions'))
      await button(page, 'จับคู่เครื่อง').click()
      const device = await (await paired).json()
      await page.getByLabel('PIN', { exact: true }).fill('000000')
      await button(page, 'เข้าสู่ระบบ').click()
      await page.getByText('เข้าสู่ระบบไม่ได้', { exact: true }).waitFor()
      await page.getByLabel('PIN', { exact: true }).fill(pin)
      const loggedIn = page.waitForResponse(r => r.url().endsWith('/employee-sessions'))
      await button(page, 'เข้าสู่ระบบ').click()
      const response = await loggedIn
      assert.equal(response.status(), 200)
      const session = await response.json()
      await button(page, 'โต๊ะ').click()
      devices.push({ page, context, device, session })
    }
    const [{ page, context, device, session }, { page: observer }] = devices
    const setShift = async (operation, amount, employeePin = pin, tab = page) => {
      await tab.locator('select[name=operation]').selectOption(operation)
      await tab.getByLabel('เงินตั้งต้นหรือยอดนับจริง').fill(String(amount))
      await tab.getByLabel('ยืนยัน PIN').fill(employeePin)
      await button(tab, 'บันทึกกะทดสอบ').click()
    }
    if (process.argv[4] === 'StoreLifecycle') {
      const lifecycle = origin + '/api/v1/ordering/store-lifecycle'
      async function operate(name, amount, employeePin = pin) {
        await button(page, name).click()
        const dialog = page.getByRole('dialog', { name, exact: true })
        const cash = dialog.locator('input[type=number]')
        if (amount !== null) await cash.fill(String(amount))
        await dialog.getByLabel('ยืนยัน PIN').fill(employeePin)
        const reply = page.waitForResponse(response => response.url() === lifecycle && response.request().method() === 'POST')
        await dialog.getByRole('button', { name: 'ยืนยัน' + name, exact: true }).click()
        return reply
      }
      async function sell(table, expectedShift) {
        await button(page, 'โต๊ะ').click()
        await button(page, 'เปิดโต๊ะ Browser table ' + table).click()
        await button(page, 'เปิดหน้ารายการ').click()
        await page.getByRole('button', { name: /Browser test item/ }).first().click()
        await button(page, 'ลงตะกร้า').click()
        const ordered = page.waitForResponse(response => response.url().endsWith('/ordering/orders'))
        await button(page, 'ส่งออเดอร์ 1 รายการ').click()
        const submitted = await ordered
        assert.equal(submitted.status(), 200)
        orderRequestIds.push(submitted.request().postDataJSON().context.requestId)
        await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor()
        await button(page, 'กลับผังโต๊ะ').click()
        await button(page, 'ขอชำระเงิน').click()
        await page.getByLabel('เงินสดที่รับ').fill('120')
        const payment = page.waitForResponse(response => response.url().endsWith('/tables/complete-cash-sale'))
        await button(page, 'ปิดบิลเงินสด (ทดสอบ)').click()
        const reply = await payment
        assert.equal(reply.status(), 200)
        const sale = await reply.json()
        assert.equal(sale.shiftId, expectedShift)
        assert.equal(sale.appliedAmount, 100)
        assert.equal(sale.changeAmount, 20)
        return sale
      }
      async function current() {
        const reply = await context.request.get(lifecycle + '/current', { headers })
        assert.equal(reply.status(), 200)
        return reply.json()
      }
      let headers = { Authorization: 'Device ' + device.deviceCredential, 'X-POS-Employee-Session': session.sessionToken }
      await button(page, 'ร้านและกะ').click()
      const opened = await operate('เปิดร้าน', 500)
      assert.equal(opened.status(), 200)
      const first = await opened.json()
      const firstSale = await sell('A01', first.activeShiftId)
      await button(page, 'ร้านและกะ').click()
      await page.getByRole('region', { name: 'เงินสดของกะปัจจุบัน', exact: true }).locator('dl').first().getByText('100.00 บาท', { exact: true }).waitFor()

      await page.route(lifecycle, async route => {
        const response = await route.fetch()
        assert.equal(response.status(), 200)
        await route.abort()
      })
      await button(page, 'ปิดกะ').click()
      const closeDialog = page.getByRole('dialog', { name: 'ปิดกะ', exact: true })
      await closeDialog.getByLabel('ยืนยัน PIN').fill(pin)
      await closeDialog.getByRole('button', { name: 'ยืนยันปิดกะ', exact: true }).click()
      await page.getByText('ยังยืนยันผลจากสาขาไม่ได้ กรุณาส่งคำขอเดิมซ้ำด้วย PIN ผู้ยืนยันเดิม', { exact: true }).first().waitFor()
      await page.unroute(lifecycle)
      await page.reload()
      await page.getByLabel('PIN', { exact: true }).fill(pin)
      const signedIn = page.waitForResponse(response => response.url().endsWith('/employee-sessions'))
      await button(page, 'เข้าสู่ระบบ').click()
      headers['X-POS-Employee-Session'] = (await (await signedIn).json()).sessionToken
      await button(page, 'ร้านและกะ').click()
      await button(page, 'ตรวจสอบผลคำขอ').click()
      await page.getByRole('heading', { name: 'ร้านเปิด · ระหว่างกะ', exact: true }).waitFor()
      assert.equal((await current()).closing.actualCashAmount, null)
      await page.getByRole('button', { name: 'ดูผลปิดกะ', exact: true }).first().click()
      const snapshot = page.getByRole('dialog', { name: 'ผลปิดกะที่บันทึกไว้', exact: true })
      await snapshot.getByText('ไม่ได้กระทบยอด (NotReconciled)', { exact: true }).waitFor()
      await snapshot.getByRole('region', { name: 'เงินสดของกะที่ปิด', exact: true }).locator('dl').first().getByText('100.00 บาท', { exact: true }).waitFor()
      const financialDetails = snapshot.getByRole('region', { name: 'เงินสดของกะที่ปิด', exact: true })
      await financialDetails.getByText('รายละเอียดบิลเงินสด', { exact: true }).click()
      await financialDetails.getByText('VAT รวมในราคา', { exact: true }).waitFor()
      await button(page, 'ปิดผลปิดกะ').click()
      const nextReply = await operate('เปิดกะ', null, '000001')
      assert.equal(nextReply.status(), 200)
      const second = await nextReply.json()
      assert.notEqual(second.activeShiftId, first.activeShiftId)
      const secondSale = await sell('A02', second.activeShiftId)
      assert.equal(secondSale.storeSessionId, firstSale.storeSessionId)

      host.kill()
      await stopped
      host = startBranch()
      stopped = once(host, 'close')
      const restarted = await waitForBranch()
      pin = restarted.pin
      await page.reload()
      await page.getByLabel('PIN', { exact: true }).fill('000001')
      const resumed = page.waitForResponse(response => response.url().endsWith('/employee-sessions'))
      await button(page, 'เข้าสู่ระบบ').click()
      headers['X-POS-Employee-Session'] = (await (await resumed).json()).sessionToken
      await button(page, 'ร้านและกะ').click()
      assert.equal((await current()).activeShiftId, second.activeShiftId)
      const ended = await operate('ปิดร้าน', 690, '000001')
      assert.equal(ended.status(), 200)
      const close = (await ended.json()).closing
      assert.equal(close.expectedCashAmount, 700)
      assert.equal(close.cashDifference, -10)
      await page.getByRole('button', { name: 'ดูผลปิดกะ', exact: true }).last().click()
      await snapshot.getByRole('region', { name: 'เงินสดสะสมรอบร้าน ณ เวลาปิด', exact: true }).locator('dl').first().getByText('200.00 บาท', { exact: true }).waitFor()
      await financialDetails.getByText('รายละเอียดบิลเงินสด', { exact: true }).click()
      await financialDetails.getByText('VAT รวมในราคา', { exact: true }).waitFor()
      await button(page, 'ปิดผลปิดกะ').click()

      let unsent
      await page.route(lifecycle, route => { unsent = route.request().postDataJSON(); return route.abort() })
      await button(page, 'เปิดร้าน').click()
      const unsentDialog = page.getByRole('dialog', { name: 'เปิดร้าน', exact: true })
      await unsentDialog.getByLabel('เงินสดตั้งต้น', { exact: true }).fill('0')
      await unsentDialog.getByLabel('ยืนยัน PIN').fill(pin)
      await unsentDialog.getByRole('button', { name: 'ยืนยันเปิดร้าน', exact: true }).click()
      await page.getByText('ยังยืนยันผลจากสาขาไม่ได้ กรุณาส่งคำขอเดิมซ้ำด้วย PIN ผู้ยืนยันเดิม', { exact: true }).first().waitFor()
      await page.unroute(lifecycle)
      await unsentDialog.getByRole('button', { name: 'กลับ', exact: true }).click()
      await button(page, 'ยกเลิกคำขอที่ยังไม่บันทึก').click()
      const retirement = page.getByRole('dialog', { name: 'ยกเลิกคำขอที่ยังไม่บันทึก', exact: true })
      await retirement.getByLabel('ยืนยัน PIN').fill('000001')
      await retirement.getByRole('button', { name: 'ยืนยันยกเลิกคำขอ', exact: true }).click()
      await page.getByRole('button', { name: 'เปิดร้าน', exact: true }).waitFor()
      assert.equal((await context.request.post(lifecycle, { headers, data: unsent })).status(), 409)
      assert.equal((await current()).isClosed, true)
      const outbox = await context.request.get(origin + '/api/v1/ordering/cloud-outbox-status', { headers })
      assert.equal(outbox.status(), 200)
      const cashEvents = (await outbox.json()).items.filter(event => event.action === 'CompletePayment')
      assert.equal(cashEvents.length, 2)
      await verifyCentral(browser, context, headers, ...cashEvents.map(event => event.outboxId))
      console.log('Edge durable store lifecycle, two-shift cash, restart, pending recovery and Central reconnect: PASS')
      return
    }
    if (process.argv[4] === 'ShiftTransitions') {
      const url = origin + '/api/v1/ordering/test-cash-cycle'
      const secondPin = '000001'
      async function authenticate(fixture, employeePin) {
        const headers = { Authorization: 'Device ' + fixture.device.deviceCredential }
        const response = await fixture.context.request.post(origin + '/api/v1/employee-sessions', {
          headers, data: { schemaVersion: 1, pin: employeePin },
        })
        assert.equal(response.status(), 200)
        const employee = await response.json()
        return { ...headers, 'X-POS-Employee-Session': employee.sessionToken }
      }
      const [first, second] = devices
      let firstHeaders = await authenticate(first, pin)
      let secondHeaders = await authenticate(second, secondPin)
      const send = (fixture, headers, operation, shiftId, cash, employeePin) =>
        fixture.context.request.post(url, { headers, data: { operation, shiftId, cash, pin: employeePin } })
      const { DatabaseSync } = require('node:sqlite')
      function records(table) {
        const db = new DatabaseSync(join(tmpdir(), 'pc-pos-browser-' + fixtureId, 'branch.db'), { readOnly: true })
        try { return db.prepare('SELECT * FROM ' + table + ' WHERE branch_id = ?').all('BROWSER-TEST') }
        finally { db.close() }
      }
      async function restart() {
        host.kill()
        await stopped
        host = startBranch()
        stopped = once(host, 'close')
        const ready = await waitForBranch()
        pin = ready.pin
        firstHeaders = await authenticate(first, pin)
        secondHeaders = await authenticate(second, secondPin)
        return ready.links
      }

      const openingIds = [crypto.randomUUID(), crypto.randomUUID()]
      const openings = await Promise.all([
        send(first, firstHeaders, 'open', openingIds[0], 500, pin),
        send(second, secondHeaders, 'open', openingIds[1], 300, secondPin),
      ])
      assert.deepEqual(openings.map(result => result.status()).sort(), [200, 409])
      const winner = openings.findIndex(result => result.ok())
      const active = openingIds[winner]
      assert.deepEqual(records('cash_sale_open_shifts').map(row => row.shift_id), [active])
      assert.deepEqual(records('test_cash_open_history').map(row => Number(row.opening_cash)), [[500, 300][winner]])
      console.log('Distinct concurrent opens: PASS')

      const successor = crypto.randomUUID()
      const [closing, opening] = await Promise.all([
        send(first, firstHeaders, 'close', active, 450, pin),
        send(second, secondHeaders, 'open', successor, 200, secondPin),
      ])
      assert.equal(closing.status(), 200)
      assert.ok([200, 409].includes(opening.status()))
      assert.deepEqual(records('cash_sale_open_shifts').map(row => row.shift_id), opening.ok() ? [successor] : [])
      if (!opening.ok()) assert.equal((await send(second, secondHeaders, 'open', successor, 200, secondPin)).status(), 200)
      console.log('Competing open and close: PASS')

      const closes = await Promise.all([
        send(first, firstHeaders, 'close', successor, 190, pin),
        send(second, secondHeaders, 'close', successor, 210, secondPin),
      ])
      assert.deepEqual(closes.map(result => result.status()).sort(), [200, 409])
      const closer = closes.findIndex(result => result.ok())
      const history = records('test_cash_close_history').filter(row => row.shift_id === successor)
      assert.equal(history.length, 1)
      const result = JSON.parse(history[0].result_json)
      assert.equal(result.CountedCash, [190, 210][closer])
      assert.equal(result.EmployeeId, ['TEST-EMPLOYEE', 'TEST-EMPLOYEE-B'][closer])
      console.log('Distinct concurrent closes: PASS')

      async function dropTransition(operation, amount) {
        const pattern = '**/test-cash-cycle'
        let original
        const drop = async route => {
          const request = route.request().postDataJSON()
          const response = await route.fetch()
          original = { request, status: response.status() }
          await route.abort()
        }
        await page.route(pattern, drop)
        try {
          await setShift(operation, amount)
          await page.getByText('Branch ไม่ยืนยันผล', { exact: true }).waitFor()
          assert.equal(original?.status, 200)
          return original.request.shiftId
        } finally {
          await page.unroute(pattern, drop)
        }
      }

      const statusUrl = url + '/status'
      const invalidSession = await first.context.request.get(statusUrl, {
        headers: { ...firstHeaders, 'X-POS-Employee-Session': 'invalid-session' },
      })
      assert.equal(invalidSession.status(), 401)
      console.log('Invalid employee session cannot read shift status: PASS')
      const lostOpen = await dropTransition('open', 500)
      const freshLinks = await restart()
      assert.deepEqual(records('cash_sale_open_shifts').map(row => row.shift_id), [lostOpen])
      const openHistory = records('test_cash_open_history').filter(row => row.shift_id === lostOpen)
      assert.equal(openHistory.length, 1)
      assert.equal(Number(openHistory[0].opening_cash), 500)
      console.log('Lost opening response across restart: PASS')

      const newcomer = await browser.newContext({ ignoreHTTPSErrors: true })
      try {
        const terminal = await newcomer.newPage()
        terminal.setDefaultTimeout(8000)
        await terminal.goto(origin)
        await terminal.getByLabel('ลิงก์จับคู่เครื่อง').fill(freshLinks[0])
        await button(terminal, 'จับคู่เครื่อง').click()
        await terminal.getByLabel('PIN', { exact: true }).fill(secondPin)
        await button(terminal, 'เข้าสู่ระบบ').click()
        await button(terminal, 'โต๊ะ').click()
        await button(terminal, 'ตรวจสอบสถานะกะ').click()
        await terminal.getByText('มีกะเปิดอยู่ · เงินตั้งต้น 500', { exact: true }).waitFor()
        assert.deepEqual(records('cash_sale_open_shifts').map(row => row.shift_id), [lostOpen])
      } finally {
        await newcomer.close()
      }
      console.log('Newly paired terminal discovers the active shift: PASS')

      await page.reload()
      await page.getByLabel('PIN', { exact: true }).fill(pin)
      await button(page, 'เข้าสู่ระบบ').click()
      await button(page, 'โต๊ะ').click()
      let recoveryWrites = 0
      const countWrites = request => {
        if (request.method() === 'POST' && request.url() === url) recoveryWrites++
      }
      page.on('request', countWrites)
      const statusPattern = '**/test-cash-cycle/status*'
      await page.route(statusPattern, route => route.abort())
      await button(page, 'ตรวจสอบสถานะกะ').click()
      await page.getByText('ยังตรวจสอบสถานะกะไม่ได้', { exact: true }).waitFor()
      await page.unroute(statusPattern)
      await button(page, 'ตรวจสอบสถานะกะ').click()
      await page.getByText('มีกะเปิดอยู่ · เงินตั้งต้น 500', { exact: true }).waitFor()
      assert.equal(records('test_cash_open_history').filter(row => row.shift_id === lostOpen).length, 1)
      page.off('request', countWrites)
      assert.equal(recoveryWrites, 0, 'Status recovery must not send a shift mutation')
      console.log('UI recovered lost open and status read outage: PASS')

      await observer.reload()
      await observer.getByLabel('PIN', { exact: true }).fill(secondPin)
      await button(observer, 'เข้าสู่ระบบ').click()
      await button(observer, 'โต๊ะ').click()
      await button(observer, 'ตรวจสอบสถานะกะ').click()
      await observer.getByText('มีกะเปิดอยู่ · เงินตั้งต้น 500', { exact: true }).waitFor()
      assert.equal((await send(second, secondHeaders, 'close', successor, 999, secondPin)).status(), 409)
      assert.deepEqual(records('cash_sale_open_shifts').map(row => row.shift_id), [lostOpen])
      console.log('Second terminal status and stale close isolation: PASS')

      assert.equal(await dropTransition('close', 490), lostOpen)
      await restart()
      assert.deepEqual(records('cash_sale_open_shifts'), [])
      const closed = records('test_cash_close_history').filter(row => row.shift_id === lostOpen)
      assert.equal(closed.length, 1)
      assert.equal(JSON.parse(closed[0].result_json).Difference, -10)
      await page.reload()
      await page.getByLabel('PIN', { exact: true }).fill(secondPin)
      const switched = page.waitForResponse(reply => reply.url().endsWith('/employee-sessions'))
      await button(page, 'เข้าสู่ระบบ').click()
      assert.equal((await (await switched).json()).employeeId, 'TEST-EMPLOYEE-B')
      await button(page, 'โต๊ะ').click()
      await button(page, 'ตรวจสอบสถานะกะ').click()
      await page.getByText('ปิดกะแล้ว · ยอดที่ควรมี 500 · ยอดนับ 490 · ผลต่าง -10 · ไม่มีกะเปิดอยู่', { exact: true }).waitFor()
      assert.equal(records('test_cash_close_history').filter(row => row.shift_id === lostOpen).length, 1)
      console.log('UI recovered lost close after reload and employee switch: PASS')

      async function blockTransition(operation, amount, tab = page) {
        const pattern = '**/test-cash-cycle'
        await tab.route(pattern, route => route.abort())
        try {
          await setShift(operation, amount, secondPin, tab)
          await tab.getByText('Branch ไม่ยืนยันผล', { exact: true }).waitFor()
        } finally {
          await tab.unroute(pattern)
        }
      }
      await blockTransition('open', 300)
      await button(page, 'ตรวจสอบสถานะกะ').click()
      await page.getByText('ไม่มีกะเปิดอยู่', { exact: true }).waitFor()
      const opened = page.waitForResponse(reply => reply.url().endsWith('/test-cash-cycle'))
      await setShift('open', 300, secondPin)
      const openReply = await opened
      assert.equal(openReply.status(), 200)
      const finalShift = openReply.request().postDataJSON().shiftId
      assert.equal(records('test_cash_open_history').filter(row => row.shift_id === finalShift).length, 1)
      console.log('UI retried unsent open: PASS')

      await observer.reload()
      await observer.getByLabel('PIN', { exact: true }).fill(secondPin)
      await button(observer, 'เข้าสู่ระบบ').click()
      await button(observer, 'โต๊ะ').click()
      await button(observer, 'ตรวจสอบสถานะกะ').click()
      await observer.getByText(/มีกะเปิดอยู่ · เงินตั้งต้น 300$/).waitFor()
      await button(observer, 'เปิดโต๊ะ Browser table A01').click()
      await button(observer, 'เปิดหน้ารายการ').click()
      await observer.getByRole('button', { name: /Browser test item/ }).first().click()
      await button(observer, 'ลงตะกร้า').click()
      await button(observer, 'ส่งออเดอร์ 1 รายการ').click()
      await observer.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor()
      await button(observer, 'กลับผังโต๊ะ').click()
      await button(observer, 'ขอชำระเงิน').click()
      await observer.getByLabel('เงินสดที่รับ').fill('120')
      const paid = observer.waitForResponse(reply => reply.url().endsWith('/tables/complete-cash-sale'))
      await button(observer, 'ปิดบิลเงินสด (ทดสอบ)').click()
      const payment = await paid
      assert.equal(payment.status(), 200)
      const sale = await payment.json()
      assert.equal(sale.shiftId, finalShift)
      assert.equal(sale.employeeId, 'TEST-EMPLOYEE-B')
      assert.equal(sale.changeAmount, 20)
      await blockTransition('close', 400, observer)
      await button(observer, 'ตรวจสอบสถานะกะ').click()
      await observer.getByText('มีกะเปิดอยู่ · เงินตั้งต้น 300', { exact: true }).waitFor()
      const settled = observer.waitForResponse(reply => reply.url().endsWith('/test-cash-cycle'))
      await setShift('close', 400, secondPin, observer)
      const closeReply = await settled
      assert.equal(closeReply.status(), 200)
      assert.equal(closeReply.request().postDataJSON().shiftId, finalShift)
      const closedShift = records('test_cash_close_history').filter(row => row.shift_id === finalShift)
      assert.equal(closedShift.length, 1)
      assert.equal(JSON.parse(closedShift[0].result_json).EmployeeId, 'TEST-EMPLOYEE-B')
      await observer.getByText('ปิดกะแล้ว · ยอดที่ควรมี 400 · ยอดนับ 400 · ผลต่าง 0', { exact: true }).waitFor()
      assert.deepEqual(records('cash_sale_open_shifts'), [])
      console.log('UI retried unsent close: PASS')

      await button(observer, 'ตรวจสอบสถานะกะ').click()
      await observer.getByText(/ไม่มีกะเปิดอยู่$/).waitFor()
      await button(page, 'ตรวจสอบสถานะกะ').click()
      await page.getByText(/ไม่มีกะเปิดอยู่$/).waitFor()
      await setShift('open', 250, secondPin)
      await page.getByText('เปิดกะทดสอบแล้ว', { exact: true }).waitFor()
      await button(observer, 'ตรวจสอบสถานะกะ').click()
      await observer.getByText('มีกะเปิดอยู่ · เงินตั้งต้น 250', { exact: true }).waitFor()
      await setShift('close', 250, secondPin, observer)
      await observer.getByText('ปิดกะแล้ว · ยอดที่ควรมี 250 · ยอดนับ 250 · ผลต่าง 0', { exact: true }).waitFor()
      console.log('Second terminal discovers and closes the active shift: PASS')
      console.log('Lost closing response and next shift: PASS')
      return
    }
    await setShift('open', 500)
    await page.getByText('เปิดกะทดสอบแล้ว', { exact: true }).waitFor()
    await setShift('open', 999)
    await page.getByText('Branch ไม่ยืนยันผล', { exact: true }).waitFor()
    const openLabel = 'เปิดโต๊ะ Browser table A01'
    const openTable = button(page, openLabel)
    const openRoute = '**/tables/open'
    const mode = process.argv[4] ?? 'Concurrent'
    if (mode === 'LostResponse' || mode === 'ReloadUnsent') {
      let original
      let committed
      await page.route(openRoute, async route => {
        original = route.request().postDataJSON()
        if (mode === 'LostResponse') committed = (await route.fetch()).status()
        await route.abort()
      })
      await openTable.click()
      await page.getByText('ยังยืนยันผลเปิดโต๊ะไม่ได้', { exact: true }).waitFor()
      assert.ok(original)
      assert.equal(committed, mode === 'LostResponse' ? 200 : undefined)
      await page.unroute(openRoute)
      await page.reload()
      await page.getByLabel('PIN', { exact: true }).fill(pin)
      const login = page.waitForResponse(response => response.url().endsWith('/employee-sessions'))
      await button(page, 'เข้าสู่ระบบ').click()
      const renewed = await login
      assert.equal(renewed.status(), 200)
      session.sessionToken = (await renewed.json()).sessionToken
      await button(page, 'โต๊ะ').click()
      const recovered = page.waitForResponse(response => mode === 'LostResponse'
        ? response.url().endsWith('/commands/' + original.context.requestId)
        : response.url().endsWith('/tables/open'))
      await button(page, 'กู้คำขอเปิดโต๊ะเดิม').click()
      const result = await recovered
      assert.equal(result.status(), 200)
      if (mode === 'ReloadUnsent') assert.deepEqual(result.request().postDataJSON(), original)
    } else if (mode === 'Concurrent' || mode === 'EmployeeIsolation') {
      const otherOpen = button(observer, openLabel)
      await otherOpen.waitFor()
      const replies = [page, observer].map(tab => tab.waitForResponse(response => response.url().endsWith('/tables/open')))
      if (mode === 'Concurrent') {
        await Promise.all([openTable.click(), otherOpen.click()])
      } else {
        await openTable.click()
        assert.equal((await replies[0]).status(), 200)
        await otherOpen.click()
      }
      const opened = await Promise.all(replies)
      assert.deepEqual(opened.map(response => response.status()), [200, 200])
      const results = await Promise.all(opened.map(response => response.json()))
      assert.ok(results[0].result.tableSessionId)
      assert.equal(results[0].result.tableSessionId, results[1].result.tableSessionId)
      for (const tab of [page, observer]) {
        await button(tab, 'รีเฟรชข้อมูล').click()
        const active = tab.getByRole('button', { name: /^A01 / })
        await active.waitFor()
        assert.equal(await active.count(), 1)
        await button(tab, openLabel).waitFor({ state: 'hidden' })
        await active.click()
      }
    } else {
      await openTable.click()
    }
    await page.getByRole('heading', { name: 'โต๊ะ: A01', exact: true }).waitFor()
    await button(page, 'เปิดหน้ารายการ').click()
    await page.getByRole('button', { name: /Browser test item/ }).first().click()
    await button(page, 'ลงตะกร้า').click()
    await button(page, 'เพิ่มจำนวน Browser test item').click()
    const orderRoute = '**/orders'
    let submittedOrder
    let orderPosts = 0
    page.on('request', request => {
      if (request.method() === 'POST' && request.url() === origin + '/api/v1/ordering/orders') {
        orderPosts++
        const id = request.postDataJSON().context.requestId
        if (!orderRequestIds.includes(id)) orderRequestIds.push(id)
      }
    })
    const recoverOrder = mode === 'LostResponse' || mode === 'ReloadUnsent'
    if (recoverOrder) {
      await page.route(orderRoute, async route => {
        submittedOrder = route.request().postDataJSON()
        if (mode === 'LostResponse') assert.equal((await route.fetch()).status(), 200)
        await route.abort()
      })
    }
    await button(page, 'ส่งออเดอร์ 1 รายการ').click()
    if (recoverOrder) {
      await button(page, 'ตรวจสอบผลคำขอเดิม').waitFor()
      assert.ok(submittedOrder)
      await page.unroute(orderRoute)
      host.kill()
      await stopped
      host = startBranch()
      stopped = once(host, 'close')
      ;({ pin } = await waitForBranch())
      await page.reload()
      await page.getByLabel('PIN', { exact: true }).fill(pin)
      const login = page.waitForResponse(response => response.url().endsWith('/employee-sessions'))
      await button(page, 'เข้าสู่ระบบ').click()
      const renewed = await login
      assert.equal(renewed.status(), 200)
      session.sessionToken = (await renewed.json()).sessionToken
      await button(page, 'โต๊ะ').click()
      await page.getByRole('button', { name: /^A01 / }).click()
      await button(page, 'เปิดหน้ารายการ').click()
      const orderResult = page.waitForResponse(response => mode === 'LostResponse'
        ? response.url().endsWith('/commands/' + submittedOrder.context.requestId)
        : response.url().endsWith('/orders'))
      await button(page, mode === 'LostResponse' ? 'ตรวจสอบผลคำขอเดิม' : 'ตรวจสอบและลองส่งคำขอเดิม').click()
      const recoveredOrder = await orderResult
      assert.equal(recoveredOrder.status(), 200)
      assert.equal((await recoveredOrder.json()).result.requestId, submittedOrder.context.requestId)
      if (mode === 'ReloadUnsent') assert.deepEqual(recoveredOrder.request().postDataJSON(), submittedOrder)
      assert.equal(orderPosts, mode === 'LostResponse' ? 1 : 2)
    }
    await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor()
    await button(page, 'กลับผังโต๊ะ').click()
    await button(page, 'ขอชำระเงิน').click()
    let cashRequests = 0
    page.on('request', request => {
      if (request.url().endsWith('/tables/complete-cash-sale')) cashRequests++
    })
    await page.getByLabel('เงินสดที่รับ').fill('199.99')
    await button(page, 'ปิดบิลเงินสด (ทดสอบ)').click()
    await page.getByText('เงินสดที่รับต่ำกว่ายอดชำระ', { exact: true }).waitFor()
    assert.equal(cashRequests, 0)
    await button(observer, 'รีเฟรชข้อมูล').click()
    await observer.getByRole('button', { name: /A01/ }).click()
    const cashPath = '/tables/complete-cash-sale'
    const racers = [page, observer]
    await Promise.all(racers.map(devicePage => devicePage.getByLabel('เงินสดที่รับ').fill(String(tender))))

    let replies
    let winningIndex
    async function verifyChange(tab, receiptNumber, changeAmount) {
      const change = tab.getByRole('status', { name: 'เงินทอนจากการรับเงินสด' })
      await change.getByText('ใบเสร็จ ' + receiptNumber, { exact: true }).waitFor()
      assert.equal(await change.getByText(changeAmount.toFixed(2) + ' บาท', { exact: true }).count(), 1)
      assert.equal(await change.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
      assert.equal(await tab.getByLabel('เงินสดที่รับ').count(), 0)
      await tab.getByText('ใบเสร็จทดสอบ ' + receiptNumber, { exact: true }).waitFor()
    }
    const recoveryMode = process.argv[4] ?? 'Concurrent'
    assert.ok(['ShiftHandoff', 'MultiSale', 'Concurrent', 'LostResponse', 'ReloadLost', 'ReloadUnsent', 'EmployeeIsolation', 'EmployeeIsolationUnsent']
      .includes(recoveryMode), 'Unknown cash recovery mode')
    const employeeIsolation = ['EmployeeIsolation', 'EmployeeIsolationUnsent'].includes(recoveryMode)
    const unsent = ['ReloadUnsent', 'EmployeeIsolationUnsent'].includes(recoveryMode)
    if (employeeIsolation || unsent || ['LostResponse', 'ReloadLost'].includes(recoveryMode)) {
      let lostResponse
      const drop = async route => {
        if (unsent) {
          lostResponse = { request: route.request().postDataJSON() }
          return route.abort()
        }
        const upstream = await route.fetch()
        lostResponse = { status: upstream.status(), sale: await upstream.json(), request: route.request().postDataJSON() }
        if (upstream.status() === 200) await route.abort()
        else await route.fulfill({ response: upstream })
      }
      await page.route('**' + cashPath, drop)
      await button(page, 'ปิดบิลเงินสด (ทดสอบ)').click()
      await page.getByText('ยังยืนยันผลไม่ได้ ตรวจสอบสถานะก่อนทำรายการใหม่', { exact: true }).waitFor()
      assert.equal(lostResponse?.status, unsent ? undefined : 200)
      const retryLabel = 'ลองส่งคำขอรับเงินสดเดิมอีกครั้ง'
      const review = page.getByRole('region', { name: 'ตรวจสอบคำขอรับเงินสดเดิม', exact: true })
      async function verifyTender() {
        const original = lostResponse.request
        await review.getByText('เงินสดตามคำขอเดิม ' + tender.toFixed(2) + ' บาท', { exact: true }).waitFor()
        assert.equal(await review.getByText('คำขอ ' + original.context.requestId, { exact: true }).count(), 1)
        assert.equal(await review.getByText('บิล ' + original.context.tableSessionId + ' · รุ่น ' + original.expectedVersion, { exact: true }).count(), 1)
        assert.equal(await page.getByLabel('เงินสดที่รับ').count(), 0)
        assert.equal(await button(page, 'ปิดบิลเงินสด (ทดสอบ)').count(), 0)
        assert.equal(cashRequests, 1)
      }
      await verifyTender()
      assert.equal(await button(page, retryLabel).count(), 1)
      await page.unroute('**' + cashPath, drop)
      if (recoveryMode !== 'LostResponse') {
        host.kill()
        await stopped
        host = startBranch()
        stopped = once(host, 'close')
        ;({ pin } = await waitForBranch())
        await page.reload()
        await page.getByLabel('PIN', { exact: true }).fill(pin)
        if (employeeIsolation) {
          await page.getByLabel('PIN', { exact: true }).fill('000001')
          const otherLogin = page.waitForResponse(response => response.url().endsWith('/employee-sessions'))
          await button(page, 'เข้าสู่ระบบ').click()
          assert.equal((await (await otherLogin).json()).employeeId, 'TEST-EMPLOYEE-B')
          await button(page, 'โต๊ะ').click()
          if (unsent) await page.getByRole('button', { name: /A01.*รอชำระ/ }).waitFor()
          else await page.getByText('ไม่มีโต๊ะที่เปิดอยู่', { exact: true }).waitFor()
          assert.equal(await button(page, 'กู้ผลรับเงินจากคำขอเดิม').count(), 0)
          assert.equal(await review.count(), 0)
          assert.equal(cashRequests, 1)
          await page.reload()
          await page.getByLabel('PIN', { exact: true }).fill(pin)
        }
        const login = page.waitForResponse(response => response.url().endsWith('/employee-sessions'))
        await button(page, 'เข้าสู่ระบบ').click()
        const renewed = await login
        assert.equal(renewed.status(), 200)
        const freshSession = await renewed.json()
        await button(page, 'โต๊ะ').click()
        if (unsent) {
          await page.getByRole('button', { name: /A01.*รอชำระ/ }).click()
          await page.getByText('ตรวจผลรับเงินสดเดิมก่อนยกเลิกคำขอชำระเงิน', { exact: true }).waitFor()
          await page.getByRole('region', { name: 'จัดการคำขอชำระเงิน' }).and(page.locator('[aria-busy="false"]')).waitFor()
          assert.equal(await button(page, 'ยกเลิกคำขอชำระเงิน').count(), 0)
          assert.equal(await page.getByLabel('เงินสดที่รับ').count(), 0)
          assert.equal(cashRequests, 1)
        }
        await verifyTender()
        const retry = page.waitForResponse(reply => reply.url().endsWith(cashPath))
        await button(page, 'กู้ผลรับเงินจากคำขอเดิม').click()
        const reply = await retry
        assert.equal(reply.status(), 200)
        if (lostResponse.sale) assert.deepEqual(await reply.json(), lostResponse.sale)
        assert.deepEqual(reply.request().postDataJSON(), lostResponse.request)
        await verifyChange(page, (await reply.json()).receiptNumber, tender - 200)
        const queue = await context.request.get(origin + '/api/v1/ordering/cloud-outbox-status', {
          headers: { Authorization: 'Device ' + device.deviceCredential, 'X-POS-Employee-Session': freshSession.sessionToken },
        })
        assert.equal(queue.status(), 200)
        const cashEvents = (await queue.json()).items.filter(item => item.action === 'CompletePayment')
        assert.equal(cashEvents.length, 1)
        assert.equal(cashEvents[0].requestId, lostResponse.request.context.requestId)
        await setShift('close', counted)
        await page.getByText('ปิดกะแล้ว · ยอดที่ควรมี 700 · ยอดนับ ' + counted + ' · ผลต่าง ' + difference, { exact: true }).waitFor()
        await verifyCentral(browser, context, {
          Authorization: 'Device ' + device.deviceCredential,
          'X-POS-Employee-Session': freshSession.sessionToken,
        }, cashEvents[0].outboxId)
        console.log('PC POS Edge cash acceptance (' + recoveryMode + '): PASS')
        return
      }
      replies = await Promise.all(racers.map(async devicePage => {
        const response = devicePage.waitForResponse(reply => reply.url().endsWith(cashPath))
        await button(devicePage, devicePage === page ? retryLabel : 'ปิดบิลเงินสด (ทดสอบ)').click()
        return response
      }))
      assert.deepEqual(replies.map(reply => reply.status()), [200, 409])
      assert.equal(cashRequests, 2)
      assert.deepEqual(replies[0].request().postDataJSON(), lostResponse.request)
      winningIndex = 0
    } else {
      // Hold both outgoing requests until both devices have submitted.
      let arrivals = 0
      let release
      const ready = new Promise(resolve => { release = resolve })
      for (const devicePage of racers) {
        await devicePage.route('**' + cashPath, async route => {
          if (++arrivals === racers.length) release()
          await ready
          await route.continue()
        })
      }
      replies = await Promise.all(racers.map(async devicePage => {
        const response = devicePage.waitForResponse(reply => reply.url().endsWith(cashPath))
        await button(devicePage, 'ปิดบิลเงินสด (ทดสอบ)').click()
        return response
      }))
      assert.deepEqual(replies.map(reply => reply.status()).sort(), [200, 409])
      assert.equal(cashRequests, 1)
      winningIndex = replies.findIndex(reply => reply.status() === 200)
    }
    const winningReply = replies[winningIndex]
    const originalSale = await winningReply.json()
    const cashier = racers[winningIndex]
    const rejected = racers[1 - winningIndex]
    await rejected.getByText('สาขาไม่รับคำขอรับเงินสด กรุณาตรวจสอบข้อมูลโต๊ะล่าสุด', { exact: true }).waitFor()
    assert.equal(await button(rejected, 'ลองส่งคำขอรับเงินสดเดิมอีกครั้ง').count(), 0)
    assert.equal(await rejected.getByLabel('เงินสดที่รับ').inputValue(), '')
    await verifyChange(cashier, originalSale.receiptNumber, tender - 200)
    let displayedReceipt
    if (scenario === 'Short') {
      await button(cashier, 'จำลองพิมพ์ล้มเหลว').click()
      await cashier.getByText('จำลองพิมพ์ล้มเหลว · บิลปิดแล้ว', { exact: true }).waitFor()
      await cashier.getByRole('status', { name: 'เงินทอนจากการรับเงินสด' }).getByText('พิมพ์ใบเสร็จไม่สำเร็จ').waitFor()
    } else {
      await button(cashier, 'จำลองพิมพ์สำเร็จ').click()
      const preview = cashier.locator('pre[role=status]').filter({ hasText: '200.00' })
      await preview.waitFor()
      displayedReceipt = await preview.textContent()
      assert.ok(displayedReceipt.includes('โต๊ะ A01'))
      assert.ok(displayedReceipt.includes('Browser test item · ทานที่ร้าน'))
      assert.ok(displayedReceipt.includes('2 × 100.00 · รวม 200.00'))
      assert.ok(displayedReceipt.includes('สุทธิรายการ 200.00'))
      assert.ok(displayedReceipt.includes('ยอดสุทธิ 200.00'))
      assert.ok(!displayedReceipt.includes(originalSale.tableSessionId))
    }
    const outbox = await context.request.get(origin + '/api/v1/ordering/cloud-outbox-status', {
      headers: { Authorization: 'Device ' + device.deviceCredential, 'X-POS-Employee-Session': session.sessionToken },
    })
    assert.equal(outbox.status(), 200)
    const payments = (await outbox.json()).items.filter(event => event.action === 'CompletePayment')
    assert.equal(payments.length, 1)
    assert.equal(payments[0].requestId, replies[winningIndex].request().postDataJSON().context.requestId)
    await button(observer, 'รีเฟรชข้อมูล').click()
    await observer.getByText('ไม่มีโต๊ะที่เปิดอยู่', { exact: true }).waitFor()
    async function addSale(tableId) {
      await button(page, 'เปิดโต๊ะ Browser table ' + tableId).click()
      await page.getByRole('heading', { name: 'โต๊ะ: ' + tableId, exact: true }).waitFor()
      await button(page, 'เปิดหน้ารายการ').click()
      await page.getByRole('button', { name: /Browser test item/ }).first().click()
      await button(page, 'ลงตะกร้า').click()
      const submitted = page.waitForResponse(response => response.url().endsWith('/orders'))
      await button(page, 'ส่งออเดอร์ 1 รายการ').click()
      assert.equal((await submitted).status(), 200)
      await button(page, 'กลับผังโต๊ะ').click()
    }

    const shiftHandoff = recoveryMode === 'ShiftHandoff'
    const multiSale = shiftHandoff || recoveryMode === 'MultiSale'
    if (multiSale) {
      await button(page, 'รีเฟรชข้อมูล').click()
      await addSale('A02')
    } else {
      await setShift('close', counted)
      await page.getByText('ปิดกะแล้ว · ยอดที่ควรมี 700 · ยอดนับ ' + counted + ' · ผลต่าง ' + difference, { exact: true }).waitFor()
    }
    host.kill()
    await stopped
    host = startBranch()
    stopped = once(host, 'close')
    ;({ pin } = await waitForBranch())
    for (const device of devices) {
      await device.page.reload()
      await device.page.getByLabel('PIN', { exact: true }).fill(pin)
      const login = device.page.waitForResponse(response => response.url().endsWith('/employee-sessions'))
      await button(device.page, 'เข้าสู่ระบบ').click()
      const response = await login
      assert.equal(response.status(), 200)
      device.session = await response.json()
      await button(device.page, 'โต๊ะ').click()
      if (multiSale) {
        await device.page.getByRole('button', { name: /^A02 / }).waitFor()
        assert.equal(await device.page.getByRole('button', { name: /^A01 / }).count(), 0)
      } else {
        await device.page.getByText('ไม่มีโต๊ะที่เปิดอยู่', { exact: true }).waitFor()
      }
    }
    let recoveredHeaders = {
      Authorization: 'Device ' + device.deviceCredential,
      'X-POS-Employee-Session': devices[0].session.sessionToken,
    }
    const recovered = await context.request.get(origin + '/api/v1/ordering/cloud-outbox-status', { headers: recoveredHeaders })
    assert.equal(recovered.status(), 200)
    const pendingCash = (await recovered.json()).items.filter(event => event.action === 'CompletePayment')
    assert.deepEqual(pendingCash.map(event => [event.outboxId, event.branchSequence]),
      [[payments[0].outboxId, payments[0].branchSequence]])
    const winningDevice = devices[winningIndex]
    const winningHeaders = {
      Authorization: 'Device ' + winningDevice.device.deviceCredential,
      'X-POS-Employee-Session': winningDevice.session.sessionToken,
    }
    const replay = await winningDevice.context.request.post(winningReply.url(), {
      headers: winningHeaders,
      data: winningReply.request().postDataJSON(),
    })
    assert.equal(replay.status(), 200)
    assert.deepEqual(await replay.json(), originalSale)
    const receiptUrl = origin + '/api/v1/ordering/test-cash-cycle/receipts/' + encodeURIComponent(originalSale.receiptNumber)
    const receipt = await winningDevice.context.request.get(receiptUrl, { headers: winningHeaders })
    assert.equal(receipt.status(), 200)
    const rendered = (await receipt.json()).text
    assert.match(rendered, /200\.00/)
    assert.ok(rendered.includes('วันธุรกิจ ' + originalSale.businessDate))
    assert.ok(rendered.includes('เงินสด · ยอดชำระ 200.00 · รับ ' + tender.toFixed(2) + ' · ทอน ' + originalSale.changeAmount.toFixed(2)))
    if (scenario !== 'Short') assert.equal(rendered, displayedReceipt)
    const simulation = await winningDevice.context.request.post(receiptUrl + '/simulate', {
      headers: winningHeaders,
      data: { fail: scenario !== 'Short' },
    })
    assert.equal(simulation.status(), 200)
    const replayedSimulation = await simulation.json()
    assert.equal(replayedSimulation.status, scenario === 'Short' ? 'Failed' : 'Simulated')
    assert.equal(replayedSimulation.text, scenario === 'Short' ? null : rendered)
    if (multiSale) {
      const settlements = [originalSale.receiptNumber]
      const paymentRequests = [winningReply.request().postDataJSON().context.requestId]
      const tableSessions = [winningReply.request().postDataJSON().context.tableSessionId]
      for (const [tableId, received] of [['A02', 100], ['A01', 125]]) {
        if (tableId === 'A02') await page.getByRole('button', { name: /^A02 / }).click()
        else await addSale(tableId)
        await button(page, 'ขอชำระเงิน').click()
        await page.getByLabel('เงินสดที่รับ').fill(String(received))
        const completed = page.waitForResponse(response => response.url().endsWith(cashPath))
        await button(page, 'ปิดบิลเงินสด (ทดสอบ)').click()
        const response = await completed
        assert.equal(response.status(), 200)
        const { receiptNumber, changeAmount, shiftId, employeeId } = await response.json()
        assert.ok(originalSale.shiftId)
        assert.equal(shiftId, originalSale.shiftId)
        assert.equal(employeeId, originalSale.employeeId)
        assert.ok(receiptNumber)
        assert.equal(changeAmount, received - 100)
        await verifyChange(page, receiptNumber, changeAmount)
        settlements.push(receiptNumber)
        paymentRequests.push(response.request().postDataJSON().context.requestId)
        tableSessions.push(response.request().postDataJSON().context.tableSessionId)
        await button(page, 'รีเฟรชข้อมูล').click()
        await page.getByRole('button', { name: new RegExp('^' + tableId + ' ') }).waitFor({ state: 'hidden' })
      }
      assert.equal(new Set(settlements).size, 3)
      assert.equal(new Set(tableSessions).size, 3)
      const closeCash = 900 + difference
      const shiftPath = '/test-cash-cycle'
      if (shiftHandoff) {
        const denied = page.waitForResponse(response => response.url().endsWith(shiftPath))
        await setShift('close', closeCash, '000000')
        assert.equal((await denied).status(), 401)
        await page.getByText('Branch ไม่ยืนยันผล', { exact: true }).waitFor()
      }
      const closed = page.waitForResponse(response => response.url().endsWith(shiftPath))
      await setShift('close', closeCash)
      const closeResponse = await closed
      assert.equal(closeResponse.status(), 200)
      await page.getByText('ปิดกะแล้ว · ยอดที่ควรมี 900 · ยอดนับ ' + closeCash + ' · ผลต่าง ' + difference, { exact: true }).waitFor()
      if (shiftHandoff) {
        const secondPin = '000001'
        async function signInNextEmployee() {
          await page.reload()
          await page.getByLabel('PIN', { exact: true }).fill(secondPin)
          const login = page.waitForResponse(response => response.url().endsWith('/employee-sessions'))
          await button(page, 'เข้าสู่ระบบ').click()
          const response = await login
          assert.equal(response.status(), 200)
          const nextEmployee = await response.json()
          assert.equal(nextEmployee.employeeId, 'TEST-EMPLOYEE-B')
          await button(page, 'โต๊ะ').click()
          return {
            Authorization: 'Device ' + device.deviceCredential,
            'X-POS-Employee-Session': nextEmployee.sessionToken,
          }
        }

        const firstCloseRecord = await closeResponse.json()
        const firstShiftId = closeResponse.request().postDataJSON().shiftId
        const changedClose = {
          ...closeResponse.request().postDataJSON(),
          cash: closeCash + 1,
        }
        const duplicate = await context.request.post(closeResponse.url(), {
          headers: recoveredHeaders,
          data: changedClose,
        })
        assert.equal(duplicate.status(), 409)

        host.kill()
        await stopped
        host = startBranch()
        stopped = once(host, 'close')
        await waitForBranch()
        async function raceShift(operation, amount, headers) {
          const pattern = '**' + shiftPath
          let outcomes
          const competingContext = devices[1].context
          const compete = async route => {
            const [primary, duplicate] = await Promise.all([
              route.fetch(),
              competingContext.request.post(route.request().url(), {
                headers,
                data: route.request().postDataJSON(),
              }),
            ])
            outcomes = [primary.status(), duplicate.status()].sort()
            await route.fulfill({ response: primary.ok() ? primary : duplicate })
          }
          await page.route(pattern, compete)
          try {
            const completed = page.waitForResponse(response => response.url().endsWith(shiftPath))
            await setShift(operation, amount, secondPin)
            const result = await completed
            assert.deepEqual(outcomes, [200, 409], 'Exactly one shift transition must commit')
            return result
          } finally {
            await page.unroute(pattern, compete)
          }
        }

        const nextEmployeeHeaders = await signInNextEmployee()
        const openingResponse = await raceShift('open', 300, nextEmployeeHeaders)
        assert.equal(openingResponse.status(), 200)
        const secondOpening = openingResponse.request().postDataJSON()
        await page.getByText('เปิดกะทดสอบแล้ว', { exact: true }).waitFor()
        host.kill()
        await stopped
        host = startBranch()
        stopped = once(host, 'close')
        ;({ pin } = await waitForBranch())
        await winningDevice.page.reload()
        await winningDevice.page.getByLabel('PIN', { exact: true }).fill(pin)
        const originalLogin = winningDevice.page.waitForResponse(response => response.url().endsWith('/employee-sessions'))
        await button(winningDevice.page, 'เข้าสู่ระบบ').click()
        const originalEmployee = await originalLogin
        assert.equal(originalEmployee.status(), 200)
        winningHeaders['X-POS-Employee-Session'] = (await originalEmployee.json()).sessionToken

        const original = await winningDevice.context.request.post(winningReply.url(), {
          headers: winningHeaders,
          data: winningReply.request().postDataJSON(),
        })
        assert.equal(original.status(), 200)
        assert.deepEqual(await original.json(), originalSale)

        recoveredHeaders = await signInNextEmployee()
        const staleClose = await winningDevice.context.request.post(closeResponse.url(), {
          headers: winningHeaders,
          data: { operation: 'close', shiftId: firstShiftId, cash: closeCash + 1, pin },
        })
        assert.equal(staleClose.status(), 409, 'A stale close must leave the current shift open')
        const otherEmployeeClose = await context.request.post(closeResponse.url(), {
          headers: recoveredHeaders,
          data: {
            operation: 'close',
            shiftId: secondOpening.shiftId,
            cash: 300,
            pin,
          },
        })
        assert.equal(otherEmployeeClose.status(), 401, 'Another employee PIN must not authorize closing the current shift')
        await addSale('A02')
        await button(page, 'ขอชำระเงิน').click()
        await page.getByLabel('เงินสดที่รับ').fill('120')
        const completed = page.waitForResponse(response => response.url().endsWith(cashPath))
        await button(page, 'ปิดบิลเงินสด (ทดสอบ)').click()
        const response = await completed
        assert.equal(response.status(), 200)
        const nextSale = await response.json()
        assert.ok(nextSale.receiptNumber)
        assert.ok(!settlements.includes(nextSale.receiptNumber))
        settlements.push(nextSale.receiptNumber)
        paymentRequests.push(response.request().postDataJSON().context.requestId)
        assert.equal(nextSale.changeAmount, 20)
        assert.equal(nextSale.appliedAmount, 100)
        assert.equal(nextSale.employeeId, 'TEST-EMPLOYEE-B')
        assert.ok(nextSale.shiftId)
        assert.notEqual(nextSale.shiftId, originalSale.shiftId)
        tableSessions.push(response.request().postDataJSON().context.tableSessionId)
        assert.equal(new Set(tableSessions).size, 4)
        const nextScenario = process.argv[5]
        const nextDifferences = new Map([['Balanced', 0], ['Short', -10], ['Over', 10]])
        assert.ok(nextScenario === undefined || nextDifferences.has(nextScenario), 'Unknown second shift outcome')
        const nextDifference = nextScenario === undefined ? -difference : nextDifferences.get(nextScenario)
        const nextCounted = 400 + nextDifference
        const nextCloseResponse = await raceShift('close', nextCounted, recoveredHeaders)
        assert.equal(nextCloseResponse.status(), 200)
        const nextCloseRecord = await nextCloseResponse.json()
        const nextShiftId = nextCloseResponse.request().postDataJSON().shiftId
        for (const opening of [secondOpening, { ...secondOpening, shiftId: firstShiftId, cash: 999 }]) {
          const staleOpen = await context.request.post(openingResponse.url(), { headers: recoveredHeaders, data: opening })
          assert.equal(staleOpen.status(), 409, 'A closed shift ID must not be reopened')
        }
        await page.getByText('ปิดกะแล้ว · ยอดที่ควรมี 400 · ยอดนับ ' + nextCounted + ' · ผลต่าง ' + nextDifference, { exact: true }).waitFor()
        const replayNext = await context.request.post(response.url(), {
          headers: recoveredHeaders,
          data: response.request().postDataJSON(),
        })
        assert.equal(replayNext.status(), 200)
        assert.deepEqual(await replayNext.json(), nextSale)
        assert.equal(firstShiftId, originalSale.shiftId)
        assert.equal(nextShiftId, nextSale.shiftId)
        assert.equal(nextShiftId, secondOpening.shiftId)
        const snapshots = new Map()
        for (const [index, number] of settlements.entries()) {
          const url = origin + '/api/v1/ordering/test-cash-cycle/receipts/' + encodeURIComponent(number)
          const fail = index === 0 ? scenario === 'Short' : index === 2
          const printed = await context.request.post(url + '/simulate', { headers: recoveredHeaders, data: { fail } })
          assert.equal(printed.status(), 200)
          const outcome = await printed.json()
          assert.equal(outcome.status, fail ? 'Failed' : 'Simulated')
          snapshots.set(number, { url, fail, outcome })
        }

        host.kill()
        await stopped
        host = startBranch()
        stopped = once(host, 'close')
        await waitForBranch()
        recoveredHeaders = await signInNextEmployee()

        const { DatabaseSync } = require('node:sqlite')
        const database = new DatabaseSync(join(tmpdir(), 'pc-pos-browser-' + fixtureId, 'branch.db'), { readOnly: true })
        let persistedSales
        try {
          const history = database.prepare('SELECT shift_id, result_json FROM test_cash_close_history WHERE branch_id = ?')
            .all('BROWSER-TEST')
          assert.equal(history.length, 2)
          const ledger = database.prepare(`
            SELECT sale.request_id, sale.table_session_id, sale.result_json, sale.bill_snapshot_json, job.receipt_number
            FROM cash_sales AS sale
            LEFT JOIN simulated_cash_receipt_jobs AS job
              ON job.branch_id = sale.branch_id AND job.request_id = sale.request_id
            WHERE sale.branch_id = ?
          `).all('BROWSER-TEST')
          assert.equal(ledger.length, paymentRequests.length)
          const sales = persistedSales = paymentRequests.map((requestId, index) => {
            const row = ledger.find(entry => entry.request_id === requestId)
            assert.ok(row, 'Expected a persisted sale for each payment request')
            assert.equal(row.table_session_id, tableSessions[index])
            assert.equal(row.receipt_number, settlements[index])
            const sale = JSON.parse(row.result_json)
            assert.equal(sale.ReceiptNumber, row.receipt_number)
            assert.equal(sale.TenderedAmount - sale.ChangeAmount, sale.AppliedAmount)
            snapshots.get(sale.ReceiptNumber).bill = JSON.parse(row.bill_snapshot_json)
            return sale
          })
          for (const [shiftId, expected, employeeId] of [
            [firstShiftId, firstCloseRecord, originalSale.employeeId],
            [nextShiftId, nextCloseRecord, nextSale.employeeId],
          ]) {
            const row = history.find(item => item.shift_id === shiftId)
            assert.ok(row, 'Expected a durable close record for the settled shift')
            const stored = JSON.parse(row.result_json)
            assert.deepEqual({
              expectedCash: stored.ExpectedCash,
              countedCash: stored.CountedCash,
              difference: stored.Difference,
              employeeId: stored.EmployeeId,
              closedAt: stored.ClosedAt,
            }, expected)
            assert.equal(stored.EmployeeId, employeeId)
            const opening = database.prepare('SELECT opening_cash FROM test_cash_open_history WHERE branch_id = ? AND shift_id = ?')
              .get('BROWSER-TEST', shiftId)
            assert.ok(opening)
            const shiftSales = sales.filter(sale => sale.ShiftId === shiftId)
            assert.equal(shiftSales.length, shiftId === firstShiftId ? 3 : 1)
            assert.ok(shiftSales.every(sale => sale.EmployeeId === employeeId))
            assert.equal(Number(opening.opening_cash), shiftId === firstShiftId ? 500 : 300)
            assert.equal(Number(opening.opening_cash) + shiftSales.reduce((sum, sale) => sum + sale.AppliedAmount, 0),
              stored.ExpectedCash)
            assert.ok(Number.isFinite(Date.parse(stored.ClosedAt)))
          }
          assert.equal(database.prepare('SELECT COUNT(*) AS count FROM cash_sale_open_shifts WHERE branch_id = ?')
            .get('BROWSER-TEST').count, 0)
        } finally {
          database.close()
        }
        for (const sale of persistedSales) {
          const { url, fail, outcome, bill } = snapshots.get(sale.ReceiptNumber)
          const receipt = await context.request.get(url, { headers: recoveredHeaders })
          assert.equal(receipt.status(), 200)
          const { text } = await receipt.json()
          assert.ok(text.includes('ใบเสร็จทดสอบ ' + sale.ReceiptNumber))
          assert.ok(text.includes('Browser test item'))
          assert.ok(text.includes('โต๊ะ ' + bill.tableId))
          assert.ok(text.includes('ฐานภาษี ' + bill.amountBeforeVat.toFixed(2) + ' · VAT ' + bill.vatInclusiveAmount.toFixed(2)))
          assert.ok(text.includes('ก่อนปัด ' + bill.totalBeforeRounding.toFixed(2) + ' · ปรับเศษ ' + bill.roundingAdjustment.toFixed(2)))
          assert.equal(text.split('สุทธิรายการ ').length - 1, bill.items.length)
          assert.ok(!text.includes(sale.TableSessionId))
          const totals = 'ยอดชำระ ' + sale.AppliedAmount.toFixed(2) + ' · รับ ' +
            sale.TenderedAmount.toFixed(2) + ' · ทอน ' + sale.ChangeAmount.toFixed(2)
          assert.ok(text.includes(totals))
          if (!fail) assert.equal(outcome.text, text)
          const recalled = await context.request.post(url + '/simulate', {
            headers: recoveredHeaders,
            data: { fail: !fail },
          })
          assert.equal(recalled.status(), 200)
          assert.deepEqual(await recalled.json(), outcome)
        }
      }
      const status = await context.request.get(origin + '/api/v1/ordering/cloud-outbox-status', { headers: recoveredHeaders })
      assert.equal(status.status(), 200)
      const cashEvents = (await status.json()).items.filter(event => event.action === 'CompletePayment')
      assert.deepEqual(cashEvents.map(event => event.tableSessionId), tableSessions)
      assert.deepEqual(cashEvents.map(event => event.requestId), paymentRequests)
      await verifyCentral(browser, context, recoveredHeaders, ...cashEvents.map(event => event.outboxId))
    } else {
      await verifyCentral(browser, context, recoveredHeaders, payments[0].outboxId)
    }
    await page.reload()
    await page.getByLabel('PIN', { exact: true }).waitFor()
    console.log('PC POS Edge ' + browser.version() + ' cash acceptance (' + scenario + '): PASS')
  } finally {
    alternateHost?.kill()
    clearTimeout(timeout)
    try { await browser?.close() }
    finally {
      if (central && central.exitCode === null) {
        const centralStopped = once(central, 'close')
        central.kill()
        await centralStopped
      }
      host.kill()
      await stopped
      await rm(join(tmpdir(), 'pc-pos-browser-' + fixtureId), { recursive: true, force: true, maxRetries: 3 })
    }
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1 })
