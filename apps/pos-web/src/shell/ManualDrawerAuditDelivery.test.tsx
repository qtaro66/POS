import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { parseManualDrawerAuditDelivery, type ManualDrawerAuditDelivery } from '../api/manualDrawerAuditDeliveryContracts.ts'
import { createOrderingClient, type OrderingSession } from '../api/orderingClient.ts'
import { ManualDrawerAuditDeliveryPanel, type ManualDrawerAuditDeliveryPort } from './ManualDrawerAuditDeliveryPanel.tsx'

const scope = { serviceOrigin: 'https://branch.example', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE' }
const time = '2026-12-01T02:00:00Z'
const value = (): ManualDrawerAuditDelivery => ({ schemaVersion: 1, branchId: scope.branchId, asOf: time, pendingCount: 3, leasedCount: 1, deliveredCount: 2, lastDeliveredAt: time })
const ok = (data = value()) => ({ kind: 'ok' as const, value: data })
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const port = (read = vi.fn(async () => ok())): ManualDrawerAuditDeliveryPort => ({ manualDrawerAuditDeliveryScope: scope, manualDrawerAuditDelivery: read })
function deferred<T>() { let resolve!: (v: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }

describe('manual drawer audit delivery contract', () => {
  it('projects only counts and durable ack time, preserving pending as inclusive of leased', () => {
    expect(parseManualDrawerAuditDelivery({ ...value(), pin: 'private', payloadJson: 'private' }, scope.branchId)).toEqual(value())
    expect(parseManualDrawerAuditDelivery({ ...value(), pendingCount: 0, leasedCount: 0, deliveredCount: 0, lastDeliveredAt: null }, scope.branchId).deliveredCount).toBe(0)
  })
  it.each([{ schemaVersion: 2 }, { branchId: 'OTHER' }, { asOf: 'bad' }, { pendingCount: -1 }, { pendingCount: 0 },
    { leasedCount: 4 }, { leasedCount: 0.5 }, { deliveredCount: Number.MAX_SAFE_INTEGER + 1 },
    { deliveredCount: 0 }, { lastDeliveredAt: null }, { lastDeliveredAt: 'bad' }])('rejects contradictory evidence %j', patch => {
    expect(() => parseManualDrawerAuditDelivery({ ...value(), ...patch }, scope.branchId)).toThrow()
  })
})

it('uses authenticated GET only and handles HTTP/protocol errors', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => response(value()))
  const session: OrderingSession = { ...scope, deviceCredential: 'synthetic-device', employeeSessionToken: 'synthetic-session' }
  const client = createOrderingClient(session, { fetch })
  expect(client.manualDrawerAuditDeliveryScope).toEqual(scope)
  expect(await client.manualDrawerAuditDelivery()).toEqual(ok())
  expect(fetch.mock.calls[0][0]).toBe('https://branch.example/api/v1/ordering/manual-drawer/audit-delivery')
  expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET' })
  fetch.mockImplementationOnce(async () => response({}, 503))
  expect(await client.manualDrawerAuditDelivery()).toMatchObject({ kind: 'unavailable', reason: 'http' })
  fetch.mockImplementationOnce(async () => response({ ...value(), branchId: 'OTHER' }))
  expect(await client.manualDrawerAuditDelivery()).toMatchObject({ kind: 'unavailable', reason: 'protocol' })
})

it('shows audit counts without device authority and clears stale data on failed refresh', async () => {
  const read = vi.fn(async () => ok()); render(<ManualDrawerAuditDeliveryPanel port={port(read)} />)
  await screen.findByText(/ยังไม่ยืนยันจากส่วนกลาง: 3/)
  expect(screen.getByText(/ไม่ใช่คำสั่งเปิดลิ้นชัก/)).toBeTruthy()
  read.mockRejectedValueOnce(new Error('private transport detail'))
  fireEvent.click(screen.getByRole('button', { name: 'อ่านสถานะส่งประวัติลิ้นชักใหม่' }))
  await screen.findByRole('alert'); expect(screen.queryByText(/ยังไม่ยืนยันจากส่วนกลาง: 3/)).toBeNull()
  expect(screen.queryByText(/private transport detail/)).toBeNull()
})

it.each(['branchId', 'deviceId', 'employeeId', 'serviceOrigin'] as const)('aborts and hides previous %s owner evidence', async field => {
  const pending = deferred<ReturnType<typeof ok>>()
  const read = vi.fn((_signal?: AbortSignal) => pending.promise)
  const old = port(read); const view = render(<ManualDrawerAuditDeliveryPanel port={old} />)
  await waitFor(() => expect(read).toHaveBeenCalledOnce())
  view.rerender(<ManualDrawerAuditDeliveryPanel port={{ manualDrawerAuditDeliveryScope: { ...scope, [field]: field === 'serviceOrigin' ? 'https://other.example' : 'OTHER' }, manualDrawerAuditDelivery: vi.fn(async () => ({ kind: 'unavailable' as const, reason: 'network' as const })) }} />)
  await screen.findByRole('alert'); expect(read.mock.calls[0][0]?.aborted).toBe(true)
  await act(async () => { pending.resolve(ok()); await pending.promise })
  expect(screen.queryByText(/ยังไม่ยืนยันจากส่วนกลาง: 3/)).toBeNull()
})

it('supports legacy ports without fetching or showing counts', () => {
  render(<ManualDrawerAuditDeliveryPanel port={{}} />)
  expect(screen.getByText(/ยังไม่รองรับสถานะส่งประวัติลิ้นชัก/)).toBeTruthy()
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true)
})
