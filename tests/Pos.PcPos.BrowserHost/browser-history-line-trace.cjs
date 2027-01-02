async function traceLine({ page, panel, check, path, reads, rows, cancelled }) {
  const line = rows('order_lines')[0].order_line_id
  const orders = page.getByRole('region', {
    name: cancelled ? 'ออร์เดอร์ต้นฉบับของบิลยกเลิก' : 'งานผลิตที่บันทึกตอนส่ง', exact: true,
  })
  const origin = panel().getByRole('button', { name: 'ดูข้อมูลตอนส่งรายการนี้', exact: true }).last()
  const source = await origin.elementHandle()
  const endpoint = path.slice(0, path.lastIndexOf('/')) + '/production-orders'
  const count = reads.length
  const response = page.waitForResponse(r => {
    const url = new URL(r.url())
    return url.pathname === endpoint && url.searchParams.has('orderLineId')
  })
  await origin.press('Enter')
  const reply = await response
  const params = new URL(reply.url()).searchParams
  check(reply.ok() && reply.request().method() === 'GET' && params.get('orderLineId') === line &&
    !params.has('orderBatchId') && !params.has('productionStationId'), 'exact-order-line-get-on-selected-bill')
  const label = cancelled ? 'รหัสรายการเดิมของบิลยกเลิก' : 'รหัสรายการตอนส่ง'
  check(await orders.getByLabel(label, { exact: true }).inputValue() === line &&
    await orders.locator('h4').first().evaluate(el => el === document.activeElement), 'recorded-line-and-order-focus')
  await orders.getByRole('button', { name: 'กลับไปยังรายการต้นทาง', exact: true }).press('Enter')
  check(await source.evaluate(el => el === document.activeElement) && reads.length === count,
    'return-to-same-recorded-action-without-reloading-source')
}

module.exports = { traceLine }
