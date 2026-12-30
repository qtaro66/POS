const recovery = require('./browser-transfer-command-recovery.cjs')
const { randomUUID } = require('node:crypto')
async function execute({ page, origin, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const posts = [], historyReads = [], detailReads = [], path = '/api/v1/ordering/tables/transfer-items'
  const recovering = recovery.cases.includes(result.Case)
  const deferred = ['LostResponse', 'UnsentReplay', 'BranchRestart'].includes(result.Case) || (recovering && result.Case.endsWith('Lock'))
  const whole = result.Case === 'WholeMoveClose'
  const paging = result.Case === 'HistoryPaging', repeated = paging || result.Case === 'RepeatedMoves', sourceQuantity = paging ? 12 : 3
  let frozenHistory
  result.Phase = 'login'; await login(setup, true)
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'POST' && pathname === path) posts.push(request)
    if (request.method() === 'GET' && pathname === path + '/history') historyReads.push(request)
    if (request.method() === 'GET' && pathname.startsWith(path + '/') && pathname.endsWith('/details')) detailReads.push(request)
  })
  async function observeHistory() {
    result.Phase = 'history-after-reload'
    const postCount = posts.length, readCount = historyReads.length, detailCount = detailReads.length, saved = rows('transfer_items_commands')
    await page.reload(); await login(setup, false)
    const history = page.getByRole('region', { name: 'ประวัติย้ายรายการของฉันบนเครื่องนี้', exact: true })
    await history.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ', exact: true }).waitFor()
    check(posts.length === postCount && historyReads.length === readCount && detailReads.length === detailCount, 'history-reload-never-posts-or-auto-reads')
    const before = fingerprint()
    await history.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ', exact: true }).click()
    await history.getByText('จำนวนคำสั่งในชุดประวัตินี้: ' + saved.length, { exact: true }).waitFor()
    const ordered = [...saved].reverse(), seen = new Set()
    let expectedReads = readCount + 1
    for (let offset = 0; offset < ordered.length; offset += 10) {
      const members = ordered.slice(offset, offset + 10)
      await history.getByRole('article', { name: 'การย้าย ' + members[0].request_id, exact: true }).waitFor()
      check(await history.getByRole('article').count() === members.length, 'history-page-size')
      for (const record of members) {
        const article = history.getByRole('article', { name: 'การย้าย ' + record.request_id, exact: true }), receipt = JSON.parse(record.receipt_json)
        await article.getByRole('heading', { name: 'A01 → A02', exact: true }).waitFor()
        const amounts = ['SourceBefore', 'SourceAfter', 'DestinationBefore', 'DestinationAfter'].map(key => receipt.Preview[key].AmountDue.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
        await article.getByRole('row', { name: 'ยอดชำระ ' + amounts.join(' '), exact: true }).waitFor()
        check(!seen.has(record.request_id), 'history-displayed-frozen-totals-once'); seen.add(record.request_id)
        const response = page.waitForResponse(value => new URL(value.url()).pathname === path + '/' + record.request_id + '/details')
        await article.getByRole('button', { name: 'ตรวจรายละเอียดรายการที่ย้าย', exact: true }).click()
        const received = await response; check(received.status() === 200, 'captured-item-details-accepted')
        const body = await received.json(), snapshots = rows('transfer_items_lines').filter(line => line.request_id === record.request_id)
        check(body.lines.length === snapshots.length, 'captured-item-details-complete')
        const region = article.getByRole('region', { name: 'รายละเอียดรายการที่ย้าย', exact: true })
        for (const line of body.lines) {
          const snapshot = JSON.parse(snapshots.find(value => value.source_line_id === line.allocation.sourceOrderLineId).original_snapshot_json)
          check(line.unitPrice === snapshot.UnitPrice && line.sellableItemId === snapshot.SellableItemId && line.fulfillmentType === snapshot.FulfillmentType && line.comment === snapshot.Comment &&
            line.options.length === snapshot.Options.length && line.options.every((option, index) => option.optionId === snapshot.Options[index].OptionId && option.unitPrice === snapshot.Options[index].UnitPrice && option.quantityPerItem === snapshot.Options[index].QuantityPerItem && option.displayName === snapshot.Options[index].DisplayName), 'captured-item-metadata-matches-immutable-snapshot')
          await region.getByText('ราคาสินค้าต่อหน่วยก่อนรวมตัวเลือก: ' + snapshot.UnitPrice.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' บาท', { exact: true }).waitFor()
          await region.getByText('หมายเหตุที่บันทึก: ' + (snapshot.Comment ?? 'ไม่มี'), { exact: true }).waitFor()
          await region.getByText((snapshot.FulfillmentType === 'DineIn' ? 'ทานที่ร้าน' : 'กลับบ้าน') + ' · ย้าย ' + line.allocation.movedQuantity + ' · เหลือ ' + line.allocation.remainingQuantity, { exact: true }).waitFor()
        }
      }
      if (offset + 10 < ordered.length) { expectedReads++; await history.getByRole('button', { name: 'ดูการย้ายก่อนหน้า', exact: true }).click() }
    }
    check(seen.size === saved.length && await history.getByRole('button', { name: 'ดูการย้ายก่อนหน้า', exact: true }).count() === 0, 'history-complete-after-reload')
    const first = history.getByRole('article').first()
    await first.getByRole('button', { name: 'ตรวจใบแจ้งของประวัตินี้', exact: true }).click()
    await first.getByText('แคชเชียร์: รอส่งพิมพ์', { exact: true }).waitFor()
    check(posts.length === postCount && historyReads.length === expectedReads && fingerprint() === before, 'history-and-notice-observation-read-only')
    check(await history.getByRole('button', { name: /ยืนยัน|ส่งซ้ำ|พิมพ์/ }).count() === 0, 'history-no-command-or-print-controls')
    await history.getByLabel('กรองตาม Session', { exact: true }).fill(source)
    check(await history.getByRole('article').count() === 0 && historyReads.length === expectedReads, 'changed-filter-hides-old-result-without-read')
    await history.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ', exact: true }).click()
    await history.getByText('จำนวนคำสั่งในชุดประวัตินี้: ' + saved.length, { exact: true }).waitFor()
    check(new URL(historyReads.at(-1).url()).searchParams.get('tableSessionId') === source, 'history-session-filter-transport')
    await history.getByLabel('กรองตามเลขคำสั่งย้าย', { exact: true }).fill(ordered[0].request_id)
    await history.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ', exact: true }).click()
    await history.getByText('จำนวนคำสั่งในชุดประวัตินี้: 1', { exact: true }).waitFor()
    await history.getByRole('article', { name: 'การย้าย ' + ordered[0].request_id, exact: true }).waitFor()
    check(await history.getByRole('article').count() === 1 && new URL(historyReads.at(-1).url()).searchParams.get('commandRequestId') === ordered[0].request_id, 'history-command-filter-exact')
    await history.getByLabel('กรองตาม Session', { exact: true }).fill('OTHER-HISTORY-SESSION')
    await history.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ', exact: true }).click()
    await history.getByText('จำนวนคำสั่งในชุดประวัตินี้: 0', { exact: true }).waitFor()
    await history.getByText('ไม่พบประวัติตรงกับตัวกรองนี้', { exact: true }).waitFor()
    check(await history.getByRole('article').count() === 0, 'history-filter-intersection-empty')
    await history.getByRole('button', { name: 'ล้างตัวกรองประวัติ', exact: true }).click()
    check(posts.length === postCount && historyReads.length === expectedReads + 3 && detailReads.length === detailCount + saved.length && fingerprint() === before, 'filtered-history-and-item-details-read-only')
  }
  if (!deferred) {
    await page.locator('select[name=operation]').selectOption('open'); await page.getByLabel('เงินตั้งต้นหรือยอดนับจริง').fill('100')
    await page.getByLabel('ยืนยัน PIN').fill(setup.pin); await button('บันทึกกะทดสอบ').click(); await page.getByText('เปิดกะทดสอบแล้ว', { exact: true }).waitFor()
  }
  result.Phase = 'order-source'; await button('เปิดโต๊ะ Browser table A01').click(); await button('เปิดหน้ารายการ').click()
  await page.getByRole('button', { name: /Browser test item/ }).first().click(); await button('ลงตะกร้า').click()
  for (let quantity = 2; quantity <= sourceQuantity; quantity++) await page.getByRole('button', { name: /^เพิ่มจำนวน Browser test item/ }).click()
  if (result.Case === 'Flow') {
    const article = page.getByRole('article', { name: 'รายการ 1: Browser test item', exact: true })
    await article.locator('details > summary').click()
    await article.getByLabel('หมายเหตุ', { exact: true }).fill('Transfer note')
    await article.getByRole('button', { name: 'ใช้หมายเหตุ', exact: true }).click()
    await page.getByLabel('รับสินค้า Browser test item', { exact: true }).selectOption('Takeaway')
  }
  const submitted = page.waitForResponse(response => response.url().endsWith('/api/v1/ordering/orders'))
  await button('ส่งออเดอร์ 1 รายการ').click(); check((await submitted).status() === 200, 'source-order-accepted')
  await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor(); await button('กลับผังโต๊ะ').click()
  const source = rows('table_sessions')[0].table_session_id, production = JSON.stringify(rows('production_order_snapshots'))
  result.Phase = 'open-destination'; await button('เปิดโต๊ะ Browser table A02').click()
  await page.getByRole('heading', { name: 'โต๊ะ: A02', exact: true }).waitFor()
  await page.getByRole('button', { name: /^A01 / }).click(); await page.getByRole('heading', { name: 'โต๊ะ: A01', exact: true }).waitFor()
  const destination = rows('table_sessions').find(row => row.table_id === 'A02').table_session_id
  const panel = () => page.getByRole('region', { name: 'ย้ายรายการข้ามโต๊ะ', exact: true })
  async function prepare() {
    result.Phase = 'preview'
    await panel().getByRole('option', { name: 'A02', exact: true }).waitFor({ state: 'attached' })
    await panel().getByLabel('โต๊ะรับรายการ').selectOption(destination); await panel().getByLabel('เหตุผลย้ายรายการ').fill('Browser transfer guests')
    await panel().getByLabel('จำนวนย้ายรายการ 1', { exact: true }).fill(whole ? '3' : '1')
    check(await panel().getByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้', exact: true }).count() === 0, 'no-commit-before-preview')
    const previewResponse = page.waitForResponse(response => response.url().endsWith(path + '/preview'))
    await panel().getByRole('button', { name: 'แสดงยอดทั้งสองโต๊ะก่อนย้าย', exact: true }).click()
    let previewRequest = (await previewResponse).request().postDataJSON()
    await panel().getByRole('region', { name: 'ยืนยันยอดย้ายรายการ', exact: true }).waitFor()
    await panel().getByRole('heading', { name: 'ต้นทาง A01', exact: true }).waitFor(); await panel().getByRole('heading', { name: 'ปลายทาง A02', exact: true }).waitFor()
    if (result.Case === 'Flow') {
      const review = panel().getByRole('region', { name: 'ยืนยันยอดย้ายรายการ', exact: true })
      const choice = panel().getByRole('group', { name: /รายการ 1: Browser test item/ })
      for (const region of [choice, review]) {
        check(await region.getByText('กลับบ้าน', { exact: true }).isVisible() &&
          await region.getByText('หมายเหตุ: Transfer note', { exact: true }).isVisible(), 'transfer-fulfillment-and-note-visible')
      }
      check(await review.getByText('ย้าย 1 จาก 3 · เหลือ 2', { exact: true }).isVisible() &&
        await review.getByText('เหตุผล: Browser transfer guests', { exact: true }).isVisible() &&
        previewRequest.items[0].notifyQuantity === 1, 'review-before-transfer')
      const reason = panel().getByLabel('เหตุผลย้ายรายการ')
      await reason.fill('Different reason')
      await reason.fill('Browser transfer guests')
      check(await review.count() === 0 && posts.length === 0, 'reverted-reason-cannot-resurrect-preview')
      const fresh = page.waitForResponse(response => response.url().endsWith(path + '/preview'))
      await panel().getByRole('button', { name: 'แสดงยอดทั้งสองโต๊ะก่อนย้าย', exact: true }).click()
      const next = (await fresh).request().postDataJSON()
      await review.waitFor()
      check(next.commandRequestId !== previewRequest.commandRequestId && posts.length === 0, 'renewed-preview-fresh-identity-before-commit')
      previewRequest = next
    }
    check(rows('transfer_items_commands').length === 0 && rows('order_lines').length === 1, 'preview-is-read-only')
    check(await panel().getByLabel('PIN', { exact: true }).count() === 0, 'no-fresh-pin')
    return previewRequest
  }
  const previewRequest = await prepare()
  const recover = () => recovery.exercise({ page, origin, button, check, result, rows, fingerprint, path, panel, posts, prepare, resume: () => login(setup, false) })
  if (result.Case === 'StalePreview' || result.Case === 'RejectedCleanup') {
    result.Phase = 'competing-transfer'
    const competing = { ...previewRequest, commandRequestId: randomUUID() }
    const preview = await api('POST', path + '/preview', competing)
    check(preview?.status === 200, 'competing-preview-accepted')
    const receipt = await api('POST', path, { ...competing, previewToken: preview.body.previewToken })
    check(receipt?.status === 200, 'competing-transfer-accepted')
    const before = fingerprint(), stale = page.waitForResponse(response => response.url().endsWith(path) && response.request().method() === 'POST')
    if (result.Case === 'RejectedCleanup') await recover()
    else await panel().getByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้', exact: true }).click()
    const rejected = await stale
    check(rejected.status() === 409 && (await rejected.json()).errorCode === 'TableVersionConflict', 'stale-preview-rejected')
    await panel().getByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้', exact: true }).waitFor({ state: 'detached' })
    check(fingerprint() === before, 'stale-preview-no-business-write')
    check(await panel().getByText('คำสั่งย้ายรายการเดิมรอยืนยันผล', { exact: true }).count() === 0, 'definitive-rejection-clears-intent')
    await page.reload(); await login(setup, false)
    check(posts.length === 2, 'stale-reload-never-reposts')
    await page.getByRole('button', { name: /^A01 / }).click(); await page.getByRole('heading', { name: 'โต๊ะ: A01', exact: true }).waitFor()
    check(rows('transfer_items_commands').length === 1 && rows('transfer_items_lines').length === 1, 'only-competing-command-committed')
    check(rows('order_lines').find(line => line.table_session_id === source).active_quantity === 2 && rows('order_lines').find(line => line.table_session_id === destination).active_quantity === 1, 'stale-preserves-competing-quantities')
    check(rows('table_sessions').every(session => session.version === 2 && session.status === 'Ordering') && rows('transfer_notice_events').length === 1 && rows('transfer_notice_outbox').length === 2, 'stale-preserves-versions-and-notices')
    await observeHistory()
    check(JSON.stringify(rows('production_order_snapshots')) === production && rows('transfer_notice_attempts').length === 0 && rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0, 'stale-no-production-or-hardware')
    result.State = 'Passed'; result.Phase = 'completed'; result.TransferInvariantsPreserved = true; result.HardwareFree = true
    return
  }
  const originalReceipt = result.Case === 'DuplicateReplay'
    ? page.waitForResponse(response => response.url().endsWith(path) && response.request().method() === 'POST').then(response => response.json()) : null
  if (recovering) await recover()
  else {
    if (deferred) await page.route('**' + path, async route => { if (result.Case !== 'UnsentReplay') check((await route.fetch()).status() === 200, 'accepted-before-response-loss'); await route.abort('failed') })
    result.Phase = 'commit'; await panel().getByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้', exact: true }).click()
    if (deferred) {
      await page.getByText('ยังยืนยันผลย้ายรายการไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่', { exact: true }).waitFor(); await page.unroute('**' + path)
      check(posts.length === 1 && rows('transfer_items_commands').length === (result.Case === 'UnsentReplay' ? 0 : 1), 'lost-versus-unsent')
      if (result.Case === 'BranchRestart') { result.Phase = 'branch-restart'; await stopHost(); setup = await startHost(); check(!!setup, 'host-restarted') }
      await page.reload(); await login(setup, false)
      result.Phase = 'recover'; await page.getByText('คำสั่งย้ายรายการเดิมรอยืนยันผล', { exact: true }).waitFor(); check(posts.length === 1, 'reload-never-posts')
      await panel().getByRole('button', { name: 'ตรวจผลย้ายรายการเดิม', exact: true }).click()
      if (result.Case === 'UnsentReplay') {
        await page.getByText('ยังไม่พบคำสั่งเดิม ยืนยันส่งคำสั่งเดิมซ้ำได้ ห้ามสร้างคำสั่งใหม่แทน', { exact: true }).waitFor(); check(posts.length === 1, '404-never-posts')
        await panel().getByRole('button', { name: 'ยืนยันส่งคำสั่งย้ายรายการเดิมซ้ำ', exact: true }).click()
      }
    }
  }
  result.Phase = 'observe'
  await panel().getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด', exact: true }).waitFor()
  check(posts.length === (['UnsentReplay', 'ReplayTimeout', 'ReplayLock'].includes(result.Case) ? 2 : 1), 'only-explicit-commit')
  if (posts.length === 2) check(posts[0].postData() === posts[1].postData(), 'exact-saved-command-replay')
  const body = posts[0].postDataJSON(); check(body.sourceSessionId === source && body.destinationSessionId === destination && /^[0-9A-F]{64}$/.test(body.previewToken), 'bound-confirmed-preview')
  check(rows('transfer_items_commands').length === 1 && rows('transfer_items_lines').length === 1, 'one-immutable-transfer')
  const from = rows('order_lines').filter(line => line.table_session_id === source), to = rows('order_lines').filter(line => line.table_session_id === destination)
  check(from.length === 1 && from[0].active_quantity === (whole ? 0 : sourceQuantity - 1) && from[0].transferred_quantity === (whole ? sourceQuantity : 1) && to.length === 1 && to[0].active_quantity === (whole ? sourceQuantity : 1), 'quantity-conserved')
  check(rows('table_sessions').every(session => session.version === 2 && session.status === 'Ordering'), 'both-versions-advanced-and-open')
  check(rows('transfer_notice_events').length === 1 && rows('transfer_notice_outbox').length === 2, 'atomic-cashier-and-station-notices')
  check(JSON.stringify(rows('production_order_snapshots')) === production, 'original-production-immutable')
  await panel().getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด', exact: true }).click()
  await panel().getByText('แคชเชียร์: รอส่งพิมพ์', { exact: true }).waitFor()
  if (result.Case === 'DuplicateReplay') {
    result.Phase = 'duplicate-replay'
    const before = fingerprint(), replay = await api('POST', path, body)
    const original = await originalReceipt
    check(replay?.status === 200 && JSON.stringify(replay.body) === JSON.stringify(original), 'exact-replay-original-receipt')
    check(fingerprint() === before, 'exact-replay-no-duplicate-side-effects')
    const conflict = await api('POST', path, { ...body, reason: 'Conflicting browser reason' })
    check(conflict?.status === 409 && conflict.body.errorCode === 'RequestIdConflict', 'changed-body-id-conflict')
    check(fingerprint() === before, 'conflict-no-business-write')
    const recovered = await api('GET', path + '/' + body.commandRequestId)
    check(recovered?.status === 200 && JSON.stringify(recovered.body) === JSON.stringify(original), 'owner-get-original-receipt')
    check(fingerprint() === before, 'receipt-read-is-read-only')
  }
  if (repeated) {
    result.Phase = 'repeat-until-empty'
    for (let count = 2; count <= sourceQuantity; count++) {
      await panel().getByRole('option', { name: 'A02', exact: true }).waitFor({ state: 'attached' })
      await panel().getByLabel('โต๊ะรับรายการ').selectOption(destination)
      await panel().getByLabel('เหตุผลย้ายรายการ').fill('Browser repeated transfer ' + count)
      await panel().getByLabel('จำนวนย้ายรายการ 1', { exact: true }).fill('1')
      const before = fingerprint()
      await panel().getByRole('button', { name: 'แสดงยอดทั้งสองโต๊ะก่อนย้าย', exact: true }).click()
      await panel().getByRole('region', { name: 'ยืนยันยอดย้ายรายการ', exact: true }).waitFor()
      check(fingerprint() === before, 'repeated-preview-read-only')
      const committed = page.waitForResponse(response => response.url().endsWith(path) && response.request().method() === 'POST')
      await panel().getByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้', exact: true }).click()
      check((await committed).status() === 200, 'repeated-transfer-accepted')
      // Pending intent hides confirmation before the accepted detail refresh completes.
      await page.getByText('ย้ายออกแล้ว ' + count + ' รายการ', { exact: true }).waitFor()
      check(rows('order_lines').filter(line => line.table_session_id === source)[0].active_quantity === sourceQuantity - count, 'source-progressively-decreases')
      check(rows('order_lines').filter(line => line.table_session_id === destination).reduce((sum, line) => sum + line.active_quantity, 0) === count, 'destination-progressively-increases')
      if (paging && count === 11) {
        result.Phase = 'history-freeze-before-append'
        const history = page.getByRole('region', { name: 'ประวัติย้ายรายการของฉันบนเครื่องนี้', exact: true }), beforeHistory = fingerprint()
        await history.getByLabel('กรองตาม Session', { exact: true }).fill(source)
        const response = page.waitForResponse(value => new URL(value.url()).pathname === path + '/history')
        await history.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ', exact: true }).click(); frozenHistory = await (await response).json()
        await history.getByText('จำนวนคำสั่งในชุดประวัตินี้: 11', { exact: true }).waitFor()
        check(frozenHistory.totalCount === 11 && frozenHistory.items.length === 10 && frozenHistory.nextCursor !== null && await history.getByRole('article').count() === 10 && new URL(historyReads.at(-1).url()).searchParams.get('tableSessionId') === source && fingerprint() === beforeHistory, 'history-first-page-frozen-read-only')
      }
      if (paging && count === 12) {
        result.Phase = 'history-page-after-append'
        const history = page.getByRole('region', { name: 'ประวัติย้ายรายการของฉันบนเครื่องนี้', exact: true }), beforeHistory = fingerprint()
        const response = page.waitForResponse(value => new URL(value.url()).pathname === path + '/history')
        await history.getByRole('button', { name: 'ดูการย้ายก่อนหน้า', exact: true }).click(); const tail = await (await response).json()
        await history.getByRole('article', { name: 'การย้าย ' + tail.items[0].request.commandRequestId, exact: true }).waitFor()
        check(tail.totalCount === 11 && tail.highWatermark === frozenHistory.highWatermark && tail.items.length === 1 && tail.nextCursor === null && !frozenHistory.items.some(item => item.request.commandRequestId === tail.items[0].request.commandRequestId), 'history-next-page-excludes-appended-command')
        const refreshed = page.waitForResponse(value => new URL(value.url()).pathname === path + '/history')
        await history.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ', exact: true }).click(); const latest = await (await refreshed).json()
        await history.getByText('จำนวนคำสั่งในชุดประวัตินี้: 12', { exact: true }).waitFor()
        check(latest.totalCount === 12 && latest.highWatermark > frozenHistory.highWatermark && fingerprint() === beforeHistory, 'history-refresh-includes-append-without-writes')
      }
    }
    check(new Set(posts.map(post => post.postDataJSON().commandRequestId)).size === sourceQuantity && rows('transfer_items_commands').length === sourceQuantity && rows('transfer_items_lines').length === sourceQuantity, 'distinct-immutable-transfer-lineage')
    check(rows('transfer_notice_events').length === sourceQuantity && rows('transfer_notice_outbox').length === sourceQuantity * 2 && rows('table_sessions').every(session => session.version === sourceQuantity + 1 && session.status === 'Ordering'), 'repeated-atomic-notices-and-versions')
  }
  if (whole || repeated) {
    result.Phase = 'close-empty-source'
    check(rows('table_sessions').find(session => session.table_session_id === source).status === 'Ordering', 'empty-source-stays-open')
    check(rows('order_lines').find(line => line.table_session_id === source).transferred_quantity === sourceQuantity, 'all-source-quantity-accounted')
    result.Phase = 'close-source-reason'
    await page.getByLabel('เหตุผลปิดโต๊ะ', { exact: true }).fill('All items transferred to A02')
    result.Phase = 'close-source-preview'; await button('ปิดโต๊ะว่าง').click()
    result.Phase = 'close-source-confirm'; await button('ยืนยันปิดโต๊ะว่าง').click()
    result.Phase = 'close-source-result'; await page.getByText('ปิดโต๊ะว่างแล้ว', { exact: true }).waitFor()
    check(rows('table_sessions').find(session => session.table_session_id === source).status === 'Closed', 'source-explicitly-closed')
    check(rows('table_sessions').find(session => session.table_session_id === destination).status === 'Ordering', 'destination-remains-open')
  }
  if (!deferred) {
    result.Phase = 'cash-cycle'
    const bills = whole || repeated ? [['A02', sourceQuantity * 100]] : [['A01', 200], ['A02', 100]]
    for (const [table, due] of bills) {
      await page.getByRole('button', { name: new RegExp('^' + table + ' ') }).click(); await page.getByRole('heading', { name: 'โต๊ะ: ' + table, exact: true }).waitFor()
      if (table === 'A01') await page.getByText('ย้ายออกแล้ว 1 รายการ', { exact: true }).waitFor()
      await button('ขอชำระเงิน').click(); await page.getByLabel('เงินสดที่รับ').fill(String(due + 10))
      const cash = page.waitForResponse(response => response.url().endsWith('/tables/complete-cash-sale')); await button('ปิดบิลเงินสด (ทดสอบ)').click()
      const response = await cash; check(response.status() === 200, 'cash-accepted'); check((await response.json()).appliedAmount === due, 'cash-total-matches-transfer')
    }
    check(rows('cash_sales').length === bills.length && rows('cash_sales').reduce((sum, sale) => sum + JSON.parse(sale.result_json).AppliedAmount, 0) === sourceQuantity * 100, 'cash-total-conserved')
    check(rows('table_sessions').filter(session => session.status === 'Completed').length === bills.length, 'resulting-cash-bills-completed')
  }
  await observeHistory()
  check(JSON.stringify(rows('production_order_snapshots')) === production && rows('transfer_notice_attempts').length === 0 && rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0, 'no-production-replacement-or-hardware')
  result.State = 'Passed'; result.Phase = 'completed'; result.TransferInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
