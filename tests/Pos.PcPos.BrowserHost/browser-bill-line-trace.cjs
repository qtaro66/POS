const returns = {
  order: 'กลับไปยังออร์เดอร์เดิม',
  discount: 'กลับไปยังหลักฐานส่วนลด',
  price: 'กลับไปยังหลักฐานการเปลี่ยนราคา',
  cancellation: 'กลับไปยังหลักฐานการยกเลิก',
}

async function followLoadedEvidence({ row, origin, source, check }) {
  const evidence = row.locator('details.history-line-evidence')
  const summary = evidence.locator('summary')
  if (!await evidence.evaluate(el => el.open)) await summary.press('Enter')
  const id = await origin.getAttribute('id')
  const shortcut = evidence.locator('button[aria-controls="' + id + '"]')
  const labels = { order: 'ออร์เดอร์เดิม', discount: 'ส่วนลด', price: 'การเปลี่ยนราคา', cancellation: 'การยกเลิก', transfer: 'การย้าย' }
  check(!!id && await shortcut.count() === 1 && (await shortcut.textContent()).startsWith('ไปยัง' + labels[source]),
    'exact-loaded-shortcut-' + source)
  await shortcut.press('Enter')
  check(await origin.evaluate(el => el === document.activeElement), 'item-to-loaded-evidence-' + source)
  await summary.press('Enter')
}

async function traceBillLine({ page, root, line, source, check, missing = false, cancelled = false }) {
  const links = root.getByRole('button', { name: 'ดูรายการนี้ในบิล', exact: true })
  if (missing) {
    await root.getByText('ไม่พบรหัสรายการนี้ในรายการสินค้าที่บันทึกในบิล', { exact: true }).first().waitFor()
    check(await links.count() === 0 && (await root.textContent()).includes('ไม่พบรหัสรายการนี้ในรายการสินค้าที่บันทึกในบิล'),
      'no-bill-link-for-absent-' + source)
    return
  }
  const link = links.last()
  const origin = await link.elementHandle()
  const reads = []
  const observe = request => {
    const path = new URL(request.url()).pathname
    if (/\/transaction-history\/(cash-sales|cancelled-bills)\/[^/]+(\/(production-orders|price-history|adjustments|events))?$/.test(path))
      reads.push(request)
  }
  page.on('request', observe)
  try {
    await link.press('Enter')
    const back = page.getByRole('button', { name: returns[source], exact: true })
    const target = back.locator('..')
    const expected = cancelled ? 'รหัส ' + line + ' ·' : 'รหัสรายการ ' + line
    check(await target.evaluate(el => el === document.activeElement) &&
      (await target.locator(':scope > p').allTextContents()).some(text => cancelled ? text.startsWith(expected) : text.endsWith(expected)),
      'focus-exact-bill-item-from-' + source)
    await followLoadedEvidence({ row: target, origin, source, check })
    await back.press('Enter')
    check(await origin.evaluate(el => el === document.activeElement) && await back.count() === 0,
      'restore-same-evidence-button-' + source)
    check(reads.length === 0, 'bill-round-trip-no-reads-' + source)
  } finally {
    page.off('request', observe)
  }
}

module.exports = { traceBillLine, followLoadedEvidence }
