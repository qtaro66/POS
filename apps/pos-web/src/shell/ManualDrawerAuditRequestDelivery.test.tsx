import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { canonicalManualDrawerAuditRequestId, parseManualDrawerAuditRequestDelivery, type ManualDrawerAuditRequestDelivery } from '../api/manualDrawerAuditRequestDeliveryContracts.ts'
import type { ManualDrawerHistoryStatus } from '../api/manualDrawerHistoryContracts.ts'
import { createOrderingClient } from '../api/orderingClient.ts'
import { ManualDrawerAuditRequestDeliveryPanel, type ManualDrawerAuditRequestDeliveryPort } from './ManualDrawerAuditRequestDeliveryPanel.tsx'
import { ManualDrawerHistoryPanel, type ManualDrawerHistoryPort } from './ManualDrawerHistoryPanel.tsx'

const scope = { serviceOrigin: 'https://branch.example', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE' }
const requestId = 'abcdefab-0000-4000-8000-000000000001'
const otherId = 'abcdefab-0000-4000-8000-000000000002'
const time = '2026-12-01T02:00:00Z'
function value(status: ManualDrawerHistoryStatus = 'Unknown'): ManualDrawerAuditRequestDelivery {
  const chain: ManualDrawerHistoryStatus[] = status === 'Pending' ? ['Pending'] : status === 'Failed' ? ['Pending', 'Failed'] :
    status === 'Dispatching' ? ['Pending', 'Dispatching'] : ['Pending', 'Dispatching', status]
  const receipt = { schemaVersion: 1 as const, branchId: scope.branchId, requestId, drawerEventId: `${scope.branchId}:${requestId}:drawer-event:1`, storeSessionId: 'STORE', shiftId: 'SHIFT', queuedAt: time }
  return { schemaVersion: 1, branchId: scope.branchId, asOf: time, receipt, eventStatus: status, eventAttemptCount: status === 'Pending' || status === 'Failed' ? 0 : 1,
    items: chain.map(eventStatus => ({ auditId: `${receipt.drawerEventId}:${eventStatus}`, eventStatus, occurredAt: time,
      deliveryStatus: 'Delivered', publicationAttemptCount: 2, availableAt: time, lastFailure: null, acknowledgedAt: time })) }
}
const parse = (data: unknown) => parseManualDrawerAuditRequestDelivery(data, scope.branchId, requestId)
const ok = (data = value()) => ({ kind: 'ok' as const, value: data })
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const port = (read = vi.fn(async (_id: string, _signal?: AbortSignal) => ok())): ManualDrawerAuditRequestDeliveryPort => ({ manualDrawerAuditDeliveryScope: scope, manualDrawerAuditRequestDelivery: read })
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done }); return { promise, resolve } }

describe('request-specific drawer audit delivery contract', () => {
  it.each(['Pending', 'Dispatching', 'Dispatched', 'Failed', 'Unknown'] as const)('accepts %s physical evidence independently of delivered audit', status => {
    expect(parse(value(status))).toEqual(value(status))
  })
  it('projects public fields only and preserves backwards clocks and seven-digit timestamp identity', () => {
    const original = value(); const data = { ...original, pin: 'private', payloadJson: 'private', receipt: { ...original.receipt, host: 'private' },
      items: original.items.map((item, index) => ({ ...item, occurredAt: index === 1 ? '2026-11-30T02:00:00Z' : item.occurredAt, leaseOwner: 'private' })) }
    const projected = parse(data); expect(JSON.stringify(projected)).not.toContain('private')
    expect(projected.items[1].occurredAt).toBe('2026-11-30T02:00:00Z')
    expect(parseManualDrawerAuditRequestDelivery(value(), scope.branchId, requestId, { ...original.receipt, queuedAt: '2026-12-01T02:00:00.0000000+00:00' })).toEqual(original)
    expect(() => parseManualDrawerAuditRequestDelivery(value(), scope.branchId, requestId, { ...original.receipt, queuedAt: '2026-12-01T02:00:00.0000001Z' })).toThrow()
  })
  it.each([{ schemaVersion: 2 }, { branchId: 'FOREIGN' }, { asOf: 'bad' }, { eventStatus: 'Bad' }, { eventAttemptCount: 0 },
    { receipt: { ...value().receipt, requestId: otherId } }, { receipt: { ...value().receipt, drawerEventId: 'other' } },
    { receipt: { ...value().receipt, branchId: 'FOREIGN' } }, { receipt: { ...value().receipt, requestId: requestId.toUpperCase() } },
    { items: [] }, { items: [...value().items, value().items[0]] }])('rejects malformed or foreign detail %j', patch => {
    expect(() => parse({ ...value(), ...patch })).toThrow()
  })
  it.each([{ auditId: 'foreign' }, { eventStatus: 'Pending' }, { occurredAt: 'bad' }, { availableAt: 'bad' },
    { deliveryStatus: 'Unknown' }, { publicationAttemptCount: -1 }, { publicationAttemptCount: 0.5 },
    { publicationAttemptCount: Number.MAX_SAFE_INTEGER + 1 }, { publicationAttemptCount: 0 }, { lastFailure: 'RawException' },
    { lastFailure: 'CentralRejected' }, { acknowledgedAt: null }, { acknowledgedAt: 'bad' }])('rejects contradictory delivered entry %j', patch => {
    const data = value(); data.items[2] = { ...data.items[2], ...patch } as typeof data.items[number]; expect(() => parse(data)).toThrow()
  })
  it('accepts legitimate pending and leased metadata without inventing failures or acknowledgements', () => {
    const data = value(); data.items[0] = { ...data.items[0], deliveryStatus: 'Pending', publicationAttemptCount: 0, acknowledgedAt: null }
    data.items[1] = { ...data.items[1], deliveryStatus: 'Leased', publicationAttemptCount: 3, acknowledgedAt: null, lastFailure: 'TransportUnavailable' }
    data.items[2] = { ...data.items[2], deliveryStatus: 'Pending', publicationAttemptCount: 4, acknowledgedAt: null }
    expect(parse(data)).toEqual(data)
    data.items[0].lastFailure = 'CentralRejected'; expect(() => parse(data)).toThrow()
    data.items[0].lastFailure = null; data.items[1].publicationAttemptCount = 0; expect(() => parse(data)).toThrow()
    data.items[1].publicationAttemptCount = 3; data.items[2].acknowledgedAt = time; expect(() => parse(data)).toThrow()
  })
  it('binds immutable receipt context as well as the requested UUID', () => {
    expect(() => parseManualDrawerAuditRequestDelivery(value(), scope.branchId, otherId)).toThrow()
    expect(() => parseManualDrawerAuditRequestDelivery(value(), scope.branchId, requestId, { ...value().receipt, shiftId: 'OTHER' })).toThrow()
    expect(canonicalManualDrawerAuditRequestId(requestId.toUpperCase())).toBe(requestId)
    expect(() => canonicalManualDrawerAuditRequestId('bad/target?pin=secret')).toThrow()
  })
})

describe('drawer audit request delivery GET client', () => {
  it('uses full authenticated owner scope and canonical target with no request body or action', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => response(value()))
    const client = createOrderingClient({ ...scope, deviceCredential: 'device-token', employeeSessionToken: 'employee-token' }, { fetch })
    expect(client.manualDrawerAuditDeliveryScope).toEqual(scope)
    expect(await client.manualDrawerAuditRequestDelivery(requestId.toUpperCase())).toEqual(ok())
    expect(fetch.mock.calls[0][0]).toBe(`https://branch.example/api/v1/ordering/manual-drawer/requests/${requestId}/audit-delivery`)
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', headers: { Authorization: 'Device device-token', 'X-POS-Employee-Session': 'employee-token' } })
    expect(fetch.mock.calls[0][1].body).toBeUndefined()
    expect(await client.manualDrawerAuditRequestDelivery('bad')).toMatchObject({ kind: 'unavailable', reason: 'protocol' }); expect(fetch).toHaveBeenCalledOnce()
  })
  it.each([401, 403, 404, 409, 500])('never retries HTTP %i', async status => {
    const fetch = vi.fn(async () => response({}, status)); const client = createOrderingClient({ ...scope, deviceCredential: 'device', employeeSessionToken: 'session' }, { fetch })
    expect(await client.manualDrawerAuditRequestDelivery(requestId)).toEqual({ kind: 'unavailable', reason: 'http', httpStatus: status }); expect(fetch).toHaveBeenCalledOnce()
  })
  it('rejects cross-request responses and propagates cancellation without any retry', async () => {
    const fetch = vi.fn(async () => response(value())); const client = createOrderingClient({ ...scope, deviceCredential: 'device', employeeSessionToken: 'session' }, { fetch })
    expect(await client.manualDrawerAuditRequestDelivery(otherId)).toMatchObject({ kind: 'unavailable', reason: 'protocol' })
    const abort = new AbortController(); abort.abort()
    expect(await client.manualDrawerAuditRequestDelivery(requestId, abort.signal)).toMatchObject({ kind: 'unavailable', reason: 'aborted' }); expect(fetch).toHaveBeenCalledOnce()
  })
})

describe('lazy request audit delivery inspection', () => {
  it('does no detail I/O until history expands and aborts on collapse', async () => {
    const data = value(); const pending = deferred<ReturnType<typeof ok>>(); const read = vi.fn((_id: string, _signal?: AbortSignal) => pending.promise)
    const history: ManualDrawerHistoryPort = { ...port(read), manualDrawerHistoryScope: scope, manualDrawerHistory: vi.fn(async () => ({ kind: 'ok' as const, value: { schemaVersion: 1 as const, branchId: scope.branchId, asOf: time,
      items: [{ receipt: data.receipt, status: data.eventStatus, attemptCount: data.eventAttemptCount, transitions: data.items.map(item => ({ status: item.eventStatus, attemptCount: item.eventStatus === 'Pending' ? 0 : 1, occurredAt: item.occurredAt })) }], nextCursor: null } })) }
    render(<ManualDrawerHistoryPanel port={history} />)
    await screen.findByTestId('manual-drawer-history-item'); expect(read).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'ดูลำดับสถานะคำขอนี้' })); await waitFor(() => expect(read).toHaveBeenCalledOnce())
    expect(read.mock.calls[0][0]).toBe(requestId)
    fireEvent.click(screen.getByRole('button', { name: 'ดูลำดับสถานะคำขอนี้' })); expect(read.mock.calls[0][1]?.aborted).toBe(true)
    await act(async () => { pending.resolve(ok()); await pending.promise })
    expect(screen.queryByRole('region', { name: 'การส่งประวัติคำขอนี้ไปส่วนกลาง' })).toBeNull()
  })
  it('shows delivered audit while physical result remains Unknown and failed refresh removes evidence', async () => {
    const read = vi.fn(async () => ok()); render(<ManualDrawerAuditRequestDeliveryPanel port={port(read)} receipt={value().receipt} />)
    await screen.findByText(/สถานะคำสั่งที่บันทึก: Unknown/)
    expect(screen.getAllByText(/ส่วนกลางยืนยันบันทึกแล้ว/)).toHaveLength(3)
    expect(screen.queryByText(/กำหนดให้เริ่มตรวจส่งได้ตั้งแต่/)).toBeNull()
    expect(screen.getByText(/ผลคำสั่งอุปกรณ์ยังไม่ทราบ/)).toBeTruthy()
    expect(screen.queryByLabelText('PIN')).toBeNull(); expect(screen.getAllByRole('button')).toHaveLength(1)
    read.mockRejectedValueOnce(new Error('PRIVATE failure'))
    fireEvent.click(screen.getByRole('button', { name: 'อ่านการส่งประวัติคำขอนี้ใหม่' })); await screen.findByRole('alert')
    expect(screen.queryByText(/สถานะคำสั่งที่บันทึก/)).toBeNull(); expect(screen.queryByText(/PRIVATE failure/)).toBeNull()
  })
  it.each(['branchId', 'deviceId', 'employeeId', 'serviceOrigin'] as const)('hides and aborts previous %s evidence even if response arrives late', async field => {
    const pending = deferred<ReturnType<typeof ok>>(); const read = vi.fn((_id: string, _signal?: AbortSignal) => pending.promise)
    const view = render(<ManualDrawerAuditRequestDeliveryPanel port={port(read)} receipt={value().receipt} />)
    await waitFor(() => expect(read).toHaveBeenCalledOnce())
    view.rerender(<ManualDrawerAuditRequestDeliveryPanel port={{ manualDrawerAuditDeliveryScope: { ...scope, [field]: field === 'serviceOrigin' ? 'https://other.example' : 'OTHER' },
      manualDrawerAuditRequestDelivery: vi.fn(async () => ({ kind: 'unavailable' as const, reason: 'network' as const })) }} receipt={value().receipt} />)
    await screen.findByRole('alert'); expect(read.mock.calls[0][1]?.aborted).toBe(true)
    await act(async () => { pending.resolve(ok()); await pending.promise })
    expect(screen.queryByText(/สถานะคำสั่งที่บันทึก/)).toBeNull()
  })
  it('cannot display a response for another target or contradictory selected receipt', async () => {
    const read = vi.fn(async () => ok()); const view = render(<ManualDrawerAuditRequestDeliveryPanel port={port(read)} receipt={value().receipt} />)
    await screen.findByText(/สถานะคำสั่งที่บันทึก/)
    view.rerender(<ManualDrawerAuditRequestDeliveryPanel port={port(read)} receipt={{ ...value().receipt, requestId: otherId }} />)
    await screen.findByRole('alert'); expect(screen.queryByText(/สถานะคำสั่งที่บันทึก/)).toBeNull()
  })
  it('cancels stale refresh and accepts only the newest observation', async () => {
    const pending = deferred<ReturnType<typeof ok>>(); const read = vi.fn(async (_id: string, _signal?: AbortSignal) => ok()).mockImplementationOnce(() => pending.promise)
    render(<ManualDrawerAuditRequestDeliveryPanel port={port(read)} receipt={value().receipt} />)
    fireEvent.click(screen.getByRole('button', { name: 'อ่านการส่งประวัติคำขอนี้ใหม่' }))
    await screen.findByText(/สถานะคำสั่งที่บันทึก/); expect(read.mock.calls[0][1]?.aborted).toBe(true)
    await act(async () => { pending.resolve(ok(value('Pending'))); await pending.promise })
    expect(screen.getByText(/สถานะคำสั่งที่บันทึก: Unknown/)).toBeTruthy()
  })
  it('shows legacy unsupported without fetching and explains eligibility without a connectivity promise', async () => {
    const view = render(<ManualDrawerAuditRequestDeliveryPanel port={{}} receipt={value().receipt} />)
    expect(screen.getByText(/ยังไม่รองรับรายละเอียดการส่งประวัติรายคำขอ/)).toBeTruthy(); expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true)
    const data = value('Pending'); data.items[0] = { ...data.items[0], deliveryStatus: 'Pending', publicationAttemptCount: 2, acknowledgedAt: null, lastFailure: 'AcknowledgmentUnavailable' }
    view.rerender(<ManualDrawerAuditRequestDeliveryPanel port={port(vi.fn(async () => ok(data)))} receipt={data.receipt} />)
    const section = await screen.findByRole('region', { name: 'การส่งประวัติคำขอนี้ไปส่วนกลาง' })
    await within(section).findByText(/ยังยืนยันคำตอบรับจากส่วนกลางไม่ได้/)
    expect(within(section).getByText(/ไม่ใช่เวลารับประกันว่าจะเชื่อมต่อได้/)).toBeTruthy()
  })
})
