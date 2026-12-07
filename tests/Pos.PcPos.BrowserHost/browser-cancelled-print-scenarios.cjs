async function execute({ page, setup, login, api, button, check, rows, fingerprint, result, startHost, stopHost }) {
  const id = '11111111-2222-4333-8444-555555555555', prefix = '/api/v1/ordering/transaction-history/cancelled-bills/' + id + '/production-orders/', reads = [], writes = []
  const panel = () => page.getByRole('region', { name: 'หลักฐานงานพิมพ์บิลยกเลิก', exact: true })
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith(prefix) && new URL(request.url()).pathname.includes('/print-evidence')) reads.push(request); if (request.method() !== 'GET') writes.push(request) })
  result.Phase = 'fixture-login'; await login(setup, true)
  if (result.Case === 'BranchRestart') { await stopHost(); setup = await startHost(); check(!!setup, 'print-host-restarted'); await page.reload(); await login(setup, false) }
  if (result.Case === 'StaffIsolation') { await button('ล็อกหน้าจอ').click(); await login({ ...setup, pin: '000001' }, false) }
  const pattern = '**' + prefix + '**/print-evidence**', badJob = ['MalformedJob', 'JobFailure'].includes(result.Case), badAttempt = ['MalformedAttempt', 'AttemptFailure'].includes(result.Case)
  let release = () => {}, observed, delivered
  if (badJob || badAttempt) {
    await page.route(pattern, async route => {
      const attempt = new URL(route.request().url()).pathname.endsWith('/attempts'); if (attempt !== badAttempt) return route.continue()
      if (['JobFailure', 'AttemptFailure'].includes(result.Case)) return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      const response = await route.fetch(), value = await response.json(); if (attempt) value.items[0].workerId = 'PRIVATE'; else value.job.printerAddress = 'PRIVATE'; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) })
    })
  }
  if (['LateJob', 'LateAttempt'].includes(result.Case)) {
    let saw, done, held = false; observed = new Promise(resolve => { saw = resolve }); delivered = new Promise(resolve => { done = resolve }); const hold = new Promise(resolve => { release = resolve })
    await page.route(pattern, async route => {
      const attempt = new URL(route.request().url()).pathname.endsWith('/attempts'); if (held || attempt !== (result.Case === 'LateAttempt')) return route.continue()
      held = true; const response = await route.fetch(); saw(); await hold
      try { await route.fulfill({ response }) } catch { /* Canceled obsolete evidence read. */ } finally { done() }
    })
  }
  result.Phase = 'open-print-evidence'; const before = fingerprint(), writeCount = writes.length
  await button('ประวัติธุรกรรม').click(); await button('ดูบิลยกเลิก ' + id).click(); await page.locator('.cancelled-bill-orders-list button').first().click(); await panel().waitFor()
  if (badJob || badAttempt) {
    await panel().getByRole('alert').waitFor(); check((await panel().textContent()).includes(badJob ? 'ยังอ่านหลักฐานงานพิมพ์ของบิลยกเลิกไม่ได้' : 'ยังอ่านประวัติการส่งงานนี้ไม่ได้') && !(await panel().textContent()).includes('PRIVATE'), 'malformed-or-unavailable-print-source-fails-closed'); await page.unroute(pattern); await panel().getByRole('button', { name: 'อ่านหลักฐานงานพิมพ์เดิมใหม่', exact: true }).click()
  }
  if (['LateJob', 'LateAttempt'].includes(result.Case)) { await observed; await panel().getByRole('button', { name: 'อ่านหลักฐานงานพิมพ์เดิมใหม่', exact: true }).click() }
  if (result.Case === 'MissingJob') {
    await panel().getByText('ไม่พบงานพิมพ์ต้นฉบับในหลักฐานที่อ่านได้ ไม่ได้ยืนยันว่าไม่เคยส่งหรือพิมพ์สำเร็จ', { exact: true }).waitFor(); check(!reads.some(request => new URL(request.url()).pathname.endsWith('/attempts')), 'missing-job-does-not-invent-attempts-or-success')
  } else if (result.Case === 'Queued') {
    await panel().getByText('ไม่พบประวัติการส่งงานในข้อมูลที่อ่านได้', { exact: true }).waitFor(); check((await panel().textContent()).includes('รอส่งงานพิมพ์') && rows('print_attempts').length === 0, 'queued-job-has-no-fabricated-attempt')
  } else {
    await panel().getByRole('listitem').first().waitFor(); const expected = rows('print_attempts').length
    if (result.Case === 'AttemptsPaging') { check(await panel().locator('.cancelled-print-attempts > li').count() === 20 && expected === 23, 'bounded-attempt-first-page'); await panel().getByRole('button', { name: 'อ่านประวัติการส่งเพิ่มเติม', exact: true }).click(); await page.waitForFunction(count => document.querySelector('.cancelled-print-attempts')?.children.length === count, expected); check(await panel().locator('.cancelled-print-attempts > li').count() === expected, 'all-original-job-attempt-pages') }
    await panel().getByText('ครั้งที่ 1 · ไม่ทราบผล (Unknown)', { exact: true }).waitFor(); check((await panel().textContent()).includes('สิทธิ์ retry ก่อนส่งที่บันทึก: ไม่อนุญาต'), 'unknown-attempt-is-observed-not-automatically-retried')
  }
  if (['LateJob', 'LateAttempt'].includes(result.Case)) { release(); await delivered; check(await panel().locator('.cancelled-print-attempts > li').count() === 1 && await panel().getByRole('alert').count() === 0, 'late-evidence-cannot-replace-refreshed-source') }
  check(reads.length > 0 && reads.every(request => request.method() === 'GET' && request.postData() === null && !new URL(request.url()).searchParams.has('pin')), 'print-evidence-is-pin-free-get-only')
  check(await page.locator('input[type=password]').count() === 0 && await panel().getByRole('button', { name: /^(พิมพ์|ส่งใหม่|retry|ยืนยัน PIN)/ }).count() === 0, 'no-print-retry-reprint-or-pin-controls')
  check(fingerprint() === before && writes.length === writeCount && rows('rendered_print_payloads').length === 0 && rows('manual_drawer_events').length === 0 && rows('cash_sales').length === 0, 'history-never-mutates-renders-dispatches-or-pays')
  if (result.Case === 'StaffIsolation') check((await api('GET', '/api/v1/ordering/tables/cancel-bill/' + id))?.status === 404, 'branch-history-keeps-owner-command-private')
  result.State = 'Passed'; result.Phase = 'completed'; result.CancelledPrintInvariantsPreserved = true; result.HardwareFree = true
}
module.exports = { execute }
