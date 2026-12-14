async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const transfer = rows('transfer_items_commands')[0].request_id, cash = 'CASH-TRANSFER-HISTORY', path = '/api/v1/ordering/transaction-history/cash-sales/' + cash + '/transfers/' + transfer + '/print-evidence'
  const panel = () => page.getByRole('region', { name: 'หลักฐานใบแจ้งย้าย ' + transfer, exact: true }), reads = [], writes = []
  page.on('request', request => { if (new URL(request.url()).pathname.includes('/transfers/' + transfer + '/')) reads.push(request); if (request.method() !== 'GET') writes.push(request) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'notice-host-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  let release = () => {}, observed, delivered
  if (['Malformed', 'SourceFailure'].includes(result.Case)) await page.route('**' + path, async route => {
    if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    const response = await route.fetch(), value = await response.json(); value.jobs[0].host = 'PRIVATE'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) })
  })
  if (result.Case === 'LateRead') {
    let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    await page.route('**' + path, async route => {
      if (held) return route.continue(); held = true; const response = await route.fetch(), value = await response.json(); value.transferEventId = 'TRF-999999'; value.jobs.forEach(j => { j.transferEventId = value.transferEventId }); saw(); await hold
      try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) }) } catch { /* Refresh cancels obsolete evidence. */ } finally { done() }
    })
  }
  result.Phase = 'open-notice-evidence'; const before = fingerprint(), writeCount = writes.length
  const sale = JSON.parse(rows('cash_sales')[0].result_json)
  await button('ประวัติธุรกรรม').click(); await page.getByRole('region', { name: 'รายการธุรกรรมเงินสด', exact: true }).getByRole('button', { name: new RegExp(sale.ReceiptNumber) }).click(); await panel().waitFor()
  check(reads.length === 0, 'notice-read-is-explicit'); await panel().getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย', exact: true }).click()
  if (['Malformed', 'SourceFailure'].includes(result.Case)) { await panel().getByRole('alert').waitFor(); check(await panel().locator('.cash-transfer-print-jobs').count() === 0, 'unproven-notice-fails-closed'); await page.unroute('**' + path); await panel().getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย', exact: true }).click() }
  if (result.Case === 'LateRead') { await observed; await panel().getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย', exact: true }).click() }
  await panel().getByText(/^Transfer TRF-/).waitFor(); check(await panel().locator('.cash-transfer-print-jobs > li').count() === 1, 'original-cashier-job-only')
  const unknown = ['Unknown', 'Incoming', 'Paging', 'BranchRestart', 'StaffIsolation'].includes(result.Case)
  await panel().getByText(unknown ? 'แคชเชียร์ · ไม่ทราบผล ห้ามส่งซ้ำเอง' : 'แคชเชียร์ · รอส่งพิมพ์', { exact: true }).waitFor()
  await panel().getByRole('button', { name: 'อ่านประวัติการส่งงานนี้', exact: true }).click()
  if (unknown) {
    await panel().getByText('จำนวนครั้งในชุดประวัตินี้: ' + (result.Case === 'Paging' ? 21 : 1), { exact: true }).waitFor()
    check(await panel().locator('.cash-transfer-attempts > li').count() === (result.Case === 'Paging' ? 20 : 1), 'bounded-original-attempts')
    if (result.Case === 'Paging') { await panel().getByRole('button', { name: 'อ่านประวัติการส่งใบแจ้งย้ายเพิ่มเติม', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.cash-transfer-attempts')?.children.length === 21); check(await panel().locator('.cash-transfer-attempts > li').count() === 21, 'all-attempt-pages-on-original-job') }
  } else await panel().getByText('ยังไม่มีความพยายามส่งที่บันทึก', { exact: true }).waitFor()
  if (result.Case === 'LateRead') { release(); await delivered; check(!(await panel().textContent()).includes('TRF-999999'), 'late-evidence-cannot-replace-refresh') }
  const proof = await api('GET', path); check(proof?.status === 200 && proof.cache === 'no-store' && !JSON.stringify(proof.body).includes('payload') && !JSON.stringify(proof.body).includes('printerId'), 'sanitized-no-store-proof')
  if (result.Case === 'Incoming') check(proof.body.tableSessionId === 'CASH-TRANSFER-DEST' && proof.body.jobs[0].tableSessionId === 'CASH-TRANSFER-SOURCE', 'incoming-cash-keeps-original-notice-source')
  check(reads.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await panel().getByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน)/ }).count() === 0 && await page.locator('input[type=password]').count() === 0, 'get-only-no-print-or-pin-capability')
  check(fingerprint() === before && writes.length === writeCount && rows('cash_sales').length === 1 && rows('manual_drawer_events').length === 0, 'history-does-not-mutate-or-dispatch')
  result.State = 'Passed'; result.Phase = 'completed'; result.CashTransferPrintInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
