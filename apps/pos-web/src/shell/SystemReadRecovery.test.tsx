import { act, fireEvent, render, screen, cleanup } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createOrderingPreview } from '../ordering/orderingPreview.ts'
import { createPrintAttention } from './printAttention.ts'
import { createCloudOutboxStatus } from './cloudOutboxStatus.ts'
import { createCloudReplayStatus } from './cloudReplayStatus.ts'
import { createPrinterInventory } from './printerInventory.ts'
import { BranchReadinessPanel } from './BranchReadinessPanel.tsx'
import { HomeCloudStatus } from './HomeCloudStatus.tsx'
import type { OrderingReadClient } from '../ordering/readController.ts'
import { systemRead, SYSTEM_READ_TIMEOUT_MS } from './systemReadDeadline.ts'

const kinds = ['printAttention', 'cloudOutboxStatus', 'cloudReplayStatus', 'printerInventory'] as const
type Kind = typeof kinds[number]
function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((r, j) => { resolve = r; reject = j }); return { promise, resolve, reject } }
const make = { printAttention: createPrintAttention, cloudOutboxStatus: createCloudOutboxStatus, cloudReplayStatus: createCloudReplayStatus, printerInventory: createPrinterInventory }
async function fixture(kind: Kind, next = false) {
  const client = createOrderingPreview().client, first = await client[kind]()
  if (first.kind !== 'ok') throw Error('Fixture unavailable')
  const p = first.value, cursor = 'nextCursor' in p ? p.nextCursor : 'nextAfterSequence' in p ? p.nextAfterSequence : p.nextAfterPrinterId
  return { first, next: next ? await client[kind](cursor!) : first, cursor }
}
function create(kind: Kind, read: ReturnType<typeof vi.fn>) { return make[kind]({ [kind]: read } as never) }
afterEach(() => { cleanup(); vi.useRealTimers() })

it('deadline skips an already cancelled source and preserves the existing10s bound', async () => {
  vi.useFakeTimers(); const controller = new AbortController(), read = vi.fn(); controller.abort()
  expect(SYSTEM_READ_TIMEOUT_MS).toBe(10000); await expect(systemRead(controller, read)).rejects.toMatchObject({ name: 'AbortError' })
  expect(read).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0)
})
it('deadline cleans up a synchronous source exception', async () => {
  vi.useFakeTimers(); const controller = new AbortController()
  await expect(systemRead(controller, () => { throw Error('PRIVATE') })).rejects.toThrow('PRIVATE'); expect(vi.getTimerCount()).toBe(0)
})
it('deadline handles synchronous abort and exception without an orphan cancellation rejection', async () => {
  vi.useFakeTimers(); const controller = new AbortController()
  await expect(systemRead(controller, () => { controller.abort(); throw Error('PRIVATE') })).rejects.toThrow()
  await Promise.resolve(); expect(vi.getTimerCount()).toBe(0)
})

for (const kind of kinds) {
  it(kind + ' ends an uncooperative read at10s and allows explicit recovery without automatic retry', async () => {
    const f = await fixture(kind), late = deferred<typeof f.first>(), read = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue(f.first)
    vi.useFakeTimers(); const c = create(kind, read), pending = c.refresh()
    await vi.advanceTimersByTimeAsync(9999); expect(c.getSnapshot().phase).toBe('loading')
    await vi.advanceTimersByTimeAsync(1); await pending
    expect(c.getSnapshot().phase).toBe('unavailable'); expect(c.getSnapshot().page).toBeNull(); expect(read.mock.calls[0][1].aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(30000); expect(read).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0)
    await c.refresh(); expect(c.getSnapshot().phase).toBe('ready'); expect(c.getSnapshot().pageNumber).toBe(1); expect(read.mock.calls[1][0]).toBeUndefined()
    const stale = structuredClone(f.first), getter = vi.fn(() => { throw Error('PRIVATE') }); Object.defineProperty(stale, 'value', { get: getter }); late.resolve(stale); await Promise.resolve()
    expect(getter).not.toHaveBeenCalled(); expect(c.getSnapshot().phase).toBe('ready')
  })
  it(kind + ' times out a later page and manual recovery resets the cursor', async () => {
    const f = await fixture(kind), read = vi.fn().mockResolvedValueOnce(f.first).mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(f.first)
    vi.useFakeTimers(); const c = create(kind, read); await c.refresh(); const pending = c.next(); await vi.advanceTimersByTimeAsync(10000); await pending
    expect(read.mock.calls[1][0]).toBe(f.cursor); expect(c.getSnapshot().page).toBeNull(); expect(c.getSnapshot().phase).toBe('unavailable')
    await c.next(); expect(read).toHaveBeenCalledTimes(2); await c.refresh(); expect(read.mock.calls[2][0]).toBeUndefined(); expect(c.getSnapshot().pageNumber).toBe(1)
  })
  it(kind + ' settles cancellation even when transport ignores abort and leaves no deadline', async () => {
    vi.useFakeTimers(); const read = vi.fn().mockReturnValue(new Promise(() => {})), c = create(kind, read), pending = c.refresh(); c.cancel(); await pending
    expect(vi.getTimerCount()).toBe(0); await vi.advanceTimersByTimeAsync(30000); expect(c.getSnapshot().phase).toBe('loading'); expect(read).toHaveBeenCalledOnce()
  })
  it(kind + ' removes a successful read deadline and ignores a late rejection after cancellation', async () => {
    const f = await fixture(kind), late = deferred<typeof f.first>(), read = vi.fn().mockResolvedValueOnce(f.first).mockReturnValueOnce(late.promise)
    vi.useFakeTimers(); const c = create(kind, read); await c.refresh(); expect(vi.getTimerCount()).toBe(0); await vi.advanceTimersByTimeAsync(10000); expect(c.getSnapshot().phase).toBe('ready')
    const pending = c.refresh(); c.cancel(); await pending; late.reject(Error('PRIVATE')); await Promise.resolve(); expect(vi.getTimerCount()).toBe(0)
  })
}

type Readiness = NonNullable<OrderingReadClient['branchReadiness']>
const ready = { kind: 'ok' as const, value: { checkedAt: '2026-11-01T09:30:00Z', orderingDatabaseReady: true } }
it('Branch readiness times out without claiming the service is offline and recovers only on explicit read', async () => {
  vi.useFakeTimers(); const late = deferred<Awaited<ReturnType<Readiness>>>(), read = vi.fn<Readiness>().mockReturnValueOnce(late.promise).mockResolvedValue(ready)
  render(<BranchReadinessPanel read={read} />); await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
  expect(screen.getByText('อ่านสถานะไม่ได้')).toBeTruthy(); expect(screen.queryByText('ตอบกลับการตรวจสอบ')).toBeNull(); expect(read.mock.calls[0][0]?.aborted).toBe(true)
  await act(async () => { await vi.advanceTimersByTimeAsync(30000) }); expect(read).toHaveBeenCalledOnce()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ตรวจสอบ Branch ใหม่' })) }); expect(screen.getByText('พร้อมอ่านโครงสร้างข้อมูล')).toBeTruthy()
  const getter = vi.fn(() => { throw Error('PRIVATE') }), stale = {} as typeof ready; Object.defineProperty(stale, 'kind', { get: getter }); await act(async () => { late.resolve(stale) })
  expect(getter).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0)
})
it('Branch readiness removes the old deadline on source replacement and unmount without parsing stale evidence', async () => {
  vi.useFakeTimers(); const late = deferred<Awaited<ReturnType<Readiness>>>(), read = vi.fn<Readiness>().mockReturnValue(late.promise)
  const view = render(<BranchReadinessPanel read={read} />); view.rerender(<BranchReadinessPanel read={async () => ready} />); await act(async () => {})
  expect(screen.getByText('พร้อมอ่านโครงสร้างข้อมูล')).toBeTruthy(); expect(read.mock.calls[0][0]?.aborted).toBe(true)
  view.unmount(); const getter = vi.fn(() => { throw Error('PRIVATE') }), stale = {} as typeof ready; Object.defineProperty(stale, 'kind', { get: getter }); await act(async () => { late.resolve(stale) })
  expect(getter).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0)
})

it('Home Outbox exposes an independent explicit read after timeout without refreshing other summaries or permissions', async () => {
  const f = await fixture('cloudOutboxStatus'), read = vi.fn().mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(f.first), refreshPermissions = vi.fn(), openDetails = vi.fn()
  vi.useFakeTimers(); render(<HomeCloudStatus port={{ cloudOutboxStatus: read }} freshness={{ synced: { phase: 'unsupported' }, sent: { phase: 'unsupported' } }} refreshPermissions={refreshPermissions} openDetails={openDetails} />)
  const button = screen.getByRole('button', { name: 'อ่าน Outbox บนหน้าหลักใหม่' }) as HTMLButtonElement
  expect(button.disabled).toBe(true); await act(async () => { await vi.advanceTimersByTimeAsync(10000) }); expect(screen.getByText('อ่านจำนวนรายการไม่ได้')).toBeTruthy(); expect(button.disabled).toBe(false)
  await act(async () => { fireEvent.click(button) }); expect(screen.queryByText('อ่านจำนวนรายการไม่ได้')).toBeNull(); expect(read).toHaveBeenCalledTimes(2)
  expect(refreshPermissions).not.toHaveBeenCalled(); expect(openDetails).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0)
})
