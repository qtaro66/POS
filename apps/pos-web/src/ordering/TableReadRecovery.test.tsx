import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createOrderingReadController } from './readController.ts'
import { createPreviewReadClient } from './preview.ts'

function held<T = never>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}
function setup() {
  const preview = createPreviewReadClient()
  const client = { activeTables: vi.fn(preview.activeTables), sessionDetail: vi.fn(preview.sessionDetail) }
  return { controller: createOrderingReadController(client), ...client }
}
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

for (const source of ['activeTables', 'sessionDetail'] as const) {
  it(source + ' settles a stalled target, hides old amounts, and re-reads only by explicit request', async () => {
    const ports = setup(), { controller, activeTables, sessionDetail } = ports
    await controller.openSession('S-B12')
    expect(controller.getSnapshot().detail?.billPreviewTotals?.netTotal).toBe(530)
    const late = held<{ kind: 'notFound' }>(), read = ports[source]
    read.mockReturnValueOnce(late.promise)
    const done = vi.fn()
    const pending = controller.openSession('S-A04').then(done)
    expect(controller.getSnapshot().detail).toBeNull()
    await tick(9999)
    expect(controller.getSnapshot().detailPhase).toBe('loading')
    expect(done).not.toHaveBeenCalled()
    const signal = read.mock.calls.at(-1)!.at(-1) as AbortSignal
    expect(signal.aborted).toBe(false)
    await tick(1)
    expect(signal.aborted).toBe(true)
    expect(done).toHaveBeenCalledOnce()
    await pending
    const state = controller.getSnapshot()
    expect(state.tablesPhase).toBe(source === 'activeTables' ? 'unavailable' : 'ready')
    expect(state.detailPhase).toBe('unavailable')
    expect(state.selectedSessionId).toBe('S-A04')
    expect(state.detail).toBeNull()
    if (source === 'activeTables') expect(state.tables).toEqual([])
    await tick(30000)
    expect(activeTables).toHaveBeenCalledTimes(2)
    expect(sessionDetail).toHaveBeenCalledTimes(source === 'activeTables' ? 1 : 2)
    expect(vi.getTimerCount()).toBe(0)
    await controller.refresh()
    expect(controller.getSnapshot().detail?.session.tableSessionId).toBe('S-A04')
    const getter = vi.fn(() => { throw Error('STALE') })
    late.resolve({ get kind() { return getter() } })
    await tick(0)
    expect(getter).not.toHaveBeenCalled()
    expect(controller.getSnapshot().detail?.session.tableSessionId).toBe('S-A04')
    expect(vi.getTimerCount()).toBe(0)
  })

  it(source + ' releases an abandoned caller even when its underlying transport refuses to settle', async () => {
    const ports = setup(), { controller } = ports, old = held(), done = vi.fn()
    ports[source].mockReturnValueOnce(old.promise)
    void controller.openSession('S-A04').then(done)
    await tick(9000)
    await controller.openSession('S-B12')
    expect(done).toHaveBeenCalledOnce()
    const current = controller.getSnapshot()
    expect(current.detail?.session.tableId).toBe('B12')
    old.reject(Error('STALE'))
    await tick(1000)
    expect(controller.getSnapshot()).toBe(current)
    expect(vi.getTimerCount()).toBe(0)
  })

  it(source + ' cannot publish cancellation or start reads after lock until remount', async () => {
    const ports = setup(), { controller } = ports, done = vi.fn()
    ports[source].mockReturnValueOnce(held().promise)
    void controller.openSession('S-A04').then(done)
    await tick(1)
    controller.cancel()
    const state = controller.getSnapshot()
    await tick(10000)
    await controller.refreshAfterAction()
    expect(done).toHaveBeenCalledOnce()
    expect(controller.getSnapshot()).toBe(state)
    expect(ports.activeTables).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
    await controller.refresh()
    expect(controller.getSnapshot().detailPhase).toBe('ready')
  })
}

it('gives detail its own 10s window after a slow list and ignores a late result after action refresh', async () => {
  const { controller, activeTables, sessionDetail } = setup()
  await controller.openSession('S-A04')
  const list = held<Awaited<ReturnType<typeof activeTables>>>()
  const detail = held<Awaited<ReturnType<typeof sessionDetail>>>(), done = vi.fn()
  activeTables.mockReturnValueOnce(list.promise)
  sessionDetail.mockReturnValueOnce(detail.promise)
  void controller.refreshAfterAction().then(done)
  await tick(9900)
  list.resolve(await createPreviewReadClient().activeTables())
  await tick(9999)
  expect(controller.getSnapshot().tablesPhase).toBe('ready')
  expect(controller.getSnapshot().detailPhase).toBe('loading')
  await tick(1)
  expect(done).toHaveBeenCalledOnce()
  expect(controller.getSnapshot().detailPhase).toBe('unavailable')
  detail.resolve(await createPreviewReadClient().sessionDetail('S-A04'))
  await tick(0)
  expect(controller.getSnapshot().detail).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})

it('does not change a genuine missing detail into a timed-out read', async () => {
  const { controller, sessionDetail } = setup()
  sessionDetail.mockResolvedValueOnce({ kind: 'notFound' })
  await controller.openSession('S-A04')
  expect(controller.getSnapshot().detailPhase).toBe('notFound')
  expect(vi.getTimerCount()).toBe(0)
})

it('never starts a transport when a synchronous loading subscriber cancels its list or detail', async () => {
  const { controller, activeTables, sessionDetail } = setup()
  const remove = controller.subscribe(() => {
    if (controller.getSnapshot().tablesPhase === 'loading') controller.cancel()
  })
  await controller.refresh()
  expect(activeTables).not.toHaveBeenCalled()
  remove()
  await controller.refresh()
  controller.subscribe(() => {
    if (controller.getSnapshot().detailPhase === 'loading') controller.cancel()
  })
  await controller.selectSession('S-A04')
  expect(sessionDetail).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
