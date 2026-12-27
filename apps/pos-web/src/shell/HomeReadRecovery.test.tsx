import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { HomeCancellationQueue } from './HomeCancellationQueue.tsx'
import { HomeCashSummary } from './HomeCashSummary.tsx'
import { HomeOperationalTotals } from './HomeOperationalTotals.tsx'
import { HomeSoldOut } from './HomeSoldOut.tsx'
import { HomeStoreOverview } from './HomeStoreOverview.tsx'
import { HomeFloorPlan, RegisteredFloorPlan } from './RegisteredFloorPlan.tsx'

const observed = { branchId: 'B', businessDate: '2026-12-21', asOf: '2026-12-21T03:00:00Z' }
const item = (id: string) => ({ sellableItemId: id, displayName: null, stationId: null, changedByEmployeeId: 'OP', changedAt: observed.asOf })
const floor = { schemaVersion: 1, masterDataVersion: 'PLAN-1', tables: [
  { tableId: 'A01', displayName: 'Table One', zone: 'Front', status: 'Available', tableSessionId: null, tableVersion: null },
] } as const
const queue = [{ cancellationRequestId: 'C', tableSessionId: 'S', status: 'CancellationRequested', canConfirm: false,
  lines: [{ orderLineId: 'L', displayName: 'Food', requestedQuantity: 1, checked: null }] }] as const
const data = {
  floor, roster: floor,
  cash: { ...observed, schemaVersion: 1, paymentMethod: 'Cash', receiptCount: 2, appliedAmount: '35', tenderedAmount: '50', changeAmount: '15' },
  totals: { ...observed, schemaVersion: 1, openedToday: { tableCount: 2, amount: '10.1' }, openedBeforeToday: { tableCount: 1, amount: '5.2' },
    outstandingAmount: '15.3', confirmedCancelledQuantity: 2 },
  store: { ...observed, current: null, stores: [] },
  sold: { totalCount: 1, items: [item('SOUP')], nextOffset: null },
  queue,
}
const panels = [
  ['floor', 'อ่านผังโต๊ะใหม่', 'อ่านผังโต๊ะไม่ได้ จำนวนโต๊ะยังไม่ทราบ', /ทะเบียนโต๊ะรุ่น PLAN-1/],
  ['roster', 'อ่านผังโต๊ะใหม่', 'อ่านผังโต๊ะไม่ได้ กรุณาอ่านใหม่', /Table One/],
  ['cash', 'อ่านยอดเงินสดใหม่', 'อ่านยอดเงินสดไม่ได้ ยอดยังไม่ทราบ', /35\.00 บาท/],
  ['totals', 'อ่านยอดรอชำระและจำนวนยกเลิกใหม่', 'อ่านยอดรอชำระและจำนวนยกเลิกไม่ได้ ยอดยังไม่ทราบ', /15\.30 บาท/],
  ['store', 'อ่านสถานะร้านและกะใหม่', 'อ่านสถานะร้านและกะไม่ได้', /ยังไม่มีการเปิดร้าน/],
  ['sold', 'อ่านรายการ Sold Out ใหม่', 'อ่านรายการ Sold Out ไม่ได้', /SOUP/],
  ['queue', 'อ่านคิวใหม่', 'อ่านคิวไม่ได้', /มีคำขอรอดำเนินการ/],
] as const
type Kind = typeof panels[number][0]
const ok = <T,>(value: T) => ({ kind: 'ok' as const, value })
function held<T = unknown>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}
function view(kind: Kind, read: Mock, observation = 0) {
  const props = { read, observation, branchId: 'B' }
  switch (kind) {
    case 'floor': return <HomeFloorPlan {...props} openTables={vi.fn()} />
    case 'roster': return <RegisteredFloorPlan {...props} onStatus={vi.fn()} />
    case 'cash': return <HomeCashSummary {...props} />
    case 'totals': return <HomeOperationalTotals {...props} />
    case 'store': return <HomeStoreOverview {...props} />
    case 'sold': return <HomeSoldOut {...props} />
    case 'queue': return <HomeCancellationQueue {...props} />
  }
}
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

for (const [kind, retry, failed, ready] of panels) {
  it(kind + ' releases a stalled read after 10s without automatic retry or late field access', async () => {
    const late = held(), read = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue(ok(data[kind]))
    render(view(kind, read))
    const signal = read.mock.calls[0].at(-1)
    const panel = screen.getByRole('region')
    if (kind !== 'sold') expect(panel.getAttribute('aria-busy')).toBe('true')
    await tick(9999)
    expect(signal.aborted).toBe(false)
    expect(screen.queryByText(failed)).toBeNull()
    await tick(1)
    expect(signal.aborted).toBe(true)
    if (kind !== 'sold') expect(panel.getAttribute('aria-busy')).toBe('false')
    expect(screen.getByText(failed)).toBeTruthy()
    expect(screen.queryByText(/0\.00 บาท|ทั้งหมด 0 รายการ|ไม่มีคำขอค้าง|ยังไม่มีการเปิดร้าน/)).toBeNull()
    expect(button(retry).disabled).toBe(false)
    await tick(30000)
    expect(read).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
    fireEvent.click(button(retry))
    await tick()
    expect(read).toHaveBeenCalledTimes(2)
    expect(screen.getByText(ready)).toBeTruthy()
    const getter = vi.fn(() => { throw Error('STALE') })
    late.resolve(Object.defineProperty({}, 'kind', { get: getter }))
    await tick()
    expect(getter).not.toHaveBeenCalled()
    expect(screen.getByText(ready)).toBeTruthy()
    expect(vi.getTimerCount()).toBe(0)
  })

  it(kind + ' hides a prior observation during refresh and after timeout', async () => {
    const read = vi.fn().mockResolvedValueOnce(ok(data[kind])).mockReturnValue(held().promise)
    render(view(kind, read))
    await tick()
    expect(screen.getByText(ready)).toBeTruthy()
    expect(vi.getTimerCount()).toBe(0)
    fireEvent.click(button(retry))
    expect(screen.queryByText(ready)).toBeNull()
    await tick(10000)
    expect(screen.getByText(failed)).toBeTruthy()
    expect(screen.queryByText(ready)).toBeNull()
    expect(read).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it(kind + ' disposes replaced and unmounted requests without publishing late failures', async () => {
    const old = held(), read = vi.fn().mockReturnValue(old.promise)
    const current = held(), fresh = vi.fn().mockReturnValue(current.promise)
    const mounted = render(view(kind, read))
    await tick(9000)
    mounted.rerender(view(kind, fresh))
    expect(read.mock.calls[0].at(-1).aborted).toBe(true)
    old.reject(Error('STALE'))
    await tick(1000)
    expect(screen.queryByText(failed)).toBeNull()
    expect(fresh.mock.calls[0].at(-1).aborted).toBe(false)
    mounted.unmount()
    const getter = vi.fn(() => { throw Error('STALE') })
    current.resolve(Object.defineProperty({}, 'kind', { get: getter }))
    await tick()
    expect(fresh.mock.calls[0].at(-1).aborted).toBe(true)
    expect(getter).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it(kind + ' treats synchronous transport failure as unavailable and allows a new read', async () => {
    const read = vi.fn().mockImplementationOnce(() => { throw Error('PRIVATE') }).mockResolvedValue(ok(data[kind]))
    render(view(kind, read))
    await tick()
    expect(screen.getByText(failed)).toBeTruthy()
    expect(screen.queryByText(/PRIVATE/)).toBeNull()
    fireEvent.click(button(retry))
    await tick()
    expect(screen.getByText(ready)).toBeTruthy()
    expect(vi.getTimerCount()).toBe(0)
  })

  if (kind !== 'queue') it(kind + ' does not resurrect old values when a previous observation key returns', async () => {
    const read = vi.fn().mockResolvedValueOnce(ok(data[kind])).mockReturnValue(held().promise)
    const mounted = render(view(kind, read, 0))
    await tick()
    expect(screen.getByText(ready)).toBeTruthy()
    mounted.rerender(view(kind, read, 1))
    await tick(9000)
    mounted.rerender(view(kind, read, 0))
    expect(screen.queryByText(ready)).toBeNull()
    await tick(1000)
    expect(screen.queryByText(failed)).toBeNull()
    await tick(9000)
    expect(screen.getByText(failed)).toBeTruthy()
    expect(vi.getTimerCount()).toBe(0)
  })
}

it('keeps the roster query, zone and status when a retry succeeds', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(floor)).mockReturnValueOnce(held().promise).mockResolvedValue(ok(floor))
  render(<RegisteredFloorPlan read={read} observation={0} status="Available" onStatus={vi.fn()} />)
  await tick()
  change('ค้นรหัสหรือชื่อโต๊ะ', 'A01')
  change('โซนของโต๊ะ', 'zone:Front')
  fireEvent.click(button('อ่านผังโต๊ะใหม่'))
  await tick(10000)
  expect(screen.queryByText('Table One')).toBeNull()
  fireEvent.click(button('อ่านผังโต๊ะใหม่'))
  await tick()
  expect(screen.getByText('Table One')).toBeTruthy()
  expect((screen.getByLabelText('สถานะในผังโต๊ะ') as HTMLSelectElement).value).toBe('Available')
  expect((screen.getByLabelText('โซนของโต๊ะ') as HTMLSelectElement).value).toBe('zone:Front')
  expect((screen.getByLabelText('ค้นรหัสหรือชื่อโต๊ะ') as HTMLInputElement).value).toBe('A01')
})

it('keeps applied Sold Out page and separate drafts across observation timeout and re-read', async () => {
  const first = { totalCount: 26, nextOffset: 25, items: Array.from({ length: 25 }, (_, i) => item('SOUP-' + i)) }
  const next = { totalCount: 26, nextOffset: null, items: [item('SOUP-LAST')] }
  const read = vi.fn<NonNullable<OrderingReadClient['soldOut']>>().mockImplementation(async (_, offset) => ok(offset ? next : first))
  const adjust = vi.fn()
  const panel = (observation: number) => <HomeSoldOut read={read} adjust={adjust} observation={observation} />
  const mounted = render(panel(0))
  fireEvent.click(button('ดูรายการ Sold Out ทั้งหมด'))
  change('ชื่อเมนูหรือรหัสสินค้า', 'SOUP')
  fireEvent.click(button('ค้นหา Sold Out'))
  await tick()
  fireEvent.click(button('Sold Out หน้าถัดไป'))
  await tick()
  change('ชื่อเมนูหรือรหัสสินค้า', 'draft')
  change('รหัสสินค้าที่จะตั้ง Sold Out', 'new item')
  read.mockReturnValueOnce(held<never>().promise)
  mounted.rerender(panel(1))
  await tick(10000)
  expect(screen.getByText('อ่านรายการ Sold Out ไม่ได้')).toBeTruthy()
  expect(screen.queryByText('SOUP-LAST')).toBeNull()
  mounted.rerender(panel(2))
  await tick()
  expect(read.mock.calls.at(-1)?.slice(0, 2)).toEqual(['SOUP', 25])
  expect(screen.getByText('SOUP-LAST')).toBeTruthy()
  expect((screen.getByLabelText('ชื่อเมนูหรือรหัสสินค้า') as HTMLInputElement).value).toBe('draft')
  expect((screen.getByLabelText('รหัสสินค้าที่จะตั้ง Sold Out') as HTMLInputElement).value).toBe('new item')
  expect(adjust).not.toHaveBeenCalled()
})

it('a Sold Out read timeout never releases the write mutex or acknowledges an uncertain adjustment', async () => {
  const write = held<'Unknown'>(), adjust = vi.fn().mockReturnValueOnce(write.promise).mockResolvedValue('Replayed')
  const read = vi.fn().mockResolvedValue(ok(data.sold))
  render(<HomeSoldOut read={read} adjust={adjust} />)
  fireEvent.click(button('ดูรายการ Sold Out ทั้งหมด'))
  await tick()
  change('รหัสสินค้าที่จะตั้ง Sold Out', 'NEW')
  fireEvent.click(button('ตั้ง Sold Out'))
  const [operation, signal] = adjust.mock.calls[0]
  read.mockReturnValueOnce(held().promise)
  fireEvent.click(button('อ่านรายการ Sold Out ใหม่'))
  await tick(10000)
  expect(screen.getByText('อ่านรายการ Sold Out ไม่ได้')).toBeTruthy()
  expect(button('ตั้ง Sold Out').disabled).toBe(true)
  expect(signal.aborted).toBe(false)
  expect(adjust).toHaveBeenCalledOnce()
  write.resolve('Unknown')
  await tick()
  expect(screen.getByText('SOUP')).toBeTruthy()
  expect(adjust).toHaveBeenCalledOnce()
  fireEvent.click(button('ลองคำขอเดิมอีกครั้ง'))
  await tick()
  expect(adjust).toHaveBeenCalledTimes(2)
  expect(adjust.mock.calls[1][0]).toEqual(operation)
  expect(screen.getByText('ระบบเคยบันทึกคำขอนี้แล้ว')).toBeTruthy()
})

it('timing out the observation after an inspection keeps its outcome and removes stale actionable rows', async () => {
  const read = vi.fn().mockResolvedValueOnce(ok(queue)).mockReturnValueOnce(held().promise).mockResolvedValue(ok([]))
  const inspect = vi.fn().mockResolvedValue(ok('JOB')), changed = vi.fn(), open = vi.fn()
  render(<HomeCancellationQueue read={read} queueInspection={inspect} onChanged={changed} openSession={open} />)
  await tick()
  const old = button('เปิดโต๊ะของคำขอ')
  fireEvent.click(button('พิมพ์ใบตรวจสอบ'))
  await tick()
  expect(read).toHaveBeenCalledTimes(2)
  await tick(10000)
  expect(screen.getByText('อ่านคิวไม่ได้')).toBeTruthy()
  expect(screen.getByText('เพิ่มใบตรวจสอบเข้าคิวพิมพ์แล้ว')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'พิมพ์ใบตรวจสอบ' })).toBeNull()
  fireEvent.click(old)
  expect(open).not.toHaveBeenCalled()
  fireEvent.click(button('อ่านคิวใหม่'))
  await tick()
  expect(screen.getByText('ไม่มีคำขอค้าง')).toBeTruthy()
  expect(inspect).toHaveBeenCalledOnce()
  expect(changed).toHaveBeenCalledOnce()
})
