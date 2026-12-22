import { act, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createOrderingPreview } from '../ordering/orderingPreview.ts'
import type { QueryResult } from '../api/orderingClient.ts'
import type { PrintAttentionPage } from '../api/printAttentionContracts.ts'
import type { CloudOutboxPage } from '../api/cloudOutboxContracts.ts'
import { createPrintAttention, type PrintAttentionPort } from './printAttention.ts'
import { createCloudOutboxStatus, type CloudOutboxPort } from './cloudOutboxStatus.ts'
import { PrintAttentionPanel } from './PrintAttentionPanel.tsx'
import { CloudOutboxPanel } from './CloudOutboxPanel.tsx'

type Kind = 'print' | 'outbox'
type Page = PrintAttentionPage | CloudOutboxPage
type Read = (cursor?: string, signal?: AbortSignal) => Promise<QueryResult<Page>>
const ok = (value: Page) => ({ kind: 'ok' as const, value })
function controller(kind: Kind, read?: Read) {
  return kind === 'print' ? createPrintAttention({ printAttention: read as PrintAttentionPort['printAttention'] })
    : createCloudOutboxStatus({ cloudOutboxStatus: read as CloudOutboxPort['cloudOutboxStatus'] })
}
async function source(kind: Kind, cursor?: string) {
  const f = createOrderingPreview(), r = await (kind === 'print' ? f.client.printAttention(cursor) : f.client.cloudOutboxStatus(cursor))
  if (r.kind !== 'ok') throw Error('Fixture unavailable')
  return structuredClone(r.value)
}
function pending<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }

for (const kind of ['print', 'outbox'] as const) {
  it(kind + ' freezes every published state and prevents snapshot substitution from changing the next read', async () => {
    const raw = await source(kind), read = vi.fn<Read>().mockResolvedValue(ok(raw)), c = controller(kind, read)
    expect(Object.isFrozen(c.getSnapshot())).toBe(true)
    const refresh = c.refresh()
    expect(Object.isFrozen(c.getSnapshot())).toBe(true)
    await refresh
    const s = c.getSnapshot(), page = s.page
    expect(Object.isFrozen(s)).toBe(true)
    expect(Reflect.set(s, 'page', { nextCursor: 'SUBSTITUTED', nextAfterSequence: '1' })).toBe(false)
    expect(c.getSnapshot().page).toBe(page)
    await c.next()
    expect(read.mock.calls[1][0]).toBe('nextCursor' in raw ? raw.nextCursor : raw.nextAfterSequence)
    expect(Object.isFrozen(c.getSnapshot())).toBe(true)
  })
  it(kind + ' detaches and freezes all public evidence without retaining private extras', async () => {
    const raw = await source(kind), original = structuredClone(raw)
    Object.assign(raw, { private: 'PRIVATE' }); Object.assign(raw.items[0], { token: 'SECRET' })
    if ('summary' in raw) Object.assign(raw.summary, { private: 'PRIVATE' })
    const c = controller(kind, async () => ok(raw)); await c.refresh(); const p = c.getSnapshot().page!
    expect(p).not.toBe(raw); expect(JSON.stringify(p)).not.toMatch(/PRIVATE|SECRET/)
    expect(Object.isFrozen(p) && Object.isFrozen(p.items) && p.items.every(Object.isFrozen)).toBe(true)
    if ('summary' in p) expect(Object.isFrozen(p.summary)).toBe(true)
    Object.assign(raw, { observedAt: 'INVALID' }); Object.assign(raw.items[0], { createdAt: 'INVALID' })
    if ('summary' in raw) Object.assign(raw.summary, { pendingCount: 999 })
    expect(p).toEqual(original)
  })
  it.each(['time', 'count', 'row', 'cursor'] as const)(kind + ' rejects malformed %s before publishing evidence', async mode => {
    const raw = await source(kind)
    if (mode === 'time') Object.assign(raw, { observedAt: 'INVALID' })
    if (mode === 'count') { if ('summary' in raw) Object.assign(raw.summary, { pendingCount: -1 }); else Object.assign(raw, { totalCount: -1 }) }
    if (mode === 'row') Object.assign(raw.items[0], { createdAt: 'INVALID' })
    if (mode === 'cursor') Object.assign(raw, 'summary' in raw ? { nextAfterSequence: 'INVALID' } : { nextCursor: 'INVALID CURSOR' })
    const c = controller(kind, async () => ok(raw)); await c.refresh(); await c.next()
    expect(c.getSnapshot().phase).toBe('unavailable'); expect(c.getSnapshot().page).toBeNull(); expect(Object.isFrozen(c.getSnapshot())).toBe(true)
  })
  it(kind + ' ignores cancelled responses before touching malformed old getters', async () => {
    const raw = await source(kind), late = pending<QueryResult<Page>>(), read = vi.fn<Read>().mockReturnValueOnce(late.promise).mockResolvedValue(ok(raw)), c = controller(kind, read), old = c.refresh()
    await c.refresh(); const stale = await source(kind), getter = vi.fn(() => { throw Error('PRIVATE') })
    Object.defineProperty(stale, 'observedAt', { get: getter }); late.resolve(ok(stale)); await old
    expect(getter).not.toHaveBeenCalled(); expect(read.mock.calls[0][1]?.aborted).toBe(true); expect(c.getSnapshot().phase).toBe('ready')
  })
  it(kind + ' clears failure and restarts explicit recovery at page one', async () => {
    const raw = await source(kind), read = vi.fn<Read>().mockResolvedValueOnce(ok(raw)).mockResolvedValueOnce({ kind: 'unavailable', reason: 'network' }).mockResolvedValueOnce(ok(raw)), c = controller(kind, read)
    await c.refresh(); await c.next(); expect(c.getSnapshot().page).toBeNull(); expect(Object.isFrozen(c.getSnapshot())).toBe(true)
    await c.refresh(); expect(read.mock.calls[2][0]).toBeUndefined(); expect(c.getSnapshot().pageNumber).toBe(1); expect(c.getSnapshot().phase).toBe('ready')
  })
  it(kind + ' keeps unsupported state frozen without inventing a zero-count page', async () => {
    const c = controller(kind); await c.refresh(); await c.next(); expect(c.getSnapshot().phase).toBe('unsupported'); expect(c.getSnapshot().page).toBeNull(); expect(Object.isFrozen(c.getSnapshot())).toBe(true)
  })
  it(kind + ' panel hides malformed custom-port errors without rendering raw diagnostics', async () => {
    const raw = await source(kind), read: Read = async () => ok({ ...raw, observedAt: 'PRIVATE-INVALID' })
    const view = render(kind === 'print' ? <PrintAttentionPanel port={{ printAttention: read as PrintAttentionPort['printAttention'] }} /> : <CloudOutboxPanel port={{ cloudOutboxStatus: read as CloudOutboxPort['cloudOutboxStatus'] }} />)
    await act(async () => {}); await screen.findByRole('alert'); expect(view.container.textContent).not.toMatch(/PRIVATE-INVALID|Invalid time value/)
  })
}

it('print rejects a previously issued opaque cursor after multiple pages and explicit refresh clears that history', async () => {
  const raw = await source('print') as PrintAttentionPage
  const read = vi.fn<Read>().mockResolvedValueOnce(ok({ ...raw, nextCursor: 'CURSOR-A' })).mockResolvedValueOnce(ok({ ...raw, nextCursor: 'CURSOR-B' }))
    .mockResolvedValueOnce(ok({ ...raw, nextCursor: 'CURSOR-A' })).mockResolvedValueOnce(ok({ ...raw, nextCursor: 'CURSOR-A' })).mockResolvedValueOnce(ok({ ...raw, nextCursor: null }))
  const c = createPrintAttention({ printAttention: read as PrintAttentionPort['printAttention'] })
  await c.refresh(); await c.next(); expect(c.getSnapshot().phase).toBe('ready'); await c.next()
  expect(c.getSnapshot().phase).toBe('unavailable'); expect(c.getSnapshot().page).toBeNull(); await c.next(); expect(read).toHaveBeenCalledTimes(3)
  await c.refresh(); await c.next(); expect(c.getSnapshot().phase).toBe('ready'); expect(c.getSnapshot().pageNumber).toBe(2)
})

it('outbox retains live later observations and exact advancing sequence digits', async () => {
  const raw = await source('outbox') as CloudOutboxPage, next = await source('outbox', raw.nextAfterSequence!) as CloudOutboxPage
  const read = vi.fn<Read>().mockResolvedValueOnce(ok(raw)).mockResolvedValueOnce(ok({ ...next, observedAt: '2026-11-03T00:00:00Z' })), c = createCloudOutboxStatus({ cloudOutboxStatus: read as CloudOutboxPort['cloudOutboxStatus'] })
  await c.refresh(); await c.next(); expect(c.getSnapshot().phase).toBe('ready'); expect(c.getSnapshot().page?.observedAt).toBe('2026-11-03T00:00:00Z'); expect(read.mock.calls[1][0]).toBe('9007199254740993')
})
