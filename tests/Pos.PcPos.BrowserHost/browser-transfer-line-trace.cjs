const { followLoadedEvidence } = require('./browser-bill-line-trace.cjs')
const { traceLine } = require('./browser-history-line-trace.cjs')

async function traceTransfer({ page, panel, check, path, reads, rows, cancelled, result }) {
  const incoming = ['Incoming', 'PagingIncoming'].includes(result.Case)
  const item = panel().locator('.cancelled-transfers-list > li').last()
  const summary = item.locator('summary').first()
  if (result.Case.startsWith('Paging')) await summary.press('Enter')
  const text = await item.textContent()
  const allocation = rows('transfer_items_lines').find(row => text.toLowerCase().includes(row.request_id.toLowerCase()))
  check(!!allocation, 'recorded-transfer-allocation')
  const local = incoming ? allocation.destination_line_id : allocation.source_line_id
  const bill = item.getByRole('button', { name: 'ดูรายการนี้ในบิล', exact: true })
  const order = item.getByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้', exact: true })
  const lookups = []
  const observe = request => {
    const url = new URL(request.url())
    if (url.pathname.endsWith('/production-orders') && url.searchParams.has('orderLineId')) lookups.push(url)
  }
  page.on('request', observe)
  const count = reads.length
  if (result.Case === 'CancelledTarget') {
    check(await bill.count() === 0 && text.includes('ไม่พบรหัสรายการนี้'), 'absent-paid-line-no-substitute')
  } else {
    const origin = await bill.elementHandle()
    await bill.press('Enter')
    const row = page.getByText('รายการในบิลที่ตรงกับการย้าย', { exact: true }).locator('..')
    check(await row.evaluate(el => el === document.activeElement) &&
      (await row.textContent()).includes((cancelled ? 'รหัส ' : 'รหัสรายการ ') + local),
      'focused-recorded-side-of-transfer')
    await summary.press('Enter')
    await followLoadedEvidence({ row, origin, source: 'transfer', check })
    check(await summary.evaluate(el => el.closest('details').open), 'item-reopens-recorded-transfer')
    await summary.press('Enter')
    await row.getByRole('button', { name: 'กลับไปยังหลักฐานการย้าย', exact: true }).press('Enter')
    check(await origin.evaluate(el => el === document.activeElement && el.closest('details').open) &&
      await row.count() === 0, 'return-to-exact-transfer-even-after-collapse')
  }
  check(reads.length === count && lookups.length === 0, 'bill-jump-keeps-pages-and-does-not-search-orders')
  if (incoming) check(await order.count() === 0, 'never-search-receiving-session-for-source-order')
  else {
    await traceLine({ page, panel, check, path, reads, rows, cancelled })
    check(lookups.length === 1 && lookups[0].searchParams.get('orderLineId') === local,
      'outgoing-exactly-one-source-line-search')
  }
  page.off('request', observe)
}

module.exports = { traceTransfer }
