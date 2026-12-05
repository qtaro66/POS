import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseNoticeCopies } from '../api/noticeCopiesContracts.ts'
import { TransferNoticeCopies } from './TransferNoticeCopies.tsx'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const target = { requestId: 'MOVE-1', tableSessionId: 'SESSION-1', printJobId: 'ORIGINAL' }
const props = { reference: { requestId: 'MOVE-1', tableSessionId: 'SESSION-1' }, printJobId: 'ORIGINAL', station: 'แคชเชียร์' }
const item = (id = 'COPY-1') => ({ printJobId: id, queuedAt: '2026-12-05T00:00:00Z', status: 'PrintQueued', attemptCount: 0 })
const page = () => ({ schemaVersion: 1, requestId: target.requestId, tableSessionId: target.tableSessionId, originalPrintJobId: target.printJobId,
  transferEventId: 'TRF-000001', targetStationId: null, totalCount: 1, items: [item()], nextCursor: null as string | null })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

describe('notice copies contract and client', () => {
  it('freezes a detached public page and distinguishes empty history', () => {
    const body = page(), parsed = parseNoticeCopies(body, target)
    expect(Object.isFrozen(parsed)).toBe(true); expect(Object.isFrozen(parsed.items)).toBe(true); expect(Object.isFrozen(parsed.items[0])).toBe(true)
    body.items[0]!.status = 'PRIVATE'; expect(parsed.items[0]!.status).toBe('PrintQueued')
    expect(parseNoticeCopies({ ...page(), totalCount: 0, items: [] }, target).items).toHaveLength(0)
  })
  it.each([
    { name: 'wrong original', change: (body: ReturnType<typeof page>) => { body.originalPrintJobId = 'OTHER' } },
    { name: 'wrong move', change: (body: ReturnType<typeof page>) => { body.requestId = 'OTHER' } },
    { name: 'wrong session', change: (body: ReturnType<typeof page>) => { body.tableSessionId = 'OTHER' } },
    { name: 'bad event', change: (body: ReturnType<typeof page>) => { body.transferEventId = 'OTHER' } },
    { name: 'unknown state', change: (body: ReturnType<typeof page>) => { body.items[0]!.status = 'PRIVATE' } },
    { name: 'original as copy', change: (body: ReturnType<typeof page>) => { body.items[0]!.printJobId = 'ORIGINAL' } },
    { name: 'invalid time', change: (body: ReturnType<typeof page>) => { body.items[0]!.queuedAt = 'yesterday' } },
    { name: 'negative count', change: (body: ReturnType<typeof page>) => { body.items[0]!.attemptCount = -1 } },
    { name: 'duplicate job', change: (body: ReturnType<typeof page>) => { body.totalCount = 2; body.items.push(item()) } },
    { name: 'truncated page', change: (body: ReturnType<typeof page>) => { body.totalCount = 2 } },
    { name: 'missing first items', change: (body: ReturnType<typeof page>) => { body.items = [] } },
    { name: 'invalid cursor', change: (body: ReturnType<typeof page>) => { body.totalCount = 2; body.nextCursor = 'bad=' } },
  ])('rejects $name', ({ change }) => { const body = page(); change(body); expect(() => parseNoticeCopies(body, target)).toThrow() })
  it('rejects private/extra fields, oversized pages and repeated cursors', () => {
    expect(() => parseNoticeCopies({ ...page(), employeeId: 'PRIVATE' }, target)).toThrow()
    expect(() => parseNoticeCopies({ ...page(), items: [{ ...item(), reason: 'PRIVATE' }] }, target)).toThrow()
    expect(() => parseNoticeCopies({ ...page(), totalCount: 2, items: [item(), item('COPY-2')] }, target, { limit: 1 })).toThrow()
    expect(() => parseNoticeCopies({ ...page(), totalCount: 2, nextCursor: 'SAME' }, target, { limit: 1, cursor: 'SAME' })).toThrow()
    expect(() => parseNoticeCopies(page(), target, { limit: 0 })).toThrow()
  })
  it('authenticates, encodes exact original and cursor, validates before I/O and propagates cancellation', async () => {
    let calls = 0, observed: AbortSignal | undefined; let release!: (response: Response) => void
    const pending = new Promise<Response>(resolve => { release = resolve }), controller = new AbortController()
    const selected = { ...target, printJobId: 'ORIGINAL/A ?1' }
    const client = createOrderingClient(identity, { fetch: async (url, init) => {
      calls++; expect(String(url)).toContain('/notices/ORIGINAL%2FA%20%3F1/reprints?limit=1&cursor=ABC_-')
      expect(init.method).toBe('GET'); expect(init.body).toBeUndefined(); observed = init.signal as AbortSignal
      expect(new Headers(init.headers).get('Authorization')).toBe(`Device ${identity.deviceCredential}`)
      expect(new Headers(init.headers).get('X-POS-Employee-Session')).toBe(identity.employeeSessionToken)
      return pending
    } })
    await expect(client.noticeCopies(target, { limit: 51 })).rejects.toThrow(); expect(calls).toBe(0)
    const reading = client.noticeCopies(selected, { limit: 1, cursor: 'ABC_-' }, controller.signal)
    controller.abort(); expect(observed?.aborted).toBe(true); release(json({ ...page(), originalPrintJobId: selected.printJobId }))
    await expect(reading).rejects.toThrow(); expect(calls).toBe(1)
  })
  it('distinguishes only the exact missing-parent envelope from unavailable responses', async () => {
    for (const [body, status, missing] of [[{ schemaVersion: 1, errorCode: 'NoticeCopiesNotFound' }, 404, true], [{ schemaVersion: 1, errorCode: 'OTHER' }, 404, false], [{}, 503, false]] as const) {
      const client = createOrderingClient(identity, { fetch: async () => json(body, status) })
      if (missing) expect((await client.noticeCopies(target)).kind).toBe('notFound')
      else await expect(client.noticeCopies(target)).rejects.toThrow()
    }
  })
})

describe('notice copies PC workspace', () => {
  it('loads only on demand, refreshes membership and navigates read-only copy inspection and attempts', async () => {
    const calls: string[] = [], user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async (url, init) => {
      calls.push(String(url)); expect(init.method).toBe('GET'); expect(init.body).toBeUndefined()
      if (String(url).endsWith('/inspection')) return json({ schemaVersion: 1, requestId: 'MOVE-1', transferEventId: 'TRF-000001', tableSessionId: 'SESSION-1', printJobId: 'COPY-1', targetStationId: null, status: 'Unknown', attemptCount: 1,
        latestAttempt: { printAttemptId: 'ATTEMPT-1', status: 'Unknown', startedAt: '2026-12-05T00:00:00Z', firstByteAt: '2026-12-05T00:00:01Z', finishedAt: '2026-12-05T00:00:02Z', automaticRetryAllowed: false } })
      if (String(url).includes('/attempts?')) return json({ schemaVersion: 1, requestId: 'MOVE-1', transferEventId: 'TRF-000001', tableSessionId: 'SESSION-1', printJobId: 'COPY-1', targetStationId: null, totalCount: 0, items: [], nextCursor: null })
      return json(page())
    } })
    const view = render(<TransferNoticeCopies client={client} {...props} />); expect(calls).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์' }))
    await screen.findByText('งานสำเนา: COPY-1'); expect(calls).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์ สำเนา 1' }))
    await screen.findByText('ไม่ทราบผล ห้ามส่งซ้ำเอง')
    expect(screen.queryByRole('button', { name: 'ยืนยันสร้างงานสำเนาใหม่' })).toBeNull()
    expect(screen.getAllByRole('button', { name: /^ตรวจประวัติสำเนา/ })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติการส่ง แคชเชียร์ สำเนา 1' }))
    await screen.findByText('ไม่มีรายการในหน้าประวัตินี้'); expect(calls).toHaveLength(3)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์' })); await screen.findByText('งานสำเนา: COPY-1'); expect(calls).toHaveLength(4)
    view.unmount(); render(<TransferNoticeCopies client={client} {...props} />); expect(calls).toHaveLength(4)
  })
  it('retains the exact next-page cursor for retry and refreshes without it', async () => {
    const calls: string[] = [], user = userEvent.setup(); let failures = 1
    const twenty = Array.from({ length: 20 }, (_, index) => item('COPY-' + index))
    const client = createOrderingClient(identity, { fetch: async (url, init) => {
      calls.push(String(url)); expect(init.method).toBe('GET')
      if (String(url).includes('cursor=NEXT')) { if (failures-- > 0) return json({}, 503); return json({ ...page(), totalCount: 21, items: [item('OLDER')] }) }
      return json({ ...page(), totalCount: 21, items: twenty, nextCursor: 'NEXT' })
    } })
    render(<TransferNoticeCopies client={client} {...props} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์' })); await screen.findByText('งานสำเนา: COPY-0')
    await user.click(screen.getByRole('button', { name: 'ดูสำเนาก่อนหน้า' })); await screen.findByText('อ่านประวัติสำเนาไม่ได้ กรุณาตรวจใหม่')
    await user.click(screen.getByRole('button', { name: 'ลองอ่านหน้าสำเนาเดิมอีกครั้ง' })); await screen.findByText('งานสำเนา: OLDER')
    expect(calls[1]).toBe(calls[2]); expect(calls[2]).toContain('cursor=NEXT')
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์' })); await screen.findByText('งานสำเนา: COPY-0'); expect(calls[3]).not.toContain('cursor=')
  })
  it('shows empty and missing-parent states separately', async () => {
    const user = userEvent.setup(), client = createOrderingClient(identity, { fetch: async () => json({ ...page(), totalCount: 0, items: [] }) })
    const view = render(<TransferNoticeCopies client={client} {...props} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์' })); await screen.findByText('ยังไม่มีงานสำเนา')
    const missing = createOrderingClient(identity, { fetch: async () => json({ schemaVersion: 1, errorCode: 'NoticeCopiesNotFound' }, 404) })
    view.rerender(<TransferNoticeCopies client={missing} {...props} />); expect(screen.queryByText('ยังไม่มีงานสำเนา')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์' })); await screen.findByText('ไม่พบงานต้นฉบับสำหรับประวัติสำเนานี้')
  })
  it('aborts on replaced identity and hides late rows and nested inspection', async () => {
    let release!: (response: Response) => void, signal: AbortSignal | undefined
    const pending = new Promise<Response>(resolve => { release = resolve }), user = userEvent.setup()
    const first = createOrderingClient(identity, { fetch: async (_, init) => { signal = init.signal as AbortSignal; return pending } })
    const second = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: async () => json({ ...page(), totalCount: 0, items: [] }) })
    const view = render(<TransferNoticeCopies client={first} {...props} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์' })); view.rerender(<TransferNoticeCopies client={second} {...props} />)
    expect(signal?.aborted).toBe(true); release(json(page()))
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์' })); await screen.findByText('ยังไม่มีงานสำเนา')
    expect(screen.queryByText('งานสำเนา: COPY-1')).toBeNull(); expect(within(screen.getByRole('region', { name: 'ประวัติสำเนา แคชเชียร์' })).getAllByRole('button')).toHaveLength(1)
    await waitFor(() => expect(screen.queryByText('กำลังอ่านประวัติสำเนา…')).toBeNull())
  })
})
