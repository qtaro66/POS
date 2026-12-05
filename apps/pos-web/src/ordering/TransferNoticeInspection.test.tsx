import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseTransferNoticeInspection } from '../api/transferNoticeContracts.ts'
import { TransferNoticeInspection } from './TransferNoticeInspection.tsx'
import { TransferNoticeStatus } from './TransferNoticeStatus.tsx'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const reference = { requestId: 'MOVE-1', tableSessionId: 'SESSION-1' }
const fixture = (): Record<string, unknown> => ({ schemaVersion: 1, requestId: 'MOVE-1', transferEventId: 'TRF-000001', tableSessionId: 'SESSION-1', printJobId: 'JOB-1',
  targetStationId: null, status: 'Unknown', attemptCount: 1, latestAttempt: { printAttemptId: 'ATTEMPT-1', status: 'Unknown', startedAt: '2026-12-05T00:00:00Z',
    firstByteAt: '2026-12-05T00:00:01Z', finishedAt: '2026-12-05T00:00:02Z', automaticRetryAllowed: false } })
const latest = (body: Record<string, unknown>) => body.latestAttempt as Record<string, unknown>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const parse = (body: unknown) => parseTransferNoticeInspection(body, 'MOVE-1', 'SESSION-1', 'JOB-1')
const props = { reference, printJobId: 'JOB-1', station: 'แคชเชียร์' }
const mutations: { name: string; change: (body: Record<string, unknown>) => void }[] = [
  { name: 'foreign request', change: body => { body.requestId = 'OTHER' } },
  { name: 'foreign session', change: body => { body.tableSessionId = 'OTHER' } },
  { name: 'foreign job', change: body => { body.printJobId = 'OTHER' } },
  { name: 'bad event', change: body => { body.transferEventId = 'OTHER' } },
  { name: 'extra private field', change: body => { body.host = 'PRIVATE' } },
  { name: 'extra private attempt field', change: body => { latest(body).errorCode = 'PRIVATE' } },
  { name: 'negative count', change: body => { body.attemptCount = -1 } },
  { name: 'fractional count', change: body => { body.attemptCount = 1.5 } },
  { name: 'count overflow', change: body => { body.attemptCount = 2147483648 } },
  { name: 'missing latest', change: body => { body.latestAttempt = null } },
  { name: 'zero with latest', change: body => { body.attemptCount = 0 } },
  { name: 'unknown attempt state', change: body => { latest(body).status = 'Completed' } },
  { name: 'non-UTC date', change: body => { latest(body).finishedAt = '2026-12-05T07:00:02+07:00' } },
  { name: 'impossible date', change: body => { latest(body).startedAt = '2026-02-30T00:00:00Z' } },
  { name: 'inverted times', change: body => { latest(body).finishedAt = '2026-12-04T00:00:00Z' } },
  { name: 'inverted sub-millisecond times', change: body => { latest(body).firstByteAt = '2026-12-05T00:00:01.0000002Z'; latest(body).finishedAt = '2026-12-05T00:00:01.0000001+00:00' } },
  { name: 'terminal without finish', change: body => { latest(body).finishedAt = null } },
  { name: 'unsafe retry', change: body => { latest(body).automaticRetryAllowed = true } },
  { name: 'state mismatch', change: body => { body.status = 'PrintQueued' } },
  { name: 'sent without first byte', change: body => { body.status = 'PrintDispatched'; latest(body).status = 'PrintDispatched'; latest(body).firstByteAt = null } },
  { name: 'failed with first byte', change: body => { body.status = 'Failed'; latest(body).status = 'Failed' } },
]

describe('transfer notice inspection contract and client', () => {
  it('projects and freezes the public evidence only', () => {
    const input = fixture(), result = parse(input)
    expect(Object.isFrozen(result)).toBe(true); expect(Object.isFrozen(result.latestAttempt)).toBe(true)
    latest(input).status = 'PRIVATE'; expect(result.latestAttempt?.status).toBe('Unknown')
  })
  it.each(mutations)('rejects $name', ({ change }) => { const body = fixture(); change(body); expect(() => parse(body)).toThrow() })
  it.each(['Connecting', 'Dispatching', 'Failed', 'PrintDispatched', 'Unknown'])('accepts valid %s evidence', state => {
    const body = fixture(), attempt = latest(body)
    body.status = state === 'Connecting' ? 'PrintQueued' : state; attempt.status = state
    if (state === 'Connecting' || state === 'Failed') attempt.firstByteAt = null
    if (state === 'Connecting' || state === 'Dispatching') attempt.finishedAt = null
    attempt.automaticRetryAllowed = state === 'Failed'
    expect(parse(body).latestAttempt?.status).toBe(state)
  })
  it('accepts a queued safe retry while retaining the immutable previous failed attempt', () => {
    const body = fixture(); body.status = 'PrintQueued'; latest(body).status = 'Failed'; latest(body).firstByteAt = null; latest(body).automaticRetryAllowed = true
    const result = parse(body)
    expect(result.status).toBe('PrintQueued'); expect(result.attemptCount).toBe(1); expect(result.latestAttempt?.status).toBe('Failed')
  })
  it('rejects a queued failure without recorded retry eligibility', () => {
    const body = fixture(); body.status = 'PrintQueued'; latest(body).status = 'Failed'; latest(body).firstByteAt = null
    expect(() => parse(body)).toThrow()
  })
  it('authenticates a GET and URL-encodes the selected opaque job', async () => {
    const job = 'JOB/A ?1', controller = new AbortController(), body = fixture(); body.printJobId = job
    const client = createOrderingClient(identity, { fetch: async (url, init) => {
      expect(String(url)).toContain('/tables/change/MOVE-1/notices/JOB%2FA%20%3F1/inspection')
      expect(init.method).toBe('GET'); expect(init.body).toBeUndefined(); expect(init.signal).toBeInstanceOf(AbortSignal)
      expect(new Headers(init.headers).get('Authorization')).toBe(`Device ${identity.deviceCredential}`)
      expect(new Headers(init.headers).get('X-POS-Employee-Session')).toBe(identity.employeeSessionToken)
      return json(body)
    } })
    expect((await client.transferNoticeInspection('MOVE-1', 'SESSION-1', job, controller.signal)).kind).toBe('ok')
  })
  it('propagates cancellation to the transport and rejects a late success', async () => {
    const controller = new AbortController(); let release!: (value: Response) => void, observed: AbortSignal | null | undefined
    const pending = new Promise<Response>(resolve => { release = resolve })
    const client = createOrderingClient(identity, { fetch: async (_, init) => { observed = init.signal; return pending } })
    const reading = client.transferNoticeInspection('MOVE-1', 'SESSION-1', 'JOB-1', controller.signal)
    controller.abort(); expect(observed?.aborted).toBe(true); release(json(fixture()))
    await expect(reading).rejects.toThrow('unavailable')
  })
  it('rejects invalid identity before I/O and accepts only the exact absence envelope', async () => {
    let calls = 0
    const client = createOrderingClient(identity, { fetch: async () => { calls++; return json({ schemaVersion: 1, errorCode: 'TransferNoticeInspectionNotFound' }, 404) } })
    await expect(client.transferNoticeInspection('MOVE-1', 'SESSION-1', 'bad\njob')).rejects.toThrow(); expect(calls).toBe(0)
    expect((await client.transferNoticeInspection('MOVE-1', 'SESSION-1', 'JOB-1')).kind).toBe('notFound')
    const invalid = createOrderingClient(identity, { fetch: async () => json({ schemaVersion: 1, errorCode: 'PRIVATE' }, 404) })
    await expect(invalid.transferNoticeInspection('MOVE-1', 'SESSION-1', 'JOB-1')).rejects.toThrow('unavailable')
  })
})

describe('transfer notice inspection workspace', () => {
  it('distinguishes a queued policy retry without offering a resend control', async () => {
    const body = fixture(); body.status = 'PrintQueued'; latest(body).status = 'Failed'; latest(body).firstByteAt = null; latest(body).automaticRetryAllowed = true
    const user = userEvent.setup(); let calls = 0
    const client = createOrderingClient(identity, { fetch: async (_, init) => { calls++; expect(init.method).toBe('GET'); return json(body) } })
    render(<TransferNoticeInspection client={client} {...props} />)
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์' }))
    await screen.findByText('งานรอส่งอีกครั้งตามนโยบาย ความพยายามก่อนหน้ายังไม่เริ่มส่ง')
    expect(screen.getByText('ส่งไม่สำเร็จก่อนเริ่มส่ง')).toBeDefined()
    expect(screen.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์' })).toBeDefined(); expect(calls).toBe(1)
  })
  it('reads only on demand and shows uncertainty with a separately guarded copy workflow', async () => {
    let calls = 0; const user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async () => { calls++; return json(fixture()) } })
    const view = render(<TransferNoticeInspection client={client} {...props} />)
    expect(calls).toBe(0); await user.click(screen.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์' }))
    await screen.findByText('ไม่ทราบผล ห้ามส่งซ้ำเอง'); expect(screen.getByText('จำนวนครั้งที่บันทึก: 1')).toBeDefined()
    expect(view.container.querySelectorAll('time')).toHaveLength(3)
    expect(view.container.querySelector('time')?.getAttribute('dateTime')).toBe('2026-12-05T00:00:00Z')
    expect(screen.getByText('ข้อมูลนี้ไม่ยืนยันว่ากระดาษออกแล้ว')).toBeDefined()
    expect(screen.getByRole('button', { name: 'ตรวจประวัติสำเนา แคชเชียร์' })).toBeDefined(); expect(calls).toBe(1)
    expect((screen.getByRole('button', { name: 'ยืนยันสร้างงานสำเนาใหม่' }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('distinguishes no recorded attempt and a missing job', async () => {
    let calls = 0; const user = userEvent.setup(); const body = fixture(); body.status = 'PrintQueued'; body.attemptCount = 0; body.latestAttempt = null
    const client = createOrderingClient(identity, { fetch: async () => ++calls === 1 ? json(body) : json({ schemaVersion: 1, errorCode: 'TransferNoticeInspectionNotFound' }, 404) })
    render(<TransferNoticeInspection client={client} {...props} />)
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์' })); await screen.findByText('ยังไม่มีบันทึกความพยายามส่ง')
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์' })); await screen.findByText('ไม่มีรายละเอียดการส่งของงานนี้')
    expect(screen.queryByText('ยังไม่มีบันทึกความพยายามส่ง')).toBeNull()
  })
  it('clears success during refresh and hides private failure responses', async () => {
    let calls = 0, release!: (value: Response) => void; const pending = new Promise<Response>(resolve => { release = resolve }), user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async () => ++calls === 1 ? json(fixture()) : pending })
    render(<TransferNoticeInspection client={client} {...props} />)
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์' })); await screen.findByText('จำนวนครั้งที่บันทึก: 1')
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์' })); expect(screen.queryByText('จำนวนครั้งที่บันทึก: 1')).toBeNull()
    release(json({ error: 'PRIVATE-HOST' }, 503)); await screen.findByText('อ่านรายละเอียดการส่งไม่ได้ กรุณาตรวจใหม่')
    expect(screen.queryByText(/PRIVATE/)).toBeNull()
  })
  it.each(['client', 'job', 'reference'])('ignores late data after %s changes', async changed => {
    let release!: (value: Response) => void; const pending = new Promise<Response>(resolve => { release = resolve }), user = userEvent.setup()
    let signal: AbortSignal | null | undefined
    const client = createOrderingClient(identity, { fetch: async (_, init) => { signal = init.signal; return pending } })
    const next = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: async () => json(fixture()) })
    const view = render(<TransferNoticeInspection client={client} {...props} />)
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์' }))
    view.rerender(<TransferNoticeInspection client={changed === 'client' ? next : client} {...props}
      printJobId={changed === 'job' ? 'OTHER-JOB' : props.printJobId} reference={changed === 'reference' ? { ...reference, requestId: 'OTHER' } : reference} />)
    expect(signal?.aborted).toBe(true); release(json(fixture()))
    await waitFor(() => expect(screen.queryByText('จำนวนครั้งที่บันทึก: 1')).toBeNull())
    expect(screen.queryByText('ไม่ทราบผล ห้ามส่งซ้ำเอง')).toBeNull()
  })
  it('integrates per-job buttons without automatically reading inspection data', async () => {
    const urls: string[] = [], user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async url => { urls.push(String(url)); return String(url).endsWith('/inspection') ? json(fixture()) : json({
      schemaVersion: 1, ...reference, transferEventId: 'TRF-000001', sourceTableId: 'A01', destinationTableId: 'A02', createdAt: '2026-12-05T00:00:00Z', dispatchEnabled: true,
      jobs: [{ printJobId: 'JOB-1', targetStationId: null, status: 'Unknown' }],
    }) } })
    render(<TransferNoticeStatus client={client} reference={reference} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจสถานะใบแจ้งย้ายล่าสุด' })); await screen.findByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์' })
    expect(urls).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'ดูรายละเอียดการส่ง แคชเชียร์' })); await screen.findByText('จำนวนครั้งที่บันทึก: 1')
    expect(urls).toHaveLength(2)
  })
})
