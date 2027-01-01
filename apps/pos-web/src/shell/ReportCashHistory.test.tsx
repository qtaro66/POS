import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { CashHistoryPage, CashHistoryQuery } from '../api/cashHistoryContracts.ts'
import type { ClosingReportDetail } from '../api/closingReportWorkspaceContracts.ts'
import { branch, reportDetail, reportItem, reportPage, shift, store } from '../api/closingReportTestFixtures.ts'
import { firstShift, frozenLifecycleDetail } from '../api/frozenLifecycleTestFixtures.ts'
import { cashDetail, cashItem, cashPage } from '../api/cashHistoryTestFixtures.ts'
import { createPreviewReadClient } from '../ordering/preview.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { SentOrdersWorkspace } from '../ordering/SentOrdersWorkspace.tsx'

const businessDate = '2026-11-21'
const storeQuery = { businessDate, storeSessionId: store, limit: 20 }
const shiftQuery = { ...storeQuery, shiftId: shift }
const shiftLink = 'ดูบิลเงินสดของกะ'
const storeLink = 'ดูบิลเงินสดทั้งรอบร้าน'
const source = 'เงื่อนไขจากรายงานปิด'
const ok = <T,>(value: T) => ({ kind: 'ok' as const, value })
const click = async (name: string) => {
  const button = await screen.findByRole('button', { name })
  await act(async () => fireEvent.click(button))
}
const sale = (shiftId = shift, id = '001') => cashItem({ businessDate, storeSessionId: store, shiftId, requestId: 'cash-' + id, receiptNumber: 'TEST-' + id })
const page = (query: CashHistoryQuery, items = [sale(query.shiftId)], next: string | null = null): CashHistoryPage =>
  ({ ...cashPage(items, next, query), branchId: branch, businessDate })
const shiftReport = () => reportDetail(reportItem({ operation: 'CloseShift' }))
function harness(detail: ClosingReportDetail = shiftReport()) {
  const cashHistory = vi.fn(async (query: CashHistoryQuery = {}, _signal?: AbortSignal) => ok(page(query)))
  const cashHistoryDetail = vi.fn(async () => ok({ ...cashDetail(sale()), branchId: branch }))
  const closingReports = vi.fn(async () => ok(reportPage([detail.report])))
  const closingReportDetail = vi.fn(async (_requestId: string, _signal?: AbortSignal) => ok(detail))
  const storeLifecycleCommand = vi.fn(async () => ({ kind: 'unavailable' as const, reason: 'network' as const }))
  const client: OrderingReadClient = { ...createPreviewReadClient(), scope: { serviceOrigin: 'https://branch.example', branchId: branch, deviceId: 'pc' },
    cashHistory, cashHistoryDetail, closingReports, closingReportDetail, storeLifecycleCommand }
  const view = (owner = client) => <SentOrdersWorkspace client={owner} branchLabel="Test" preview={false} onLock={vi.fn()} />
  return { view, client, detail, cashHistory, cashHistoryDetail, closingReports, closingReportDetail, storeLifecycleCommand }
}
async function showReport(h: ReturnType<typeof harness>, fromStore = false) {
  const rendered = render(h.view())
  await click(fromStore ? 'ร้านและกะ' : 'รายงานปิด')
  await click('ดูรายงานที่บันทึกไว้')
  await screen.findByRole('article', { name: 'รายละเอียดที่บันทึก ณ เวลาปิด' })
  expect(h.cashHistory).not.toHaveBeenCalled()
  return rendered
}

it('opens a shift search from a saved report, excludes the document preview and waits for manual receipt selection', async () => {
  const h = harness()
  const frozen = structuredClone(h.detail)
  await showReport(h)
  await click('เปิดตัวอย่างเอกสารรายงาน')
  expect(screen.queryByRole('button', { name: shiftLink })).toBeNull()
  await click('กลับมุมมองรายละเอียดรายงาน')
  await click(shiftLink)
  expect(h.cashHistory).toHaveBeenCalledExactlyOnceWith(shiftQuery, expect.any(AbortSignal))
  expect(h.cashHistoryDetail).not.toHaveBeenCalled()
  expect(screen.getByRole('region', { name: source }).textContent).toContain(h.detail.snapshot.requestId)
  expect(screen.getByDisplayValue(businessDate)).toBeDefined()
  expect(screen.getByDisplayValue(store)).toBeDefined()
  expect(screen.getByDisplayValue(shift)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: /TEST-001/ }))
  await screen.findByRole('heading', { name: 'TEST-001' })
  expect(h.cashHistoryDetail).toHaveBeenCalledExactlyOnceWith('cash-001', expect.any(AbortSignal))
  expect(h.detail).toEqual(frozen)
  expect(h.storeLifecycleCommand).not.toHaveBeenCalled()
})

it('keeps the closing shift out of a whole-store search and lists receipts from different shifts', async () => {
  const h = harness(frozenLifecycleDetail())
  h.cashHistory.mockResolvedValueOnce(ok(page(storeQuery, [sale(), sale(firstShift, '002')])))
  await showReport(h)
  await click(storeLink)
  expect(h.cashHistory.mock.calls[0][0]).toEqual(storeQuery)
  expect(screen.getByLabelText('รหัสกะเดิม')).toHaveProperty('value', '')
  expect(screen.getAllByRole('button', { name: /TEST-00/ })).toHaveLength(2)
  expect(screen.getByText(/ทุกกะในรอบร้าน/)).toBeDefined()
})

it('selects an earlier recorded shift without filtering by the closer or current operator', async () => {
  const h = harness(frozenLifecycleDetail())
  await showReport(h)
  const selector = screen.getByLabelText('ขอบเขตบิลเงินสด')
  expect(within(selector).getAllByRole('option')).toHaveLength(4)
  fireEvent.change(selector, { target: { value: firstShift } })
  await click(shiftLink)
  expect(h.cashHistory.mock.calls[0][0]).toEqual({ ...storeQuery, shiftId: firstShift })
  expect(screen.getByDisplayValue(firstShift)).toBeDefined()
})

it('opens a legacy store report without fabricating a shift list or requiring a cash summary', async () => {
  const detail = reportDetail()
  detail.snapshot.cashSummary = null
  const h = harness(detail)
  await showReport(h)
  expect(screen.queryByLabelText('ขอบเขตบิลเงินสด')).toBeNull()
  await click(storeLink)
  expect(h.cashHistory.mock.calls[0][0]).toEqual(storeQuery)
})

it('also works in the store report browser with no lifecycle command', async () => {
  const h = harness()
  h.client.storeLifecycleCurrent = vi.fn(async () => ({ kind: 'unavailable' as const, reason: 'network' as const }))
  await showReport(h, true)
  await click(shiftLink)
  expect(h.cashHistory.mock.calls[0][0]).toEqual(shiftQuery)
  expect(h.storeLifecycleCommand).not.toHaveBeenCalled()
})

it.each(['missing reader', 'foreign branch', 'different request', 'different day', 'different shift'])('withholds the shortcut for %s', async mode => {
  const h = harness()
  if (mode === 'missing reader') h.client.cashHistoryDetail = undefined
  if (mode === 'foreign branch') h.detail.branchId = 'OTHER'
  if (mode === 'different request') h.detail.snapshot.requestId = 'OTHER'
  if (mode === 'different day') h.detail.snapshot.businessDate = '2026-11-22'
  if (mode === 'different shift') h.detail.snapshot.shiftId = firstShift
  if (mode === 'missing reader') await showReport(h)
  else {
    render(h.view())
    await click('รายงานปิด')
    await click('ดูรายงานที่บันทึกไว้')
    await screen.findByText(mismatch)
    expect(reportArticle()).toBeNull()
    expect(screen.queryByRole('region', { name: 'สถานะส่งล่าสุดของรายงาน' })).toBeNull()
    expect(h.cashHistory).not.toHaveBeenCalled()
  }
  expect(screen.queryByRole('region', { name: 'ตรวจสอบบิลเงินสดของรายงาน' })).toBeNull()
})

it.each([
  ['foreign branch', { branchId: 'other' }],
  ['wrong business day', { businessDate: '2026-11-22' }],
  ['missing criteria', { criteria: undefined }],
  ['wrong scope', { criteria: page(storeQuery).criteria }],
  ['other shift', { items: [sale(firstShift)] }],
  ['other store', { items: [{ ...sale(), storeSessionId: 'other' }] }],
] satisfies [string, Partial<CashHistoryPage>][])('rejects %s and refreshes the same report query while retaining the draft', async (_, changes) => {
  const h = harness()
  h.cashHistory.mockResolvedValueOnce(ok({ ...page(shiftQuery), ...changes }))
  await showReport(h)
  await click(shiftLink)
  expect(screen.getByText(/ยังยืนยันรายการเงินสดตามรายงานปิดไม่ได้/)).toBeDefined()
  expect(screen.queryByRole('button', { name: /TEST-001/ })).toBeNull()
  fireEvent.change(screen.getByLabelText('รหัสกะเดิม'), { target: { value: firstShift } })
  await click('อ่านประวัติใหม่')
  expect(screen.getByDisplayValue(firstShift)).toBeDefined()
  expect(h.cashHistory.mock.calls[1][0]).toEqual(shiftQuery)
  expect(screen.getByRole('button', { name: /TEST-001/ })).toBeDefined()
  expect(h.cashHistoryDetail).not.toHaveBeenCalled()
})

it('keeps a verified first page when continuation changes shift and ends the report link on manual search', async () => {
  const h = harness()
  h.cashHistory.mockResolvedValueOnce(ok(page(shiftQuery, [sale()], 'NEXT')))
    .mockResolvedValueOnce(ok(page(shiftQuery, [sale(firstShift, '002')])))
  await showReport(h)
  await click(shiftLink)
  await click('อ่านธุรกรรมเพิ่มเติม')
  expect(h.cashHistory.mock.calls[1][0]).toEqual({ ...shiftQuery, cursor: 'NEXT' })
  expect(screen.getByText(/ยังอ่านหน้าถัดไปไม่ได้/)).toBeDefined()
  expect(screen.queryByRole('button', { name: /TEST-002/ })).toBeNull()
  expect(screen.getByRole('button', { name: /TEST-001/ })).toBeDefined()
  fireEvent.change(screen.getByLabelText('รหัสกะเดิม'), { target: { value: firstShift } })
  await click('ค้นหาธุรกรรม')
  expect(screen.queryByRole('region', { name: source })).toBeNull()
  expect(h.cashHistory.mock.calls[2][0]).toMatchObject({ ...shiftQuery, shiftId: firstShift })
  await click('ล้างตัวกรองธุรกรรม')
  expect(h.cashHistory.mock.calls[3][0]).toEqual({ limit: 20 })
})

it('drops the report scope and ignores delayed results when the operator changes', async () => {
  const h = harness()
  let release!: () => void
  h.cashHistory.mockReturnValueOnce(new Promise(resolve => { release = () => resolve(ok(page(shiftQuery))) }))
  const rendered = await showReport(h)
  await click(shiftLink)
  h.cashHistory.mockResolvedValueOnce(ok(page({}, [])))
  rendered.rerender(h.view({ ...h.client, employeeId: 'OTHER' }))
  await act(async () => release())
  expect(h.cashHistory.mock.calls[0][1]?.aborted).toBe(true)
  expect(h.cashHistory.mock.calls[1][0]).toEqual({ limit: 20 })
  expect(screen.queryByRole('region', { name: source })).toBeNull()
  expect(screen.queryByRole('button', { name: /TEST-001/ })).toBeNull()
})

const originalReport = 'ดูรายงานปิดต้นทาง'
const entryReport = 'ดูรายงานปิดจากหลักฐานกะ'
const reportArticle = () => screen.queryByRole('article', { name: 'รายละเอียดที่บันทึก ณ เวลาปิด' })
const closeReport = 'ปิดรายละเอียดรายงาน'
const retryReport = 'อ่านรายงานนี้อีกครั้ง'
const mismatch = 'ข้อมูลรายงานไม่ตรงกับหลักฐานเดิม กรุณาอ่านรายงานนี้อีกครั้ง'

it('inspects a store close from an earlier shift without resetting the draft, selected receipt or list', async () => {
  const h = harness(frozenLifecycleDetail())
  h.cashHistoryDetail.mockResolvedValueOnce(ok({ ...cashDetail(sale(firstShift)), branchId: branch }))
  await showReport(h)
  fireEvent.change(screen.getByLabelText('ขอบเขตบิลเงินสด'), { target: { value: firstShift } })
  await click(shiftLink)
  fireEvent.click(screen.getByRole('button', { name: /TEST-001/ }))
  const receipt = await screen.findByRole('heading', { name: 'TEST-001' })
  const draft = screen.getByLabelText('เลขใบเสร็จ')
  fireEvent.change(draft, { target: { value: 'draft' } })
  expect(h.closingReportDetail).toHaveBeenCalledOnce()
  const delivered = structuredClone(h.detail)
  delivered.report.deliveryState = 'Delivered'
  delivered.report.deliveredAt = delivered.report.createdAt
  h.closingReportDetail.mockResolvedValueOnce(ok(delivered))
  await click(originalReport)
  expect(h.closingReportDetail).toHaveBeenLastCalledWith(h.detail.snapshot.requestId, expect.any(AbortSignal))
  expect(reportArticle()?.textContent).toContain('ปิดร้าน')
  expect(screen.queryByRole('button', { name: storeLink })).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: closeReport }))
  await click('เปิดตัวอย่างเอกสารรายงาน')
  expect(screen.getByRole('article', { name: 'ตัวอย่างเอกสารรายงานปิด' })).toBeDefined()
  await click(closeReport)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: originalReport }))
  expect(screen.getByRole('heading', { name: 'TEST-001' })).toBe(receipt)
  expect(draft).toHaveProperty('value', 'draft')
  expect(h.cashHistory).toHaveBeenCalledOnce()
  expect(h.cashHistoryDetail).toHaveBeenCalledOnce()
  expect(h.closingReports).toHaveBeenCalledOnce()
  expect(h.closingReportDetail).toHaveBeenCalledTimes(2)
  expect(h.storeLifecycleCommand).not.toHaveBeenCalled()
})

it.each(['branch', 'request', 'operation', 'day', 'store', 'closing shift', 'cash amount', 'frozen lifecycle'])(
  'withholds changed %s on report re-entry until an explicit matching read', async field => {
    const h = harness(frozenLifecycleDetail())
    await showReport(h)
    await click(storeLink)
    const changed = structuredClone(h.detail)
    if (field === 'branch') changed.branchId = 'other'
    if (field === 'request') changed.snapshot.requestId = firstShift
    if (field === 'operation') changed.snapshot.operation = 'CloseShift'
    if (field === 'day') changed.snapshot.businessDate = '2026-11-22'
    if (field === 'store') changed.snapshot.storeSessionId = firstShift
    if (field === 'closing shift') changed.snapshot.shiftId = firstShift
    if (field === 'cash amount') changed.snapshot.cashSummary!.store.appliedCashAmount += 1
    if (field === 'frozen lifecycle') changed.lifecycle = null
    h.closingReportDetail.mockResolvedValueOnce(ok(changed))
    await click(originalReport)
    expect(screen.getByText(mismatch)).toBeDefined()
    expect(reportArticle()).toBeNull()
    expect(screen.queryByRole('region', { name: 'สถานะส่งล่าสุดของรายงาน' })).toBeNull()
    await click(retryReport)
    expect(reportArticle()).toBeDefined()
    expect(h.closingReportDetail).toHaveBeenCalledTimes(3)
    expect(h.cashHistory).toHaveBeenCalledOnce()
  })

it.each(['close', 'replace', 'clear'])('ignores a late report after %s', async action => {
  const h = harness()
  const view = await showReport(h)
  await click(shiftLink)
  let finish!: () => void
  h.closingReportDetail.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(ok(h.detail)) }))
  await click(originalReport)
  if (action === 'close') await click(closeReport)
  if (action === 'clear') await click('ล้างตัวกรองธุรกรรม')
  if (action === 'replace') view.rerender(h.view({ ...h.client, employeeId: 'OTHER' }))
  await act(async () => finish())
  expect(h.closingReportDetail.mock.calls[1][1]?.aborted).toBe(true)
  expect(reportArticle()).toBeNull()
  expect(screen.queryByRole('button', { name: originalReport }) !== null).toBe(action === 'close')
})

function fromReceipt(detail = shiftReport()) {
  const h = harness(detail)
  const { requestId, operation, closing } = detail.snapshot
  const { expectedCashAmount, actualCashAmount, cashDifference, closesStore } = closing
  const context = { schemaVersion: 1 as const, branchId: branch, cashRequestId: sale().requestId, tableSessionId: sale().tableSessionId,
    businessDate, storeSessionId: store, shiftId: shift, asOf: detail.report.createdAt,
    entries: [{ ...closing.context, occurredAt: closing.context.occurredAt.replace('Z', '.0000000+00:00'),
      action: operation, requestId, cashAmount: actualCashAmount, closing: { expectedCashAmount, actualCashAmount, cashDifference, closesStore } }] }
  h.client.cashHistoryShiftContext = vi.fn(async () => ok(context))
  return { ...h, context }
}

async function selectReceipt(h: ReturnType<typeof fromReceipt>) {
  render(h.view())
  await click('ประวัติธุรกรรม')
  fireEvent.click(await screen.findByRole('button', { name: /TEST-001/ }))
  await screen.findByRole('heading', { name: 'TEST-001' })
  expect(h.closingReportDetail).not.toHaveBeenCalled()
}

it.each(['CloseShift', 'CloseStore'])('opens a recorded %s directly from receipt evidence without listing reports', async operation => {
  const h = fromReceipt(operation === 'CloseStore' ? frozenLifecycleDetail() : shiftReport())
  await selectReceipt(h)
  await click(entryReport)
  expect(h.closingReportDetail).toHaveBeenCalledExactlyOnceWith(h.context.entries[0].requestId, expect.any(AbortSignal))
  expect(reportArticle()?.textContent).toContain(h.detail.snapshot.shiftId)
  expect(h.closingReports).not.toHaveBeenCalled()
  await click(closeReport)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: entryReport }))
  expect(h.cashHistoryDetail).toHaveBeenCalledOnce()
  expect(h.storeLifecycleCommand).not.toHaveBeenCalled()
})

it.each(['employee', 'device', 'time', 'amount', 'shift', 'store'])('rejects a report conflicting with the receipt closing %s', async field => {
  const h = fromReceipt()
  const saved = h.detail.snapshot
  if (field === 'employee') saved.closing.context.employeeId = 'other'
  if (field === 'device') saved.closing.context.deviceId = 'other'
  if (field === 'time') saved.closing.context.occurredAt = '2026-11-21T03:00:00.0000001Z'
  if (field === 'amount') saved.closing.expectedCashAmount += 1
  if (field === 'shift') saved.shiftId = h.detail.report.shiftId = firstShift
  if (field === 'store') saved.storeSessionId = h.detail.report.storeSessionId = firstShift
  await selectReceipt(h)
  await click(entryReport)
  expect(screen.getByText(mismatch)).toBeDefined()
  expect(reportArticle()).toBeNull()
  expect(screen.getByRole('heading', { name: 'TEST-001' })).toBeDefined()
})

it.each(['no report reader', 'no closing', 'legacy identifier'])('omits a receipt report shortcut with %s', async mode => {
  const h = fromReceipt()
  if (mode === 'no report reader') h.client.closingReportDetail = undefined
  if (mode === 'no closing') h.context.entries = []
  if (mode === 'legacy identifier') h.context.entries[0].requestId = 'legacy'
  await selectReceipt(h)
  await screen.findByText(mode === 'no closing' ? /ไม่พบหลักฐานรอบร้านและกะ/ : /เงินสดคาดหมายที่บันทึก/)
  expect(screen.queryByRole('button', { name: entryReport })).toBeNull()
  expect(h.closingReportDetail).not.toHaveBeenCalled()
})
