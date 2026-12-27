import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { historyRead } from './historyRead.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('never starts an already retired history observation', async () => {
  const owner = new AbortController(), read = vi.fn(async () => 1)
  owner.abort()
  await expect(historyRead(owner.signal, read)).rejects.toMatchObject({ name: 'AbortError' })
  expect(read).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['throw', 'reject', 'success'])('cleans up a %s without retaining the owner listener', async mode => {
  const owner = new AbortController()
  const add = vi.spyOn(owner.signal, 'addEventListener'), remove = vi.spyOn(owner.signal, 'removeEventListener')
  const error = new Error('private')
  const outcome = historyRead(owner.signal, () => {
    if (mode === 'throw') throw error
    return mode === 'reject' ? Promise.reject(error) : Promise.resolve(42)
  })
  if (mode === 'success') await expect(outcome).resolves.toBe(42)
  else await expect(outcome).rejects.toBe(error)
  expect(add).toHaveBeenCalledTimes(1)
  expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0][1])
  expect(owner.signal.aborted).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it('rejects a transport that reports success in response to cancellation', async () => {
  const owner = new AbortController()
  const outcome = historyRead(owner.signal, signal => new Promise(resolve => {
    signal.addEventListener('abort', () => resolve('stale'))
  }))
  const rejected = expect(outcome).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(10000)
  await rejected
  expect(owner.signal.aborted).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it('aborts outstanding transport on disposal and settles even if it never responds', async () => {
  const owner = new AbortController(), read = vi.fn((_signal: AbortSignal) => new Promise(() => {}))
  const outcome = historyRead(owner.signal, read)
  const rejected = expect(outcome).rejects.toMatchObject({ name: 'AbortError' })
  owner.abort()
  expect(read.mock.calls[0][0].aborted).toBe(true)
  await rejected
  expect(vi.getTimerCount()).toBe(0)
})

it('times each observation independently and leaves the owner available for an explicit retry', async () => {
  const owner = new AbortController()
  const read = vi.fn((_signal: AbortSignal) => new Promise(() => {}))
  const first = expect(historyRead(owner.signal, read)).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(7500)
  const second = expect(historyRead(owner.signal, read)).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(2500)
  await first
  expect(read.mock.calls[0][0].aborted).toBe(true)
  expect(read.mock.calls[1][0].aborted).toBe(false)
  expect(owner.signal.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(7499)
  expect(read.mock.calls[1][0].aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  await second
  expect(read.mock.calls[1][0].aborted).toBe(true)
  await expect(historyRead(owner.signal, async () => 'fresh')).resolves.toBe('fresh')
  expect(read).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})
