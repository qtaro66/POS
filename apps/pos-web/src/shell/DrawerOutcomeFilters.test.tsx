import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ManualDrawerHistoryPanel } from './ManualDrawerHistoryPanel.tsx'

const scope = { serviceOrigin: 'https://branch.example', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE' }
const at = '2026-12-03T04:00:00Z'
function page(status: 'Unknown' | 'Pending' | null = null, delivered = false, empty = false, cursor: string | null = null, index = 1) {
  const requestId = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
  return { schemaVersion: 1, branchId: scope.branchId, asOf: at, publication: delivered ? 'Delivered' : null,
    status, nextCursor: cursor, items: empty ? [] : [{ receipt: { schemaVersion: 1, branchId: scope.branchId, requestId,
      drawerEventId: `${scope.branchId}:${requestId}:drawer-event:1`, storeSessionId: 'STORE', shiftId: 'SHIFT', queuedAt: at },
      status: 'Unknown', attemptCount: 1, transitions: ['Pending', 'Dispatching', 'Unknown'].map(status => ({ status,
        attemptCount: status === 'Pending' ? 0 : 1, occurredAt: at })), auditDelivery: { totalCount: 3,
        pendingCount: delivered ? 0 : 3, deliveredCount: delivered ? 3 : 0, leasedCount: 0, lastAcknowledgedAt: delivered ? at : null } }] }
}
const ok = (value: unknown) => ({ kind: 'ok' as const, value })
const status = () => screen.getByRole('combobox', { name: 'สถานะคำสั่งลิ้นชัก' })
const publication = () => screen.getByRole('combobox', { name: 'การส่งประวัติ' })
const clear = () => screen.getByRole('button', { name: 'ล้างตัวกรองประวัติ' })
const rows = () => screen.queryAllByTestId('manual-drawer-history-item')

it('combines both filters, retires cursors/details, retains both on paging/refresh and explicitly clears both', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(page()))
    .mockResolvedValueOnce(ok(page('Unknown', false, false, 'old')))
    .mockResolvedValueOnce(ok(page('Unknown', true, false, 'combined')))
    .mockResolvedValueOnce(ok(page('Unknown', true, false, null, 2)))
    .mockResolvedValueOnce(ok(page('Unknown', true)))
    .mockResolvedValueOnce(ok(page()))
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  await screen.findByTestId('manual-drawer-history-item')
  fireEvent.change(status(), { target: { value: 'Unknown' } })
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  await screen.findByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม' })
  fireEvent.click(screen.getByRole('button', { name: 'ดูลำดับสถานะคำขอนี้' }))
  await screen.findByRole('list', { name: 'ลำดับสถานะคำขอ' })
  fireEvent.change(publication(), { target: { value: 'Delivered' } })
  await screen.findByText('ประวัติรายการนี้รอยืนยัน 0 · ยืนยันแล้ว 3 · อยู่ระหว่างส่ง 0')
  expect(screen.queryByRole('list', { name: 'ลำดับสถานะคำขอ' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม' }))
  await waitFor(() => expect(rows()).toHaveLength(2))
  fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติคำขอลิ้นชักใหม่' }))
  await waitFor(() => expect(rows()).toHaveLength(1))
  expect((status() as HTMLSelectElement).value).toBe('Unknown')
  expect((publication() as HTMLSelectElement).value).toBe('Delivered')
  fireEvent.click(clear())
  await screen.findByText('ประวัติรายการนี้รอยืนยัน 3 · ยืนยันแล้ว 0 · อยู่ระหว่างส่ง 0')
  expect((status() as HTMLSelectElement).value).toBe('')
  expect((publication() as HTMLSelectElement).value).toBe('')
  expect(read.mock.calls.map(call => call[0])).toEqual([{ limit: 20 }, { limit: 20, status: 'Unknown' },
    { limit: 20, status: 'Unknown', publication: 'Delivered' }, { limit: 20, cursor: 'combined', status: 'Unknown', publication: 'Delivered' },
    { limit: 20, status: 'Unknown', publication: 'Delivered' }, { limit: 20 }])
})

it('replaces a busy status filter and ignores its late response', async () => {
  let release!: (value: ReturnType<typeof ok>) => void
  const read = vi.fn().mockResolvedValueOnce(ok(page()))
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    .mockResolvedValueOnce(ok(page('Pending', false, true)))
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  await screen.findByTestId('manual-drawer-history-item')
  fireEvent.change(status(), { target: { value: 'Unknown' } })
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  fireEvent.change(status(), { target: { value: 'Pending' } })
  await screen.findByText('ยังไม่มีรายการตามสถานะคำสั่งและตัวกรองที่เลือก')
  await act(async () => release(ok(page('Unknown'))))
  expect(rows()).toHaveLength(0)
  expect((status() as HTMLSelectElement).value).toBe('Pending')
  expect(read.mock.calls[1][1].aborted).toBe(true)
})

it.each(['missing', 'wrong', 'http'] as const)('fails closed for %s outcome evidence and recovers only on explicit clearing', async fault => {
  const value: Record<string, unknown> = page('Unknown', false, true)
  if (fault === 'missing') delete value.status
  if (fault === 'wrong') value.status = 'Pending'
  const read = vi.fn().mockResolvedValueOnce(ok(page()))
    .mockResolvedValueOnce(fault === 'http' ? { kind: 'unavailable', reason: 'http', httpStatus: 400 } : ok(value))
    .mockResolvedValueOnce(ok(page()))
  render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  await screen.findByTestId('manual-drawer-history-item')
  fireEvent.change(status(), { target: { value: 'Unknown' } })
  await screen.findByRole('alert')
  expect(rows()).toHaveLength(0)
  expect(screen.queryByText('ยังไม่มีรายการตามสถานะคำสั่งและตัวกรองที่เลือก')).toBeNull()
  expect(read).toHaveBeenCalledTimes(2)
  fireEvent.click(clear())
  await screen.findByTestId('manual-drawer-history-item')
  expect(read.mock.calls[2][0]).toEqual({ limit: 20 })
})

it('resets both filters for a replacement owner', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(page())).mockResolvedValueOnce(ok(page('Unknown')))
    .mockResolvedValueOnce(ok(page('Unknown', true)))
  const { rerender } = render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
  await screen.findByTestId('manual-drawer-history-item')
  fireEvent.change(status(), { target: { value: 'Unknown' } })
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  fireEvent.change(publication(), { target: { value: 'Delivered' } })
  await screen.findByText('ประวัติรายการนี้รอยืนยัน 0 · ยืนยันแล้ว 3 · อยู่ระหว่างส่ง 0')
  const next = vi.fn().mockResolvedValue(ok(page(null, false, true)))
  rerender(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: { ...scope, employeeId: 'OTHER' }, manualDrawerHistory: next }} />)
  await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  expect((status() as HTMLSelectElement).value).toBe('')
  expect((publication() as HTMLSelectElement).value).toBe('')
  expect(next.mock.calls[0][0]).toEqual({ limit: 20 })
})
