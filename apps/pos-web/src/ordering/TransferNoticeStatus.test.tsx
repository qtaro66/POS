import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { TransferNoticeStatus } from './TransferNoticeStatus.tsx'
import { createTransferNoticeReferenceStore } from './transferNoticeReference.ts'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const reference = { requestId: 'MOVE-1', tableSessionId: 'SESSION-1' }
const fixture = () => ({ schemaVersion: 1, requestId: 'MOVE-1', transferEventId: 'TRF-000001', tableSessionId: 'SESSION-1',
  sourceTableId: 'A01', destinationTableId: 'A02', createdAt: '2026-12-05T00:00:00Z', dispatchEnabled: false,
  jobs: [{ printJobId: 'JOB-1', targetStationId: null, status: 'PrintQueued' }, { printJobId: 'JOB-2', targetStationId: 'KITCHEN', status: 'Unknown' }] })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('transfer notice read-only status and scoped references', () => {
  it('does no automatic I/O and shows queued/unknown without print or retry controls', async () => {
    const calls: string[] = [], user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async (_url, init) => { calls.push(init.method!); return json(fixture()) } })
    render(<TransferNoticeStatus client={client} reference={reference} />)
    expect(calls).toEqual([])
    await user.click(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' }))
    await screen.findByText('แคชเชียร์: รอส่งพิมพ์')
    expect(screen.getByText('KITCHEN: ไม่ทราบผล ห้ามส่งซ้ำเอง')).toBeDefined()
    expect(screen.getByText('ระบบส่งพิมพ์ใบแจ้งย้ายยังไม่เปิดใช้งาน งานที่รอส่งยังไม่ได้พิมพ์')).toBeDefined()
    expect(calls).toEqual(['GET']); expect(screen.getAllByRole('button')).toHaveLength(3)
  })
  it('clears previous success while refreshing and fails closed on unavailable data', async () => {
    let attempt = 0, release!: (value: Response) => void
    const later = new Promise<Response>(resolve => { release = resolve }), user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async () => ++attempt === 1 ? json(fixture()) : later })
    render(<TransferNoticeStatus client={client} reference={reference} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })); await screen.findByText('แคชเชียร์: รอส่งพิมพ์')
    await user.click(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' }))
    expect(screen.queryByText('แคชเชียร์: รอส่งพิมพ์')).toBeNull()
    release(json({ error: 'PRIVATE' }, 503))
    await screen.findByText('อ่านสถานะใบแจ้งย้ายไม่ได้ กรุณาลองตรวจอีกครั้ง')
    expect(screen.queryByText(/PRIVATE/)).toBeNull()
  })
  it('distinguishes legacy absence from a malformed receipt for another session', async () => {
    let count = 0, user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async () => ++count === 1 ? json({ schemaVersion: 1, errorCode: 'TransferNoticeNotFound' }, 404) : json({ ...fixture(), tableSessionId: 'OTHER' }) })
    render(<TransferNoticeStatus client={client} reference={reference} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })); await screen.findByText('ไม่มีข้อมูลใบแจ้งสำหรับการย้ายนี้')
    await user.click(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })); await screen.findByText('อ่านสถานะใบแจ้งย้ายไม่ได้ กรุณาลองตรวจอีกครั้ง')
    expect(screen.queryByText('แคชเชียร์: รอส่งพิมพ์')).toBeNull()
  })
  it('ignores a late result from a replaced authenticated client', async () => {
    let release!: (value: Response) => void, oldCalls = 0, newCalls = 0
    const pending = new Promise<Response>(resolve => { release = resolve }), user = userEvent.setup()
    const first = createOrderingClient(identity, { fetch: async () => { oldCalls++; return pending } })
    const next = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: async () => { newCalls++; return json(fixture()) } })
    const view = render(<TransferNoticeStatus client={first} reference={reference} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })); view.rerender(<TransferNoticeStatus client={next} reference={reference} />)
    release(json(fixture())); await waitFor(() => expect(oldCalls).toBe(1))
    expect(screen.queryByText('แคชเชียร์: รอส่งพิมพ์')).toBeNull(); expect(newCalls).toBe(0)
    await user.click(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })); await screen.findByText('แคชเชียร์: รอส่งพิมพ์')
    expect(newCalls).toBe(1)
  })
  it('stores only a minimal reference and isolates origin/branch/device/employee scope', () => {
    const memory = new Map<string, string>(), storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value) } }
    const original = createTransferNoticeReferenceStore(identity, storage)
    expect(original.save(reference)).toBe(true); expect(original.load()).toEqual(reference)
    const saved = Array.from(memory.values())[0]
    expect(JSON.parse(saved)).toEqual(reference); expect(saved).not.toMatch(/token|credential|pin/i)
    for (const changed of [{ ...identity, employeeId: 'OTHER' }, { ...identity, branchId: 'OTHER' }, { ...identity, deviceId: 'OTHER' }, { ...identity, serviceOrigin: 'https://other.test' }]) expect(createTransferNoticeReferenceStore(changed, storage).load()).toBeNull()
    storage.setItem(original.key, '{"requestId":"MOVE-1","tableSessionId":"SESSION-1","extra":true}')
    expect(original.load()).toBeNull()
    const blocked = createTransferNoticeReferenceStore(identity, { getItem: () => { throw new Error('Blocked') }, setItem: () => { throw new Error('Blocked') } })
    expect(blocked.load()).toBeNull(); expect(blocked.save(reference)).toBe(false)
  })
})
