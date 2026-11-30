import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseManualDrawerHistory, validateManualDrawerHistoryQuery, type ManualDrawerHistoryItem, type ManualDrawerHistoryPage, type ManualDrawerHistoryStatus } from '../api/manualDrawerHistoryContracts.ts'
import { ManualDrawerHistoryPanel } from './ManualDrawerHistoryPanel.tsx'

const scope = { serviceOrigin: 'https://branch.example', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE' }
const time = '2026-11-30T02:00:00Z'
function item(status: ManualDrawerHistoryStatus = 'Pending', index = 1): ManualDrawerHistoryItem {
  const requestId = `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`
  const statuses: ManualDrawerHistoryStatus[] = status === 'Pending' ? ['Pending'] : status === 'Failed' ? ['Pending', 'Failed'] : status === 'Dispatching' ? ['Pending', 'Dispatching'] : ['Pending', 'Dispatching', status]
  return { receipt: { schemaVersion: 1, branchId: scope.branchId, requestId, drawerEventId: `${scope.branchId}:${requestId}:drawer-event:1`, storeSessionId: 'STORE', shiftId: 'SHIFT', queuedAt: time }, status, attemptCount: status === 'Pending' || status === 'Failed' ? 0 : 1,
    transitions: statuses.map(status => ({ status, attemptCount: status === 'Pending' || status === 'Failed' ? 0 : 1, occurredAt: time })) }
}
const page = (items = [item()], nextCursor: string | null = null): ManualDrawerHistoryPage => ({ schemaVersion: 1, branchId: scope.branchId, asOf: time, items, nextCursor })
const ok = (value = page()) => ({ kind: 'ok' as const, value })
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

describe('manual drawer history public contract', () => {
  it.each<ManualDrawerHistoryStatus>(['Pending', 'Dispatching', 'Dispatched', 'Failed', 'Unknown'])('accepts coherent %s history and projects public fields only', status => {
    const value = page([item(status)])
    expect(parseManualDrawerHistory({ ...value, pin: 'secret', host: 'private', items: [{ ...value.items[0], pulse: [1] }] }, scope.branchId)).toEqual(value)
  })
  it('preserves backwards clocks and exact first-instant precision', () => {
    const value = page([item('Unknown')]); value.items[0].transitions[1].occurredAt = '2026-11-29T02:00:00Z'
    expect(parseManualDrawerHistory(value, scope.branchId)).toEqual(value)
    value.items[0].transitions[0].occurredAt = '2026-11-30T02:00:00.0000001Z'
    expect(() => parseManualDrawerHistory(value, scope.branchId)).toThrow()
  })
  it.each([{ schemaVersion: 2 }, { branchId: 'OTHER' }, { asOf: 'yesterday' }, { nextCursor: '' }, { nextCursor: 'x'.repeat(2049) }, { items: [item(), item()] }, { items: [], nextCursor: 'next' }])('rejects malformed envelopes %j', patch => {
    expect(() => parseManualDrawerHistory({ ...page(), ...patch }, scope.branchId)).toThrow()
  })
  it.each([{ status: 'Unknown' }, { attemptCount: 1 }, { transitions: [] }, { transitions: [{ status: 'Failed', attemptCount: 0, occurredAt: time }] }, { receipt: { ...item().receipt, branchId: 'OTHER' } }, { receipt: { ...item().receipt, drawerEventId: 'forged' } }, { receipt: { ...item().receipt, requestId: 'not-uuid' } }])('rejects contradictory entries %j', patch => {
    expect(() => parseManualDrawerHistory(page([{ ...item(), ...patch } as ManualDrawerHistoryItem]), scope.branchId)).toThrow()
  })
  it.each([{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { cursor: 'x'.repeat(2049) }, { cursor: '../' }, { pin: 'secret' }])('rejects invalid query %j', query => {
    expect(() => validateManualDrawerHistoryQuery(query)).toThrow()
  })
})
describe('manual drawer history client', () => {
  it('uses authenticated GET with owner scope and bounded query only', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => response(page()))
    const client = createOrderingClient({ ...scope, deviceCredential: 'device-token', employeeSessionToken: 'employee-token' }, { fetch })
    expect(await client.manualDrawerHistory({ cursor: 'next_1', limit: 20 })).toEqual(ok())
    expect(client.manualDrawerHistoryScope).toEqual(scope)
    expect(fetch.mock.calls[0][0]).toBe('https://branch.example/api/v1/ordering/manual-drawer/history?limit=20&cursor=next_1')
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', cache: 'no-store', credentials: 'omit' })
    expect(fetch.mock.calls[0][1].body).toBeUndefined()
    await client.manualDrawerHistory({ limit: 99 }); expect(fetch).toHaveBeenCalledTimes(1)
  })
  it.each([401, 403, 404, 409, 500])('does not retry HTTP %i', async status => {
    const fetch = vi.fn(async () => response({}, status)); const client = createOrderingClient({ ...scope, deviceCredential: 'device-token', employeeSessionToken: 'employee-token' }, { fetch })
    expect(await client.manualDrawerHistory()).toEqual({ kind: 'unavailable', reason: 'http', httpStatus: status }); expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('rejects foreign-branch evidence and propagates caller cancellation without retry', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => response({ ...page(), branchId: 'OTHER' }))
    const client = createOrderingClient({ ...scope, deviceCredential: 'device-token', employeeSessionToken: 'employee-token' }, { fetch })
    expect(await client.manualDrawerHistory()).toEqual({ kind: 'unavailable', reason: 'protocol' })
    const abort = new AbortController(); abort.abort()
    expect(await client.manualDrawerHistory({}, abort.signal)).toEqual({ kind: 'unavailable', reason: 'aborted' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
describe('manual drawer history panel', () => {
  it('shows readonly history, expands timeline, appends next page, and refreshes from the beginning', async () => {
    const read = vi.fn().mockResolvedValueOnce(ok(page([item('Unknown')], 'next'))).mockResolvedValueOnce(ok(page([item('Dispatched', 2)]))).mockResolvedValueOnce(ok(page([])))
    render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
    await screen.findByText('อาจส่งคำสั่งแล้ว จึงไม่ส่งซ้ำอัตโนมัติ')
    fireEvent.click(screen.getByRole('button', { name: 'ดูลำดับสถานะคำขอนี้' })); expect(screen.getByRole('list', { name: 'ลำดับสถานะคำขอ' }).textContent).toContain('Pending')
    fireEvent.click(screen.getByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม' })); await waitFor(() => expect(screen.getAllByTestId('manual-drawer-history-item')).toHaveLength(2))
    fireEvent.click(screen.getByRole('button', { name: 'อ่านประวัติคำขอลิ้นชักใหม่' })); await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
    expect(read.mock.calls.map(call => call[0])).toEqual([{ limit: 20 }, { limit: 20, cursor: 'next' }, { limit: 20 }]); expect(screen.queryByRole('textbox')).toBeNull()
  })
  it('clears old rows when pagination fails or repeats an event', async () => {
    const read = vi.fn().mockResolvedValueOnce(ok(page([item()], 'next'))).mockResolvedValueOnce(ok(page()))
    render(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
    fireEvent.click(await screen.findByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม' })); await screen.findByRole('alert'); expect(screen.queryAllByTestId('manual-drawer-history-item')).toHaveLength(0)
  })
  it('supports legacy ports and ignores late responses from a different owner', async () => {
    const { rerender } = render(<ManualDrawerHistoryPanel port={{}} />); expect(screen.getByRole('status').textContent).toContain('ยังไม่รองรับ')
    let resolve!: (value: ReturnType<typeof ok>) => void
    const read = vi.fn((_query, _signal) => new Promise<ReturnType<typeof ok>>(r => { resolve = r }))
    rerender(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: scope, manualDrawerHistory: read }} />)
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    rerender(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: { ...scope, employeeId: 'OTHER' }, manualDrawerHistory: vi.fn(async () => ok(page([]))) }} />)
    await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้'); await act(async () => resolve(ok()))
    expect(screen.queryAllByTestId('manual-drawer-history-item')).toHaveLength(0); expect(read.mock.calls[0][1].aborted).toBe(true)
  })
  it.each(['serviceOrigin', 'branchId', 'deviceId', 'employeeId'] as const)('clears private history when %s changes', async key => {
    const first = { manualDrawerHistoryScope: scope, manualDrawerHistory: vi.fn(async () => ok()) }
    const { rerender } = render(<ManualDrawerHistoryPanel port={first} />)
    await screen.findByTestId('manual-drawer-history-item')
    const changed = { ...scope, [key]: key === 'serviceOrigin' ? 'https://other.example' : 'OTHER' }
    const read = vi.fn(async () => ok({ ...page([]), branchId: changed.branchId }))
    rerender(<ManualDrawerHistoryPanel port={{ manualDrawerHistoryScope: changed, manualDrawerHistory: read }} />)
    expect(screen.queryAllByTestId('manual-drawer-history-item')).toHaveLength(0)
    await screen.findByText('ยังไม่มีคำขอลิ้นชักของพนักงานบนเครื่องนี้')
  })
})
