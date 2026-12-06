async function execute({ page, setup, login, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const path = '/api/v1/ordering/tables/transfer-items', posts = [], observations = []
  const returning = result.Case === 'ReturnTransfer', uncertain = ['OnwardLostResponse', 'OnwardBranchRestart'].includes(result.Case)
  await login(setup, true)
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === path) posts.push(request)
    if (request.method() === 'GET' && new URL(request.url()).pathname.startsWith(path + '/')) observations.push(request)
  })
  result.Phase = 'open-shift'
  await page.locator('select[name=operation]').selectOption('open'); await page.getByLabel('เงินตั้งต้นหรือยอดนับจริง').fill('100')
  await page.getByLabel('ยืนยัน PIN').fill(setup.pin); await button('บันทึกกะทดสอบ').click(); await page.getByText('เปิดกะทดสอบแล้ว', { exact: true }).waitFor()
  result.Phase = 'source-order'
  await button('เปิดโต๊ะ Browser table A01').click(); await button('เปิดหน้ารายการ').click()
  await page.getByRole('button', { name: /Browser test item/ }).first().click(); await button('ลงตะกร้า').click()
  for (let quantity = 2; quantity <= 3; quantity++) await page.getByRole('button', { name: /^เพิ่มจำนวน Browser test item/ }).click()
  const submitted = page.waitForResponse(response => response.url().endsWith('/api/v1/ordering/orders'))
  await button('ส่งออเดอร์ 1 รายการ').click(); check((await submitted).status() === 200, 'root-order-accepted')
  await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor(); await button('กลับผังโต๊ะ').click()
  const production = JSON.stringify(rows('production_order_snapshots')), originalLine = rows('order_lines')[0]
  for (const table of ['A02', 'A03']) { await button('เปิดโต๊ะ Browser table ' + table).click(); await page.getByRole('heading', { name: 'โต๊ะ: ' + table, exact: true }).waitFor() }
  const session = table => rows('table_sessions').find(value => value.table_id === table).table_session_id
  async function select(table) { await page.getByRole('button', { name: new RegExp('^' + table + ' ') }).click(); await page.getByRole('heading', { name: 'โต๊ะ: ' + table, exact: true }).waitFor() }
  const panel = () => page.getByRole('region', { name: 'ย้ายรายการข้ามโต๊ะ', exact: true })
  async function preview(from, to) {
    await select(from)
    await panel().getByRole('option', { name: to, exact: true }).waitFor({ state: 'attached' })
    await panel().getByLabel('โต๊ะรับรายการ').selectOption(session(to)); await panel().getByLabel('เหตุผลย้ายรายการ').fill('Chain ' + from + ' to ' + to)
    await panel().getByLabel('จำนวนย้ายรายการ 1', { exact: true }).fill('1')
    const before = fingerprint()
    await panel().getByRole('button', { name: 'แสดงยอดทั้งสองโต๊ะก่อนย้าย', exact: true }).click()
    await panel().getByRole('region', { name: 'ยืนยันยอดย้ายรายการ', exact: true }).waitFor()
    check(fingerprint() === before, 'chain-preview-read-only')
  }
  result.Phase = 'first-transfer'; await preview('A01', 'A02')
  const first = page.waitForResponse(response => response.url().endsWith(path) && response.request().method() === 'POST')
  await panel().getByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้', exact: true }).click(); check((await first).status() === 200, 'first-transfer-accepted')
  await page.getByText('ย้ายออกแล้ว 1 รายการ', { exact: true }).waitFor()
  const middleLine = rows('order_lines').find(line => line.table_session_id === session('A02'))
  check(middleLine.order_line_id !== originalLine.order_line_id && middleLine.active_quantity === 1, 'derived-fragment-received')
  const target = returning ? 'A01' : 'A03'
  result.Phase = 'onward-preview'; await preview('A02', target)
  if (uncertain) await page.route('**' + path, async route => { check((await route.fetch()).status() === 200, 'onward-accepted-before-response-loss'); await route.abort('failed') })
  const second = uncertain ? null : page.waitForResponse(response => response.url().endsWith(path) && response.request().method() === 'POST')
  result.Phase = 'onward-commit'; await panel().getByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้', exact: true }).click()
  if (uncertain) {
    await page.getByText('ยังยืนยันผลย้ายรายการไม่ได้ กรุณาตรวจคำสั่งเดิมก่อนทำรายการใหม่', { exact: true }).waitFor(); await page.unroute('**' + path)
    if (result.Case === 'OnwardBranchRestart') { result.Phase = 'onward-branch-restart'; await stopHost(); setup = await startHost(); check(!!setup, 'chain-host-restarted') }
    await page.reload(); await login(setup, false)
    await page.getByText('คำสั่งย้ายรายการเดิมรอยืนยันผล', { exact: true }).waitFor(); check(posts.length === 2, 'chain-reload-never-posts')
    await panel().getByRole('button', { name: 'ตรวจผลย้ายรายการเดิม', exact: true }).click()
    await panel().getByText('คำสั่งย้ายรายการเดิมรอยืนยันผล', { exact: true }).waitFor({ state: 'detached' })
    await panel().getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด', exact: true }).waitFor()
  } else check((await second).status() === 200, 'onward-transfer-accepted')
  result.Phase = 'chain-invariants'
  check(posts.length === 2 && rows('transfer_items_commands').length === 2 && rows('transfer_items_lines').length === 2, 'two-movements-only')
  check(posts[1].postDataJSON().items[0].orderLineId === middleLine.order_line_id, 'onward-selects-derived-identity')
  check(rows('order_lines').reduce((sum, line) => sum + line.active_quantity, 0) === 3, 'chain-conserves-active-quantity')
  const middle = rows('order_lines').find(line => line.order_line_id === middleLine.order_line_id)
  check(middle.active_quantity === 0 && middle.transferred_quantity === 1 && rows('table_sessions').find(value => value.table_id === 'A02').status === 'Ordering', 'empty-middle-stays-open')
  const finalLine = rows('order_lines').find(line => line.table_session_id === session(target) && line.order_line_id !== originalLine.order_line_id)
  check(finalLine.active_quantity === 1 && finalLine.order_line_id !== middleLine.order_line_id && finalLine.unit_price === originalLine.unit_price && finalLine.order_batch_id === originalLine.order_batch_id, 'chain-captured-price-and-batch')
  check(rows('transfer_notice_events').length === 2 && rows('transfer_notice_outbox').length === 4 && JSON.stringify(rows('production_order_snapshots')) === production, 'chain-atomic-notices-original-production')
  if (returning) check(rows('order_lines').filter(line => line.table_session_id === session('A01')).length === 2, 'return-retains-distinct-root-and-fragment')
  async function close(table) {
    await select(table); await page.getByLabel('เหตุผลปิดโต๊ะ', { exact: true }).fill('Chain source emptied')
    await button('ปิดโต๊ะว่าง').click(); await button('ยืนยันปิดโต๊ะว่าง').click(); await page.getByText('ปิดโต๊ะว่างแล้ว', { exact: true }).waitFor()
    check(rows('table_sessions').find(value => value.table_id === table).status === 'Closed', 'chain-explicit-close')
  }
  result.Phase = 'close-middle'; await close('A02'); if (returning) await close('A03')
  result.Phase = 'chain-cash'
  for (const [table, due] of returning ? [['A01', 300]] : [['A01', 200], ['A03', 100]]) {
    await select(table); await button('ขอชำระเงิน').click(); await page.getByLabel('เงินสดที่รับ').fill(String(due + 10))
    const response = page.waitForResponse(value => value.url().endsWith('/tables/complete-cash-sale'))
    await button('ปิดบิลเงินสด (ทดสอบ)').click(); const accepted = await response
    check(accepted.status() === 200 && (await accepted.json()).appliedAmount === due, 'chain-cash-matches-captured-total')
  }
  check(rows('cash_sales').reduce((sum, value) => sum + JSON.parse(value.result_json).AppliedAmount, 0) === 300, 'chain-cash-conserved')
  result.Phase = 'chain-history'
  const beforePosts = posts.length, reads = observations.length; await page.reload(); await login(setup, false)
  check(posts.length === beforePosts && observations.length === reads, 'chain-history-no-automatic-requests')
  const history = page.getByRole('region', { name: 'ประวัติย้ายรายการของฉันบนเครื่องนี้', exact: true }), before = fingerprint()
  await history.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ', exact: true }).click(); await history.getByText('จำนวนคำสั่งในชุดประวัตินี้: 2', { exact: true }).waitFor()
  for (const command of rows('transfer_items_commands')) {
    const article = history.getByRole('article', { name: 'การย้าย ' + command.request_id, exact: true }), receipt = JSON.parse(command.receipt_json)
    await article.getByRole('heading', { name: receipt.Preview.SourceTableId + ' → ' + receipt.Preview.DestinationTableId, exact: true }).waitFor()
    await article.getByRole('button', { name: 'ตรวจรายละเอียดรายการที่ย้าย', exact: true }).click()
    await article.getByText('ราคาสินค้าต่อหน่วยก่อนรวมตัวเลือก: 100.00 บาท', { exact: true }).waitFor()
    await article.getByRole('button', { name: 'ตรวจใบแจ้งของประวัตินี้', exact: true }).click(); await article.getByText('แคชเชียร์: รอส่งพิมพ์', { exact: true }).waitFor()
    check(true, 'chain-history-evidence-readable')
  }
  check(fingerprint() === before && posts.length === 2, 'chain-observation-read-only')
  check(JSON.stringify(rows('production_order_snapshots')) === production && rows('print_attempts').length === 0 && rows('transfer_notice_attempts').length === 0 && rows('manual_drawer_events').length === 0, 'chain-no-production-replacement-or-hardware')
  result.State = 'Passed'; result.Phase = 'completed'; result.TransferInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
