// Real Branch responses and real basket transactions, confined to a disposable browser context.
const cases = [
  'StorageStage', 'ReservationTimeout', 'ReservationLock', 'AbsentReadTimeout', 'AbsentReadLock',
  'ReplayTimeout', 'ReplayLock', 'PostStorage', 'LookupStorage', 'RejectedStorage',
  'CompletionTimeout', 'CompletionLock', 'PostLock', 'AbsentLock', 'ReplacementStorage', 'InvalidationStorage',
]
const lookup = 'ตรวจผลราคาตะกร้าที่ค้าง'
const replay = '🔑 ใช้ PIN ใหม่กับคำสั่งราคาเดิม'
const save = 'บันทึกผลราคาที่ทราบแล้วในเครื่อง'
const refresh = 'อ่านข้อมูลล่าสุด'
const unknown = 'ยังยืนยันผลราคาไม่ได้ เก็บคำสั่งเดิมไว้แล้ว กรุณาตรวจผลก่อนส่งออเดอร์'
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Let IndexedDB finish its own read. Delay only the callback, never a read/write commit.
// The independent two-store observations used as evidence remain available.
async function interruptBasket(page, check, effect, exercise) {
  const probe = await page.evaluateHandle(effect => {
    const database = 'pos-pc-ordering-journal'
    const transaction = IDBDatabase.prototype.transaction, put = IDBObjectStore.prototype.put
    let hits = 0, late
    if (effect === 'read') {
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = Reflect.apply(transaction, this, args)
        if (this.name === database && tx.mode === 'readonly' && tx.objectStoreNames.length === 1 && tx.objectStoreNames.contains('baskets')) {
          tx.addEventListener('complete', event => {
            hits++
            event.stopImmediatePropagation()
            late = () => tx.oncomplete?.call(tx, event)
          }, { once: true })
        }
        return tx
      }
    } else {
      IDBObjectStore.prototype.put = function (...args) {
        const value = args[0]
        if (this.transaction.db.name === database && this.name === 'baskets' && value?.employeeId === 'TEST-EMPLOYEE' &&
            value.formatVersion === 2 && value.pendingRequestId === null && !!value.pendingPrice === (effect === 'stage')) {
          hits++
          throw new DOMException('Storage unavailable', 'InvalidStateError')
        }
        return Reflect.apply(put, this, args)
      }
    }
    return {
      fired: () => hits > 0,
      release() {
        IDBDatabase.prototype.transaction = transaction
        IDBObjectStore.prototype.put = put
        late?.()
        return hits
      },
    }
  }, effect)
  let hits
  try { await exercise(() => page.waitForFunction(value => value.fired(), probe)) }
  finally {
    hits = await probe.evaluate(value => value.release())
    await probe.dispose()
  }
  check(hits === 1, 'one-targeted-basket-fault')
}

async function exercise(context) {
  const { page, result, check, rows, fingerprint, origin, path, button, price, pending, basket, local, safe,
    prepare, send, change, submit, getPending, accepted, retry, probe, resume, posts, reads, orders,
    compete, replaceHead, intercept } = context
  const mode = result.Case, locking = mode.endsWith('Lock')
  const stage = mode === 'StorageStage', reservation = mode.startsWith('Reservation')
  const absent = mode.startsWith('AbsentRead'), replaying = mode.startsWith('Replay')
  const unsent = absent || replaying || mode === 'AbsentLock'
  const invalidating = mode === 'InvalidationStorage', rejected = invalidating || mode === 'RejectedStorage'
  const lost = mode === 'LookupStorage'
  const enabled = name => page.getByRole('button', { name, exact: true, disabled: false }).waitFor()
  const message = value => page.getByText(value, { exact: true }).waitFor()
  const noPin = async () => check(await page.getByLabel('PIN ผู้อนุมัติราคาตะกร้า', { exact: true }).count() === 0 && safe(await local()), 'fresh-pin-never-retained')
  const interrupt = (effect, action) => interruptBasket(page, check, effect, action)
  const lock = async () => {
    await button('ล็อกหน้าจอ').click()
    await page.getByLabel('PIN', { exact: true }).waitFor()
    check(!(await pending().count()) && !(await button(save).count()), 'old-price-actions-hidden-after-lock')
  }
  const restore = async () => {
    if (locking) await resume()
    else await button(refresh).click()
    await enabled(lookup)
  }
  const lookupOnly = async status => {
    const before = fingerprint(), count = posts.length, pendingCommand = (await basket()).pendingPrice
    const reply = await getPending()
    check(reply.status() === status && posts.length === count && fingerprint() === before &&
      reply.url() === origin + path + '/' + pendingCommand.commandRequestId && reply.request().postData() === null, 'explicit-price-lookup-only')
    return reply
  }
  const getAbsent = async () => {
    await lookupOnly(404)
    await enabled(replay)
    await noPin()
  }

  result.Phase = 'prepare-draft-price'
  const previous = invalidating || mode === 'ReplacementStorage' ? await change('30') : null
  let head
  if (invalidating) {
    head = await replaceHead(previous)
    await button(refresh).click()
    await enabled('ส่งออเดอร์ 1 รายการ')
  }
  const initial = await local(), before = fingerprint(), baseline = posts.length
  const reason = 'Draft review'
  await prepare('20', 1, reason)
  let finalReceipt, expectedReads = 0, expectedPosts = baseline + 1
  const original = async () => {
    const value = await basket(), command = value.pendingPrice
    check(command?.newUnitPrice === 20 && command.reason === reason && value.pendingRequestId === null &&
      same(value.lines, initial.baskets[0].lines) && (!previous || same(value.draftPrices[0].receipt, initial.baskets[0].draftPrices[0].receipt)),
    'original-lines-intent-and-previous-grant-retained')
    if (posts.length > baseline) check(same(posts[baseline].postDataJSON().command, command), 'durable-original-command')
    return command
  }
  if (unsent || lost) {
    result.Phase = 'lost-price-response'
    intercept(async route => {
      if (lost) check((await route.fetch({ maxRedirects: 0 })).status() === 200, 'branch-price-before-loss')
      await route.abort('failed')
    })
    await send()
    await message(unknown)
    intercept(null)
    await noPin()
    await original()
    check(posts.length === 1 && !reads.length && !orders.length && (lost || before === fingerprint()), 'one-attempt-no-implicit-read')
  }
  if (stage) {
    result.Phase = 'fail-price-reservation'
    await interrupt('stage', async () => {
      await send()
      await message('บันทึกคำสั่งราคาไม่ได้ อ่านข้อมูลล่าสุดก่อนดำเนินการ')
    })
    await noPin()
    check(!posts.length && !reads.length && !orders.length && same(initial, await local()) && before === fingerprint(), 'failed-reservation-stops-before-post')
    await button(refresh).click()
    finalReceipt = await change('20')
  } else if (reservation || unsent) {
    if (replaying) {
      await getAbsent()
      await button(replay).click()
    }
    result.Phase = 'hold-preflight'
    if (mode === 'AbsentLock') {
      const intent = await original()
      await probe.hold({ targets: [path + '/' + intent.commandRequestId], status: 404, action: lookup, local })
    } else {
      await interrupt('read', async fired => {
        if (absent) await lookupOnly(404)
        else await send()
        await fired()
        if (locking) await lock()
        else await message('ตรวจคำขอราคาเดิมในเครื่องไม่ได้ กรุณาอ่านข้อมูลล่าสุดก่อนดำเนินการ')
      })
    }
    result.Phase = 'check-late-preflight'
    await noPin()
    const intent = await original(), stored = await local()
    expectedReads = reservation ? 0 : 1
    check(!(await button(replay).count()) && !(await button(save).count()), 'late-read-cannot-enable-confirmation')
    await restore()
    check(posts.length === (reservation ? 0 : 1) && reads.length === expectedReads && !orders.length &&
      same(stored, await local()) && before === fingerprint() && !(await button(replay).count()), 'local-reopen-does-not-authorize-or-retry')
    result.Phase = 'manual-same-price-retry'
    await getAbsent()
    expectedReads++
    expectedPosts = reservation ? 1 : 2
    const response = page.waitForResponse(r => r.url() === origin + path && r.request().method() === 'POST')
    await retry()
    finalReceipt = await accepted(await response)
    check(posts.every(post => same(post.postDataJSON().command, intent)) && same(finalReceipt.command, intent), 'fresh-pin-uses-only-original-intent')
  } else if (mode === 'PostLock') {
    result.Phase = 'hold-accepted-price'
    const received = Promise.withResolvers(), release = Promise.withResolvers(), done = Promise.withResolvers()
    intercept(async route => {
      try {
        const response = await route.fetch({ maxRedirects: 0 })
        received.resolve(response.status() === 200)
        await release.promise
        await route.fulfill({ response })
      } catch { received.resolve(false) }
      finally { done.resolve() }
    })
    const timer = setTimeout(() => received.resolve(false), 16000)
    try {
      await send()
      check(await received.promise, 'real-accepted-price-withheld')
      await lock()
    } finally {
      clearTimeout(timer)
      release.resolve()
      intercept(null)
    }
    await done.promise
    await original()
    const stored = await local(), committed = fingerprint()
    await restore()
    check(posts.length === 1 && !reads.length && !orders.length && same(stored, await local()) && committed === fingerprint(),
      'late-approval-not-applied-after-lock')
    expectedReads = 1
    finalReceipt = await accepted(await lookupOnly(200))
  } else {
    result.Phase = 'hold-draft-finalization'
    if (mode === 'RejectedStorage') intercept(compete)
    let reply
    await interrupt('finish', async () => {
      if (lost) {
        reply = await lookupOnly(200)
        expectedReads++
      } else {
        const response = page.waitForResponse(r => r.url() === origin + path && r.request().method() === 'POST')
        await send()
        reply = await response
      }
      check(reply.status() === (rejected ? 409 : 200), 'expected-branch-price-decision')
      if (invalidating) check((await reply.json()).errorCode === 'DraftPriceAuthorizationChanged', 'superseded-previous-price-rejected')
      await enabled(save)
    })
    result.Phase = 'review-known-price'
    const intent = await original(), stored = await local(), committed = fingerprint()
    const known = page.getByRole('region', { name: 'ผลราคาตะกร้าที่สาขายืนยันแล้ว', exact: true })
    await known.getByRole('heading', { name: rejected ? 'สาขาปฏิเสธคำขอราคาแล้ว' : 'สาขาอนุมัติราคาแล้ว', exact: true }).waitFor()
    await known.getByText(intent.commandRequestId, { exact: false }).waitFor()
    await noPin()
    check(!orders.length && !(await pending().count()) && !(await button(replay).count()) &&
      await button('ส่งออเดอร์ 1 รายการ').isDisabled(), 'known-price-only-allows-local-completion')
    await button(refresh).click()
    await enabled(save)
    if (mode.startsWith('Completion')) {
      result.Phase = 'hold-local-only-retry'
      await interrupt('read', async fired => {
        await button(save).click()
        await fired()
        if (locking) await lock()
        else {
          await message('บันทึกผลลงตะกร้าในเครื่องไม่ได้ กรุณาลองบันทึกผลเดิมอีกครั้ง')
          await enabled(save)
        }
      })
    }
    if (locking) await restore()
    check(same(stored, await local()) && fingerprint() === committed && posts.length === expectedPosts &&
      reads.length === expectedReads && !orders.length, 'no-write-or-repost-from-interrupted-completion')
    result.Phase = 'finish-original-price'
    if (locking) {
      check(!(await known.count()), 'lock-drops-in-memory-completion')
      reply = await lookupOnly(200)
      expectedReads++
    } else await button(save).click()
    if (rejected) {
      await message('ข้อมูลโต๊ะหรือราคาเปลี่ยนแล้ว อ่านข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่')
      const value = await basket()
      check(!value.pendingPrice && same(initial.baskets[0].lines, value.lines) && fingerprint() === committed &&
        posts.length === expectedPosts && !reads.length && !orders.length, 'retire-only-rejected-price')
      if (invalidating) {
        const prior = value.draftPrices[0]
        check(prior.invalid && same(prior.receipt, stored.baskets[0].draftPrices[0].receipt) &&
          await button('ส่งออเดอร์ 1 รายการ').isDisabled(), 'blocked-grant-never-falls-back-to-catalog')
        await button('ตรวจราคาล่าสุดจากสาขารายการ 1').click()
        await button('ยืนยันรับราคาล่าสุดกับรายการเดิม').click()
        await message('รับราคาอนุมัติล่าสุดจากสาขาแล้ว ยังไม่ได้ส่งออเดอร์')
        finalReceipt = head
        expectedReads = 2
        check(fingerprint() === committed && reads.every(r => r.url() === origin + path + '/heads/' +
          encodeURIComponent(intent.tableSessionId) + '/' + intent.draftLineId), 'read-same-live-head-twice-before-adoption')
      } else {
        finalReceipt = await change('30')
        expectedPosts++
      }
    } else {
      finalReceipt = await accepted(reply)
      check(fingerprint() === committed, 'known-approval-completed-without-mutation')
    }
  }

  result.Phase = 'verify-deliberate-priced-order'
  await enabled('ส่งออเดอร์ 1 รายการ')
  await noPin()
  const saved = await basket(), id = finalReceipt.command.commandRequestId
  check(!saved.pendingPrice && !saved.draftPrices[0].invalid && saved.draftPrices[0].receipt.command.commandRequestId === id &&
    !orders.length && !rows('draft_price_consumptions').length, 'only-confirmed-current-price-can-be-submitted')
  await submit()
  check(orders.length === 1 && orders[0].postDataJSON().lines[0].priceAuthorizationId === id &&
    rows('draft_price_consumptions')[0].authorization_id === id && Number(rows('order_lines')[0].unit_price) === finalReceipt.effectiveUnitPrice,
  'one-order-consumes-exact-recovered-price')
  check(posts.length === expectedPosts && reads.length === expectedReads && reads.every(read => read.postData() === null),
    'no-background-price-or-lookup-retry')
}
module.exports = { cases, exercise }
