import { act, fireEvent, render, screen } from '@testing-library/react'
import { IDBDatabase } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import { BasketPanel } from './BasketPanel.tsx'
import { basketPanelStrings as labels, editorIssueLabels } from './basketPanelStrings.ts'
import { createBasketPreview } from './basketPreview.ts'
import { createBasketSubmission } from './basketSubmission.ts'
import { createCommandJournal } from './commandJournal.ts'
import { basketsStore, commandsStore } from './orderingDatabase.ts'

type Fixture = Awaited<ReturnType<typeof createBasketPreview>>
const clock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

function pause() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { release, promise }
}

// The adapter can ignore abort. Deliver a real response even after its read has expired.
function stall(h: Fixture, kind: 'sessionDetail' | 'sessionMenu') {
  const started = pause(), late = pause()
  let signal: AbortSignal | undefined
  function wrap<T>(read: (id: string) => Promise<T>) {
    return async (id: string, request?: AbortSignal) => {
      signal = request
      started.release()
      await late.promise
      return read(id)
    }
  }
  const read = kind === 'sessionDetail'
    ? vi.spyOn(h.client, 'sessionDetail').mockImplementationOnce(wrap(h.client.sessionDetail))
    : vi.spyOn(h.client, 'sessionMenu').mockImplementationOnce(wrap(h.client.sessionMenu))
  return { started: started.promise, release: late.release, aborted: () => signal?.aborted, read }
}

// Hold delivery after the read transaction completed. Writes and subsequent reads run normally.
function holdLocalRead(store: string, skip = 0) {
  const started = pause(), late = pause()
  const original = IDBDatabase.prototype.transaction
  let captured = false
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    const tx = original.apply(this, args)
    if (!captured && args[1] === 'readonly' && (store === commandsStore ? tx.objectStoreNames.contains(commandsStore) : String(args[0]) === store) && skip-- === 0) {
      captured = true
      tx.addEventListener('complete', event => {
        event.stopImmediatePropagation()
        started.release()
        void late.promise.then(() => tx.oncomplete?.call(tx, event))
      })
    }
    return tx
  })
  return { started: started.promise, release: late.release }
}

it('does not display an unreadable basket as empty and reopens storage on explicit refresh', async () => {
  const h = await createBasketPreview()
  const opened = vi.spyOn(h.factory, 'open').mockImplementationOnce(() => ({} as IDBOpenDBRequest))
  const menu = vi.spyOn(h.client, 'sessionMenu')
  clock()
  render(<BasketPanel controller={h.controller} />)
  await act(() => tick(9999))
  expect(screen.getByRole('button', { name: labels.refresh }).hasAttribute('disabled')).toBe(true)
  await act(() => tick(1))
  expect(screen.getByText(editorIssueLabels.storageUnavailable)).toBeDefined()
  expect(screen.queryByText(labels.empty)).toBeNull()
  expect(screen.queryByText('ตะกร้า (0)')).toBeNull()
  expect(opened).toHaveBeenCalledOnce()
  expect(menu).not.toHaveBeenCalled()
  vi.useRealTimers()
  fireEvent.click(screen.getByRole('button', { name: labels.refresh }))
  await screen.findByRole('article', { name: /ข้าวผัดกุ้ง/ })
  expect(opened).toHaveBeenCalledTimes(2)
  expect(h.state.postedBodies).toEqual([])
})

const stages = [
  ['sessionDetail', 'sessionUnavailable'],
  ['sessionMenu', 'catalogUnavailable'],
] as const
it.each(stages)('keeps the committed basket when %s stalls and ignores a late result after retry', async (method, issue) => {
  const h = await createBasketPreview(), editor = h.controller
  await editor.refresh()
  const before = editor.getSnapshot().basket
  editor.setNewFulfillment('Takeaway')
  const held = stall(h, method)
  clock()
  const pending = editor.refresh()
  expect(editor.getSnapshot().menu).toBeNull()
  await held.started
  await tick(9999)
  expect(held.aborted()).toBe(false)
  await tick(1)
  expect(held.aborted()).toBe(true)
  await pending
  expect(editor.getSnapshot()).toMatchObject({ phase: 'ready', issue, basket: before, newFulfillment: 'Takeaway' })
  expect(editor.getSnapshot()[method === 'sessionMenu' ? 'detail' : 'menu']).not.toBeNull()
  expect(await editor.removeLine(0)).toBe(false)
  expect(await editor.submit()).toBeNull()
  await tick(20000)
  expect(held.read).toHaveBeenCalledOnce()
  await editor.refresh()
  const recovered = editor.getSnapshot()
  expect(recovered.issue).toBeNull()
  h.state.locked = true
  h.state.menuVersion = 'NEW-MASTER'
  held.release()
  await tick(0)
  expect(editor.getSnapshot()).toBe(recovered)
  expect(await h.baskets.load(h.scope)).toEqual(before)
  expect(h.state.postedBodies).toEqual([])
})

it.each(stages)('a synchronous %s failure still settles the other basket read', async (method, issue) => {
  const h = await createBasketPreview()
  vi.spyOn(h.client, method).mockImplementationOnce(() => { throw new Error('private transport detail') })
  await h.controller.refresh()
  const state = h.controller.getSnapshot()
  expect(state).toMatchObject({ phase: 'ready', issue })
  expect(state[method === 'sessionMenu' ? 'detail' : 'menu']).not.toBeNull()
  expect(JSON.stringify(state)).not.toContain('private transport detail')
})

for (const action of ['submit', 'retry'] as const) {
  it.each(stages)(action + ' never submits after a late %s preflight, even when Branch would accept', async (method, reason) => {
    const h = await createBasketPreview(), service = createBasketSubmission(h.client, h.factory)
    const id = h.scope.tableSessionId
    if (action === 'retry') {
      h.state.postBehavior = 'unavailable'
      expect((await service.submit(id, (await service.load(id))!)).kind).toBe('pending')
      h.state.postBehavior = 'accept'
    }
    const draft = (await service.load(id))!, original = [...h.state.postedBodies]
    const held = stall(h, method), mint = vi.spyOn(h.client, 'prepareSubmitOrder')
    clock()
    const result = service[action](id, draft)
    await held.started
    await tick(10000)
    expect(held.aborted()).toBe(true)
    expect(await result).toEqual({ kind: 'blocked', reason, ...(draft.pendingRequestId ? { requestId: draft.pendingRequestId } : {}) })
    held.release()
    await tick(0)
    expect(await service.load(id)).toEqual(draft)
    expect(h.state.postedBodies).toEqual(original)
    expect(mint).not.toHaveBeenCalled()
    expect((await service[action](id, draft)).kind).toBe('durable')
    expect(h.state.postedBodies).toHaveLength(original.length + 1)
    if (action === 'retry') expect(h.state.postedBodies[1]).toBe(original[0])
  })
}

it('ends a cancelled preflight before the reader settles without staging a replacement', async () => {
  const h = await createBasketPreview(), service = createBasketSubmission(h.client, h.factory)
  const before = (await h.baskets.load(h.scope))!, owner = new AbortController()
  const held = stall(h, 'sessionDetail'), menu = vi.spyOn(h.client, 'sessionMenu')
  const result = service.submit(h.scope.tableSessionId, before, owner.signal)
  await held.started
  owner.abort()
  await expect(result).resolves.toEqual({ kind: 'blocked', reason: 'cancelled' })
  held.release()
  expect(menu).not.toHaveBeenCalled()
  expect(await h.baskets.load(h.scope)).toEqual(before)
  expect(h.state.postedBodies).toEqual([])
})

it.each(['basket', 'journal'])('a stalled %s read never advances an order to preflight or delivery', async kind => {
  const h = await createBasketPreview(), service = createBasketSubmission(h.client, h.factory)
  const id = h.scope.tableSessionId
  if (kind === 'journal') {
    h.state.postBehavior = 'unavailable'
    await service.submit(id, (await service.load(id))!)
    h.state.postBehavior = 'accept'
  }
  const draft = (await service.load(id))!, posts = [...h.state.postedBodies]
  const session = vi.spyOn(h.client, 'sessionDetail')
  const held = kind === 'journal' ? holdLocalRead(commandsStore, 1) : holdLocalRead(basketsStore)
  clock()
  const done = vi.fn()
  const action = kind === 'journal' ? 'retry' : 'submit'
  const result = service[action](id, draft).then(done)
  await held.started
  await tick(10000)
  expect(done).toHaveBeenCalledExactlyOnceWith({ kind: 'blocked', reason: 'storageUnavailable', ...(draft.pendingRequestId ? { requestId: draft.pendingRequestId } : {}) })
  held.release()
  await result
  await tick(0)
  expect(session).not.toHaveBeenCalled()
  expect(h.state.postedBodies).toEqual(posts)
  expect(await service.load(id)).toEqual(draft)
  expect((await service[action](id, draft)).kind).toBe('durable')
})

it.each(['accept', 'lostAfterAccept'] as const)('preserves the %s outcome when rereading the basket after submission stalls', async behavior => {
  const h = await createBasketPreview()
  await h.controller.refresh()
  h.state.postBehavior = behavior
  const held = holdLocalRead(basketsStore, 1)
  clock()
  const submitted = h.controller.submit()
  await held.started
  await tick(10000)
  const current = h.controller.getSnapshot()
  expect(current).toMatchObject({ phase: 'ready', activity: 'idle', basket: null, issue: 'storageUnavailable',
    outcome: { kind: behavior === 'accept' ? 'durable' : 'pending', requestId: 'PREVIEW-BASKET-REQUEST-1' } })
  expect(await h.controller.submit()).toBeNull()
  await submitted
  await h.controller.refresh()
  const restored = h.controller.getSnapshot()
  held.release()
  await tick(0)
  expect(h.controller.getSnapshot()).toBe(restored)
  if (behavior === 'lostAfterAccept') {
    expect(restored.basket?.pendingRequestId).toBe(current.outcome?.requestId)
    expect((await h.controller.recover())?.kind).toBe('durable')
  } else expect(restored.basket).toBeNull()
  expect(h.state.postedBodies).toHaveLength(1)
  expect(await createCommandJournal(h.factory).list(h.scope)).toEqual([])
})

it('the read deadline cannot interrupt a started order POST or admit a second submit', async () => {
  const h = await createBasketPreview()
  await h.controller.refresh()
  const started = pause(), response = pause(), send = h.client.execute
  const execute = vi.spyOn(h.client, 'execute').mockImplementationOnce(async (command, signal) => {
    started.release()
    await response.promise
    return send(command, signal)
  })
  clock()
  const submitting = h.controller.submit()
  await started.promise
  await tick(20000)
  expect(execute.mock.calls[0][1]?.aborted).toBe(false)
  expect(h.controller.getSnapshot().activity).toBe('submitting')
  expect(await h.controller.submit()).toBeNull()
  const frozen = (await h.baskets.load(h.scope))!
  expect(frozen.pendingRequestId).toBeTruthy()
  response.release()
  expect(await submitting).toMatchObject({ kind: 'durable', requestId: frozen.pendingRequestId, localApplied: true })
  expect(h.state.postedBodies).toHaveLength(1)
  expect(await h.baskets.load(h.scope)).toBeNull()
})

it('a delayed connection after recovery is closed without displacing the active basket database', async () => {
  const h = await createBasketPreview()
  const original = h.factory.open.bind(h.factory)
  const delayed = {} as IDBOpenDBRequest
  const open = vi.spyOn(h.factory, 'open').mockReturnValueOnce(delayed)
  clock()
  const pending = h.controller.refresh()
  await tick(10000)
  await pending
  expect(h.controller.getSnapshot().issue).toBe('storageUnavailable')
  await h.controller.refresh()
  expect(h.controller.getSnapshot().issue).toBeNull()
  const old = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = original(open.mock.calls[0][0], 2)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const close = vi.spyOn(old, 'close')
  Object.defineProperty(delayed, 'result', { value: old })
  delayed.onsuccess!.call(delayed, new Event('success'))
  await tick(0)
  expect(close).toHaveBeenCalledOnce()
  expect(await h.controller.removeLine(1)).toBe(true)
  expect(open).toHaveBeenCalledTimes(2)
  expect((await h.baskets.load(h.scope))?.lines).toHaveLength(1)
})

for (const action of ['submit', 'retry'] as const) {
  it.each(['timeout', 'lock'])('drops a late ' + action + ' basket read after the final absence on %s', async interruption => {
    const h = await createBasketPreview(), service = createBasketSubmission(h.client, h.factory)
    const id = h.scope.tableSessionId
    if (action === 'retry') {
      h.state.postBehavior = 'unavailable'
      await service.submit(id, (await service.load(id))!)
      h.state.postBehavior = 'accept'
    }
    const original = (await service.load(id))!
    const attempts = [...h.state.postedBodies]
    const status = vi.spyOn(h.client, 'commandStatus')
    const stop = new AbortController()
    const held = holdLocalRead(commandsStore, action === 'retry' ? 3 : 1)
    clock()
    const done = vi.fn()
    const pending = service[action](id, original, stop.signal).then(done)
    await held.started
    expect(status).toHaveBeenCalledTimes(action === 'retry' ? 2 : 1)
    const staged = (await h.baskets.load(h.scope))!
    expect(staged.pendingRequestId).toBeTruthy()
    await tick(9999)
    expect(done).not.toHaveBeenCalled()
    if (interruption === 'lock') stop.abort()
    else await tick(1)
    await pending
    expect(done).toHaveBeenCalledWith({ kind: 'blocked', reason: interruption === 'lock' ? 'cancelled' : 'storageUnavailable', requestId: staged.pendingRequestId })
    held.release()
    await tick(0)
    expect(h.state.postedBodies).toEqual(attempts)
    expect(await h.baskets.load(h.scope)).toEqual(staged)
    expect((await service.retry(id, staged)).kind).toBe('durable')
    expect(h.state.postedBodies).toHaveLength(attempts.length + 1)
    expect(JSON.parse(h.state.postedBodies.at(-1)!).context.requestId).toBe(staged.pendingRequestId)
  })
}
