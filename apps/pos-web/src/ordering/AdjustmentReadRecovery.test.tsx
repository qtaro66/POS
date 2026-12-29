import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { DiscountRejected } from '../api/discountContracts.ts'
import { PriceOverrideRejected } from '../api/priceOverrideContracts.ts'
import { DiscountWorkspace } from './DiscountWorkspace.tsx'
import { createDiscountJournal } from './discountJournal.ts'
import { PriceOverrideWorkspace } from './PriceOverrideWorkspace.tsx'
import { createPriceOverrideJournal } from './priceOverrideJournal.ts'
import { previewDetail } from './preview.ts'

const identity = { serviceOrigin: 'https://local.example.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.auth', employeeSessionToken: 'v1.session' }
const detail = previewDetail()
const common = { schemaVersion: 1, commandRequestId: '11111111-2222-4333-8444-555555555555', tableSessionId: detail.session.tableSessionId, expectedVersion: 1 } as const
const line = detail.batches[0].lines[0].orderLineId
const discount = { ...common, orderLineId: null, discountKind: 'FixedAmount', requestedValue: 20 } as const
const price = { ...common, orderLineId: line, newUnitPrice: 20, reason: null }
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const button = (name: string) => screen.getByRole('button', { name })
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

function hold<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

for (const kind of ['discount', 'price']) {
  const isPrice = kind === 'price'
  const Panel = isPrice ? PriceOverrideWorkspace : DiscountWorkspace
  const check = isPrice ? 'ตรวจผลเปลี่ยนราคาที่ค้าง' : 'ตรวจผลส่วนลดที่ค้าง'
  const confirm = isPrice ? '🔑 ยืนยันเปลี่ยนราคา' : '🔑 ยืนยันส่วนลด'
  const resubmit = isPrice ? '🔑 ตรวจยืนยันราคาเดิมกับสาขา' : '🔑 ตรวจยืนยันคำสั่งเดิมกับสาขา'
  const reload = isPrice ? 'อ่านคำสั่งราคาอีกครั้ง' : 'อ่านคำสั่งส่วนลดอีกครั้ง'
  const input = isPrice ? 'ราคาใหม่ต่อหน่วย' : 'ค่าส่วนลด'
  const pin = isPrice ? 'PIN ผู้อนุมัติเปลี่ยนราคา' : 'PIN ผู้อนุมัติส่วนลด'
  const send = isPrice ? 'ยืนยัน PIN และส่งราคา' : 'ยืนยัน PIN และส่งส่วนลด'
  const original = isPrice ? price : discount
  function fixture() {
    const factory = new IDBFactory(), fetch = vi.fn(), refresh = vi.fn()
    const client = createOrderingClient(identity, { fetch })
    const journal = isPrice ? createPriceOverrideJournal(identity, factory) : createDiscountJournal(identity, factory)
    const save = () => isPrice ? createPriceOverrideJournal(identity, factory).add(price) : createDiscountJournal(identity, factory).add(discount)
    const panel = (owner = client) => <Panel port={{ client: owner, factory }} detail={detail} refresh={refresh} />
    return { client, panel, factory, journal, save, fetch, refresh }
  }
  async function enterPin() {
    await waitFor(() => expect(screen.getByLabelText(input).closest('fieldset')?.disabled).toBe(false))
    if (isPrice) change('รายการที่ต้องการเปลี่ยนราคา', line)
    change(input, '20')
    fireEvent.click(button(confirm))
    change(pin, '123456')
  }

  it(kind + ' journal timeout keeps the action disabled and rereads the saved command without a POST', async () => {
    const h = fixture()
    await h.save()
    const open = vi.spyOn(h.factory, 'open').mockImplementationOnce(() => ({} as IDBOpenDBRequest))
    fakeClock()
    render(h.panel())
    await tick(10000)
    expect(button(confirm).hasAttribute('disabled')).toBe(true)
    expect(button(reload)).toBeDefined()
    await tick(20000)
    expect(open).toHaveBeenCalledOnce()
    vi.useRealTimers()
    fireEvent.click(button(reload))
    await screen.findByRole('button', { name: check })
    expect(open).toHaveBeenCalledTimes(2)
    expect(screen.queryByLabelText(pin)).toBeNull()
    expect(h.fetch).not.toHaveBeenCalled()
    expect(await h.journal.load()).toEqual(original)
  })

  it(kind + ' lookup ignores a late absence and permits PIN entry only after a fresh explicit GET', async () => {
    const h = fixture()
    await h.save()
    const late = hold<{ kind: 'notFound' }>()
    const lookup = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValueOnce({ kind: 'notFound' })
    h.client[isPrice ? 'readPriceOverride' : 'readDiscount'] = lookup
    render(h.panel())
    const read = await screen.findByRole('button', { name: check })
    fakeClock()
    fireEvent.click(read)
    await tick(9999)
    expect(read.hasAttribute('disabled')).toBe(true)
    await tick(1)
    expect(lookup.mock.calls[0][1].aborted).toBe(true)
    expect(read.hasAttribute('disabled')).toBe(false)
    late.resolve({ kind: 'notFound' })
    await tick(20000)
    expect(lookup).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: resubmit })).toBeNull()
    expect(screen.queryByLabelText(pin)).toBeNull()
    vi.useRealTimers()
    fireEvent.click(read)
    // The confirmed absence must be followed by a matching IndexedDB read.
    const retry = await screen.findByRole('button', { name: resubmit })
    expect(lookup.mock.calls.map(call => call[0])).toEqual([original, original])
    fireEvent.click(retry)
    expect((screen.getByLabelText(pin) as HTMLInputElement).value).toBe('')
    expect(await h.journal.load()).toEqual(original)
    expect(h.fetch).not.toHaveBeenCalled()
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it(kind + ' rejects stale lookups after a new login for the same employee and a return to the first client', async () => {
    const h = fixture()
    await h.save()
    const late = hold<{ kind: 'notFound' }>(), lookup = vi.fn()
    lookup.mockReturnValueOnce(late.promise)
    h.client[isPrice ? 'readPriceOverride' : 'readDiscount'] = lookup
    const view = render(h.panel())
    fireEvent.click(await screen.findByRole('button', { name: check }))
    const replacement = createOrderingClient({ ...identity, employeeSessionToken: 'v1.renewed' }, { fetch: h.fetch })
    view.rerender(h.panel(replacement))
    expect(lookup.mock.calls[0][1].aborted).toBe(true)
    view.rerender(h.panel())
    await screen.findByRole('button', { name: check })
    await act(async () => { late.resolve({ kind: 'notFound' }) })
    expect(screen.queryByRole('button', { name: resubmit })).toBeNull()
    expect(await h.journal.load()).toEqual(original)
    expect(h.fetch).not.toHaveBeenCalled()
  })

  it(kind + ' clears a PIN prompt immediately on transport replacement within the same scope', async () => {
    const h = fixture(), view = render(h.panel())
    await enterPin()
    view.rerender(h.panel({ ...h.client }))
    expect(screen.queryByLabelText(pin)).toBeNull()
    expect(h.fetch).not.toHaveBeenCalled()
    expect(await h.journal.load()).toBeNull()
  })

  it(kind + ' keeps a concurrent saved request when reservation fails and the follow-up read stalls', async () => {
    const h = fixture()
    render(h.panel())
    await enterPin()
    await h.save()
    const real = h.factory.open.bind(h.factory), blocked = hold<void>()
    vi.spyOn(h.factory, 'open').mockImplementationOnce(real).mockImplementationOnce(() => {
      blocked.resolve()
      return {} as IDBOpenDBRequest
    })
    fakeClock()
    await act(async () => { fireEvent.click(button(send)); await blocked.promise })
    await tick(10000)
    expect(screen.queryByLabelText(pin)).toBeNull()
    expect(button(confirm).hasAttribute('disabled')).toBe(true)
    expect(button(reload)).toBeDefined()
    vi.useRealTimers()
    fireEvent.click(button(reload))
    await screen.findByRole('button', { name: check })
    expect(await h.journal.load()).toEqual(original)
    expect(h.fetch).not.toHaveBeenCalled()
  })

  it(kind + ' keeps a slow authorized POST independent of all completed read timers', async () => {
    const h = fixture(), started = hold<void>(), response = hold<void>()
    const post = vi.fn(async (_intent: unknown, _pin: string, _signal?: AbortSignal) => {
      started.resolve()
      await response.promise
      throw new Error('Unknown result')
    })
    h.client[isPrice ? 'overrideItemPrice' : 'applyDiscount'] = post
    render(h.panel())
    await enterPin()
    fakeClock()
    await act(async () => { fireEvent.click(button(send)); await started.promise })
    const stored = await h.journal.load()
    expect(stored).not.toBeNull()
    await tick(20000)
    expect(post.mock.calls[0][2]?.aborted).toBe(false)
    expect(screen.queryByLabelText(pin)).toBeNull()
    expect(button(check).hasAttribute('disabled')).toBe(true)
    await act(async () => { response.resolve() })
    expect(button(check).hasAttribute('disabled')).toBe(false)
    expect(await h.journal.load()).toEqual(stored)
    expect(post).toHaveBeenCalledOnce()
    expect(h.fetch).not.toHaveBeenCalled()
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it(kind + ' ignores an obsolete definitive rejection and never clears the replacement journal', async () => {
    const h = fixture(), sent = hold<void>(), response = hold<void>()
    h.client[isPrice ? 'overrideItemPrice' : 'applyDiscount'] = vi.fn(async () => {
      sent.resolve()
      await response.promise
      throw isPrice ? new PriceOverrideRejected('TableVersionConflict', true) : new DiscountRejected('TableVersionConflict', true)
    })
    const view = render(h.panel())
    await enterPin()
    await act(async () => { fireEvent.click(button(send)); await sent.promise })
    const stored = await h.journal.load()
    expect(stored).not.toBeNull()
    view.rerender(h.panel({ ...h.client }))
    await act(async () => { response.resolve() })
    await screen.findByRole('button', { name: check })
    expect(await h.journal.load()).toEqual(stored)
    expect(h.refresh).not.toHaveBeenCalled()
  })
}
