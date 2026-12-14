async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const root = '11111111-2222-4333-8444-555555555555', transfer = rows('transfer_items_commands')[0].request_id
  const original = rows('transfer_notice_outbox').find(j => !j.print_job_id.startsWith('notice-copy:') && j.target_station_id === null).print_job_id
  const path = '/api/v1/ordering/transaction-history/cancelled-bills/' + root + '/transfers/' + transfer
  const proofPath = path + '/print-evidence', copiesPath = path + '/print-jobs/' + original + '/copies'
  const panel = () => page.getByRole('region', { name: 'หลักฐานใบแจ้งย้ายของบิลยกเลิก ' + transfer, exact: true })
  const copyPanel = () => panel().getByRole('region', { name: 'ประวัติสำเนาบิลยกเลิกงาน ' + original, exact: true })
  const copies = () => copyPanel().locator('.cash-transfer-copies > li')
  const reads = [], writes = []
  page.on('request', r => { if (new URL(r.url()).pathname.startsWith(path)) reads.push(r); if (r.method() !== 'GET') writes.push(r) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'host-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  if (result.Case === 'TableReuse') {
    check(rows('table_sessions').some(s => s.table_session_id === 'NEW-CANCELLED-ROUND') && rows('table_sessions').some(s => s.table_session_id === 'CANCEL-TRANSFER-SOURCE'), 'old-finalization-survives-table-reuse')
  }
  const malformed = ['Malformed', 'SourceFailure'].includes(result.Case)
  if (malformed) await page.route('**' + proofPath, async route => {
    if (result.Case === 'SourceFailure') return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    const response = await route.fetch(), value = await response.json(); value.paymentRequestId = 'PRIVATE'
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) })
  })
  let release = () => {}, observed, delivered
  const late = ['LateOriginal', 'LateCopies', 'LateAttempts'].includes(result.Case)
  if (late) {
    let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    const pattern = result.Case === 'LateOriginal' ? '**' + proofPath : result.Case === 'LateCopies' ? '**' + copiesPath + '?*' : '**' + copiesPath + '/*/attempts?*'
    await page.route(pattern, async route => {
      if (held) return route.continue(); held = true; const response = await route.fetch(), v = await response.json()
      if (result.Case === 'LateOriginal') { v.transferEventId = 'TRF-999999'; v.jobs.forEach(j => { j.transferEventId = v.transferEventId }) }
      else if (result.Case === 'LateCopies') v.items[0].reason = 'OLD-COPY'
      else v.history.items[0].printAttemptId = 'OLD-ATTEMPT'
      saw(); await hold
      try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) }) } catch { /* An explicit refresh cancels obsolete reads. */ } finally { done() }
    })
  }
  result.Phase = 'open-investigation'; const before = fingerprint(), writeCount = writes.length
  await button('ประวัติธุรกรรม').click(); await button('ดูบิลยกเลิก ' + root).click(); await panel().waitFor()
  check(reads.length === 0, 'original-evidence-explicit')
  const loadProof = () => panel().getByRole('button', { name: 'อ่านหลักฐานใบแจ้งย้าย', exact: true }).click()
  const loadCopies = () => copyPanel().getByRole('button', { name: 'อ่านประวัติสำเนาใบแจ้งย้าย', exact: true }).click()
  await loadProof()
  if (malformed) { await panel().getByRole('alert').waitFor(); check(await panel().locator('.cash-transfer-print-jobs').count() === 0, 'unproven-original-never-displays'); await page.unroute('**' + proofPath); await loadProof() }
  if (result.Case === 'LateOriginal') { await observed; await loadProof() }
  await panel().getByText(/^Transfer TRF-/).waitFor()
  const originalCount = result.Case === 'QueuedOriginal' ? 0 : result.Case === 'PagingOriginal' ? 21 : 1
  await panel().getByRole('button', { name: 'อ่านประวัติการส่งงานนี้', exact: true }).click()
  await panel().getByText('จำนวนครั้งในชุดประวัตินี้: ' + originalCount, { exact: true }).waitFor()
  check(await panel().locator('.cash-transfer-attempts > li').count() === Math.min(originalCount, 20), 'original-attempt-identity-and-bound')
  if (result.Case === 'PagingOriginal') { await panel().getByRole('button', { name: 'อ่านประวัติการส่งใบแจ้งย้ายเพิ่มเติม', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.cash-transfer-attempts')?.children.length === 21); check(await panel().locator('.cash-transfer-attempts > li').count() === 21, 'original-full-traversal') }
  check(!reads.some(r => new URL(r.url()).pathname === copiesPath), 'copies-explicit')
  await loadCopies()
  if (result.Case === 'LateCopies') { await observed; await loadCopies() }
  if (['Empty', 'QueuedOriginal'].includes(result.Case)) {
    await copyPanel().getByText('ยังไม่มีสำเนาใบแจ้งย้ายที่บันทึกสำหรับงานต้นฉบับนี้', { exact: true }).waitFor()
    check(rows('transfer_notice_reprints').length === 0, 'valid-empty-copies')
  } else {
    await copyPanel().getByText(/^เหตุผลเดิม: Recorded copy reason/).first().waitFor()
    check((await copyPanel().textContent()).includes('COPY-FIXTURE-DEVICE') && (await copyPanel().textContent()).includes('ตรวจเครื่องและยอมรับความเสี่ยงพิมพ์ซ้ำ'), 'recorded-audit-facts')
    if (result.Case === 'PagingCopies') { check(await copies().count() === 20, 'copy-first-page-bound'); await copyPanel().getByRole('button', { name: 'อ่านประวัติสำเนาเพิ่มเติม', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.cash-transfer-copies')?.children.length === 21); check(await copies().count() === 21, 'copy-full-traversal') }
    const loadChild = () => copies().first().getByRole('button', { name: 'อ่านประวัติการส่งของสำเนานี้', exact: true }).click()
    await loadChild()
    if (result.Case === 'LateAttempts') { await observed; await loadCopies(); await copyPanel().getByText(/^เหตุผลเดิม: Recorded copy reason/).waitFor(); await loadChild() }
    const unknown = ['Unknown', 'Incoming', 'PagingAttempts', 'LateAttempts', 'BranchRestart', 'StaffIsolation'].includes(result.Case), count = unknown ? result.Case === 'PagingAttempts' ? 21 : 1 : 0
    await copies().first().getByText('จำนวนครั้งในชุดประวัติสำเนา: ' + count, { exact: true }).waitFor()
    check(await copyPanel().locator('.cash-copy-attempts > li').count() === Math.min(count, 20), 'copy-attempt-identity-and-bound')
    if (unknown) check((await copies().first().textContent()).includes('ไม่ทราบผล ห้ามส่งซ้ำเอง'), 'unknown-never-authorizes-retry')
    if (result.Case === 'PagingAttempts') { await copyPanel().getByRole('button', { name: 'อ่านประวัติการส่งสำเนาเพิ่มเติม', exact: true }).click(); await page.waitForFunction(() => document.querySelector('.cash-copy-attempts')?.children.length === 21); check(await copyPanel().locator('.cash-copy-attempts > li').count() === 21, 'child-full-traversal') }
  }
  if (late) { release(); await delivered; const text = await panel().textContent(); check(!text.includes('TRF-999999') && !text.includes('OLD-COPY') && !text.includes('OLD-ATTEMPT'), 'late-read-never-replaces-current-parent') }
  const proof = await api('GET', proofPath), list = await api('GET', copiesPath + '?limit=20')
  check(proof?.status === 200 && list?.status === 200 && proof.cache === 'no-store' && list.cache === 'no-store' && proof.body.commandRequestId === root && Number.isSafeInteger(proof.body.finalizationVersion), 'true-cancelled-root-and-no-store')
  check(!JSON.stringify([proof.body, list.body]).match(/paymentRequestId|payload|previewToken|printerId/), 'no-payment-or-print-capabilities')
  if (result.Case === 'Incoming') check(proof.body.tableSessionId === 'CANCEL-TRANSFER-DEST' && list.body.noticeTableSessionId === 'CANCEL-TRANSFER-SOURCE', 'cancelled-destination-and-original-source-distinct')
  check(reads.every(r => r.method() === 'GET' && r.postData() === null && !new URL(r.url()).searchParams.has('pin')) && await panel().getByRole('button', { name: /^(พิมพ์|ส่งซ้ำ|ยืนยัน|คืนเงิน)/ }).count() === 0 && await page.locator('input[type=password]').count() === 0, 'get-only-no-pin-or-print-controls')
  check(fingerprint() === before && writes.length === writeCount && rows('cash_sales').length === 0 && rows('manual_drawer_events').length === 0, 'no-business-ledger-render-or-dispatch-writes')
  result.State = 'Passed'; result.Phase = 'completed'; result.CancelledTransferInvestigationInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
