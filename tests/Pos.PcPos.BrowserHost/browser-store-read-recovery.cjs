// Real Branch responses and real journal entries in a disposable Edge profile.
const { tools } = require('./store-dialog-lock-helpers.cjs')
const cases = ["CurrentInitial","CurrentRefresh","CurrentReplace","CurrentLock","CurrentLeave","PendingCompleted","PendingAbsent","PendingRetired","PendingLock","PendingLeave","PendingRestart","FollowCompleted","FollowRetired","FollowReplay","FollowRetire","FollowCommitted","FollowLock","JournalUnavailable","JournalCleanup"]
const refresh = 'ตรวจสอบสถานะร้าน'
const inspect = 'ตรวจสอบผลคำขอ'
const retry = 'ยืนยันคำขอเดิม'
const retire = 'ยกเลิกคำขอที่ยังไม่บันทึก'
const reread = 'อ่านคำขอร้านและกะในเครื่องอีกครั้ง'
const unavailable = 'ยังอ่านสถานะร้านไม่ได้ กรุณาตรวจสอบสถานะอีกครั้ง'
const confirmed = 'สาขาบันทึกคำขอเดิมแล้ว · ยอดนับจริง ไม่ได้กระทบยอด · ผลต่าง ไม่ได้กระทบยอด'
const retired = 'สาขายืนยันยกเลิกคำขอที่ยังไม่บันทึกแล้ว'
const waiting = 'ยังตรวจสอบผลคำขอไม่ได้ คำขอเดิมยังคงอยู่'

async function execute(args) {
  const { page, button, login, check, fingerprint, rows, result, startHost, stopHost } = args
  let { setup } = args
  const mode = result.Case
  result.Phase = 'store-login'
  await login(setup, true)
  const h = tools(args)
  const text = value => h.main().getByText(value, { exact: true })
  const click = name => button(name).click()
  const ready = name => h.main().getByRole('button', { name, exact: true, disabled: false }).waitFor()
  const current = h.path + '/current', retirement = h.path + '/requests/retire'
  const currents = [], lookups = [], writes = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (!path.startsWith('/api/')) return
    if (request.method() !== 'GET') writes.push(path)
    else if (path === current) currents.push(request)
    else if (path.startsWith(h.path + '/requests/')) lookups.push(request)
  })

  // The delivery worker may lease a report independently. Its immutable payload and identity must stay fixed.
  const evidence = () => JSON.stringify([
    fingerprint(), rows('store_lifecycle_retirements'), rows('closing_report_lifecycle_snapshots'),
    rows('closing_report_outbox').map(r => [r.sequence, r.report_id, r.branch_id, r.request_id, r.operation, r.payload_json, r.created_at]),
  ])
  const local = async () => JSON.stringify(await h.pending())
  const noNew = async () => check(await h.main().locator('.store-actions').count() === 0, 'no-new-store-action')
  const cleanPrompt = async () => {
    check(await page.getByRole('dialog').count() === 0, 'no-implicit-dialog')
    check(await page.getByLabel('ยืนยัน PIN', { exact: true }).count() === 0, 'no-stale-pin')
  }
  const state = async name => {
    await text(name).waitFor()
    await ready(refresh)
    await cleanPrompt()
    check(await button('ล็อกหน้าจอ').isEnabled(), 'manual-lock-remains-available')
  }

  async function verifyRead(request, command) {
    const url = new URL(request.url()), headers = await request.allHeaders()
    check(request.method() === 'GET' && request.postData() === null && headers.authorization &&
      headers['x-pos-employee-session'] && url.origin === args.origin, 'scoped-authenticated-get-no-body')
    if (!command) {
      check(url.pathname === current && !url.search, 'current-has-no-parameters')
      return
    }
    const expected = { storeSessionId: command.storeSessionId, shiftId: command.shiftId, operation: command.operation }
    if (command.cashAmount !== null) expected.cashAmount = String(command.cashAmount)
    check(url.pathname === h.path + '/requests/' + command.requestId &&
      url.searchParams.size === Object.keys(expected).length &&
      Object.entries(expected).every(([key, value]) => url.searchParams.get(key) === value), 'exact-recovery-target-no-pin')
  }

  async function interrupt({ command, start, during }) {
    const list = command ? lookups : currents
    const path = command ? h.path + '/requests/' + command.requestId : current
    const count = list.length
    const held = await h.hold(url => url.origin === args.origin && url.pathname === path)
    let timer, received
    result.Phase = mode + '-capture'
    try {
      await start()
      received = await Promise.race([held.seen, new Promise(resolve => { timer = setTimeout(() => resolve(0), 18000) })])
      check(received === 200 && list.length === count + 1, 'real-read-held')
      await verifyRead(list[count], command)
      result.Phase = mode + '-wait'
      await during()
    } finally {
      clearTimeout(timer)
      held.release()
      if (received) await held.delivered
      await page.unroute(held.matcher)
    }
    check(list.length === count + (mode === 'CurrentReplace' ? 2 : 1), 'no-automatic-read-retry')
  }

  async function leaveOrWait(message) {
    check(await button('ล็อกหน้าจอ').isEnabled(), 'lock-available-during-read')
    if (mode.endsWith('Lock')) {
      await click('ล็อกหน้าจอ')
      await button('เข้าสู่ระบบ').waitFor()
      check(await h.main().count() === 0 && await page.getByLabel('PIN', { exact: true }).inputValue() === '', 'lock-clears-view-and-pin')
    } else if (mode.endsWith('Leave')) {
      await click('โต๊ะ')
      await h.main().waitFor({ state: 'detached' })
    } else if (mode === 'CurrentReplace') {
      await click(refresh)
      await state('ร้านปิด')
    } else {
      await text(message).waitFor()
      await ready(refresh)
      await noNew()
    }
  }

  async function resume(writeCount) {
    const delta = writes.slice(writeCount)
    if (mode.endsWith('Lock')) {
      check(delta.length === 1 && delta[0] === '/api/v1/ordering/session/end', 'lock-only-ends-session')
      await login(setup, false)
    } else check(!delta.length, 'no-command-on-read')
    if (mode.endsWith('Lock') || mode.endsWith('Leave')) await h.enter()
    await cleanPrompt()
  }

  async function currentCase() {
    const initial = ['CurrentInitial', 'CurrentReplace', 'CurrentLock'].includes(mode)
    if (!initial) {
      await h.enter()
      await h.execute('เปิดร้าน', 500)
      await state('ร้านเปิด · มีกะเปิดอยู่')
    }
    const original = evidence(), saved = await local(), writesAtStart = writes.length
    await interrupt({
      start: initial ? h.enter : () => click(refresh),
      during: async () => {
        await text('กำลังอ่านสถานะร้าน').waitFor()
        await noNew()
        await leaveOrWait(unavailable)
      },
    })
    await resume(writesAtStart)
    if (['CurrentInitial', 'CurrentRefresh'].includes(mode)) {
      check(await text(unavailable).isVisible(), 'late-current-cannot-replace-error')
      await click(refresh)
    }
    await state(initial ? 'ร้านปิด' : 'ร้านเปิด · มีกะเปิดอยู่')
    await ready(initial ? 'เปิดร้าน' : 'ปิดกะ')
    check(await text(unavailable).count() === 0 && !lookups.length, 'current-only-recovery')
    check(evidence() === original && await local() === saved, 'current-no-branch-or-local-changes')
  }

  async function retireOriginal() {
    await click(retire)
    const dialog = h.retirement()
    const pin = dialog.getByLabel('ยืนยัน PIN', { exact: true })
    check(await pin.inputValue() === '', 'fresh-retirement-pin')
    await pin.fill(setup.pin)
    await dialog.getByRole('button', { name: 'ยืนยันยกเลิกคำขอ', exact: true }).click()
  }

  async function loseReply(path, action, modal) {
    const matcher = url => url.pathname === path
    let status
    await page.route(matcher, async route => {
      status = (await route.fetch({ maxRedirects: 0 })).status()
      await route.abort('failed')
    })
    try {
      await action()
      await modal.getByRole('button', { name: 'กลับ', exact: true }).click()
      check(status === 200, 'branch-committed-before-response-loss')
    } finally { await page.unroute(matcher) }
  }

  async function stage() {
    result.Phase = mode + '-stage'
    await h.enter()
    await h.execute('เปิดร้าน', 500)
    const tombstone = mode === 'PendingRetired' || mode === 'FollowRetired'
    if (tombstone || ['PendingAbsent', 'FollowReplay', 'FollowRetire'].includes(mode)) {
      await h.unsent()
      if (tombstone) await loseReply(retirement, retireOriginal, h.retirement())
    } else {
      await h.open('ปิดกะ')
      await loseReply(h.path, () => h.submit('ปิดกะ', mode === 'PendingCompleted' ? 0 : undefined), h.operation())
    }
    const saved = await h.pending()
    check(saved.length === 1 && lookups.length === 0, 'explicit-recovery-only')
    const command = JSON.parse(saved[0].value)
    check(Object.keys(command).sort().join(',') === 'cashAmount,operation,requestId,shiftId,storeSessionId' &&
      command.operation === 'CloseShift' && command.cashAmount === (mode === 'PendingCompleted' ? 0 : null), 'frozen-close-no-pin-or-identity')
    if (mode === 'PendingRestart') {
      await stopHost()
      setup = await startHost()
      check(!!setup, 'pending-restart')
      await page.reload()
      await login(setup, false)
      await h.enter()
    }
    await ready(inspect)
    check(await local() === JSON.stringify(saved), 'original-on-reentry')
    return command
  }

  function checkOutcome(command, outcome) {
    const matching = name => rows(name).filter(row => row.request_id === command.requestId)
    const accepted = Number(outcome === 'Completed')
    check(matching('store_lifecycle_commands').length === accepted &&
      matching('store_lifecycle_retirements').length === Number(outcome === 'Retired'), 'one-outcome-for-original-id')
    check(['store_lifecycle_cash_snapshots', 'closing_report_lifecycle_snapshots', 'closing_report_outbox']
      .every(name => matching(name).length === accepted), 'exact-close-snapshot-and-report-count')
  }

  async function statusCase(command) {
    const outcome = mode === 'PendingAbsent' ? 'NotFound' : mode === 'PendingRetired' ? 'Retired' : 'Completed'
    checkOutcome(command, outcome)
    const original = evidence(), saved = await local(), writesAtStart = writes.length
    await interrupt({
      command, start: () => click(inspect),
      during: async () => {
        await text('กำลังตรวจสอบผลคำขอร้านและกะ').waitFor()
        check(await button(inspect).isDisabled() && await button(retry).isDisabled() &&
          await button(retire).isDisabled(), 'busy-no-competing-command')
        await leaveOrWait(waiting)
      },
    })
    await resume(writesAtStart)
    await ready(inspect)
    await noNew()
    check(lookups.length === 1 && evidence() === original && await local() === saved, 'late-status-never-clears-request')
    check(await text(confirmed).count() === 0 && await text(retired).count() === 0, 'no-late-completion')
    const beforeCheck = writes.length
    await click(inspect)
    if (outcome === 'NotFound') {
      await text('ยังไม่พบผลคำขอ คำขอเดิมยังคงอยู่ กรุณาตรวจสอบอีกครั้งหรือยกเลิกผ่านสาขา').waitFor()
      check(await local() === saved && evidence() === original, 'absence-keeps-original')
    } else {
      const receipt = command.cashAmount === 0 ? 'สาขาบันทึกคำขอเดิมแล้ว · ยอดนับจริง 0.00 บาท · ผลต่าง -500.00 บาท' : confirmed
      await text(outcome === 'Completed' ? receipt : retired).waitFor()
      await state(outcome === 'Completed' ? 'ร้านเปิด · ระหว่างกะ' : 'ร้านเปิด · มีกะเปิดอยู่')
      check(await local() === '[]' && evidence() === original, 'explicit-get-acknowledges-only-local-request')
    }
    check(lookups.length === 2 && writes.length === beforeCheck, 'only-explicit-second-status-get')
    await verifyRead(lookups[1], command)
    checkOutcome(command, outcome)
  }

  async function followCase(command) {
    const replay = mode === 'FollowReplay'
    const retiring = mode === 'FollowRetire' || mode === 'FollowCommitted'
    const isRetired = mode === 'FollowRetired' || mode === 'FollowRetire'
    const receipt = replay ? 'ปิดกะสำเร็จ' : isRetired ? retired : confirmed
    const before = writes.length
    let after, baseline
    await interrupt({
      start: async () => {
        if (retiring) await retireOriginal()
        else if (replay) {
          await click(retry)
          const dialog = h.operation()
          check(await dialog.getByLabel('ยืนยัน PIN', { exact: true }).inputValue() === '' &&
            !(await dialog.getByRole('spinbutton').isEditable()), 'original-replay-fresh-pin')
          await h.submit('ปิดกะ')
        } else await click(inspect)
      },
      during: async () => {
        await text(receipt).waitFor()
        await text('กำลังอ่านสถานะร้าน').waitFor()
        check(await local() === '[]' && await button(inspect).count() === 0, 'confirmed-and-cleared-before-current')
        const mutations = writes.slice(before)
        check(mutations.length === Number(retiring || replay) &&
          (!mutations.length || mutations[0] === (replay ? h.path : retirement)), 'at-most-one-explicit-operation')
        checkOutcome(command, isRetired ? 'Retired' : 'Completed')
        after = writes.length
        baseline = evidence()
        await noNew()
        await leaveOrWait(unavailable)
      },
    })
    await resume(after)
    if (mode !== 'FollowLock') {
      check(await text(receipt).isVisible() && await text(unavailable).isVisible(), 'confirmed-outcome-survives-current-timeout')
      await click(refresh)
    }
    await state(isRetired ? 'ร้านเปิด · มีกะเปิดอยู่' : 'ร้านเปิด · ระหว่างกะ')
    await ready(isRetired ? 'ปิดกะ' : 'เปิดกะ')
    check(lookups.length === Number(!retiring && !replay), 'no-repeated-resolution')
    if (lookups.length) await verifyRead(lookups[0], command)
    check(await local() === '[]' && evidence() === baseline, 'no-effect-from-current-recovery')
    checkOutcome(command, isRetired ? 'Retired' : 'Completed')
  }

  async function journalCase(command) {
    const cleanup = mode === 'JournalCleanup'
    if (!cleanup) {
      await click('โต๊ะ')
      await h.main().waitFor({ state: 'detached' })
    }
    const before = evidence(), saved = await local(), writesAtStart = writes.length
    const [slot] = await h.pending()
    const restore = await page.evaluateHandle(({ key, method }) => {
      const original = Storage.prototype[method]
      let blocked = 0
      Storage.prototype[method] = function (...args) {
        if (this === localStorage && args[0] === key) {
          blocked++
          throw new DOMException('Unavailable', 'InvalidStateError')
        }
        return Reflect.apply(original, this, args)
      }
      return () => { Storage.prototype[method] = original; return blocked }
    }, { key: slot.key, method: cleanup ? 'removeItem' : 'getItem' })
    try {
      if (cleanup) await click(inspect)
      else await h.enter()
      await ready(reread)
      await noNew()
      check(await button(retry).count() === 0 && await button(retire).count() === 0, 'no-replay-while-journal-blocked')
      if (cleanup) await text(confirmed).waitFor()
    } finally {
      const blocked = await restore.evaluate(reset => reset())
      await restore.dispose()
      check(blocked > 0, 'only-original-store-slot-interrupted')
    }
    check(await local() === saved && lookups.length === Number(cleanup), 'local-failure-preserves-real-request')
    await click(reread)
    if (!cleanup) {
      await ready(inspect)
      check(!lookups.length, 'local-reread-never-looks-up-automatically')
      await click(inspect)
    }
    await text(confirmed).waitFor()
    await state('ร้านเปิด · ระหว่างกะ')
    check(lookups.length === 1 && writes.length === writesAtStart, 'journal-recovery-no-extra-check-or-command')
    await verifyRead(lookups[0], command)
    check(evidence() === before && await local() === '[]', 'preserved-receipt-after-storage-recovery')
    checkOutcome(command, 'Completed')
  }

  result.Phase = mode + '-prepare'
  if (mode.startsWith('Current')) await currentCase()
  else {
    const command = await stage()
    if (mode.startsWith('Pending')) await statusCase(command)
    else if (mode.startsWith('Follow')) await followCase(command)
    else await journalCase(command)
  }
  result.State = 'Passed'
  result.Phase = 'completed'
  result.StoreDialogLockInvariantsPreserved = true
  result.HardwareFree = true
}

module.exports = { cases, execute }
