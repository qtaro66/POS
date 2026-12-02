import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { ManualDrawerHistoryItem, ManualDrawerHistoryPage, ManualDrawerHistoryPublication } from '../api/manualDrawerHistoryContracts.ts'
import { at, deliveryView, legacyDeliveryView } from '../api/deliveryOverviewTestFixtures.ts'
import { DataFreshnessPanel } from './DataFreshnessPanel.tsx'
import { DeliveryOverviewPanel } from './DeliveryOverviewPanel.tsx'
import { ManualDrawerHistoryPanel } from './ManualDrawerHistoryPanel.tsx'

const scope = { serviceOrigin: 'https://branch.example', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE' }
const time = '2026-12-02T02:00:00Z'
const acknowledged = '2026-12-02T02:00:01.1234567Z'
const pending: ManualDrawerHistoryPublication = { totalCount: 1, pendingCount: 1, deliveredCount: 0, leasedCount: 0, lastAcknowledgedAt: null }
function item(index = 1, unknown = false, auditDelivery?: ManualDrawerHistoryPublication): ManualDrawerHistoryItem {
  const requestId = `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`
  return { receipt: { schemaVersion: 1, branchId: scope.branchId, requestId, drawerEventId: `${scope.branchId}:${requestId}:drawer-event:1`,
    storeSessionId: 'STORE', shiftId: 'SHIFT', queuedAt: time }, status: unknown ? 'Unknown' : 'Pending', attemptCount: unknown ? 1 : 0,
    transitions: unknown ? [{ status: 'Pending', attemptCount: 0, occurredAt: time }, { status: 'Dispatching', attemptCount: 1, occurredAt: time }, { status: 'Unknown', attemptCount: 1, occurredAt: time }] :
      [{ status: 'Pending', attemptCount: 0, occurredAt: time }], ...(auditDelivery ? { auditDelivery } : {}) }
}
function page(items: ManualDrawerHistoryItem[], nextCursor: string | null = null): ManualDrawerHistoryPage {
  return { schemaVersion: 1, branchId: scope.branchId, asOf: time, items, nextCursor }
}
const ok = (value: ManualDrawerHistoryPage) => ({ kind: 'ok' as const, value })

it('separates delivered audit evidence from physical Unknown and never eagerly reads per-request detail', async () => {
  const detail = vi.fn(), read = vi.fn(async () => ok(page([item(1, true,
    { totalCount: 3, pendingCount: 0, deliveredCount: 3, leasedCount: 0, lastAcknowledgedAt: acknowledged })])))
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read, manualDrawerAuditRequestDelivery: detail }} />)
  const row = within(await screen.findByTestId('manual-drawer-history-item'))
  expect(row.getByText('ไม่ทราบผลการส่ง (Unknown) · จำนวนครั้งที่เริ่มส่ง 1')).toBeTruthy()
  expect(row.getByText('ประวัติรายการนี้รอยืนยัน 0 · ยืนยันแล้ว 3 · อยู่ระหว่างส่ง 0')).toBeTruthy()
  expect(row.getByText('อาจส่งคำสั่งแล้ว จึงไม่ส่งซ้ำอัตโนมัติ')).toBeTruthy()
  expect(row.getByText('การยืนยันประวัติไม่ใช่การยืนยันว่าลิ้นชักเปิดจริง')).toBeTruthy()
  expect(row.getAllByRole('time').some(node => node.getAttribute('datetime') === acknowledged)).toBe(true)
  expect(detail).not.toHaveBeenCalled()
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('shows legacy missing publication information as unknown without zero counts or an acknowledgement', async () => {
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: vi.fn(async () => ok(page([item()]))) }} />)
  expect(await screen.findByText('ยังไม่มีข้อมูลการส่งประวัติในรายการนี้')).toBeTruthy()
  expect(screen.queryByTestId('drawer-history-publication')).toBeNull()
  expect(screen.queryByText(/ประวัติรายการนี้รอยืนยัน 0/)).toBeNull()
})

it('keeps per-row publication evidence during pagination and removes it when refresh fails', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(page([item(1, false, pending)], 'next')))
    .mockResolvedValueOnce(ok(page([item(2, true, { totalCount: 3, pendingCount: 2, deliveredCount: 1, leasedCount: 1, lastAcknowledgedAt: acknowledged })])))
    .mockResolvedValueOnce({ kind: 'unavailable', reason: 'network' })
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  expect(await screen.findByText('ประวัติรายการนี้รอยืนยัน 1 · ยืนยันแล้ว 0 · อยู่ระหว่างส่ง 0')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม' }))
  expect(await screen.findByText('ประวัติรายการนี้รอยืนยัน 2 · ยืนยันแล้ว 1 · อยู่ระหว่างส่ง 1')).toBeTruthy()
  expect(screen.getAllByTestId('drawer-history-publication')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติคำขอลิ้นชักใหม่' }))
  expect(screen.queryAllByTestId('drawer-history-publication')).toHaveLength(0)
  await screen.findByRole('alert')
  expect(read.mock.calls.map(call => call[0])).toEqual([{ limit: 20 }, { limit: 20, cursor: 'next' }, { limit: 20 }])
})

it('does not restore another owner publication summary from a late response', async () => {
  let resolve!: (value: ReturnType<typeof ok>) => void
  const read = vi.fn(() => new Promise<ReturnType<typeof ok>>(done => { resolve = done }))
  const { rerender } = render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
  rerender(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: { ...scope, employeeId: 'OTHER' }, manualDrawerHistory: vi.fn(async () => ok(page([]))) }} />)
  await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  await act(async () => resolve(ok(page([item(1, false, pending)]))))
  expect(screen.queryByTestId('drawer-history-publication')).toBeNull()
})

it('navigates the v3 Branch aggregate to the current owner history without another read or command', async () => {
  const read = vi.fn(async () => ok(page([item(1, false, pending)]))), detail = vi.fn()
  const overview = deliveryView(0, 0, 0, 0, 0, 7)
  overview.snapshot.branchId = scope.branchId
  render(<DataFreshnessPanel state={{ synced: { phase: 'unsupported' }, sent: { phase: 'ready', timestamp: at, overview } }} onRefresh={vi.fn()}
    drawerPort={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read, manualDrawerAuditRequestDelivery: detail }} />)
  await screen.findByTestId('drawer-history-publication')
  const target = screen.getByTestId('drawer-history-target'), scroll = vi.fn()
  target.scrollIntoView = scroll
  fireEvent.click(screen.getByRole('button', { name: 'ตรวจสอบประวัติของฉันบนเครื่องนี้' }))
  expect(document.activeElement).toBe(target)
  expect(scroll).toHaveBeenCalledWith({ block: 'start' })
  expect(read).toHaveBeenCalledTimes(1)
  expect(detail).not.toHaveBeenCalled()
  expect(screen.getByText('ยอดประวัติลิ้นชักข้างต้นรวมทั้งสาขา ส่วนประวัติของฉันแสดงเฉพาะพนักงานและเครื่องนี้')).toBeTruthy()
  expect(screen.getAllByText('ประวัติลิ้นชักรอ 7').length).toBeGreaterThan(0)
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('focuses the current history target after a global refresh replaces the history panel', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(page([item(1, false, pending)]))).mockResolvedValueOnce(ok(page([])))
  const overview = deliveryView(); overview.snapshot.branchId = scope.branchId
  const onRefresh = vi.fn()
  render(<DataFreshnessPanel state={{ synced: { phase: 'unsupported' }, sent: { phase: 'ready', timestamp: at, overview } }} onRefresh={onRefresh}
    drawerPort={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  await screen.findByTestId('drawer-history-publication')
  const before = screen.getByTestId('drawer-history-target')
  fireEvent.click(screen.getByRole('button', { name: 'อ่านสถานะใหม่' }))
  await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  const current = screen.getByTestId('drawer-history-target')
  expect(current).not.toBe(before)
  fireEvent.click(screen.getByRole('button', { name: 'ตรวจสอบประวัติของฉันบนเครื่องนี้' }))
  expect(document.activeElement).toBe(current)
  expect(read).toHaveBeenCalledTimes(2)
  expect(onRefresh).toHaveBeenCalledTimes(1)
})

it('does not link a Branch aggregate to a history port scoped to another Branch', async () => {
  render(<DataFreshnessPanel state={{ synced: { phase: 'unsupported' }, sent: { phase: 'ready', timestamp: at, overview: deliveryView() } }} onRefresh={vi.fn()}
    drawerPort={{ manualDrawerHistoryScope: scope, manualDrawerHistory: vi.fn(async () => ok(page([]))) }} />)
  await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  expect(screen.queryByRole('button', { name: 'ตรวจสอบประวัติของฉันบนเครื่องนี้' })).toBeNull()
})

it('does not offer scoped navigation for legacy, unavailable or unsupported history coverage', () => {
  const callback = vi.fn()
  const { rerender } = render(<DeliveryOverviewPanel reading={{ phase: 'ready', timestamp: at, overview: legacyDeliveryView() }} onOpenDrawerHistory={callback} />)
  expect(screen.queryByRole('button', { name: 'ตรวจสอบประวัติของฉันบนเครื่องนี้' })).toBeNull()
  rerender(<DeliveryOverviewPanel reading={{ phase: 'unavailable' }} onOpenDrawerHistory={callback} />)
  expect(screen.queryByRole('button', { name: 'ตรวจสอบประวัติของฉันบนเครื่องนี้' })).toBeNull()
  rerender(<DeliveryOverviewPanel reading={{ phase: 'ready', timestamp: at, overview: deliveryView() }} />)
  expect(screen.queryByRole('button', { name: 'ตรวจสอบประวัติของฉันบนเครื่องนี้' })).toBeNull()
  expect(callback).not.toHaveBeenCalled()
})
