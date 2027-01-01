import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { ClosingReportDetail, ClosingReportQuery } from '../api/closingReportWorkspaceContracts.ts'
import { branch, now, reportDetail, reportItem, reportPage, shift, store } from '../api/closingReportTestFixtures.ts'
import { ReportCashNavigation } from './reportCashHistory.ts'
import { StoreShiftWorkspace } from './StoreShiftWorkspace.tsx'

const earlier = '00000000-0000-0000-0000-000000000004'
const day = '2026-11-21'
const ok = <T,>(value: T) => ({ kind: 'ok' as const, value })
const openLabel = 'ดูการส่งรายงานของกะนี้'
const backLabel = 'กลับไปยังกะที่เลือก'
const selectLabel = 'ดูรายงานที่บันทึกไว้'
const conflict = 'ข้อมูลรายงานไม่ตรงกับหลักฐานเดิม กรุณาอ่านรายงานนี้อีกครั้ง'
const button = (name: string) => screen.getByRole('button', { name })
const report = () => within(screen.getByRole('region', { name: 'รายงานปิดที่บันทึกไว้' }))

function fixture() {
  const first = reportDetail(reportItem({ operation: 'CloseShift', shiftId: earlier, requestId: '00000000-0000-0000-0000-000000000005' }))
  const last = reportDetail()
  const entries = [first, last].map(({ snapshot }, i) => ({
    storeSessionId: store, shiftId: snapshot.shiftId, openingCashAmount: i === 0 ? 500 : null,
    opened: { employeeId: 'open-' + i, deviceId: 'register', occurredAt: now, branchLocalDate: day },
    closing: snapshot.closing, cashSummary: snapshot.cashSummary,
  }))
  const session = { storeSessionId: store, businessDate: day, openingCashAmount: 500, isClosed: true, opened: entries[0].opened, shifts: entries }
  const timeline = { branchId: branch, businessDate: day, asOf: now, current: null, stores: [session] }
  const reports: ClosingReportDetail[] = [first, last].map((value, i) => structuredClone({
    ...value, lifecycle: {
      schemaVersion: 1 as const, branchId: branch, requestId: value.report.requestId, storeSessionId: store,
      closingShiftId: value.report.shiftId, businessDate: day, openingCashAmount: 500, opened: session.opened,
      closesStore: i === 1, shifts: entries.slice(0, i + 1).map(({ shiftId, openingCashAmount, opened, closing }) =>
        ({ shiftId, openingCashAmount, opened, closing })),
    },
  }))
  const port = {
    storeLifecycleCurrent: vi.fn(async () => ({ kind: 'notFound' as const })),
    storeLifecycleCommand: vi.fn(),
    storeLifecycleWorkspace: vi.fn(async () => ok(timeline)),
    closingReports: vi.fn(async (query?: ClosingReportQuery) =>
      ok(reportPage(reports.filter(r => !query?.shiftId || r.report.shiftId === query.shiftId).map(r => r.report)))),
    closingReportDetail: vi.fn(async (requestId: string, _signal?: AbortSignal) =>
      ok(reports.find(r => r.report.requestId === requestId)!)),
  }
  const open = vi.fn()
  const view = (storageKey = 'timeline-report-test') => <ReportCashNavigation.Provider value={{ branchId: branch, open }}>
    <StoreShiftWorkspace port={port} storageKey={storageKey} />
  </ReportCashNavigation.Provider>
  const rendered = render(view())
  async function choose(index = 1) {
    const rows = await screen.findAllByRole('button', { name: openLabel })
    fireEvent.click(rows[index])
    return rows[index]
  }
  return { port, reports, open, choose, replace: () => rendered.rerender(view('replacement')) }
}

it.each([0, 1])('checks the exact timeline entry %i and returns without another read', async index => {
  const { choose, port, reports, open } = fixture()
  const trigger = await choose(index)
  const select = await screen.findByRole('button', { name: selectLabel })
  const chosen = reports[index]
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'ตรวจสอบรายงานปิดกะและปิดร้าน' }))
  expect(port.closingReports.mock.calls.at(-1)?.[0]).toEqual({
    status: 'All', businessDate: day, storeSessionId: store, shiftId: chosen.report.shiftId, limit: 20,
  })
  expect(port.closingReportDetail).not.toHaveBeenCalled()
  fireEvent.click(select)
  await report().findByRole('article')
  expect(report().getAllByRole('region', { name: /^กะที่บันทึก / })).toHaveLength(index + 1)
  fireEvent.click(button(index ? 'ดูบิลเงินสดทั้งรอบร้าน' : 'ดูบิลเงินสดของกะ'))
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ reportRequestId: chosen.report.requestId, businessDate: day, storeSessionId: store }))
  expect(open.mock.calls[0][0].shiftId).toBe(index ? undefined : earlier)
  fireEvent.click(button('เปิดตัวอย่างเอกสารรายงาน'))
  fireEvent.click(button(backLabel))
  expect(document.activeElement).toBe(trigger)
  expect(report().getByRole('article', { name: 'ตัวอย่างเอกสารรายงานปิด' })).toBeTruthy()
  expect(port.closingReports).toHaveBeenCalledTimes(2)
  expect(port.storeLifecycleWorkspace).toHaveBeenCalledTimes(1)
  expect(port.closingReportDetail).toHaveBeenCalledTimes(1)
  expect(port.storeLifecycleCommand).not.toHaveBeenCalled()
})

const conflicts: [string, (d: ClosingReportDetail) => void][] = [
  ['different closer', d => { d.snapshot.closing.context.employeeId = 'other' }],
  ['different device', d => { d.snapshot.closing.context.deviceId = 'other' }],
  ['different close instant', d => { d.snapshot.closing.context.occurredAt = '2026-11-21T03:00:00.0000001Z' }],
  ['cash counted', d => { d.snapshot.closing.actualCashAmount = 500 }],
  ['missing totals', d => { d.snapshot.cashSummary = null }],
  ['shift receipts', d => { d.snapshot.cashSummary!.shift!.receiptCount++ }],
  ['store discount', d => { d.snapshot.cashSummary!.store.financials!.lineDiscountAmount++ }],
  ['carryover tables', d => { d.snapshot.cashSummary!.tables!.openTableCount++ }],
  ['different store opener', d => { d.lifecycle!.opened.employeeId = 'other' }],
  ['different opening cash', d => { d.lifecycle!.openingCashAmount++ }],
  ['previous closing', d => { d.lifecycle!.shifts[0].closing.expectedCashAmount++ }],
  ['previous opening', d => { d.lifecycle!.shifts[0].opened.deviceId = 'other' }],
  ['different shift opener', d => { d.lifecycle!.shifts[1].opened.employeeId = 'other' }],
  ['omitted earlier shift', d => { d.lifecycle!.shifts.shift() }],
  ['reordered shifts', d => { d.lifecycle!.shifts.reverse() }],
]

it.each(conflicts)('blocks %s before exposing the document, delivery or cash links', async (_, change) => {
  const { choose, port, reports, open } = fixture()
  const different = structuredClone(reports[1])
  change(different)
  port.closingReportDetail.mockResolvedValueOnce(ok(different))
  await choose()
  fireEvent.click(await screen.findByRole('button', { name: selectLabel }))
  await report().findByText(conflict)
  expect(report().queryByRole('article')).toBeNull()
  expect(report().queryByRole('button', { name: 'เปิดตัวอย่างเอกสารรายงาน' })).toBeNull()
  expect(report().queryByRole('region', { name: 'สถานะส่งล่าสุดของรายงาน' })).toBeNull()
  expect(report().queryByRole('button', { name: /^ดูบิลเงินสด/ })).toBeNull()
  expect(port.closingReportDetail).toHaveBeenCalledTimes(1)
  fireEvent.click(button('อ่านรายงานนี้อีกครั้ง'))
  await report().findByRole('article')
  expect(port.closingReportDetail.mock.calls.map(([id]) => id)).toEqual([reports[1].report.requestId, reports[1].report.requestId])
  expect(open).not.toHaveBeenCalled()
  expect(port.storeLifecycleCommand).not.toHaveBeenCalled()
})

it.each(['branch', 'day', 'store', 'shift', 'operation'])('rejects a list for a different %s and retains the return link', async field => {
  const { choose, port } = fixture()
  const page = reportPage()
  if (field === 'branch') page.branchId = 'other'
  if (field === 'day') page.items[0].businessDate = '2026-11-20'
  if (field === 'store') page.items[0].storeSessionId = shift
  if (field === 'shift') page.items[0].shiftId = earlier
  if (field === 'operation') page.items[0].operation = 'CloseShift'
  port.closingReports.mockResolvedValueOnce(ok(page))
  const trigger = await choose()
  await screen.findByText('ยังอ่านรายการรายงานไม่ได้ กรุณาตรวจสอบรายการอีกครั้ง')
  expect(screen.queryByRole('button', { name: selectLabel })).toBeNull()
  expect(port.closingReportDetail).not.toHaveBeenCalled()
  fireEvent.click(button(backLabel))
  expect(document.activeElement).toBe(trigger)
})

it('allows a legacy close without companion shifts and a later delivery state', async () => {
  const { choose, reports, port } = fixture()
  const saved = structuredClone(reports[0])
  saved.lifecycle = null
  saved.report.deliveryState = 'Delivered'
  saved.report.deliveredAt = now
  port.closingReportDetail.mockResolvedValueOnce(ok(saved))
  await choose(0)
  fireEvent.click(await screen.findByRole('button', { name: selectLabel }))
  await report().findByRole('article')
  expect(report().getByRole('button', { name: 'ดูบิลเงินสดของกะ' })).toBeTruthy()
})

it('retains evidence for delivery filters and draft edits, then clears the link on a general search', async () => {
  const { choose, port, reports } = fixture()
  await choose()
  await screen.findByRole('button', { name: selectLabel })
  fireEvent.change(screen.getByLabelText('สถานะรายงานหลัก'), { target: { value: 'Pending' } })
  fireEvent.click(button('ใช้ตัวกรองรายงาน'))
  await screen.findByRole('button', { name: selectLabel })
  expect(port.closingReports.mock.calls.at(-1)?.[0]).toMatchObject({ businessDate: day, status: 'Pending', shiftId: shift })
  fireEvent.change(screen.getByLabelText('กะที่ต้องการค้น'), { target: { value: earlier } })
  const different = structuredClone(reports[1])
  different.snapshot.closing.expectedCashAmount++
  port.closingReportDetail.mockResolvedValueOnce(ok(different))
  fireEvent.click(button(selectLabel))
  await report().findByText(conflict)
  expect(button(backLabel)).toBeTruthy()
  fireEvent.click(button('ล้างตัวกรองรายงาน'))
  await screen.findAllByRole('button', { name: selectLabel })
  expect(screen.queryByRole('button', { name: backLabel })).toBeNull()
  expect(port.closingReports.mock.calls.at(-1)?.[0]).toEqual({ status: 'All', limit: 20 })
})

it('aborts a held detail on a new timeline selection without touching its late result', async () => {
  const { choose, port } = fixture()
  let resolve!: (value: Awaited<ReturnType<typeof port.closingReportDetail>>) => void
  port.closingReportDetail.mockReturnValueOnce(new Promise(done => { resolve = done }))
  await choose()
  fireEvent.click(await screen.findByRole('button', { name: selectLabel }))
  const signal = port.closingReportDetail.mock.calls[0][1]!
  await choose(0)
  expect(signal.aborted).toBe(true)
  const getter = vi.fn(() => reportDetail())
  await act(async () => resolve({ kind: 'ok', get value() { return getter() } }))
  expect(getter).not.toHaveBeenCalled()
  expect(screen.queryByRole('article')).toBeNull()
  expect(port.closingReports.mock.calls.at(-1)?.[0]?.shiftId).toBe(earlier)
})

it('returns to the timeline heading after its original row was replaced', async () => {
  const { choose } = fixture()
  const trigger = await choose()
  fireEvent.click(button('อ่านประวัติกะอีกครั้ง'))
  await screen.findAllByRole('button', { name: openLabel })
  expect(trigger.isConnected).toBe(false)
  fireEvent.click(button(backLabel))
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'กะในวันธุรกิจ' }))
})

it('drops the source on a different workspace scope', async () => {
  const { choose, replace, port } = fixture()
  await choose()
  await screen.findByRole('button', { name: selectLabel })
  replace()
  await screen.findAllByRole('button', { name: openLabel })
  expect(screen.queryByRole('button', { name: backLabel })).toBeNull()
  expect(port.closingReports.mock.calls.at(-1)?.[0]).toEqual({ status: 'All', limit: 20 })
})

it('keeps the selected report when a continuation changes the closing operation', async () => {
  const { choose, port, reports } = fixture()
  const unexpected = reportItem({ operation: 'CloseShift', requestId: '00000000-0000-0000-0000-000000000008' })
  port.closingReports.mockResolvedValueOnce(ok(reportPage([reports[1].report], 'next')))
    .mockResolvedValueOnce(ok(reportPage([unexpected]))).mockResolvedValueOnce(ok(reportPage([])))
  await choose()
  fireEvent.click(await screen.findByRole('button', { name: selectLabel }))
  await report().findByRole('article')
  fireEvent.click(button('อ่านรายงานเพิ่มเติม'))
  await screen.findByText('ยังอ่านหน้าถัดไปไม่ได้ กรุณาตรวจสอบรายการใหม่')
  expect(screen.getAllByRole('button', { name: selectLabel })).toHaveLength(1)
  expect(report().getByRole('article')).toBeTruthy()
  fireEvent.click(button('อ่านรายงานเพิ่มเติม'))
  await screen.findByText('ตรวจสอบรายงานจากประวัติกะที่เลือก')
  expect(port.closingReports.mock.calls.slice(-2).map(([query]) => query)).toEqual(
    Array(2).fill({ limit: 20, status: 'All', businessDate: day, storeSessionId: store, shiftId: shift, cursor: 'next' }))
  expect(screen.queryByText('ยังอ่านหน้าถัดไปไม่ได้ กรุณาตรวจสอบรายการใหม่')).toBeNull()
  expect(report().getByRole('article')).toBeTruthy()
})

it('keeps the exact source after an empty result and a list refresh', async () => {
  const { choose, port, reports } = fixture()
  port.closingReports.mockResolvedValueOnce(ok(reportPage([])))
  await choose()
  await screen.findByText('ไม่พบรายงานตามตัวกรองนี้')
  expect(button(backLabel)).toBeTruthy()
  fireEvent.click(button('ตรวจสอบรายการรายงานใหม่'))
  const different = structuredClone(reports[1])
  different.snapshot.cashSummary = null
  port.closingReportDetail.mockResolvedValueOnce(ok(different))
  fireEvent.click(await screen.findByRole('button', { name: selectLabel }))
  await report().findByText(conflict)
  expect(port.closingReports.mock.calls[2][0]).toEqual(port.closingReports.mock.calls[1][0])
})

it('allows a broader date search without attributing its results to the timeline', async () => {
  const { choose, port } = fixture()
  await choose()
  await screen.findByRole('button', { name: selectLabel })
  fireEvent.change(screen.getByLabelText('วันธุรกิจของรายงาน'), { target: { value: '' } })
  fireEvent.click(button('ใช้ตัวกรองรายงาน'))
  await screen.findByRole('button', { name: selectLabel })
  expect(screen.queryByRole('button', { name: backLabel })).toBeNull()
  expect(port.closingReports.mock.calls.at(-1)?.[0]).toEqual({ status: 'All', limit: 20, storeSessionId: store, shiftId: shift })
})
