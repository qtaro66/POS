import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ManualDrawerReadinessPanel } from './ManualDrawerReadinessPanel.tsx'
import { ManualDrawerHistoryPanel } from './ManualDrawerHistoryPanel.tsx'
import { ManualDrawerAuditDeliveryPanel } from './ManualDrawerAuditDeliveryPanel.tsx'
import { ManualDrawerAuditRequestDeliveryPanel } from './ManualDrawerAuditRequestDeliveryPanel.tsx'

const scope = { serviceOrigin: 'https://branch.example', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE' }
const time = '2026-12-01T02:00:00Z', id = 'abcdefab-0000-4000-8000-000000000001'
const receipt = { schemaVersion: 1 as const, branchId: scope.branchId, requestId: id, drawerEventId: `BRANCH:${id}:drawer-event:1`, storeSessionId: 'STORE', shiftId: 'SHIFT', queuedAt: time }
const item = { receipt, status: 'Pending', attemptCount: 0, transitions: [{ status: 'Pending', attemptCount: 0, occurredAt: time }] }
const history = { schemaVersion: 1, branchId: scope.branchId, asOf: time, items: [item], nextCursor: null }
const kinds = ['readiness', 'history', 'delivery', 'request'] as const
type Kind = typeof kinds[number]
const methods = { readiness: 'manualDrawerReadiness', history: 'manualDrawerHistory', delivery: 'manualDrawerAuditDelivery', request: 'manualDrawerAuditRequestDelivery' }
const buttons = { readiness: 'อ่านความพร้อมลิ้นชักใหม่', history: 'อ่านประวัติคำขอลิ้นชักใหม่', delivery: 'อ่านสถานะส่งประวัติลิ้นชักใหม่', request: 'อ่านการส่งประวัติคำขอนี้ใหม่' }
const data = {
  readiness: { schemaVersion: 1, branchId: scope.branchId, asOf: time, storeSessionId: 'STORE', shiftId: 'SHIFT', storeOpen: true, shiftOpen: true, cashierPrinterId: 'CASHIER', drawerSupported: true, pulseConfigured: true, configurationReady: true, blockers: [], commandAvailable: false, availabilityReason: 'CommandNotImplemented', hardwareStatus: 'Unknown' },
  history,
  delivery: { schemaVersion: 1, branchId: scope.branchId, asOf: time, pendingCount: 1, leasedCount: 0, deliveredCount: 0, lastDeliveredAt: null },
  request: { schemaVersion: 1, branchId: scope.branchId, asOf: time, receipt, eventStatus: 'Pending', eventAttemptCount: 0, items: [{ auditId: `${receipt.drawerEventId}:Pending`, eventStatus: 'Pending', occurredAt: time, deliveryStatus: 'Pending', publicationAttemptCount: 0, availableAt: time, lastFailure: null, acknowledgedAt: null }] },
}
const ok = (value: unknown) => ({ kind: 'ok', value })
function port(kind: Kind, read: ReturnType<typeof vi.fn>) { return { [methods[kind]]: read, manualDrawerReadinessScope: scope, manualDrawerHistoryScope: scope, manualDrawerAuditDeliveryScope: scope } }
function view(kind: Kind, value: object) {
  if (kind === 'readiness') return <ManualDrawerReadinessPanel port={value as never} />
  if (kind === 'history') return <ManualDrawerHistoryPanel port={value as never} />
  if (kind === 'delivery') return <ManualDrawerAuditDeliveryPanel port={value as never} />
  return <ManualDrawerAuditRequestDeliveryPanel port={value as never} receipt={receipt} />
}
function deferred() { let resolve!: (value: unknown) => void, reject!: (error: Error) => void; const promise = new Promise((r, j) => { resolve = r; reject = j }); return { promise, resolve, reject } }
async function flush() { await act(async () => { await Promise.resolve() }) }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
afterEach(() => { cleanup(); vi.useRealTimers() })

for (const kind of kinds) {
  it(kind + ' ends an uncooperative read at10s, never retries, and explicitly recovers without reading late fields', async () => {
    vi.useFakeTimers(); const late = deferred(), read = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue(ok(data[kind]))
    render(view(kind, port(kind, read))); await advance(9999); expect(screen.queryByRole('alert')).toBeNull()
    await advance(1); expect(screen.getByRole('alert')).toBeTruthy(); expect(read.mock.calls[0].at(-1).aborted).toBe(true)
    await advance(30000); expect(read).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: buttons[kind] })); await flush()
    expect(screen.queryByRole('alert')).toBeNull(); expect(read).toHaveBeenCalledTimes(2)
    const getter = vi.fn(() => { throw Error('PRIVATE') }), stale = { kind: 'ok' }; Object.defineProperty(stale, 'value', { get: getter })
    await act(async () => { late.resolve(stale); await late.promise }); expect(getter).not.toHaveBeenCalled(); expect(screen.queryByRole('alert')).toBeNull(); expect(vi.getTimerCount()).toBe(0)
  })
  it(kind + ' cancels on owner replacement and unmount, ignores late fields and removes timers', async () => {
    vi.useFakeTimers(); const late = deferred(), read = vi.fn().mockReturnValue(late.promise), first = port(kind, read), rendered = render(view(kind, first))
    const fresh = vi.fn().mockResolvedValue(ok(data[kind])); rendered.rerender(view(kind, port(kind, fresh))); await flush()
    expect(read.mock.calls[0].at(-1).aborted).toBe(true); expect(fresh).toHaveBeenCalledOnce()
    const getter = vi.fn(() => { throw Error('PRIVATE') }), stale = { kind: 'ok' }; Object.defineProperty(stale, 'value', { get: getter })
    await act(async () => { late.resolve(stale); await late.promise }); expect(getter).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0)
    const pending = deferred(), last = vi.fn().mockReturnValue(pending.promise); rendered.rerender(view(kind, port(kind, last))); rendered.unmount()
    expect(last.mock.calls[0].at(-1).aborted).toBe(true); await act(async () => { pending.reject(Error('PRIVATE')); await Promise.resolve() }); expect(vi.getTimerCount()).toBe(0)
  })
  it(kind + ' removes successful timers and hides previous evidence on a refresh timeout', async () => {
    vi.useFakeTimers(); const read = vi.fn().mockResolvedValueOnce(ok(data[kind])).mockReturnValue(new Promise(() => {}))
    render(view(kind, port(kind, read))); await flush(); expect(vi.getTimerCount()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: buttons[kind] })); await advance(10000)
    expect(screen.getByRole('alert')).toBeTruthy(); expect(document.querySelectorAll('time').length).toBe(0); expect(read).toHaveBeenCalledTimes(2)
  })
}
it('history timeout on a later page clears all rows and restarts page one with the same exact filters', async () => {
  vi.useFakeTimers(); const cursor = 'EXACT_cursor-1', read = vi.fn().mockResolvedValueOnce(ok({ ...history, nextCursor: cursor })).mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(ok(history))
  render(view('history', port('history', read))); await flush(); fireEvent.click(screen.getByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม' })); await advance(10000)
  expect(read.mock.calls[1][0]).toEqual({ limit: 20, cursor }); expect(screen.queryByTestId('manual-drawer-history-item')).toBeNull()
  expect(screen.queryByRole('button', { name: 'อ่านคำขอลิ้นชักเพิ่มเติม' })).toBeNull(); fireEvent.click(screen.getByRole('button', { name: buttons.history })); await flush()
  expect(read.mock.calls[2][0]).toEqual({ limit: 20 }); expect(screen.getByTestId('manual-drawer-history-item')).toBeTruthy()
})
it('history filter replacement cancels an uncooperative request before touching its getters', async () => {
  vi.useFakeTimers(); const late = deferred(), filtered = { ...history, status: 'Pending' }, read = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue(ok(filtered))
  render(view('history', port('history', read))); fireEvent.change(screen.getByRole('combobox', { name: 'สถานะคำสั่งลิ้นชัก' }), { target: { value: 'Pending' } }); await flush()
  expect(read.mock.calls[0].at(-1).aborted).toBe(true); expect(read.mock.calls[1][0]).toEqual({ limit: 20, status: 'Pending' })
  const getter = vi.fn(() => { throw Error('PRIVATE') }), stale = { kind: 'ok' }; Object.defineProperty(stale, 'value', { get: getter }); await act(async () => { late.resolve(stale); await late.promise })
  expect(getter).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0); expect(screen.queryByRole('alert')).toBeNull(); expect(screen.getByTestId('manual-drawer-history-item')).toBeTruthy()
})
for (const kind of ['readiness', 'delivery', 'request'] as const) {
  it(kind + ' replaces a pending manual refresh without exposing the cancelled observation', async () => {
    vi.useFakeTimers(); const late = deferred(), read = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue(ok(data[kind]))
    render(view(kind, port(kind, read))); fireEvent.click(screen.getByRole('button', { name: buttons[kind] })); await flush()
    expect(read.mock.calls[0].at(-1).aborted).toBe(true); expect(read).toHaveBeenCalledTimes(2)
    const getter = vi.fn(() => { throw Error('PRIVATE') }), stale = { kind: 'ok' }; Object.defineProperty(stale, 'value', { get: getter })
    await act(async () => { late.resolve(stale); await late.promise }); expect(getter).not.toHaveBeenCalled(); expect(screen.queryByRole('alert')).toBeNull(); expect(vi.getTimerCount()).toBe(0)
  })
}
it('request receipt replacement cancels the previous identity and reads only the new request', async () => {
  vi.useFakeTimers(); const late = deferred(), otherId = 'abcdefab-0000-4000-8000-000000000002', other = { ...receipt, requestId: otherId, drawerEventId: `BRANCH:${otherId}:drawer-event:1` }
  const read = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue(ok({ ...data.request, receipt: other, items: [{ ...data.request.items[0], auditId: `${other.drawerEventId}:Pending` }] })), value = port('request', read)
  const rendered = render(view('request', value)); rendered.rerender(<ManualDrawerAuditRequestDeliveryPanel port={value as never} receipt={other} />); await flush()
  expect(read.mock.calls[0][0]).toBe(id); expect(read.mock.calls[0][1].aborted).toBe(true); expect(read.mock.calls[1][0]).toBe(otherId)
  await act(async () => { late.resolve(ok(data.request)); await late.promise }); expect(screen.queryByRole('alert')).toBeNull(); expect(vi.getTimerCount()).toBe(0)
})
it('history keeps the chosen outcome and publication criteria when explicitly recovering after a timeout', async () => {
  vi.useFakeTimers(); const read = vi.fn().mockResolvedValueOnce(ok(history)).mockReturnValueOnce(new Promise(() => {})).mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(ok({ ...history, items: [], status: 'Unknown', publication: 'Pending' }))
  render(view('history', port('history', read))); await flush()
  fireEvent.change(screen.getByRole('combobox', { name: 'สถานะคำสั่งลิ้นชัก' }), { target: { value: 'Unknown' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'การส่งประวัติ' }), { target: { value: 'Pending' } }); await advance(10000)
  expect(screen.getByRole('alert')).toBeTruthy(); fireEvent.click(screen.getByRole('button', { name: buttons.history })); await flush()
  expect(read.mock.calls[3][0]).toEqual({ limit: 20, status: 'Unknown', publication: 'Pending' }); expect(screen.queryByRole('alert')).toBeNull(); expect(vi.getTimerCount()).toBe(0)
})
