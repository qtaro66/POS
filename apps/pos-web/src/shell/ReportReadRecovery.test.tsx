import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { branch, now, reportDetail, reportItem, reportPage } from '../api/closingReportTestFixtures.ts'
import { ClosingReportWorkspace, ClosingReportDeliveryStatus } from './ClosingReportWorkspace.tsx'
import { ClosingReportQueue } from './ClosingReportQueue.tsx'
import { StoreShiftTimeline } from './StoreShiftTimeline.tsx'

const detail = reportDetail(), entry = { storeSessionId: detail.snapshot.storeSessionId, shiftId: detail.snapshot.shiftId, openingCashAmount: 500, opened: detail.snapshot.closing.context, closing: detail.snapshot.closing }
const workspace = { branchId: branch, businessDate: detail.snapshot.businessDate, asOf: now, current: null, stores: [{ storeSessionId: entry.storeSessionId, businessDate: detail.snapshot.businessDate, openingCashAmount: 500, opened: entry.opened, isClosed: true, shifts: [entry] }] }
const data = { queue: { branchId: branch, pendingCount: 3, leasedCount: 1, deliveredCount: 2, lastDeliveredAt: now }, delivery: { branchId: branch, asOf: now, deliveryEnabled: true }, list: reportPage(), detail, timeline: workspace, closing: entry }
const kinds = ['queue', 'delivery', 'list', 'detail', 'timeline', 'closing'] as const
type Kind = typeof kinds[number]
const method = { queue: 'closingReportQueueStatus', delivery: 'closingReportDelivery', list: 'closingReports', detail: 'closingReportDetail', timeline: 'storeLifecycleWorkspace', closing: 'storeShiftClosing' }
const retry = { queue: 'ตรวจสอบคิวรายงาน', delivery: 'อ่านการตั้งค่าตัวส่งอีกครั้ง', list: 'ตรวจสอบรายการรายงานใหม่', detail: 'อ่านรายงานนี้อีกครั้ง', timeline: 'อ่านประวัติกะอีกครั้ง', closing: 'อ่านผลปิดกะอีกครั้ง' }
const unavailable = { queue: 'ยังอ่านคิวรายงานไม่ได้ ไม่สามารถยืนยันสถานะการส่งได้', delivery: 'ยังตรวจสอบการตั้งค่าตัวส่งไม่ได้ ไม่สามารถยืนยันการส่งอัตโนมัติ', list: 'ยังอ่านรายการรายงานไม่ได้ กรุณาตรวจสอบรายการอีกครั้ง', detail: 'ยังอ่านรายงานนี้ไม่ได้ กรุณาตรวจสอบรายการอีกครั้ง', timeline: 'ยังอ่านประวัติกะไม่ได้', closing: 'ยังอ่านผลปิดกะนี้ไม่ได้' }
const ok = (value: unknown) => ({ kind: 'ok', value })
function deferred() { let resolve!: (value: unknown) => void, reject!: (error: Error) => void; const promise = new Promise((r, j) => { resolve = r; reject = j }); return { promise, resolve, reject } }
function port(kind: Kind, read: ReturnType<typeof vi.fn>) { const value: Record<string, ReturnType<typeof vi.fn>> = Object.fromEntries(kinds.map(k => [method[k], vi.fn().mockResolvedValue(ok(data[k]))])); value[method[kind]] = read; return value }
function view(kind: Kind, value: ReturnType<typeof port>) {
  if (kind === 'queue') return <ClosingReportQueue read={value.closingReportQueueStatus as never} scopeKey="branch" refreshKey={0} />
  if (kind === 'delivery') return <ClosingReportDeliveryStatus read={value.closingReportDelivery as never} />
  if (kind === 'timeline' || kind === 'closing') return <StoreShiftTimeline port={value as never} sourceState={null} />
  return <ClosingReportWorkspace port={value as never} scopeKey="branch" refreshKey={0} />
}
async function flush() { await act(async () => { await Promise.resolve() }) }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
async function activate(kind: Kind) {
  await flush()
  if (kind === 'detail') {
    fireEvent.click(screen.getByRole('button', { name: 'ดูรายงานที่บันทึกไว้' }))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'รายงานปิดที่บันทึกไว้' }))
    // Dispatch jsdom's selectionchange from heading focus without advancing the read deadline.
    await advance(0)
  }
  if (kind === 'closing') fireEvent.click(screen.getByRole('button', { name: 'ดูผลปิดกะ' }))
  await flush()
}
beforeAll(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true } })
afterEach(() => { cleanup(); vi.useRealTimers() })

for (const kind of kinds) {
  it(kind + ' bounds an uncooperative read at10s and explicitly recovers without retry or stale getters', async () => {
    vi.useFakeTimers(); const late = deferred(), read = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue(ok(data[kind])); render(view(kind, port(kind, read))); await activate(kind)
    await advance(9999); expect(read.mock.calls[0].at(-1).aborted).toBe(false); await advance(1)
    expect(read.mock.calls[0].at(-1).aborted).toBe(true); expect(screen.getByText(unavailable[kind])).toBeTruthy()
    await advance(30000); expect(read).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: retry[kind] })); await flush(); expect(read).toHaveBeenCalledTimes(2); expect(screen.queryByText(unavailable[kind])).toBeNull()
    const getter = vi.fn(() => { throw Error('PRIVATE') }), stale = { kind: 'ok' }; Object.defineProperty(stale, 'value', { get: getter })
    await act(async () => { late.resolve(stale); await late.promise }); expect(getter).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0)
  })
  it(kind + ' cancels on reader replacement and unmount without touching disposed fields', async () => {
    vi.useFakeTimers(); const late = deferred(), read = vi.fn().mockReturnValue(late.promise), original = port(kind, read), rendered = render(view(kind, original)); await activate(kind)
    const fresh = vi.fn().mockResolvedValue(ok(data[kind])); rendered.rerender(view(kind, { ...original, [method[kind]]: fresh })); await flush(); expect(read.mock.calls[0].at(-1).aborted).toBe(true)
    const getter = vi.fn(() => { throw Error('PRIVATE') }), stale = { kind: 'ok' }; Object.defineProperty(stale, 'value', { get: getter }); await act(async () => { late.resolve(stale); await late.promise }); expect(getter).not.toHaveBeenCalled()
    const pending = deferred(), last = vi.fn().mockReturnValue(pending.promise); rendered.rerender(view(kind, { ...original, [method[kind]]: last })); await flush(); rendered.unmount()
    expect(last.mock.calls[0].at(-1).aborted).toBe(true); await act(async () => { pending.reject(Error('PRIVATE')); await Promise.resolve() }); expect(vi.getTimerCount()).toBe(0)
  })
  it(kind + ' removes successful deadlines and makes a refresh failure unavailable', async () => {
    vi.useFakeTimers(); const read = vi.fn().mockResolvedValueOnce(ok(data[kind])).mockReturnValue(new Promise(() => {})); render(view(kind, port(kind, read))); await activate(kind)
    expect(vi.getTimerCount()).toBe(0); fireEvent.click(screen.getByRole('button', { name: retry[kind] })); await advance(10000)
    expect(screen.getByText(unavailable[kind])).toBeTruthy(); expect(read).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(0)
  })
}
it('report continuation timeout releases the busy action and permits an explicit retry of the exact cursor', async () => {
  vi.useFakeTimers(); const cursor = 'EXACT_cursor-1', second = reportItem({ requestId: '00000000-0000-0000-0000-000000000099' }), read = vi.fn().mockResolvedValueOnce(ok(reportPage([reportItem()], cursor))).mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(ok(reportPage([second])))
  render(view('list', port('list', read))); await flush(); fireEvent.click(screen.getByRole('button', { name: 'อ่านรายงานเพิ่มเติม' })); await advance(10000)
  expect(screen.getByRole('alert')).toBeTruthy(); const button = screen.getByRole('button', { name: 'อ่านรายงานเพิ่มเติม' }) as HTMLButtonElement; expect(button.disabled).toBe(false); expect(read).toHaveBeenCalledTimes(2)
  fireEvent.click(button); await flush(); expect(read.mock.calls[2][0]).toEqual(read.mock.calls[1][0]); expect(read.mock.calls[2][0].cursor).toBe(cursor); expect(screen.getAllByRole('button', { name: 'ดูรายงานที่บันทึกไว้' })).toHaveLength(2)
})
it('report filter replacement cancels a held continuation and preserves the new criteria after its timeout', async () => {
  vi.useFakeTimers(); const late = deferred(), read = vi.fn().mockResolvedValueOnce(ok(reportPage([reportItem()], 'EXACT'))).mockReturnValueOnce(late.promise).mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(ok(reportPage([])))
  render(view('list', port('list', read))); await flush(); fireEvent.click(screen.getByRole('button', { name: 'อ่านรายงานเพิ่มเติม' })); fireEvent.change(screen.getByLabelText('สถานะรายงานหลัก'), { target: { value: 'Pending' } }); fireEvent.click(screen.getByRole('button', { name: 'ใช้ตัวกรองรายงาน' })); await advance(10000)
  expect(read.mock.calls[1][1].aborted).toBe(true); expect(screen.getByRole('alert')).toBeTruthy(); fireEvent.click(screen.getByRole('button', { name: retry.list })); await flush(); expect(read.mock.calls[3][0]).toEqual({ status: 'Pending', limit: 20 })
  const getter = vi.fn(() => { throw Error('PRIVATE') }), stale = { kind: 'ok' }; Object.defineProperty(stale, 'value', { get: getter }); await act(async () => { late.resolve(stale); await late.promise }); expect(getter).not.toHaveBeenCalled(); expect(screen.queryByRole('alert')).toBeNull(); expect(vi.getTimerCount()).toBe(0)
})
