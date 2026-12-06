async function execute({ page, setup, login, button, check, rows, result, startHost, stopHost }) {
  const posts = [], path = '/api/v1/ordering/tables/transfer-items', deferred = result.Case !== 'Flow'
  result.Phase = 'login'; await login(setup, true)
  page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname === path) posts.push(request) })
  if (!deferred) {
    await page.locator('select[name=operation]').selectOption('open'); await page.getByLabel('เงินตั้งต้นหรือยอดนับจริง').fill('100')
    await page.getByLabel('ยืนยัน PIN').fill(setup.pin); await button('บันทึกกะทดสอบ').click(); await page.getByText('เปิดกะทดสอบแล้ว', { exact: true }).waitFor()
  }
  result.Phase = 'order-source'; await button('เปิดโต๊ะ Browser table A01').click(); await button('เปิดหน้ารายการ').click()
  await page.getByRole('button', { name: /Browser test item/ }).first().click(); await button('ลงตะกร้า').click()
  for (let quantity = 2; quantity <= 3; quantity++) await page.getByRole('button', { name: /^เพิ่มจำนวน Browser test item/ }).click()
  const submitted = page.waitForResponse(response => response.url().endsWith('/api/v1/ordering/orders'))
  await button('ส่งออเดอร์ 1 รายการ').click(); check((await submitted).status() === 200, 'source-order-accepted')
  await page.getByRole('status').filter({ hasText: 'สาขารับออร์เดอร์แล้ว · Request ID:' }).waitFor(); await button('กลับผังโต๊ะ').click()
  const source = rows('table_sessions')[0].table_session_id, production = JSON.stringify(rows('production_order_snapshots'))
  result.Phase = 'open-destination'; await button('เปิดโต๊ะ Browser table A02').click()
  await page.getByRole('heading', { name: 'โต๊ะ: A02', exact: true }).waitFor()
  await page.getByRole('button', { name: /^A01 / }).click(); await page.getByRole('heading', { name: 'โต๊ะ: A01', exact: true }).waitFor()
  const destination = rows('table_sessions').find(row => row.table_id === 'A02').table_session_id
  const panel = () => page.getByRole('region', { name: 'ย้ายรายการข้ามโต๊ะ', exact: true })
  result.Phase = 'preview'
  await panel().getByRole('option', { name: 'A02', exact: true }).waitFor({ state: 'attached' })
  await panel().getByLabel('โต๊ะรับรายการ').selectOption(destination); await panel().getByLabel('เหตุผลย้ายรายการ').fill('Browser transfer guests')
  await panel().getByLabel('จำนวนย้ายรายการ 1', { exact: true }).fill('1')
  check(await panel().getByRole('button', { name: 'ยืนยันย้ายรายการตามยอดนี้', exact: true }).count() === 0, 'no-commit-before-preview')
  await panel().getByRole('button', { name: 'แสดงยอดทั้งสองโต๊ะก่อนย้าย', exact: true }).click()
  await panel().getByRole('region', { name: 'ยืนยันยอดย้ายรายการ', exact: true }).waitFor()
  await panel().getByRole('heading', { name: 'ต้นทาง A01', exact: true }).waitFor(); await panel().getByRole('heading', { name: 'ปลายทาง A02', exact: true }).waitFor()
  check(rows('transfer_items_commands').length === 0 && rows('order_lines').length === 1, 'preview-is-read-only')
  check(await panel().getByLabel('PIN', { exact: true }).count() === 0, 'no-fresh-pin')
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
  result.Phase = 'observe'
  await panel().getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด', exact: true }).waitFor()
  check(posts.length === (result.Case === 'UnsentReplay' ? 2 : 1), 'only-explicit-commit')
  if (posts.length === 2) check(posts[0].postData() === posts[1].postData(), 'exact-saved-command-replay')
  const body = posts[0].postDataJSON(); check(body.sourceSessionId === source && body.destinationSessionId === destination && /^[0-9A-F]{64}$/.test(body.previewToken), 'bound-confirmed-preview')
  check(rows('transfer_items_commands').length === 1 && rows('transfer_items_lines').length === 1, 'one-immutable-transfer')
  const from = rows('order_lines').filter(line => line.table_session_id === source), to = rows('order_lines').filter(line => line.table_session_id === destination)
  check(from.length === 1 && from[0].active_quantity === 2 && from[0].transferred_quantity === 1 && to.length === 1 && to[0].active_quantity === 1, 'quantity-conserved')
  check(rows('table_sessions').every(session => session.version === 2 && session.status === 'Ordering'), 'both-versions-advanced-and-open')
  check(rows('transfer_notice_events').length === 1 && rows('transfer_notice_outbox').length === 2, 'atomic-cashier-and-station-notices')
  check(JSON.stringify(rows('production_order_snapshots')) === production, 'original-production-immutable')
  await panel().getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด', exact: true }).click()
  await panel().getByText('แคชเชียร์: รอส่งพิมพ์', { exact: true }).waitFor()
  if (!deferred) {
    result.Phase = 'cash-cycle'
    for (const [table, due] of [['A01', 200], ['A02', 100]]) {
      await page.getByRole('button', { name: new RegExp('^' + table + ' ') }).click(); await page.getByRole('heading', { name: 'โต๊ะ: ' + table, exact: true }).waitFor()
      if (table === 'A01') await page.getByText('ย้ายออกแล้ว 1 รายการ', { exact: true }).waitFor()
      await button('ขอชำระเงิน').click(); await page.getByLabel('เงินสดที่รับ').fill(String(due + 10))
      const cash = page.waitForResponse(response => response.url().endsWith('/tables/complete-cash-sale')); await button('ปิดบิลเงินสด (ทดสอบ)').click()
      const response = await cash; check(response.status() === 200, 'cash-accepted'); check((await response.json()).appliedAmount === due, 'cash-total-matches-transfer')
    }
    check(rows('cash_sales').length === 2 && rows('table_sessions').every(session => session.status === 'Completed'), 'both-cash-bills-completed')
  }
  check(JSON.stringify(rows('production_order_snapshots')) === production && rows('transfer_notice_attempts').length === 0 && rows('print_attempts').length === 0 && rows('manual_drawer_events').length === 0, 'no-production-replacement-or-hardware')
  result.State = 'Passed'; result.Phase = 'completed'; result.TransferInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
