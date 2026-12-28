import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { StoreLifecycleCommand, StoreLifecycleState } from '../api/storeLifecycleContracts.ts'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { StoreShiftWorkspace } from './StoreShiftWorkspace.tsx'

type Read = NonNullable<OrderingReadClient['storeLifecycleCurrent']>
type Inspect = NonNullable<OrderingReadClient['storeLifecycleRequestStatus']>
type Write = NonNullable<OrderingReadClient['storeLifecycleCommand']>
type Retire = NonNullable<OrderingReadClient['retireStoreLifecycleRequest']>
const key = 'pos-store-lifecycle:test'
const original: StoreLifecycleCommand = {
  requestId: '00000000-0000-4000-8000-000000000001', storeSessionId: '00000000-0000-4000-8000-000000000002',
  shiftId: '00000000-0000-4000-8000-000000000003', operation: 'CloseShift', cashAmount: null,
}
const active: StoreLifecycleState = {
  storeSessionId: original.storeSessionId, activeShiftId: original.shiftId, businessDate: '2026-11-20',
  isClosed: false, openingCashAmount: 50, closing: null,
}
const completed: StoreLifecycleState = {
  ...active, activeShiftId: null, closing: {
    storeSessionId: original.storeSessionId, shiftId: original.shiftId, closesStore: false, expectedCashAmount: 50,
    actualCashAmount: null, cashDifference: null, reconciliationStatus: 'NotReconciled',
    context: { employeeId: 'CASHIER', deviceId: 'TERMINAL', occurredAt: '2026-11-20T01:00:00Z', branchLocalDate: '2026-11-20' },
  },
}
const done = { status: 200, body: { status: 'Completed', result: completed } } as const
const retired = { status: 200, body: { status: 'Retired', result: null } } as const
const absent = { status: 200, body: { status: 'NotFound', result: null } } as const
const ready = { kind: 'ok', value: active } as const
const closed = { kind: 'notFound' } as const
const loading = 'กำลังอ่านสถานะร้าน'
const unavailable = 'ยังอ่านสถานะร้านไม่ได้ กรุณาตรวจสอบสถานะอีกครั้ง'
const failedLookup = 'ยังตรวจสอบผลคำขอไม่ได้ คำขอเดิมยังคงอยู่'
const refresh = 'ตรวจสอบสถานะร้าน'
const inspect = 'ตรวจสอบผลคำขอ'
const retry = 'ยืนยันคำขอเดิม'
const retire = 'ยกเลิกคำขอที่ยังไม่บันทึก'
const recorded = 'สาขาบันทึกคำขอเดิมแล้ว · ยอดนับจริง ไม่ได้กระทบยอด · ผลต่าง ไม่ได้กระทบยอด'
const cancelled = 'สาขายืนยันยกเลิกคำขอที่ยังไม่บันทึกแล้ว'
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const missing = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull()
const click = (name: string) => fireEvent.click(button(name))
const tick = async (ms = 0) => { await act(() => vi.advanceTimersByTimeAsync(ms)) }
function hold<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}
function save(command = original, target = key) {
  const raw = JSON.stringify(command)
  localStorage.setItem(target, raw)
  return raw
}
function harness() {
  const current = vi.fn<Read>().mockResolvedValue(ready)
  const lookup = vi.fn<Inspect>().mockResolvedValue(done)
  const write = vi.fn<Write>().mockResolvedValue({ status: 200, body: completed })
  const remove = vi.fn<Retire>().mockResolvedValue(retired)
  const accepted = vi.fn()
  const port = { storeLifecycleCurrent: current, storeLifecycleRequestStatus: lookup, storeLifecycleCommand: write, retireStoreLifecycleRequest: remove }
  const view = (storageKey = key, client = port) => <StoreShiftWorkspace port={client} storageKey={storageKey} onAccepted={accepted} />
  return { current, lookup, write, remove, accepted, view, port }
}
function confirm(name: string, pin = '123456') {
  click(name)
  const dialog = within(screen.getByRole('dialog'))
  const input = dialog.getByLabelText('ยืนยัน PIN') as HTMLInputElement
  expect(input.value).toBe('')
  fireEvent.change(input, { target: { value: pin } })
  fireEvent.submit(input.closest('form')!)
  expect(input.value).toBe('')
}
function noNewOperations() {
  for (const name of ['เปิดร้าน', 'เปิดกะ', 'ปิดกะ', 'ปิดร้าน']) missing(name)
}
beforeAll(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true } })
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear() })

it.each(['initial', 'refresh'])('bounds the %s read, rejects late state and permits a fresh manual current read', async mode => {
  const h = harness(), late = hold<Awaited<ReturnType<Read>>>()
  if (mode === 'refresh') h.current.mockResolvedValueOnce(ready)
  h.current.mockReturnValueOnce(late.promise).mockResolvedValueOnce(closed)
  render(h.view())
  await tick()
  if (mode === 'refresh') {
    expect(button('ปิดกะ')).toBeDefined()
    click(refresh)
  }
  const count = h.current.mock.calls.length, signal = h.current.mock.calls.at(-1)![0]
  expect(screen.getByText(loading)).toBeDefined()
  noNewOperations()
  await tick(9999)
  expect(signal?.aborted).toBe(false)
  expect(screen.queryByText(unavailable)).toBeNull()
  await tick(1)
  expect(signal?.aborted).toBe(true)
  expect(screen.getByText(unavailable)).toBeDefined()
  expect(button(refresh).disabled).toBe(false)
  await tick(20000)
  expect(h.current).toHaveBeenCalledTimes(count)
  click(refresh)
  await tick()
  expect(button('เปิดร้าน')).toBeDefined()
  expect(screen.queryByText(unavailable)).toBeNull()
  await act(async () => { late.resolve(ready) })
  expect(button('เปิดร้าน')).toBeDefined()
  missing('ปิดกะ')
  expect(h.write).not.toHaveBeenCalled()
  expect(h.lookup).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('replaces a stalled initial read immediately without letting it overwrite a newer refresh', async () => {
  const h = harness(), late = hold<Awaited<ReturnType<Read>>>()
  h.current.mockReturnValueOnce(late.promise).mockResolvedValueOnce(closed)
  render(h.view())
  click(refresh)
  await tick()
  expect(h.current.mock.calls[0][0]?.aborted).toBe(true)
  expect(button('เปิดร้าน')).toBeDefined()
  await act(async () => { late.resolve(ready) })
  expect(button('เปิดร้าน')).toBeDefined()
  expect(h.current).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['throw', 'reject'])('releases a %s from the initial adapter as unavailable and recovers explicitly', async mode => {
  const h = harness()
  h.current.mockImplementationOnce(() => {
    if (mode === 'throw') throw new Error('unreachable')
    return Promise.reject(new Error('unavailable'))
  })
  render(h.view())
  await tick()
  expect(screen.getByText(unavailable)).toBeDefined()
  noNewOperations()
  click(refresh)
  await tick()
  expect(button('ปิดร้าน')).toBeDefined()
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['Completed', 'Retired', 'NotFound', 'error'])('keeps pending input when a late %s arrives after status timeout', async outcome => {
  const raw = save(), h = harness(), late = hold<Awaited<ReturnType<Inspect>>>()
  h.lookup.mockReturnValueOnce(late.promise)
  render(h.view())
  await tick()
  click(inspect)
  click(inspect)
  await tick(9999)
  expect(button(inspect).disabled).toBe(true)
  expect(button(retire).disabled).toBe(true)
  expect(button(retry).disabled).toBe(true)
  const [command, signal] = h.lookup.mock.calls[0]
  expect(command).toEqual(original)
  expect(signal?.aborted).toBe(false)
  await tick(1)
  expect(signal?.aborted).toBe(true)
  expect(button(inspect).disabled).toBe(false)
  expect(screen.getByText(failedLookup)).toBeDefined()
  await act(async () => {
    if (outcome === 'error') late.reject(new Error('late'))
    else late.resolve(outcome === 'Completed' ? done : outcome === 'Retired' ? retired : absent)
  })
  await tick(20000)
  expect(h.lookup).toHaveBeenCalledTimes(1)
  expect(h.current).toHaveBeenCalledTimes(1)
  expect(h.accepted).not.toHaveBeenCalled()
  expect(localStorage.getItem(key)).toBe(raw)
  noNewOperations()
  expect(screen.getByText(failedLookup)).toBeDefined()
  click(inspect)
  await tick()
  expect(h.lookup.mock.calls[1][0]).toEqual(original)
  expect(h.lookup.mock.calls[1][1]).not.toBe(signal)
  expect(screen.getByText(recorded)).toBeDefined()
  expect(h.accepted).toHaveBeenCalledOnce()
  expect(h.write).not.toHaveBeenCalled()
  expect(h.remove).not.toHaveBeenCalled()
  expect(localStorage.getItem(key)).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['lookup', 'retired', 'already committed', 'replay'])('keeps the %s result when the authoritative follow-up read stalls', async mode => {
  save()
  const h = harness(), late = hold<Awaited<ReturnType<Read>>>()
  h.current.mockResolvedValueOnce(ready).mockReturnValueOnce(late.promise).mockResolvedValueOnce(closed)
  if (mode === 'already committed') h.remove.mockResolvedValueOnce(done)
  render(h.view())
  await tick()
  if (mode === 'lookup') click(inspect)
  else confirm(mode === 'replay' ? retry : retire)
  await tick()
  const evidence = mode === 'retired' ? cancelled : mode === 'replay' ? 'ปิดกะสำเร็จ' : recorded
  expect(screen.getByText(evidence)).toBeDefined()
  expect(screen.getByText(loading)).toBeDefined()
  expect(localStorage.getItem(key)).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  noNewOperations()
  const signal = h.current.mock.calls[1][0]
  await tick(9999)
  expect(button(refresh).disabled).toBe(true)
  await tick(1)
  expect(signal?.aborted).toBe(true)
  expect(button(refresh).disabled).toBe(false)
  expect(screen.getByText(unavailable)).toBeDefined()
  expect(screen.getByText(evidence)).toBeDefined()
  noNewOperations()
  missing(retry); missing(inspect); missing(retire)
  click(refresh)
  await tick()
  await act(async () => { late.resolve(ready) })
  expect(button('เปิดร้าน')).toBeDefined()
  missing('ปิดกะ')
  expect(screen.getByText(evidence)).toBeDefined()
  expect(h.write).toHaveBeenCalledTimes(Number(mode === 'replay'))
  expect(h.lookup).toHaveBeenCalledTimes(Number(mode === 'lookup'))
  expect(h.remove).toHaveBeenCalledTimes(Number(mode === 'retired' || mode === 'already committed'))
  expect(h.accepted).toHaveBeenCalledTimes(Number(mode !== 'retired'))
  expect(h.current).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['unmount', 'reader', 'key', 'status'])('retires a status read on %s without touching either pending request', async change => {
  const raw = save(), other = save({ ...original, cashAmount: 50 }, 'other')
  const h = harness(), next = harness(), late = hold<Awaited<ReturnType<Inspect>>>()
  h.lookup.mockReturnValueOnce(late.promise)
  const view = render(h.view())
  await tick()
  click(inspect)
  if (change === 'unmount') view.unmount()
  else if (change === 'key') view.rerender(h.view('other'))
  else if (change === 'reader') view.rerender(h.view(key, { ...h.port, storeLifecycleCurrent: next.current }))
  else view.rerender(h.view(key, { ...h.port, storeLifecycleRequestStatus: next.lookup }))
  await tick()
  expect(h.lookup.mock.calls[0][1]?.aborted).toBe(true)
  await act(async () => { late.resolve(done) })
  expect(localStorage.getItem(key)).toBe(raw)
  expect(localStorage.getItem('other')).toBe(other)
  expect(h.accepted).not.toHaveBeenCalled()
  expect(screen.queryByText(recorded)).toBeNull()
  if (change !== 'unmount') expect(button(inspect).disabled).toBe(false)
  expect(next.lookup).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('an older initial observation cannot undo a recovered command and its current read', async () => {
  save()
  const h = harness(), late = hold<Awaited<ReturnType<Read>>>()
  h.current.mockReturnValueOnce(late.promise).mockResolvedValueOnce(closed)
  render(h.view())
  click(inspect)
  await tick()
  expect(h.current.mock.calls[0][0]?.aborted).toBe(true)
  await act(async () => { late.resolve(ready) })
  expect(screen.getByText(recorded)).toBeDefined()
  expect(button('เปิดร้าน')).toBeDefined()
  missing('ปิดกะ')
  expect(h.accepted).toHaveBeenCalledOnce()
})

it.each(['retry', 'retire'])('applies no read deadline to a slow %s POST', async mode => {
  const raw = save(), h = harness(), late = hold<Awaited<ReturnType<Write>>>()
  if (mode === 'retry') h.write.mockReturnValueOnce(late.promise)
  else h.remove.mockReturnValueOnce(late.promise)
  render(h.view())
  await tick()
  confirm(mode === 'retry' ? retry : retire)
  await tick(30000)
  expect(button(inspect).disabled).toBe(true)
  expect(localStorage.getItem(key)).toBe(raw)
  expect(h.lookup).not.toHaveBeenCalled()
  await act(async () => { late.resolve(mode === 'retry' ? { status: 200, body: completed } : retired) })
  await tick()
  expect(h.write).toHaveBeenCalledTimes(Number(mode === 'retry'))
  expect(h.remove).toHaveBeenCalledTimes(Number(mode === 'retire'))
  expect(localStorage.getItem(key)).toBeNull()
  expect(screen.getByText(mode === 'retry' ? 'ปิดกะสำเร็จ' : cancelled)).toBeDefined()
  expect(button(refresh).disabled).toBe(false)
})

const reread = 'อ่านคำขอร้านและกะในเครื่องอีกครั้ง'
const localError = 'ข้อมูลคำขอในเครื่องยังไม่พร้อม กรุณาตรวจสอบก่อนดำเนินการต่อ'

it.each(['inaccessible', 'malformed', 'empty', 'unexpected fields'])('requires an explicit reread of local storage after %s input before enabling any action', async fault => {
  const raw = save(), h = harness()
  if (fault === 'inaccessible') vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => { throw new Error('blocked') })
  if (fault === 'malformed') localStorage.setItem(key, '{')
  if (fault === 'empty') localStorage.setItem(key, '')
  if (fault === 'unexpected fields') localStorage.setItem(key, JSON.stringify({ ...original, extra: 'unexpected' }))
  render(h.view())
  await tick()
  noNewOperations()
  missing(retry); missing(inspect); missing(retire)
  expect(screen.getByText(localError)).toBeDefined()
  expect(h.current).toHaveBeenCalledOnce()
  localStorage.setItem(key, raw)
  click(reread)
  await tick()
  expect(button(inspect).disabled).toBe(false)
  expect(screen.queryByText(localError)).toBeNull()
  noNewOperations()
  expect(h.lookup).not.toHaveBeenCalled()
  expect(h.write).not.toHaveBeenCalled()
  expect(h.remove).not.toHaveBeenCalled()
  expect(localStorage.getItem(key)).toBe(raw)
})

it.each(['lookup', 'retry', 'retire', 'new'])('never starts %s with a stale local slot or overwrites a replacement', async mode => {
  if (mode !== 'new') save()
  const h = harness()
  render(h.view())
  await tick()
  const next = { ...original, cashAmount: 0 }
  if (mode !== 'lookup') click(mode === 'new' ? 'ปิดกะ' : mode === 'retry' ? retry : retire)
  const raw = save(next)
  if (mode === 'lookup') click(inspect)
  else {
    const pin = within(screen.getByRole('dialog')).getByLabelText('ยืนยัน PIN') as HTMLInputElement
    fireEvent.change(pin, { target: { value: '123456' } })
    fireEvent.submit(pin.closest('form')!)
    expect(pin.value).toBe('')
  }
  await tick()
  expect(h.write).not.toHaveBeenCalled()
  expect(h.lookup).not.toHaveBeenCalled()
  expect(h.remove).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(key)).toBe(raw)
  noNewOperations()
  click(reread)
  await tick()
  h.lookup.mockResolvedValueOnce(absent)
  click(inspect)
  await tick()
  expect(h.lookup.mock.calls[0][0]).toEqual(next)
  expect(localStorage.getItem(key)).toBe(raw)
})

it.each(['lookup', 'replay', 'retire', 'first rejection', 'first success'])('protects a replacement saved during %s even with the same ID', async mode => {
  if (!mode.startsWith('first')) save()
  const h = harness(), late = hold<Awaited<ReturnType<Write>>>()
  if (mode === 'lookup') h.lookup.mockReturnValueOnce(late.promise)
  else if (mode === 'retire') h.remove.mockReturnValueOnce(late.promise)
  else h.write.mockReturnValueOnce(late.promise)
  render(h.view())
  await tick()
  if (mode === 'lookup') click(inspect)
  else confirm(mode === 'replay' ? retry : mode === 'retire' ? retire : 'ปิดกะ')
  const sent = JSON.parse(localStorage.getItem(key)!) as StoreLifecycleCommand
  const next = { ...sent, cashAmount: 0 }
  const raw = save(next)
  const reply = mode === 'lookup' ? done : mode === 'retire' ? retired : mode === 'first rejection' ?
    { status: 409, body: null } : { status: 200, body: { ...completed, closing: null } }
  await act(async () => { late.resolve(reply) })
  await tick()
  expect(localStorage.getItem(key)).toBe(raw)
  expect(screen.getByText(localError)).toBeDefined()
  expect(screen.queryByRole('dialog')).toBeNull()
  if (mode === 'lookup') expect(screen.getByText(recorded)).toBeDefined()
  if (mode === 'retire') expect(screen.getByText(cancelled)).toBeDefined()
  noNewOperations()
  click(reread)
  await tick()
  expect(localStorage.getItem(key)).toBe(raw)
  expect(button(inspect).disabled).toBe(false)
  noNewOperations()
  expect(h.write).toHaveBeenCalledTimes(Number(mode.startsWith('first') || mode === 'replay'))
  expect(h.remove).toHaveBeenCalledTimes(Number(mode === 'retire'))
})

it.each(['Completed', 'Retired'])('preserves a known %s result through failed local cleanup without another mutation', async outcome => {
  const raw = save(), h = harness()
  h.lookup.mockResolvedValueOnce(outcome === 'Completed' ? done : retired)
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => { throw new Error('blocked') })
  render(h.view())
  await tick()
  click(inspect)
  await tick()
  const receipt = outcome === 'Completed' ? recorded : cancelled
  expect(screen.getByText(receipt)).toBeDefined()
  expect(screen.getByText(localError)).toBeDefined()
  expect(localStorage.getItem(key)).toBe(raw)
  noNewOperations()
  missing(inspect); missing(retry); missing(retire)
  click(reread)
  await tick()
  expect(screen.getByText(receipt)).toBeDefined()
  expect(screen.queryByText(localError)).toBeNull()
  expect(localStorage.getItem(key)).toBeNull()
  expect(h.accepted).toHaveBeenCalledTimes(Number(outcome === 'Completed'))
  expect(h.lookup).toHaveBeenCalledOnce()
  expect(h.write).not.toHaveBeenCalled()
  expect(h.remove).not.toHaveBeenCalled()
  expect(button('ปิดกะ')).toBeDefined()
})

it('keeps state unavailable until a successful reread also refreshes the Branch observation', async () => {
  const h = harness(), late = hold<Awaited<ReturnType<Read>>>()
  h.current.mockResolvedValueOnce(ready).mockReturnValueOnce(late.promise).mockResolvedValueOnce(closed)
  localStorage.setItem(key, '{')
  render(h.view())
  await tick()
  click(reread)
  await tick()
  expect(screen.getByText(localError)).toBeDefined()
  expect(h.current).toHaveBeenCalledOnce()
  localStorage.removeItem(key)
  click(reread)
  await tick(10000)
  noNewOperations()
  expect(screen.getByText(unavailable)).toBeDefined()
  click(refresh)
  await tick()
  expect(button('เปิดร้าน')).toBeDefined()
  expect(h.write).not.toHaveBeenCalled()
})

it.each(['throw', 'reject', 'malformed', 'changed amount'])('does not retire a request on a %s status response', async fault => {
  const raw = save(), h = harness()
  h.lookup.mockImplementationOnce(() => {
    if (fault === 'throw') throw new Error('unreachable')
    if (fault === 'reject') return Promise.reject(new Error('offline'))
    return Promise.resolve({ status: 200, body: fault === 'malformed' ? { status: 'Unexpected' } :
      { status: 'Completed', result: { ...completed, closing: { ...completed.closing, actualCashAmount: 0 } } } })
  })
  render(h.view())
  await tick()
  click(inspect)
  await tick()
  expect(screen.getByText(failedLookup)).toBeDefined()
  expect(button(inspect).disabled).toBe(false)
  expect(h.accepted).not.toHaveBeenCalled()
  expect(localStorage.getItem(key)).toBe(raw)
  expect(h.current).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
  click(inspect)
  await tick()
  expect(screen.getByText(recorded)).toBeDefined()
  expect(localStorage.getItem(key)).toBeNull()
  expect(h.write).not.toHaveBeenCalled()
  expect(h.remove).not.toHaveBeenCalled()
})

it.each(['manual', 'follow-up'])('disposes a %s read on lock without reviving its error or loading state', async mode => {
  if (mode === 'follow-up') save()
  const h = harness(), late = hold<Awaited<ReturnType<Read>>>()
  h.current.mockResolvedValueOnce(ready).mockReturnValueOnce(late.promise)
  const view = render(h.view())
  await tick()
  click(mode === 'manual' ? refresh : inspect)
  await tick()
  expect(screen.getByText(loading)).toBeDefined()
  view.unmount()
  expect(h.current.mock.calls[1][0]?.aborted).toBe(true)
  await tick() // Allow boundedRead to run its finally block after the synchronous abort.
  expect(vi.getTimerCount()).toBe(0)
  const next = harness()
  render(next.view())
  await tick()
  await act(async () => { late.reject(new Error('old result')) })
  expect(button('ปิดกะ').disabled).toBe(false)
  expect(screen.queryByText(unavailable)).toBeNull()
  expect(screen.queryByText(recorded)).toBeNull()
  expect(h.accepted).toHaveBeenCalledTimes(Number(mode === 'follow-up'))
  expect(next.accepted).not.toHaveBeenCalled()
  expect(localStorage.getItem(key)).toBeNull()
})

it('preserves pending input across a stalled first read and an independent timed-out status check', async () => {
  const raw = save(), h = harness()
  h.current.mockReturnValueOnce(new Promise(() => {}))
  h.lookup.mockReturnValueOnce(new Promise(() => {}))
  render(h.view())
  await tick(3000)
  click(inspect)
  await tick(7000)
  expect(screen.getByText(unavailable)).toBeDefined()
  expect(h.lookup.mock.calls[0][1]?.aborted).toBe(false)
  expect(button(inspect).disabled).toBe(true)
  await tick(3000)
  expect(screen.getByText(failedLookup)).toBeDefined()
  expect(button(inspect).disabled).toBe(false)
  expect(localStorage.getItem(key)).toBe(raw)
  expect(h.accepted).not.toHaveBeenCalled()
  expect(h.write).not.toHaveBeenCalled()
  expect(h.remove).not.toHaveBeenCalled()
})

it('never reuses a prior confirmed request for cleanup after its cash amount is changed during the warning', async () => {
  save()
  const h = harness()
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => { throw new Error('blocked') })
  render(h.view())
  await tick()
  click(inspect)
  await tick()
  const raw = save({ ...original, cashAmount: 0 })
  click(reread)
  await tick()
  expect(localStorage.getItem(key)).toBe(raw)
  expect(screen.queryByText(recorded)).toBeNull()
  expect(button(inspect).disabled).toBe(false)
  expect(h.accepted).toHaveBeenCalledOnce()
  noNewOperations()
})

it.each([
  { ...original, cashAmount: 1.234 },
  { ...original, cashAmount: -1 },
  { ...original, requestId: '-'.repeat(36) },
  { ...original, operation: 'OpenStore' as const, cashAmount: null },
  { ...original, operation: 'CloseStore' as const, cashAmount: null },
])('blocks malformed saved input without deleting it (%o)', async saved => {
  const raw = save(saved), h = harness()
  render(h.view())
  await tick()
  expect(screen.getByText(localError)).toBeDefined()
  missing(retire); missing(inspect); missing(retry); noNewOperations()
  expect(localStorage.getItem(key)).toBe(raw)
  expect(h.lookup).not.toHaveBeenCalled()
})

it('never posts when saving fails and allows a fresh read with a new empty PIN prompt', async () => {
  const h = harness()
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota') })
  render(h.view())
  await tick()
  confirm('ปิดกะ')
  expect(screen.getByText(localError)).toBeDefined()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(h.write).not.toHaveBeenCalled()
  click(reread)
  await tick()
  click('ปิดกะ')
  expect((screen.getByLabelText('ยืนยัน PIN') as HTMLInputElement).value).toBe('')
  expect(localStorage.getItem(key)).toBeNull()
})

it('shows the pending GET in progress without leaking an old outcome on a fresh request', async () => {
  save()
  const h = harness(), late = hold<Awaited<ReturnType<Inspect>>>()
  h.lookup.mockResolvedValueOnce(absent).mockReturnValueOnce(late.promise)
  const view = render(h.view())
  await tick()
  click(inspect)
  await tick()
  expect(screen.getByText(/ยังไม่พบผลคำขอ/)).toBeDefined()
  click(inspect)
  view.rerender(h.view(key, { ...h.port }))
  expect(screen.getByText('กำลังตรวจสอบผลคำขอร้านและกะ')).toBeDefined()
  expect(screen.queryByText(/ยังไม่พบผลคำขอ/)).toBeNull()
  expect(h.lookup.mock.calls[1][1]?.aborted).toBe(false)
  await act(async () => { late.resolve(done) })
  await tick()
  expect(screen.getByText(recorded)).toBeDefined()
  expect(screen.queryByText('กำลังตรวจสอบผลคำขอร้านและกะ')).toBeNull()
  expect(h.accepted).toHaveBeenCalledOnce()
})
