import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseTransferNoticeAttempts, validateTransferNoticeAttemptsQuery } from '../api/transferNoticeAttemptsContracts.ts'
import { TransferNoticeAttempts } from './TransferNoticeAttempts.tsx'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const props = { reference: { requestId: 'MOVE-1', tableSessionId: 'SESSION-1' }, printJobId: 'JOB-1', station: 'แคชเชียร์' }
const attempt = (id = 'ATTEMPT-1') => ({ printAttemptId: id, status: 'Failed', startedAt: '2026-12-05T00:00:00Z', firstByteAt: null,
  finishedAt: '2026-12-05T00:00:01Z', automaticRetryAllowed: true })
const fixture = (): Record<string, unknown> => ({ schemaVersion: 1, requestId: 'MOVE-1', transferEventId: 'TRF-000001', tableSessionId: 'SESSION-1', printJobId: 'JOB-1',
  targetStationId: null, totalCount: 1, items: [attempt()], nextCursor: null })
const parse = (value: unknown, query = {}) => parseTransferNoticeAttempts(value, 'MOVE-1', 'SESSION-1', 'JOB-1', query)
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const mutations: { name: string; change: (body: Record<string, unknown>) => void }[] = [
  { name: 'foreign request', change: body => { body.requestId = 'OTHER' } },
  { name: 'foreign session', change: body => { body.tableSessionId = 'OTHER' } },
  { name: 'foreign job', change: body => { body.printJobId = 'OTHER' } },
  { name: 'private page field', change: body => { body.host = 'PRIVATE' } },
  { name: 'private attempt field', change: body => { body.items = [{ ...attempt(), errorCode: 'PRIVATE' }] } },
  { name: 'duplicate attempts', change: body => { body.totalCount = 2; body.items = [attempt(), attempt()] } },
  { name: 'negative total', change: body => { body.totalCount = -1 } },
  { name: 'invalid total', change: body => { body.totalCount = 2147483648 } },
  { name: 'first page falsely empty', change: body => { body.items = [] } },
  { name: 'short continuing page', change: body => { body.nextCursor = 'opaque_cursor'; body.totalCount = 30 } },
  { name: 'truncated first page without continuation', change: body => { body.totalCount = 30 } },
  { name: 'bad cursor encoding', change: body => { body.nextCursor = 'bad=' } },
  { name: 'unsafe unknown retry', change: body => { body.items = [{ ...attempt(), status: 'Unknown' }] } },
  { name: 'inverted time', change: body => { body.items = [{ ...attempt(), finishedAt: '2026-12-04T00:00:00Z' }] } },
]

describe('transfer notice attempt history contract and client', () => {
  it('freezes a projected page and observations without retaining caller mutations', () => {
    const body = fixture(), result = parse(body)
    expect(Object.isFrozen(result)).toBe(true); expect(Object.isFrozen(result.items)).toBe(true); expect(Object.isFrozen(result.items[0])).toBe(true)
    body.items = []; expect(result.items).toHaveLength(1)
  })
  it.each(mutations)('rejects $name', ({ change }) => { const body = fixture(); change(body); expect(() => parse(body)).toThrow() })
  it.each([0, 51, 1.5, NaN])('rejects invalid limit %s', limit => expect(() => validateTransferNoticeAttemptsQuery({ limit })).toThrow())
  it.each(['', 'bad=', 'bad cursor', 'x'.repeat(4097)])('rejects invalid query cursor', cursor => expect(() => validateTransferNoticeAttemptsQuery({ cursor })).toThrow())
  it('allows an empty initial history and checks continuation does not repeat its input cursor', () => {
    const empty = fixture(); empty.totalCount = 0; empty.items = []; expect(parse(empty).items).toHaveLength(0)
    const repeated = fixture(); repeated.totalCount = 3; repeated.nextCursor = 'same'; expect(() => parse(repeated, { limit: 1, cursor: 'same' })).toThrow()
  })
  it('authenticates and encodes a bounded GET without writing', async () => {
    let urlSeen = '', initSeen: RequestInit | undefined
    const body = fixture(); body.printJobId = 'JOB/A?'
    const client = createOrderingClient(identity, { fetch: async (url, init) => { urlSeen = String(url); initSeen = init; return json(body) } })
    await client.transferNoticeAttempts('MOVE-1', 'SESSION-1', 'JOB/A?', { limit: 1, cursor: 'opaque_cursor' })
    expect(urlSeen).toContain('/notices/JOB%2FA%3F/attempts?limit=1&cursor=opaque_cursor')
    expect(initSeen?.method).toBe('GET'); expect(initSeen?.body).toBeUndefined(); expect(initSeen?.cache).toBe('no-store')
    expect(new Headers(initSeen?.headers).get('Authorization')).toBe(`Device ${identity.deviceCredential}`)
    expect(new Headers(initSeen?.headers).get('X-POS-Employee-Session')).toBe(identity.employeeSessionToken)
  })
  it('rejects invalid input before I/O and distinguishes only the history absence envelope', async () => {
    let calls = 0
    const client = createOrderingClient(identity, { fetch: async () => { calls++; return json({ schemaVersion: 1, errorCode: 'TransferNoticeAttemptsNotFound' }, 404) } })
    await expect(client.transferNoticeAttempts('MOVE-1', 'SESSION-1', 'JOB-1', { limit: 0 })).rejects.toThrow(); expect(calls).toBe(0)
    expect((await client.transferNoticeAttempts('MOVE-1', 'SESSION-1', 'JOB-1')).kind).toBe('notFound')
    const invalid = createOrderingClient(identity, { fetch: async () => json({ schemaVersion: 1, errorCode: 'PRIVATE' }, 404) })
    await expect(invalid.transferNoticeAttempts('MOVE-1', 'SESSION-1', 'JOB-1')).rejects.toThrow('unavailable')
  })
})

describe('transfer notice attempt history workspace', () => {
  it('reads on demand, walks older pages and refreshes without automatic sends', async () => {
    const urls: string[] = [], user = userEvent.setup()
    const first = fixture(); first.totalCount = 21; first.items = Array.from({ length: 20 }, (_, index) => attempt('PAGE-1-' + index)); first.nextCursor = 'older_cursor'
    const older = fixture(); older.totalCount = 21; older.items = [attempt('OLDEST')]
    const client = createOrderingClient(identity, { fetch: async url => { urls.push(String(url)); return json(String(url).includes('cursor=') ? older : first) } })
    render(<TransferNoticeAttempts client={client} {...props} />)
    expect(urls).toHaveLength(0); await user.click(screen.getByRole('button', { name: 'ตรวจประวัติการส่ง แคชเชียร์' }))
    await screen.findByText('จำนวนครั้งในชุดประวัตินี้: 21'); expect(screen.getAllByRole('listitem')).toHaveLength(20)
    await user.click(screen.getByRole('button', { name: 'ดูความพยายามก่อนหน้า' }))
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1)); expect(urls[1]).toContain('cursor=older_cursor')
    expect(screen.queryByRole('button', { name: 'ดูความพยายามก่อนหน้า' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติการส่ง แคชเชียร์' })); await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(20))
    expect(urls[2]).not.toContain('cursor='); expect(urls).toHaveLength(3)
  })
  it('hides failed-page evidence and retries that same page without leaking private responses', async () => {
    const user = userEvent.setup(), cursors: (string | null)[] = []; let count = 0
    const first = fixture(); first.totalCount = 21; first.items = Array.from({ length: 20 }, (_, index) => attempt('ROW-' + index)); first.nextCursor = 'older_cursor'
    const older = fixture(); older.totalCount = 21
    const client = createOrderingClient(identity, { fetch: async url => { cursors.push(new URL(String(url)).searchParams.get('cursor')); return ++count === 1 ? json(first) : count === 2 ? json({ detail: 'PRIVATE' }, 503) : json(older) } })
    render(<TransferNoticeAttempts client={client} {...props} />)
    await user.click(screen.getByRole('button')); await screen.findByRole('button', { name: 'ดูความพยายามก่อนหน้า' })
    await user.click(screen.getByRole('button', { name: 'ดูความพยายามก่อนหน้า' })); await screen.findByText('อ่านประวัติการส่งไม่ได้ กรุณาตรวจใหม่')
    expect(screen.queryAllByRole('listitem')).toHaveLength(0); expect(screen.queryByText(/PRIVATE/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'ลองอ่านหน้าประวัติเดิมอีกครั้ง' })); await screen.findByText('จำนวนครั้งในชุดประวัตินี้: 21')
    expect(cursors).toEqual([null, 'older_cursor', 'older_cursor'])
  })
  it.each(['client', 'job', 'reference', 'unmount'])('aborts and ignores late results after %s replacement', async change => {
    let release!: (value: Response) => void, signal: AbortSignal | null | undefined
    const pending = new Promise<Response>(resolve => { release = resolve }), user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async (_, init) => { signal = init.signal; return pending } })
    const replacement = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: async () => json(fixture()) })
    const view = render(<TransferNoticeAttempts client={client} {...props} />)
    await user.click(screen.getByRole('button'))
    if (change === 'unmount') view.unmount()
    else view.rerender(<TransferNoticeAttempts client={change === 'client' ? replacement : client} {...props} printJobId={change === 'job' ? 'OTHER' : props.printJobId}
      reference={change === 'reference' ? { ...props.reference, requestId: 'OTHER' } : props.reference} />)
    expect(signal?.aborted).toBe(true); release(json(fixture()))
    await waitFor(() => expect(screen.queryByText('จำนวนครั้งในชุดประวัตินี้: 1')).toBeNull())
  })
  it('distinguishes a missing job from empty recorded history', async () => {
    const user = userEvent.setup(); let count = 0; const empty = fixture(); empty.totalCount = 0; empty.items = []
    const client = createOrderingClient(identity, { fetch: async () => ++count === 1 ? json(empty) : json({ schemaVersion: 1, errorCode: 'TransferNoticeAttemptsNotFound' }, 404) })
    render(<TransferNoticeAttempts client={client} {...props} />)
    await user.click(screen.getByRole('button')); await screen.findByText('ไม่มีรายการในหน้าประวัตินี้')
    await user.click(screen.getByRole('button')); await screen.findByText('ไม่มีประวัติสำหรับงานนี้')
    expect(screen.queryByText('ไม่มีรายการในหน้าประวัตินี้')).toBeNull()
  })
})
