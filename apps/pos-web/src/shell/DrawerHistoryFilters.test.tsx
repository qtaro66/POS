import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { ManualDrawerHistoryItem, ManualDrawerHistoryPage, ManualDrawerPublicationFilter } from '../api/manualDrawerHistoryContracts.ts'
import { ManualDrawerHistoryPanel } from './ManualDrawerHistoryPanel.tsx'

const scope = { serviceOrigin: 'https://branch.example', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE' }
const time = '2026-12-02T13:00:00Z'
const ack = '2026-12-02T13:00:01.1234567Z'
function item(index = 1, delivered = false, unknown = false): ManualDrawerHistoryItem {
  const requestId = `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`
  const total = unknown ? 3 : 1
  return { receipt: { schemaVersion: 1, branchId: scope.branchId, requestId, drawerEventId: `${scope.branchId}:${requestId}:drawer-event:1`,
    storeSessionId: 'STORE', shiftId: 'SHIFT', queuedAt: time }, status: unknown ? 'Unknown' : 'Pending', attemptCount: unknown ? 1 : 0,
    transitions: unknown ? [{ status: 'Pending', attemptCount: 0, occurredAt: time }, { status: 'Dispatching', attemptCount: 1, occurredAt: time },
      { status: 'Unknown', attemptCount: 1, occurredAt: time }] : [{ status: 'Pending', attemptCount: 0, occurredAt: time }],
    auditDelivery: { totalCount: total, pendingCount: delivered ? 0 : total, deliveredCount: delivered ? total : 0,
      leasedCount: 0, lastAcknowledgedAt: delivered ? ack : null } }
}
function page(items: ManualDrawerHistoryItem[] = [item()], publication?: ManualDrawerPublicationFilter | null, nextCursor: string | null = null): ManualDrawerHistoryPage {
  return { schemaVersion: 1, branchId: scope.branchId, asOf: time, items, nextCursor,
    ...(publication === undefined ? {} : { publication }) }
}
const ok = (value: ManualDrawerHistoryPage) => ({ kind: 'ok' as const, value })
const select = () => screen.getByRole('combobox', { name: 'การส่งประวัติ' })
const refresh = () => screen.getByRole('button', { name: 'อ่านประวัติคำขอลิ้นชักใหม่' })
const more = () => screen.getByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม' })
const rows = () => screen.queryAllByTestId('manual-drawer-history-item')

it('retires old cursors and expanded rows on filter change while keeping publication on load more', async () => {
  const detail = vi.fn()
  const read = vi.fn().mockResolvedValueOnce(ok(page([item(1)], null, 'all-next')))
    .mockResolvedValueOnce(ok(page([item(2)], 'Pending', 'pending-next')))
    .mockResolvedValueOnce(ok(page([item(3)], 'Pending')))
    .mockResolvedValueOnce(ok(page([], 'Delivered')))
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read, manualDrawerAuditRequestDelivery: detail }} />)
  await screen.findByTestId('manual-drawer-history-item')
  fireEvent.click(screen.getByRole('button', { name: 'ดูลำดับสถานะคำขอนี้' }))
  await screen.findByRole('list', { name: 'ลำดับสถานะคำขอ' })
  fireEvent.change(select(), { target: { value: 'Pending' } })
  await waitFor(() => expect(rows()).toHaveLength(1))
  await waitFor(() => expect(rows()[0].textContent).toContain(item(2).receipt.requestId))
  expect(screen.queryByRole('list', { name: 'ลำดับสถานะคำขอ' })).toBeNull()
  fireEvent.click(more())
  await waitFor(() => expect(rows()).toHaveLength(2))
  fireEvent.change(select(), { target: { value: 'Delivered' } })
  await screen.findByText('ยังไม่มีรายการยืนยันครบในตัวกรองนี้')
  expect(rows()).toHaveLength(0)
  expect(screen.queryByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')).toBeNull()
  expect(read.mock.calls.map(call => call[0])).toEqual([
    { limit: 20 }, { limit: 20, publication: 'Pending' }, { limit: 20, cursor: 'pending-next', publication: 'Pending' },
    { limit: 20, publication: 'Delivered' },
  ])
})

it('filters acknowledged history independently of a physical Unknown without reading its detail', async () => {
  const detail = vi.fn(), read = vi.fn().mockResolvedValueOnce(ok(page([])))
    .mockResolvedValueOnce(ok(page([item(7, true, true)], 'Delivered')))
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read, manualDrawerAuditRequestDelivery: detail }} />)
  await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  fireEvent.change(select(), { target: { value: 'Delivered' } })
  const row = within(await screen.findByTestId('manual-drawer-history-item'))
  expect(row.getByText('ไม่ทราบผลการส่ง (Unknown) · จำนวนครั้งที่เริ่มส่ง 1')).toBeTruthy()
  expect(row.getByText('ประวัติรายการนี้รอยืนยัน 0 · ยืนยันแล้ว 3 · อยู่ระหว่างส่ง 0')).toBeTruthy()
  expect(detail).not.toHaveBeenCalled()
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('replaces a busy filter and ignores its late result even when transport ignores abort', async () => {
  let completePending!: (value: ReturnType<typeof ok>) => void
  const read = vi.fn().mockResolvedValueOnce(ok(page([])))
    .mockImplementationOnce(() => new Promise<ReturnType<typeof ok>>(resolve => { completePending = resolve }))
    .mockResolvedValueOnce(ok(page([item(3, true)], 'Delivered')))
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  fireEvent.change(select(), { target: { value: 'Pending' } })
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  expect((refresh() as HTMLButtonElement).disabled).toBe(true)
  expect((select() as HTMLSelectElement).disabled).toBe(false)
  fireEvent.change(select(), { target: { value: 'Delivered' } })
  await screen.findByTestId('manual-drawer-history-item')
  await act(async () => completePending(ok(page([item(2)], 'Pending'))))
  expect(rows()).toHaveLength(1)
  expect(rows()[0].textContent).toContain(item(3).receipt.requestId)
  expect(rows()[0].textContent).not.toContain(item(2).receipt.requestId)
  expect(read.mock.calls[1][1].aborted).toBe(true)
  expect((select() as HTMLSelectElement).value).toBe('Delivered')
})

it('refreshes a filtered first page with current acknowledgement membership and no old cursor', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(page([])))
    .mockResolvedValueOnce(ok(page([item(1)], 'Pending', 'pending-next')))
    .mockResolvedValueOnce(ok(page([], 'Pending')))
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  fireEvent.change(select(), { target: { value: 'Pending' } })
  await screen.findByTestId('manual-drawer-history-item')
  fireEvent.click(refresh())
  await screen.findByText('ยังไม่มีรายการรอยืนยันในตัวกรองนี้')
  expect(read.mock.calls.map(call => call[0])).toEqual([{ limit: 20 }, { limit: 20, publication: 'Pending' }, { limit: 20, publication: 'Pending' }])
  expect(screen.queryByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม' })).toBeNull()
})

it('does not fall back to unfiltered legacy data after HTTP rejection and recovers only when All is selected', async () => {
  const legacy = item(1); delete legacy.auditDelivery
  const read = vi.fn().mockResolvedValueOnce(ok(page([legacy])))
    .mockResolvedValueOnce({ kind: 'unavailable', reason: 'http', httpStatus: 400 })
    .mockResolvedValueOnce(ok(page([legacy])))
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  await screen.findByText('ยังไม่มีข้อมูลการส่งประวัติในรายการนี้')
  fireEvent.change(select(), { target: { value: 'Pending' } })
  await screen.findByRole('alert')
  expect(rows()).toHaveLength(0)
  expect(read).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('alert').textContent).toContain('เลือกทั้งหมด')
  fireEvent.change(select(), { target: { value: '' } })
  await screen.findByText('ยังไม่มีข้อมูลการส่งประวัติในรายการนี้')
  expect(read.mock.calls[2][0]).toEqual({ limit: 20 })
})

it.each(['missing', 'mismatch'] as const)('rejects %s filter evidence without showing an empty successful filtered list', async fault => {
  const read = vi.fn().mockResolvedValueOnce(ok(page([])))
    .mockResolvedValueOnce(ok(page([], fault === 'missing' ? undefined : 'Delivered')))
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  fireEvent.change(select(), { target: { value: 'Pending' } })
  await screen.findByRole('alert')
  expect(screen.queryByText('ยังไม่มีรายการรอยืนยันในตัวกรองนี้')).toBeNull()
  expect(rows()).toHaveLength(0)
})

it('resets the filter for a replacement owner and ignores the old filtered response', async () => {
  let complete!: (value: ReturnType<typeof ok>) => void
  const oldRead = vi.fn().mockResolvedValueOnce(ok(page([])))
    .mockImplementationOnce(() => new Promise<ReturnType<typeof ok>>(resolve => { complete = resolve }))
  const { rerender } = render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: oldRead }} />)
  await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  fireEvent.change(select(), { target: { value: 'Pending' } })
  await waitFor(() => expect(oldRead).toHaveBeenCalledTimes(2))
  const newRead = vi.fn(async () => ok(page([])))
  rerender(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: { ...scope, employeeId: 'OTHER' }, manualDrawerHistory: newRead }} />)
  await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  await act(async () => complete(ok(page([item(1)], 'Pending'))))
  expect((select() as HTMLSelectElement).value).toBe('')
  expect(newRead.mock.calls[0]).toHaveLength(2)
  expect(oldRead.mock.calls[1][1].aborted).toBe(true)
  expect(rows()).toHaveLength(0)
})
