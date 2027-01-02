import { eventPage, sessionEvidence } from '../api/cashHistoryEventTestFixtures.ts'
import type { CashHistoryEventPage, CashHistoryEventQuery } from '../api/cashHistoryEventContracts.ts'
import type { CancelledBillEventPage } from '../api/cancelledBillEventContracts.ts'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CancelBillReceipt } from '../api/cancelBillContracts.ts'
import { normalizeCancelledBillCriteria, type CancelledBillDetail, type CancelledBillPage } from '../api/cancelledBillHistoryContracts.ts'
import type { CashHistoryDetail, CashHistoryPage, CashHistoryQuery } from '../api/cashHistoryContracts.ts'
import { cashItem, cashPage, cashDetail, historyTime } from '../api/cashHistoryTestFixtures.ts'
import type { QueryResult } from '../api/orderingClient.ts'
import { CashHistoryWorkspace } from './CashHistoryWorkspace.tsx'
import { CancelledBillHistory, type CancelledBillHistoryPort } from './CancelledBillHistory.tsx'

const ok = <T,>(value: T): QueryResult<T> => ({ kind: 'ok', value })
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const click = (name: string | RegExp) => fireEvent.click(button(name))
const command = '11111111-2222-4333-8444-555555555555'
const cancelled: CancelBillReceipt = {
  schemaVersion: 1, branchId: 'branch', deviceId: 'device', requesterEmployeeId: 'clerk', initiatorEmployeeId: 'clerk', approverEmployeeId: 'manager',
  command: { schemaVersion: 1, commandRequestId: command, tableSessionId: 'other', expectedVersion: 1, reason: 'Recorded' },
  tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 0, previousAmountDue: 0, tableVersion: 2, committedAt: historyTime,
}
const cancelledPage: CancelledBillPage = {
  schemaVersion: 1, branchId: 'branch', items: [cancelled], nextCursor: null, observedAt: historyTime,
  criteria: normalizeCancelledBillCriteria({ businessDate: '2026-11-24' }),
}
const cancelledDetail: CancelledBillDetail = { schemaVersion: 1, branchId: 'branch', receipt: cancelled, lines: [], observedAt: historyTime }
const selectBill = 'ดูบิลยกเลิก ' + command
const cashError = 'ยังอ่านประวัติธุรกรรมไม่ได้ กรุณาค้นหาใหม่'
const cancelledError = 'อ่านประวัติบิลยกเลิกไม่ได้ กรุณาอ่านใหม่'
const ports = () => ({
  cashHistory: vi.fn(async (_query: CashHistoryQuery = {}, _signal?: AbortSignal) => ok(cashPage())),
  cashHistoryDetail: vi.fn(async (_id: string, _signal?: AbortSignal) => ok(cashDetail())),
  cancelledBills: vi.fn<CancelledBillHistoryPort['cancelledBills']>(async () => cancelledPage),
  cancelledBillDetail: vi.fn<CancelledBillHistoryPort['cancelledBillDetail']>(async () => cancelledDetail),
})

function pending<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
afterEach(() => { cleanup(); vi.useRealTimers() })

it('ends both unavailable lists at 10 seconds without inferring empty results or retrying', async () => {
  const port = ports()
  port.cashHistory.mockImplementation(() => new Promise(() => {}))
  port.cancelledBills.mockImplementation(() => new Promise(() => {}))
  render(<CashHistoryWorkspace scopeKey="one" port={port} />)
  const signals = [port.cashHistory.mock.calls[0][1], port.cancelledBills.mock.calls[0][2]]
  await tick(9999)
  expect(signals.every(s => s && !s.aborted)).toBe(true)
  expect(screen.queryAllByRole('alert')).toHaveLength(0)
  await tick(1)
  expect(signals.every(s => s?.aborted)).toBe(true)
  expect(screen.getByText(cashError)).toBeTruthy()
  expect(screen.getByText(cancelledError)).toBeTruthy()
  expect(screen.queryByText(/ไม่พบธุรกรรม|ไม่พบบิลยกเลิก/)).toBeNull()
  expect(document.querySelector('[aria-busy="true"]')).toBeNull()
  await tick(20000)
  expect(port.cashHistory).toHaveBeenCalledTimes(1)
  expect(port.cancelledBills).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('refreshes only the applied cash search, preserves drafts and ignores the late first result', async () => {
  const port = ports(), late = pending<QueryResult<CashHistoryPage>>()
  port.cashHistory.mockImplementationOnce(() => late.promise)
  render(<CashHistoryWorkspace scopeKey="one" port={port} />)
  const draft = screen.getByLabelText('เลขใบเสร็จ') as HTMLInputElement
  fireEvent.change(draft, { target: { value: 'new draft' } })
  await tick(10000)
  expect(screen.getByText(cashError)).toBeTruthy()
  expect(button(selectBill)).toBeTruthy()
  click('อ่านประวัติใหม่')
  await tick()
  expect(draft.value).toBe('new draft')
  expect(port.cashHistory.mock.calls[1][0]).toEqual({ limit: 20 })
  const getter = vi.fn(() => cashPage([]))
  late.resolve({ kind: 'ok', get value() { return getter() } })
  await tick()
  expect(getter).not.toHaveBeenCalled()
  expect(button(/TEST-001/)).toBeTruthy()
  expect(port.cancelledBills).toHaveBeenCalledTimes(1)
})

it('keeps an applied cancellation query separate from an edited reason after a stalled read', async () => {
  const port = ports(), late = pending<CancelledBillPage>()
  port.cancelledBills.mockImplementationOnce(() => late.promise)
  render(<CancelledBillHistory scopeKey="one" port={port} />)
  const draft = screen.getByLabelText(/ค้นในเหตุผลเดิม/) as HTMLInputElement
  fireEvent.change(draft, { target: { value: 'draft' } })
  await tick(10000)
  expect(screen.getByText(cancelledError)).toBeTruthy()
  click('อ่านประวัติบิลยกเลิกใหม่')
  await tick()
  expect(port.cancelledBills.mock.calls[1][0]).toEqual(port.cancelledBills.mock.calls[0][0])
  expect(draft.value).toBe('draft')
  late.reject(new Error('private'))
  await tick()
  expect(button(selectBill)).toBeTruthy()
  expect(screen.queryByText(cancelledError)).toBeNull()
})

it('releases a cash cursor, keeps the selected receipt, and retries the same cursor only on demand', async () => {
  const port = ports(), late = pending<QueryResult<CashHistoryPage>>()
  port.cashHistory.mockResolvedValueOnce(ok(cashPage([cashItem()], 'next')))
    .mockImplementationOnce(() => late.promise)
    .mockResolvedValueOnce(ok(cashPage([cashItem({ requestId: 'next', receiptNumber: 'NEW' })])))
  render(<CashHistoryWorkspace port={port} scopeKey="one" />)
  await tick()
  click(/TEST-001/)
  await tick()
  click('อ่านธุรกรรมเพิ่มเติม')
  await tick(10000)
  expect(port.cashHistory.mock.calls[1][1]?.aborted).toBe(true)
  expect(screen.getByText('ยังอ่านหน้าถัดไปไม่ได้ กรุณาค้นหาใหม่')).toBeTruthy()
  expect(button('อ่านธุรกรรมเพิ่มเติม').disabled).toBe(false)
  expect(screen.getByText('employee-1')).toBeTruthy()
  click('อ่านธุรกรรมเพิ่มเติม')
  await tick()
  expect(port.cashHistory.mock.calls[2][0]).toEqual({ limit: 20, cursor: 'next' })
  late.resolve(ok(cashPage([cashItem({ requestId: 'stale', receiptNumber: 'STALE' })])))
  await tick()
  expect(button(/NEW/)).toBeTruthy()
  expect(screen.queryByText('STALE')).toBeNull()
  expect(port.cashHistoryDetail).toHaveBeenCalledTimes(1)
})

it('retains cancelled rows and the pinned day on page timeout, then restarts with the applied filters', async () => {
  const port = ports(), late = pending<CancelledBillPage>()
  port.cancelledBills.mockResolvedValueOnce({ ...cancelledPage, nextCursor: 'next' }).mockImplementationOnce(() => late.promise)
  render(<CancelledBillHistory port={port} scopeKey="one" />)
  await tick()
  click(selectBill)
  await tick()
  click('อ่านบิลยกเลิกหน้าถัดไป')
  await tick(10000)
  expect(port.cancelledBills.mock.calls[1]).toEqual([cancelledPage.criteria, 'next', expect.any(AbortSignal)])
  expect(port.cancelledBills.mock.calls[1][2]?.aborted).toBe(true)
  expect(screen.getByText(/อ่านหน้าถัดไปไม่สำเร็จ/)).toBeTruthy()
  expect(button('อ่านบิลยกเลิกหน้าถัดไป').disabled).toBe(false)
  expect(port.cancelledBills).toHaveBeenCalledTimes(2)
  expect(screen.getByText('บิลนี้ไม่มีรายการที่เคยส่ง')).toBeTruthy()
  click('อ่านประวัติบิลยกเลิกใหม่')
  await tick()
  expect(port.cancelledBills.mock.calls[2][1]).toBeUndefined()
  expect(port.cancelledBills.mock.calls[2][0]).toEqual(port.cancelledBills.mock.calls[0][0])
  late.reject(new Error('late'))
  await tick()
  expect(button(selectBill)).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('allows an explicit retry on the same cash detail without refetching or replaying any action', async () => {
  const port = ports(), late = pending<QueryResult<CashHistoryDetail>>()
  port.cashHistoryDetail.mockImplementationOnce(() => late.promise)
  render(<CashHistoryWorkspace port={port} scopeKey="one" />)
  await tick()
  click(/TEST-001/)
  await tick(10000)
  const detail = screen.getByRole('region', { name: 'รายละเอียดธุรกรรมเงินสด' })
  expect(within(detail).getByRole('alert')).toBeTruthy()
  expect(within(detail).queryByText('employee-1')).toBeNull()
  click('อ่านรายละเอียดธุรกรรมนี้ใหม่')
  await tick()
  expect(port.cashHistoryDetail.mock.calls.map(c => c[0])).toEqual(['CASH-1', 'CASH-1'])
  expect(port.cashHistory).toHaveBeenCalledTimes(1)
  late.reject(new Error('late'))
  await tick()
  expect(within(detail).getByText('employee-1')).toBeTruthy()
})

it('never leaves a legacy cash detail without a reader busy', async () => {
  render(<CashHistoryWorkspace port={{ cashHistory: ports().cashHistory }} scopeKey="one" />)
  await tick()
  click(/TEST-001/)
  expect(screen.queryByText('กำลังอ่านรายละเอียดธุรกรรม')).toBeNull()
  expect(screen.getByText('ยังไม่เชื่อมต่อรายละเอียดธุรกรรม')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'อ่านรายละเอียดธุรกรรมนี้ใหม่' })).toBeNull()
})

it('releases cancelled detail and permits selecting the exact same receipt again', async () => {
  const port = ports(), late = pending<CancelledBillDetail>()
  port.cancelledBillDetail.mockImplementationOnce(() => late.promise)
  render(<CancelledBillHistory port={port} scopeKey="one" />)
  await tick()
  click(selectBill)
  await tick(10000)
  expect(screen.getByText(/ยังอ่านหลักฐานบิลยกเลิกนี้ไม่ได้/)).toBeTruthy()
  click(selectBill)
  await tick()
  const read = vi.fn(() => cancelled)
  late.resolve({ ...cancelledDetail, get receipt() { return read() } })
  await tick()
  expect(read).not.toHaveBeenCalled()
  expect(screen.getByText('บิลนี้ไม่มีรายการที่เคยส่ง')).toBeTruthy()
  expect(port.cancelledBillDetail.mock.calls.map(c => c[0])).toEqual([command, command])
})

it('confines synchronous reader failures to the affected history panels', async () => {
  const port = ports()
  port.cashHistory.mockImplementationOnce(() => { throw new Error('private cash') })
  port.cancelledBills.mockImplementationOnce(() => { throw new Error('private bill') })
  render(<CashHistoryWorkspace port={port} scopeKey="one" />)
  await tick()
  expect(screen.getByText(cashError)).toBeTruthy()
  expect(screen.getByText(cancelledError)).toBeTruthy()
  expect(screen.queryByText(/private/)).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})

it('disposes two pending details on lock and ignores late completion and rejection', async () => {
  const port = ports(), a = pending<QueryResult<CashHistoryDetail>>(), b = pending<CancelledBillDetail>()
  port.cashHistoryDetail.mockImplementationOnce(() => a.promise)
  port.cancelledBillDetail.mockImplementationOnce(() => b.promise)
  const view = render(<CashHistoryWorkspace port={port} scopeKey="one" />)
  await tick()
  click(/TEST-001/)
  click(selectBill)
  expect(vi.getTimerCount()).toBe(2)
  view.unmount()
  await tick()
  expect(vi.getTimerCount()).toBe(0)
  expect(port.cashHistoryDetail.mock.calls[0][1]?.aborted).toBe(true)
  expect(port.cancelledBillDetail.mock.calls[0][1]?.aborted).toBe(true)
  a.resolve(ok(cashDetail()))
  b.reject(new Error('late'))
  await tick(20000)
  expect(screen.queryByText('employee-1')).toBeNull()
})

it('removes stale rows and the selected receipt while a previous cash reader is becoming current again', async () => {
  const port = ports(), other = ports()
  const view = render(<CashHistoryWorkspace port={port} scopeKey="one" />)
  await tick()
  click(/TEST-001/)
  await tick()
  expect(screen.getByText('employee-1')).toBeTruthy()
  const draft = screen.getByLabelText('เลขใบเสร็จ') as HTMLInputElement
  fireEvent.change(draft, { target: { value: 'unfinished' } })
  other.cashHistory.mockImplementation(() => new Promise(() => {}))
  port.cashHistory.mockImplementation(() => new Promise(() => {}))
  view.rerender(<CashHistoryWorkspace port={other} scopeKey="one" />)
  view.rerender(<CashHistoryWorkspace port={port} scopeKey="one" />)
  expect(screen.queryByText('employee-1')).toBeNull()
  expect(screen.queryByText('TEST-001')).toBeNull()
  expect(other.cashHistory.mock.calls[0][1]?.aborted).toBe(true)
  expect(draft.value).toBe('unfinished')
  await tick(10000)
  expect(screen.getByText(cashError)).toBeTruthy()
  expect(port.cashHistoryDetail).toHaveBeenCalledTimes(1)
})

it('preserves receipt facts when an event cursor stalls and permits explicit continuation', async () => {
  const port = ports(), late = pending<QueryResult<CashHistoryEventPage>>()
  const events = vi.fn(async (_id: string, _query?: CashHistoryEventQuery, _signal?: AbortSignal) => ok(eventPage('Session', [sessionEvidence('next')])))
    .mockResolvedValueOnce(ok(eventPage('Session', [sessionEvidence('first')], 'events')))
    .mockImplementationOnce(() => late.promise)
  render(<CashHistoryWorkspace port={{ ...port, cashHistoryEvents: events }} scopeKey="one" />)
  await tick()
  click(/TEST-001/)
  await tick()
  click('อ่านหลักฐานเพิ่มเติม')
  await tick(10000)
  expect(events.mock.calls[1][2]?.aborted).toBe(true)
  expect(screen.getAllByText(/คำขอ OPEN-1/)).toHaveLength(1)
  expect(screen.getByText('employee-1')).toBeTruthy()
  expect(button('อ่านหลักฐานเพิ่มเติม').disabled).toBe(false)
  click('อ่านหลักฐานเพิ่มเติม')
  await tick()
  expect(events.mock.calls[2][1]).toEqual({ source: 'Session', limit: 20, cursor: 'events' })
  late.resolve(ok(eventPage('Session', [sessionEvidence('stale')])))
  await tick()
  expect(screen.getAllByText(/คำขอ OPEN-1/)).toHaveLength(2)
  expect(port.cashHistoryDetail).toHaveBeenCalledTimes(1)
})

it('does not read fields from a late cancelled-event adapter after timing out', async () => {
  const port = ports(), late = pending<QueryResult<CancelledBillEventPage>>()
  const read = vi.fn<NonNullable<CancelledBillHistoryPort['cancelledBillEvents']>>(() => late.promise)
  render(<CancelledBillHistory port={{ ...port, cancelledBillEvents: read }} scopeKey="one" />)
  await tick()
  click(selectBill)
  await tick()
  await tick(10000)
  expect(read.mock.calls[0][2]?.aborted).toBe(true)
  expect(screen.getByText('ยังอ่านหลักฐานบิลยกเลิกไม่ได้ กรุณาอ่านหลักฐานใหม่')).toBeTruthy()
  const access = vi.fn(() => { throw new Error('unexpected access') })
  late.resolve({ kind: 'ok', get value(): never { return access() } })
  await tick()
  expect(access).not.toHaveBeenCalled()
  expect(screen.getByText('บิลนี้ไม่มีรายการที่เคยส่ง')).toBeTruthy()
})

it('preserves financial evidence when shift and receipt GETs fail independently', async () => {
  const port = ports()
  const shift = vi.fn((_id: string, _signal?: AbortSignal) => new Promise<never>(() => {}))
  const receipt = vi.fn((_id: string, _signal?: AbortSignal) => new Promise<never>(() => {}))
  render(<CashHistoryWorkspace port={{ ...port, cashHistoryShiftContext: shift, cashHistoryReceiptEvidence: receipt }} scopeKey="one" />)
  await tick()
  click(/TEST-001/)
  await tick()
  await tick(5000)
  click('อ่านหลักฐานกะใหม่')
  await tick(5000)
  expect(receipt.mock.calls[0][1]?.aborted).toBe(true)
  expect(shift.mock.calls[0][1]?.aborted).toBe(true)
  expect(shift.mock.calls[1][1]?.aborted).toBe(false)
  expect(screen.getByText('ยังอ่านหลักฐานใบเสร็จไม่ได้ ยอดชำระที่บันทึกยังคงเดิม')).toBeTruthy()
  await tick(5000)
  expect(screen.getByText('ยังอ่านหลักฐานรอบร้านและกะไม่ได้ ยอดชำระที่บันทึกยังคงเดิม')).toBeTruthy()
  expect(screen.getByRole('region', { name: 'ยอดจาก snapshot เดิม' })).toBeTruthy()
  expect(port.cashHistoryDetail).toHaveBeenCalledTimes(1)
  expect(receipt).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

const nextBills = 'อ่านบิลยกเลิกหน้าถัดไป'
const retryBill = 'อ่านหลักฐานบิลยกเลิกนี้ใหม่'

it('retries only the interrupted continuation, retaining the pinned criteria, detail and draft', async () => {
  const port = ports(), late = pending<CancelledBillPage>(), retry = pending<CancelledBillPage>()
  const second = { ...cancelled, command: { ...cancelled.command, commandRequestId: '11111111-2222-4333-8444-555555555556' } }
  port.cancelledBills.mockResolvedValueOnce({ ...cancelledPage, nextCursor: 'NEXT' })
    .mockImplementationOnce(() => late.promise).mockImplementationOnce(() => retry.promise)
  render(<CancelledBillHistory port={port} scopeKey="page" />)
  await tick()
  click(selectBill)
  await tick()
  click(nextBills)
  await tick(10000)
  fireEvent.change(screen.getByLabelText('รหัสโต๊ะตอนยกเลิก'), { target: { value: 'DRAFT' } })
  await tick(10000)
  expect(port.cancelledBills).toHaveBeenCalledTimes(2)
  click(nextBills)
  click(nextBills)
  expect(button(nextBills).disabled).toBe(true)
  expect(port.cancelledBills).toHaveBeenCalledTimes(3)
  expect(port.cancelledBills.mock.calls[2]).toEqual([cancelledPage.criteria, 'NEXT', expect.any(AbortSignal)])
  late.resolve({ ...cancelledPage, items: [] })
  await tick()
  expect(screen.queryByRole('alert')).toBeNull()
  retry.resolve({ ...cancelledPage, items: [second] })
  await tick()
  expect(screen.getAllByRole('button', { name: /^ดูบิลยกเลิก / })).toHaveLength(2)
  expect(button(selectBill).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByDisplayValue('DRAFT')).toBeTruthy()
  expect(port.cancelledBillDetail).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: nextBills })).toBeNull()
})

it('blocks a conflicting retry page and requires a fresh search', async () => {
  const port = ports()
  port.cancelledBills.mockResolvedValueOnce({ ...cancelledPage, nextCursor: 'NEXT' })
    .mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(cancelledPage)
  render(<CancelledBillHistory port={port} scopeKey="conflict" />)
  await tick()
  click(nextBills)
  await tick(10000)
  click(nextBills)
  await tick()
  expect(screen.getByText('อ่านหน้าถัดไปไม่ได้ คงผลเดิมไว้ กรุณาอ่านประวัติใหม่')).toBeTruthy()
  expect(button(nextBills).disabled).toBe(true)
  expect(screen.getAllByRole('button', { name: /^ดูบิลยกเลิก / })).toHaveLength(1)
  click(nextBills)
  expect(port.cancelledBills).toHaveBeenCalledTimes(3)
})

it('retires a detail retry on close and ignores both late replies', async () => {
  const port = ports(), first = pending<CancelledBillDetail>(), second = pending<CancelledBillDetail>()
  port.cancelledBillDetail.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
  render(<CancelledBillHistory port={port} scopeKey="detail" />)
  await tick()
  click(selectBill)
  await tick(10000)
  expect(port.cancelledBillDetail).toHaveBeenCalledOnce()
  click(retryBill)
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'หลักฐานตอนยกเลิกบิล' }))
  expect(screen.queryByRole('button', { name: retryBill })).toBeNull()
  expect(port.cancelledBillDetail.mock.calls.map(call => call[0])).toEqual([command, command])
  click('ปิดรายละเอียดบิลยกเลิก')
  expect(port.cancelledBillDetail.mock.calls[1][1]?.aborted).toBe(true)
  first.resolve(cancelledDetail)
  second.resolve(cancelledDetail)
  await tick()
  expect(document.activeElement).toBe(button(selectBill))
  expect(screen.queryByRole('region', { name: 'รายละเอียดบิลยกเลิก' })).toBeNull()
  expect(port.cancelledBills).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('rejects a mismatched receipt after a timed out detail without offering a transport retry', async () => {
  const port = ports()
  port.cancelledBillDetail.mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce({ ...cancelledDetail, receipt: { ...cancelled, tableId: 'OTHER' } })
  render(<CancelledBillHistory port={port} scopeKey="changed" />)
  await tick()
  click(selectBill)
  await tick(10000)
  click(retryBill)
  await tick()
  expect(screen.queryByRole('button', { name: retryBill })).toBeNull()
  expect(screen.getByText('อ่านหลักฐานบิลยกเลิกไม่ได้ กรุณาค้นหาใหม่')).toBeTruthy()
  expect(screen.queryByText('บิลนี้ไม่มีรายการที่เคยส่ง')).toBeNull()
  expect(port.cancelledBills).toHaveBeenCalledOnce()
})

const moreCash = 'อ่านธุรกรรมเพิ่มเติม'
function focusAndLoad(name: string) {
  button(name).focus()
  click(name)
}

async function pagedHistory() {
  const port = ports()
  const cash = pending<QueryResult<CashHistoryPage>>(), bills = pending<CancelledBillPage>()
  port.cashHistory.mockResolvedValueOnce(ok(cashPage([cashItem()], 'A'))).mockImplementationOnce(() => cash.promise)
  port.cancelledBills.mockResolvedValueOnce({ ...cancelledPage, nextCursor: 'A' }).mockImplementationOnce(() => bills.promise)
  const nextReceipt = (n: number) => cashItem({ requestId: 'new-' + n, receiptNumber: 'NEXT-' + n })
  const nextBill = (n: number) => ({ ...cancelled, command: { ...cancelled.command, commandRequestId: command.slice(0, -1) + n } })
  const lastCash = ok(cashPage([nextReceipt(2), nextReceipt(3)]))
  const lastBills = { ...cancelledPage, items: [nextBill(2), nextBill(3)] }
  render(<CashHistoryWorkspace port={port} scopeKey="paging" />)
  await tick()
  return { port, cash, bills, lastCash, lastBills, firstBill: 'ดูบิลยกเลิก ' + nextBill(2).command.commandRequestId }
}

it('starts at the first added receipt on each page without changing the open detail', async () => {
  const { port, cash, lastCash } = await pagedHistory()
  click(/TEST-001/)
  await tick()
  focusAndLoad(moreCash)
  expect(document.activeElement).toBe(screen.getByText('โหลดแล้ว 1 บิล · กำลังโหลดเพิ่ม'))
  cash.resolve(ok(cashPage([cashItem({ requestId: 'middle', receiptNumber: 'MIDDLE' })], 'B')))
  await tick()
  expect(document.activeElement).toBe(button(/MIDDLE/))
  expect(screen.getByText('โหลดแล้ว 2 บิล · ยังมีหน้าถัดไป')).toBeTruthy()
  port.cashHistory.mockResolvedValueOnce(lastCash)
  focusAndLoad(moreCash)
  await tick()
  expect(document.activeElement).toBe(button(/NEXT-2/))
  expect(screen.getByText('โหลดแล้ว 4 บิล · สิ้นสุดรายการ')).toBeTruthy()
  expect(button(/TEST-001/).getAttribute('aria-pressed')).toBe('true')
  expect(port.cashHistoryDetail).toHaveBeenCalledOnce()
  expect(port.cashHistory).toHaveBeenCalledTimes(3)
})

it('keeps each pager local when two final pages arrive out of order', async () => {
  const { port, cash, bills, lastCash, lastBills, firstBill } = await pagedHistory()
  focusAndLoad(moreCash)
  focusAndLoad(nextBills)
  bills.resolve(lastBills)
  await tick()
  expect(document.activeElement).toBe(button(firstBill))
  cash.resolve(lastCash)
  await tick()
  expect(document.activeElement).toBe(button(firstBill))
  expect(screen.getAllByText('โหลดแล้ว 3 บิล · สิ้นสุดรายการ')).toHaveLength(2)
  expect(port.cancelledBillDetail).not.toHaveBeenCalled()
  expect(port.cashHistoryDetail).not.toHaveBeenCalled()
})

it.each([moreCash, nextBills])('leaves a draft in focus when %s finishes', async name => {
  const { cash, bills, lastCash, lastBills } = await pagedHistory()
  focusAndLoad(name)
  const draft = screen.getByLabelText(name === moreCash ? 'เลขใบเสร็จ' : 'รหัสโต๊ะตอนยกเลิก')
  draft.focus()
  fireEvent.change(draft, { target: { value: 'KEEP' } })
  cash.resolve(lastCash)
  bills.resolve(lastBills)
  await tick()
  expect(screen.getByText('โหลดแล้ว 3 บิล · สิ้นสุดรายการ')).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByDisplayValue('KEEP'))
})

it.each([moreCash, nextBills])('returns focus to %s on timeout and advances only on explicit retry', async name => {
  const { port, lastBills, lastCash, firstBill } = await pagedHistory()
  focusAndLoad(name)
  await tick(10000)
  expect(document.activeElement).toBe(button(name))
  expect(button(name).disabled).toBe(false)
  port.cashHistory.mockResolvedValueOnce(lastCash)
  port.cancelledBills.mockResolvedValueOnce(lastBills)
  click(name)
  await tick()
  expect(document.activeElement).toBe(button(name === moreCash ? /NEXT-2/ : firstBill))
  expect(screen.queryByRole('alert')).toBeNull()
})

it('focuses the refresh explanation when the cancelled page cannot be retried', async () => {
  const { bills } = await pagedHistory()
  focusAndLoad(nextBills)
  bills.resolve(cancelledPage)
  await tick()
  expect(document.activeElement).toBe(screen.getByRole('alert'))
  expect(button(nextBills).disabled).toBe(true)
  expect(screen.getByText('โหลดแล้ว 1 บิล · ต้องอ่านประวัติใหม่')).toBeTruthy()
})

it('does not focus a retired continuation after refreshing the cash list', async () => {
  const { cash, lastCash } = await pagedHistory()
  focusAndLoad(moreCash)
  const refresh = button('อ่านประวัติใหม่')
  refresh.focus()
  fireEvent.click(refresh)
  await tick()
  cash.resolve(lastCash)
  await tick()
  expect(document.activeElement).toBe(refresh)
  expect(screen.queryByRole('button', { name: /NEXT-2/ })).toBeNull()
})
