async function findBillItems({ page, detail, check, line, batch, cancelled = false }) {
  const finder = detail.getByRole('search', { name: cancelled ? 'ค้นหารายการในบิลยกเลิก' : 'ค้นหารายการในบิลเงินสด', exact: true })
  const text = finder.getByRole('searchbox')
  const mode = finder.getByRole('combobox')
  const button = name => detail.getByRole('button', { name, exact: true })
  const status = finder.getByRole('status')
  const row = detail.getByText(cancelled ? 'รหัส ' + line + ' ·' : 'รหัสรายการ ' + line).locator('..').filter({ has: page.getByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้', exact: true }) })
  const original = await row.elementHandle()
  const reads = []
  const observe = request => {
    if (new URL(request.url()).pathname.includes('/transaction-history/')) reads.push(request)
  }
  page.on('request', observe)
  try {
    await text.fill(cancelled ? 'RECORDED cancelled item' : 'original takeaway no current-data')
    const count = cancelled ? 3 : 1
    check(await status.textContent() === 'พบ ' + count + ' จาก ' + count + ' รายการในบิล' &&
      await text.evaluate(el => el === document.activeElement), 'bill-local-search-retains-input')
    await text.press('Enter')
    if (cancelled) {
      const hit = n => detail.getByText('ผลในบิลที่ ' + n + ' จาก 3', { exact: true }).locator('..').locator('..')
      check(await button('ผลก่อนหน้าในบิล').isDisabled(), 'bill-find-first-boundary')
      await button('ผลถัดไปในบิล').press('Enter')
      check(await hit(2).evaluate(el => el === document.activeElement), 'bill-find-second-of-three')
      await button('ผลถัดไปในบิล').press('Enter')
      check(await hit(3).evaluate(el => el === document.activeElement) &&
        await button('ผลถัดไปในบิล').isDisabled(), 'bill-find-end-boundary')
      await button('ผลก่อนหน้าในบิล').press('Enter')
      check(await hit(2).evaluate(el => el === document.activeElement), 'bill-find-previous')
      check(await mode.locator('option[value=batch]').count() === 0, 'bill-find-no-cancelled-batch')
    } else {
      check(await original.evaluate(el => el === document.activeElement), 'bill-find-recorded-comment')
      await mode.selectOption('batch')
      await text.fill(batch)
      await button('ไปยังผลแรกในบิล').click()
      check(await original.evaluate(el => el === document.activeElement), 'bill-find-paid-batch')
    }
    await button('กลับไปช่องค้นหาในบิล').press('Enter')
    check(await text.evaluate(el => el === document.activeElement), 'bill-find-back')
    await text.press('Escape')
    check(await text.inputValue() === '', 'bill-find-clear-key')
    await mode.selectOption('line')
    await text.fill(line + '-OTHER')
    check(await button('ไปยังผลแรกในบิล').isDisabled() && await original.isVisible(), 'bill-find-no-substitute')
    await text.fill(line)
    await text.press('Enter')
    check(await original.evaluate(el => el === document.activeElement), 'bill-find-exact-recorded-id')
    await button('ล้างคำค้นในบิล').press('Enter')
    check(await text.inputValue() === '' && await text.evaluate(el => el === document.activeElement), 'bill-find-clear-button')
    await text.fill('NO-MATCH')
    check(await original.isVisible() && reads.length === 0, 'bill-find-local-no-history-read')
  } finally {
    page.off('request', observe)
  }
}

module.exports = { findBillItems }
