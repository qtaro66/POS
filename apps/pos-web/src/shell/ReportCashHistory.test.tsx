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
  const closingReportDetail = vi.fn(async () => ok(detail))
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
  await showReport(h)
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
