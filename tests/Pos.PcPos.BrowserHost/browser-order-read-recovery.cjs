// Native, disposable Branch only. The runner records sanitized phases and counts.
const orderCases = ['BasketMenu', 'BasketDetail', 'BasketBoth', 'SubmitMenu', 'SubmitDetail', 'SubmitStatus', 'RetryMenu', 'RetryDetail', 'SubmitLock']
const submit = 'ส่งออเดอร์ 1 รายการ', retry = 'ตรวจสอบและลองส่งคำขอเดิม', refresh = 'อ่านข้อมูลล่าสุด'
const pending = 'ยังไม่ทราบผลยืนยัน ห้ามสร้างออร์เดอร์ใหม่แทนคำขอเดิม'
const menuUnavailable = 'ยังอ่านเมนูของโต๊ะนี้ไม่ได้ ตะกร้าเดิมยังคงเก็บไว้'
const sessionUnavailable = 'ยังตรวจสอบโต๊ะกับสาขาไม่ได้ ตะกร้าเดิมยังคงเก็บไว้'
const base = '/api/v1/ordering/'

function createReadProbe({ page, origin, button, result, check, fingerprint }) {
  const text = value => page.getByText(value, { exact: true })
  const mode = result.Case
  const locking = mode.endsWith('Lock')

  // Delay an authentic reply until the operator sees the timeout or has already locked the screen.
  // A cancelled fetch may no longer accept the reply. Its status and identity are checked before release.
  async function hold({ targets, status = 200, action, expired, local }) {
    result.Phase = mode + '-capture'
    const before = fingerprint(), stored = local && JSON.stringify(await local())
    const writes = [], paths = [], intercepted = []
    const release = Promise.withResolvers(), captured = Promise.withResolvers()
    const match = url => url.origin === origin && targets.some(path =>
      typeof path === 'string' ? url.pathname === path : path.test(url.pathname))
    const record = request => {
      const path = new URL(request.url()).pathname
      if (path.startsWith('/api/') && request.method() !== 'GET') writes.push(path)
    }
    const handler = async route => {
      const request = route.request(), url = new URL(request.url())
      if (request.method() !== 'GET') return route.continue()
      const done = Promise.withResolvers()
      intercepted.push(done.promise)
      try {
        const response = await route.fetch({ maxRedirects: 0 })
        const headers = await request.allHeaders()
        if (url.search || request.postData() || !headers.authorization || !headers['x-pos-employee-session'] || response.status() !== status) {
          captured.resolve(false)
        }
        paths.push(url.pathname)
        if (paths.length === targets.length) captured.resolve(true)
        await release.promise
        await route.fulfill({ response })
      } catch { captured.resolve(false) }
      finally { done.resolve() }
    }
    page.on('request', record)
    await page.route(match, handler)
    let timer
    try {
      await button(action).click()
      timer = setTimeout(() => captured.resolve(false), 16000)
      check(await captured.promise, 'authenticated-delayed-get')
      check(new Set(paths).size === targets.length, 'distinct-delayed-reads')
      result.Phase = mode + '-retire'
      if (locking) {
        await button('ล็อกหน้าจอ').click()
        await page.getByLabel('PIN', { exact: true }).waitFor()
        check(await button(action).count() === 0, 'lock-hides-old-action')
      } else {
        await expired()
      }
    } finally {
      clearTimeout(timer)
      release.resolve()
      await Promise.all(intercepted)
      await page.unroute(match, handler)
      page.off('request', record)
    }
    result.Phase = mode + '-verify'
    check(paths.length === targets.length && intercepted.length === targets.length, 'no-automatic-get-retry')
    check(locking ? writes.length <= 1 && writes.every(path => path === base + 'session/end') : !writes.length, 'no-implicit-write')
    check(fingerprint() === before, 'unchanged-branch-orders-grants-jobs-audit-and-outbox')
    if (local) check(JSON.stringify(await local()) === stored, 'same-local-basket-journal-or-price-intent')
    return paths
  }

  async function pendingPrice({ path, command, action, error, retryPin, local, resume }) {
    const absent = mode.endsWith('Absent')
    await hold({
      targets: [path + '/' + command.commandRequestId], status: absent ? 404 : 200,
      action, expired: () => text(error).waitFor(), local,
    })
    if (locking) await resume()
    await page.getByRole('button', { name: action, exact: true, disabled: false }).waitFor()
    check(await button(retryPin).count() === 0, 'expired-get-never-allows-pin-retry')
    check(await page.getByLabel(/^PIN ผู้อนุมัติ(ส่วนลด|เปลี่ยนราคา|ราคาตะกร้า)$/).count() === 0, 'no-stale-pin')
  }

  async function head({ path, local, review }) {
    const confirming = mode === 'HeadConfirm'
    const action = confirming ? 'ยืนยันรับราคาล่าสุดกับรายการเดิม' : 'ตรวจราคาล่าสุดจากสาขารายการ 1'
    const message = confirming ? 'ยังรับราคาล่าสุดไม่ได้ เก็บตะกร้าเดิมไว้ กรุณาอ่านข้อมูลล่าสุด' : 'ยังตรวจราคาล่าสุดไม่ได้ เก็บราคาเดิมไว้แล้ว กรุณาตรวจใหม่'
    await hold({ targets: [path], action, expired: () => text(message).waitFor(), local })
    check(await button(action).isEnabled() && await button(submit).isDisabled(), 'invalid-grant-remains-locked')
    check(await review().count() === Number(confirming), 'review-never-advances-on-expiry')
  }

  async function acceptedOrder({ id, local }) {
    const action = 'ตรวจสอบผลคำขอเดิม'
    await hold({
      targets: [base + 'commands/' + encodeURIComponent(id)], action, local,
      expired: () => page.getByRole('button', { name: action, exact: true, disabled: false }).waitFor(),
    })
    check(await text(pending).count() === 1 && await button(retry).isEnabled(), 'explicit-order-check-still-required')
  }

  async function order({ change, basket, local, orders, posts, submitOrder, resume, rows }) {
    const approval = await change('20')
    const session = base + 'table-sessions/' + encodeURIComponent(approval.command.tableSessionId)
    const retrying = mode.startsWith('Retry')
    const beforeSubmit = mode === 'SubmitStatus'
    const basketRefresh = mode.startsWith('Basket')
    const menu = mode.endsWith('Menu') || locking
    const price = 'ราคาอนุมัติ 20.00 บาทต่อหน่วย · ผู้อนุมัติ TEST-EMPLOYEE-B'
    await button(submit).click({ trial: true })
    const original = await basket()
    check(original.pendingRequestId === null && original.draftPrices[0].receipt.command.commandRequestId === approval.command.commandRequestId, 'approved-original-line')
    if (retrying) {
      result.Phase = mode + '-unsent'
      await button(submit).click()
      await text(pending).waitFor()
      check(orders.length === 1 && rows('order_lines').length === 0, 'order-never-reached-branch')
    }
    if (beforeSubmit) {
      const [path] = await hold({
        targets: [/^\/api\/v1\/ordering\/commands\/[^/]+$/], status: 404, action: submit,
        expired: () => text(pending).waitFor(),
      })
      check(path === base + 'commands/' + encodeURIComponent((await basket()).pendingRequestId), 'same-staged-status-identity')
    } else {
      const targets = mode === 'BasketBoth' ? [session, session + '/menu'] : [session + (menu ? '/menu' : '')]
      await hold({
        targets, action: retrying ? retry : basketRefresh ? refresh : submit, local,
        expired: () => text(menu ? menuUnavailable : sessionUnavailable).waitFor(),
      })
      if (locking) await resume()
    }
    check(rows('order_lines').length === 0 && rows('draft_price_consumptions').length === 0 && posts.length === 1, 'read-never-submits-or-consumes-grant')
    const saved = await basket()
    check(JSON.stringify(saved.lines) === JSON.stringify(original.lines) && JSON.stringify(saved.draftPrices) === JSON.stringify(original.draftPrices), 'same-priced-basket')
    result.Phase = mode + '-explicit-recovery'
    if (retrying || beforeSubmit) {
      const journal = (await local()).commands
      check(journal.length === 1 && journal[0].command.requestId === saved.pendingRequestId && journal[0].state === 'pending', 'pending-request-frozen')
      check(orders.length === Number(retrying) && await button(retry).isEnabled(), 'no-late-order-post')
      await button(retry).click()
      await page.locator('.workspace-receipt').filter({ hasText: 'สาขารับออร์เดอร์แล้ว' }).waitFor()
      check(orders.length === Number(retrying) + 1 && orders.every(request => request.postData() === journal[0].command.body), 'only-explicit-exact-replay')
      check(!(await basket()) && (await local()).commands.length === 0, 'single-acceptance-clears-basket-and-command')
    } else {
      check(!orders.length && (await local()).commands.length === 0, 'failed-preflight-never-stages')
      if (!locking) {
        check(await button(submit).isDisabled() && await button(refresh).isEnabled(), 'requires-explicit-refresh')
        await button(refresh).click()
      }
      await text(price).waitFor()
      await submitOrder()
      check(orders.length === 1, 'one-explicit-order')
    }
    check(rows('order_lines').length === 1 && rows('draft_price_consumptions').length === 1 && posts.length === 1, 'one-order-one-price-consumption')
  }

  return { hold, order, pendingPrice, head, acceptedOrder }
}

module.exports = { createReadProbe, orderCases }
