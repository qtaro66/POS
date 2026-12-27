import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { parseTransferHistory, validateTransferHistoryQuery } from '../api/transferItemsHistoryContracts.ts'
import { TransferItemsHistory } from './TransferItemsHistory.tsx'

const identity = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.synthetic', employeeSessionToken: 'v1.employee' }
const totals = (amount: number) => ({ itemGrossAmount: amount, lineDiscountAmount: 0, billDiscountAmount: 0, serviceChargeAmount: 0, vatInclusiveAmount: 0, roundingAdjustment: 0, amountDue: amount })
function entry(sequence = 1) {
  const request = { schemaVersion: 1, commandRequestId: '11111111-2222-4333-8444-' + String(sequence).padStart(12, '0'), sourceSessionId: 'SOURCE', sourceVersion: sequence,
    destinationSessionId: 'DESTINATION', destinationVersion: sequence, reason: 'Guests split tables', items: [{ orderLineId: 'LINE', quantity: 1, notifyQuantity: 1 }], previewToken: 'A'.repeat(64) }
  const receipt = { schemaVersion: 1, sourceVersion: sequence + 1, destinationVersion: sequence + 1, committedAt: '2026-12-06T00:00:00Z', preview: {
    schemaVersion: 1, branchId: 'BRANCH', commandRequestId: request.commandRequestId, sourceSessionId: 'SOURCE', destinationSessionId: 'DESTINATION', sourceTableId: 'A01', destinationTableId: 'A02', sourceVersion: sequence, destinationVersion: sequence,
    sourceBefore: totals(300), sourceAfter: totals(200), destinationBefore: totals(0), destinationAfter: totals(100), previewToken: request.previewToken,
    lines: [{ sourceOrderLineId: 'LINE', destinationOrderLineId: 'MOVED-' + sequence, displayName: 'Captured item', availableQuantity: 3, movedQuantity: 1, remainingQuantity: 2, originalDiscountRequested: null, remainingDiscountAllocation: null, movedDiscountAllocation: null }],
  } }
  return { sequence, request, receipt }
}
function page(items = [entry()], totalCount = items.length, highWatermark = Math.max(0, ...items.map(item => item.sequence)), nextCursor: string | null = null) {
  return { schemaVersion: 1, branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', highWatermark, totalCount, items, nextCursor }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done }); return { promise, resolve } }
const firstPage = () => page(Array.from({ length: 10 }, (_, index) => entry(20 - index)), 11, 20, 'NEXT1')

describe('transfer history contracts and authenticated client', () => {
  it('detaches immutable evidence and rejects wrong identity, order, binding, totals and membership', () => {
    const raw = page(), parsed = parseTransferHistory(raw, identity)
    raw.items[0]!.request.reason = 'Changed caller value'
    expect(parsed.items[0]!.request.reason).toBe('Guests split tables'); expect(Object.isFrozen(parsed.items)).toBe(true)
    const wrong = [
      { ...page(), employeeId: 'OTHER' }, { ...page(), deviceId: 'OTHER' }, { ...page(), branchId: 'OTHER' },
      { ...page(), extra: true }, { ...page(), totalCount: -1 }, { ...page(), totalCount: 2 },
      page([entry(1), entry(2)]), page([entry(1), entry(1)]), { ...page(), nextCursor: 'BAD+' },
      { ...page(), items: [{ ...entry(), request: { ...entry().request, previewToken: null } }] },
      { ...page(), items: [{ ...entry(), receipt: { ...entry().receipt, sourceVersion: 99 } }] },
      { ...page(), items: [{ ...entry(), receipt: { ...entry().receipt, preview: { ...entry().receipt.preview, destinationAfter: totals(-1) } } }] },
    ]
    for (const value of wrong) expect(() => parseTransferHistory(value, identity)).toThrow()
    expect(parseTransferHistory(page([], 0, 0), identity).items).toEqual([])
    expect(() => parseTransferHistory(firstPage(), identity, { cursor: 'NEXT1' })).toThrow()
  })
  it('validates queries before transport and sends only authenticated GET without replay or journal mutation', async () => {
    const calls: string[] = [], client = createOrderingClient(identity, { fetch: async (url, init) => {
      expect(init.method).toBe('GET'); expect(init.body).toBeUndefined(); expect(new Headers(init.headers).get('Authorization')).toBe('Device v1.synthetic')
      expect(new Headers(init.headers).get('X-Pos-Employee-Session')).toBe('v1.employee'); calls.push(String(url)); return json(page())
    } })
    for (const query of [{ limit: 0 }, { limit: 21 }, { cursor: '' }, { cursor: '+' }, { limit: null }, { extra: true }]) {
      expect(() => validateTransferHistoryQuery(query as never)).toThrow()
      await expect(client.transferItemsHistory(query as never)).rejects.toThrow()
    }
    expect(calls).toEqual([]); await client.transferItemsHistory()
    expect(calls[0]).toMatch(/\/tables\/transfer-items\/history\?limit=10$/)
  })
})

describe('read-only transfer history workspace', () => {
  it('binds exact source/destination and command criteria before displaying returned entries', async () => {
    const commandRequestId = entry().request.commandRequestId
    for (const tableSessionId of ['SOURCE', 'DESTINATION']) expect(parseTransferHistory(page(), identity, { tableSessionId, commandRequestId }).items).toHaveLength(1)
    expect(() => parseTransferHistory(page(), identity, { tableSessionId: 'OTHER' })).toThrow()
    expect(() => parseTransferHistory(page(), identity, { commandRequestId: entry(2).request.commandRequestId })).toThrow()
    for (const query of [{ tableSessionId: '' }, { tableSessionId: ' SOURCE' }, { tableSessionId: 'x\ny' }, { tableSessionId: 'x'.repeat(129) }, { commandRequestId: '' }, { commandRequestId: 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE' }])
      expect(() => validateTransferHistoryQuery(query)).toThrow()
    const urls: string[] = [], client = createOrderingClient(identity, { fetch: async (url, init) => { expect(init.method).toBe('GET'); urls.push(String(url)); return json(page()) } })
    await client.transferItemsHistory({ tableSessionId: 'DESTINATION', commandRequestId })
    expect(new URL(urls[0]).searchParams.get('tableSessionId')).toBe('DESTINATION')
    expect(new URL(urls[0]).searchParams.get('commandRequestId')).toBe(commandRequestId)
  })
  it('uses the selected session explicitly, hides changed criteria and clears filters without automatic reads', async () => {
    const urls: string[] = [], user = userEvent.setup(), client = createOrderingClient(identity, { fetch: async url => { urls.push(String(url)); return json(page()) } })
    render(<TransferItemsHistory client={client} selectedSessionId="SOURCE" />)
    await user.click(screen.getByRole('button', { name: 'ใช้ Session โต๊ะที่เลือก' })); expect(urls).toEqual([])
    expect((screen.getByLabelText('กรองตาม Session') as HTMLInputElement).value).toBe('SOURCE')
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' })); await screen.findByRole('article')
    await user.type(screen.getByLabelText('กรองตามเลขคำสั่งย้าย'), 'invalid')
    expect(screen.queryByRole('article')).toBeNull(); expect((screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' }) as HTMLButtonElement).disabled).toBe(true)
    expect(urls).toHaveLength(1)
    await user.clear(screen.getByLabelText('กรองตามเลขคำสั่งย้าย')); await user.type(screen.getByLabelText('กรองตามเลขคำสั่งย้าย'), entry().request.commandRequestId)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' })); await screen.findByRole('article')
    expect(new URL(urls[1]).searchParams.get('tableSessionId')).toBe('SOURCE'); expect(new URL(urls[1]).searchParams.get('commandRequestId')).toBe(entry().request.commandRequestId)
    await user.click(screen.getByRole('button', { name: 'ล้างตัวกรองประวัติ' }))
    expect(screen.queryByRole('article')).toBeNull(); expect(urls).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' })); await screen.findByRole('article')
    expect(new URL(urls[2]).search).toBe('?limit=10')
  })
  it('aborts a pending read when criteria change and resets draft filters for a replacement actor', async () => {
    const pending = deferred<Response>(), signals: AbortSignal[] = [], user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async (_url, init) => { signals.push(init.signal!); return pending.promise } })
    const view = render(<TransferItemsHistory client={client} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' }))
    await user.type(screen.getByLabelText('กรองตาม Session'), 'SOURCE'); expect(signals[0].aborted).toBe(true)
    await act(async () => { pending.resolve(json(page())); await pending.promise }); expect(screen.queryByRole('article')).toBeNull()
    const other = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: async () => json({ ...page([], 0, 0), employeeId: 'OTHER' }) })
    view.rerender(<TransferItemsHistory client={other} />)
    expect((screen.getByLabelText('กรองตาม Session') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('กรองตามเลขคำสั่งย้าย') as HTMLInputElement).value).toBe('')
  })
  it('retains the exact filter and cursor on page retry and restarts after changing criteria', async () => {
    let calls = 0; const urls: string[] = [], user = userEvent.setup(), client = createOrderingClient(identity, { fetch: async url => {
      urls.push(String(url)); calls++
      return calls === 1 || calls === 4 ? json(firstPage()) : calls === 2 ? json({}, 503) : json(page([entry(10)], 11, 20))
    } })
    render(<TransferItemsHistory client={client} selectedSessionId="SOURCE" />)
    await user.click(screen.getByRole('button', { name: 'ใช้ Session โต๊ะที่เลือก' }))
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' })); await screen.findByRole('button', { name: 'ดูการย้ายก่อนหน้า' })
    await user.click(screen.getByRole('button', { name: 'ดูการย้ายก่อนหน้า' })); await screen.findByRole('alert')
    await user.click(screen.getByRole('button', { name: 'ลองอ่านหน้าประวัติเดิมอีกครั้ง' })); await screen.findByRole('article')
    expect(urls[1]).toBe(urls[2]); expect(new URL(urls[2]).searchParams.get('tableSessionId')).toBe('SOURCE')
    expect(new URL(urls[2]).searchParams.get('cursor')).toBe('NEXT1')
    await user.clear(screen.getByLabelText('กรองตาม Session')); await user.type(screen.getByLabelText('กรองตาม Session'), 'DESTINATION')
    expect(screen.queryByRole('article')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' })); await screen.findByText('จำนวนคำสั่งในชุดประวัตินี้: 11')
    expect(new URL(urls[3]).searchParams.has('cursor')).toBe(false)
  })
  it('loads explicitly, shows immutable totals/quantities and reads notices without print controls', async () => {
    const methods: string[] = [], user = userEvent.setup(), client = createOrderingClient(identity, { fetch: async (url, init) => {
      methods.push(init.method!)
      if (String(url).includes('/history?')) return json(page())
      return json({ schemaVersion: 1, requestId: entry().request.commandRequestId, transferEventId: 'TRF-000001', tableSessionId: 'SOURCE', sourceTableId: 'A01', destinationTableId: 'A02', createdAt: '2026-12-06T00:00:00Z', dispatchEnabled: false,
        jobs: [{ printJobId: 'JOB', targetStationId: null, status: 'Unknown' }] })
    } })
    render(<TransferItemsHistory client={client} />); expect(methods).toEqual([])
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' }))
    const article = await screen.findByRole('article', { name: 'การย้าย ' + entry().request.commandRequestId })
    expect(within(article).getByText('Captured item: ย้าย 1 · เหลือ 2 · แจ้งสถานี 1')).toBeDefined()
    expect(within(article).getByRole('row', { name: 'ยอดชำระ 300.00 200.00 0.00 100.00' })).toBeDefined()
    await user.click(within(article).getByRole('button', { name: 'ตรวจใบแจ้งของประวัตินี้' }))
    await screen.findByText('แคชเชียร์: ไม่ทราบผล ห้ามส่งซ้ำเอง')
    expect(methods).toEqual(['GET', 'GET']); expect(screen.queryByRole('button', { name: /ยืนยัน|ส่งซ้ำ|พิมพ์/ })).toBeNull()
  })
  it('pages with fixed membership and retries the exact failed cursor while rejecting changed snapshot metadata', async () => {
    let calls = 0; const urls: string[] = [], user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async url => {
      urls.push(String(url)); calls++
      if (calls === 1) return json(firstPage())
      if (calls === 2) return json({ error: 'PRIVATE' }, 503)
      if (calls === 3) return json(page([entry(10)], 12, 21))
      return json(page([entry(10)], 11, 20))
    } })
    render(<TransferItemsHistory client={client} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' })); await screen.findByText('จำนวนคำสั่งในชุดประวัตินี้: 11')
    await user.click(screen.getByRole('button', { name: 'ดูการย้ายก่อนหน้า' })); await screen.findByRole('alert')
    expect(screen.queryByText(/PRIVATE/)).toBeNull(); expect(screen.queryByRole('article')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'ลองอ่านหน้าประวัติเดิมอีกครั้ง' })); await screen.findByRole('alert')
    expect(screen.queryByRole('article')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'ลองอ่านหน้าประวัติเดิมอีกครั้ง' })); await screen.findByRole('article')
    expect(urls.slice(1)).toEqual(Array(3).fill(urls[1])); expect(urls[1]).toMatch(/cursor=NEXT1$/)
    expect(screen.queryByRole('button', { name: 'ดูการย้ายก่อนหน้า' })).toBeNull()
  })
  it('aborts and hides previous actor history and ignores a late previous-client response', async () => {
    const pending = deferred<Response>(), signals: AbortSignal[] = [], user = userEvent.setup()
    const client = createOrderingClient(identity, { fetch: async (_url, init) => { signals.push(init.signal!); return pending.promise } })
    const view = render(<TransferItemsHistory client={client} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' }))
    const other = createOrderingClient({ ...identity, employeeId: 'OTHER' }, { fetch: async () => json({ ...page([], 0, 0), employeeId: 'OTHER' }) })
    view.rerender(<TransferItemsHistory client={other} />); expect(signals[0].aborted).toBe(true)
    await act(async () => { pending.resolve(json(page())); await pending.promise })
    expect(screen.queryByRole('article')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' })); await screen.findByText('ยังไม่มีประวัติย้ายรายการของฉันบนเครื่องนี้')
  })
  it('clears old success while refreshing and fails closed for corrupt or unavailable responses', async () => {
    let calls = 0; const user = userEvent.setup(), refresh = deferred<Response>()
    const client = createOrderingClient(identity, { fetch: async () => ++calls === 1 ? json(page()) : refresh.promise })
    render(<TransferItemsHistory client={client} />)
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' })); await screen.findByRole('article')
    await user.click(screen.getByRole('button', { name: 'ตรวจประวัติย้ายรายการ' }))
    expect(screen.queryByRole('article')).toBeNull()
    await act(async () => { refresh.resolve(json({ ...page(), employeeId: 'OTHER' })); await refresh.promise })
    await screen.findByRole('alert'); expect(screen.queryByRole('article')).toBeNull()
  })
})

describe('transfer history read deadlines', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  const click = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }
  const tick = async (ms: number) => { await act(() => vi.advanceTimersByTimeAsync(ms)) }

  it('keeps filters, cursor and original snapshot boundaries on an explicit page retry', async () => {
    const client = createOrderingClient(identity)
    const first = parseTransferHistory(firstPage(), identity, { limit: 10 })
    const late = deferred<typeof first>()
    const history = vi.fn(client.transferItemsHistory).mockResolvedValueOnce(first).mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ ...first, highWatermark: 21 })
      .mockResolvedValueOnce(parseTransferHistory(page([entry(10)], 11, 20), identity, { cursor: 'NEXT1' }))
    render(<TransferItemsHistory client={{ ...client, transferItemsHistory: history }} selectedSessionId="SOURCE" />)
    await click('ใช้ Session โต๊ะที่เลือก')
    await click('ตรวจประวัติย้ายรายการ')
    await click('ดูการย้ายก่อนหน้า')
    expect(screen.queryByRole('article')).toBeNull()
    await tick(9999)
    expect(history.mock.calls[1][1]!.aborted).toBe(false)
    await tick(1)
    expect(history.mock.calls[1][1]!.aborted).toBe(true)
    expect(screen.getByRole('alert').textContent).toContain('อ่านประวัติย้ายรายการไม่ได้')
    await tick(20000)
    expect(history).toHaveBeenCalledTimes(2)
    await click('ลองอ่านหน้าประวัติเดิมอีกครั้ง')
    expect(screen.queryByRole('article')).toBeNull()
    expect(screen.getByRole('alert')).toBeDefined()
    await click('ลองอ่านหน้าประวัติเดิมอีกครั้ง')
    for (const [query] of history.mock.calls.slice(1)) expect(query).toEqual({ tableSessionId: 'SOURCE', limit: 10, cursor: 'NEXT1' })
    await act(async () => { late.resolve(first) })
    expect(screen.getByRole('article').textContent).toContain(entry(10).request.commandRequestId)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('recovers the first page and times detail and notice independently without repeating their parent search', async () => {
    const client = createOrderingClient(identity)
    const result = parseTransferHistory(page(), identity)
    const late = deferred<typeof result>(), missing = { kind: 'notFound' } as const
    const history = vi.fn(client.transferItemsHistory).mockReturnValueOnce(late.promise).mockResolvedValueOnce(result)
    const detail = vi.fn(client.transferItemDetails).mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(missing)
    const notice = vi.fn(client.transferNoticeStatus).mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(missing)
    render(<TransferItemsHistory client={{ ...client, transferItemsHistory: history, transferItemDetails: detail, transferNoticeStatus: notice }} />)
    await click('ตรวจประวัติย้ายรายการ')
    await tick(10000)
    expect(screen.queryByText('ยังไม่มีประวัติย้ายรายการของฉันบนเครื่องนี้')).toBeNull()
    await click('ลองอ่านหน้าประวัติเดิมอีกครั้ง')
    await act(async () => { late.resolve(parseTransferHistory(page([]), identity)) })
    await click('ตรวจรายละเอียดรายการที่ย้าย')
    await tick(4000)
    await click('ตรวจใบแจ้งของประวัตินี้')
    await tick(6000)
    expect(detail.mock.calls[0][1]!.aborted).toBe(true)
    expect(notice.mock.calls[0][2]!.aborted).toBe(false)
    expect(screen.getByText('อ่านรายละเอียดรายการที่ย้ายไม่ได้ กรุณาตรวจอีกครั้ง')).toBeDefined()
    await click('ตรวจรายละเอียดรายการที่ย้าย')
    await tick(4000)
    expect(notice.mock.calls[0][2]!.aborted).toBe(true)
    expect(screen.getByText('อ่านใบแจ้งไม่ได้ กรุณาตรวจอีกครั้ง')).toBeDefined()
    await click('ตรวจใบแจ้งของประวัตินี้')
    expect(screen.getByText('ไม่พบรายละเอียดสำหรับพนักงานและเครื่องนี้')).toBeDefined()
    expect(screen.getByText('ไม่พบใบแจ้งของประวัตินี้')).toBeDefined()
    expect(history).toHaveBeenCalledTimes(2)
    expect(detail.mock.calls[1][0]).toBe(result.items[0])
    expect(notice.mock.calls[1].slice(0, 2)).toEqual([entry().request.commandRequestId, 'SOURCE'])
    expect(vi.getTimerCount()).toBe(0)
  })
})
