import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { TransferNoticeStatus } from './TransferNoticeStatus.tsx'
import { TransferNoticeInspection } from './TransferNoticeInspection.tsx'
import { TransferNoticeAttempts } from './TransferNoticeAttempts.tsx'
import { TransferNoticeCopies } from './TransferNoticeCopies.tsx'

const reference = { requestId: 'MOVE', tableSessionId: 'SOURCE' }
const job = { reference, printJobId: 'ORIGINAL', station: 'KITCHEN' }
const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.test', employeeSessionToken: 'v1.session' }
const missing = { kind: 'notFound' } as const
const button = (name: string) => screen.getByRole('button', { name })
const click = async (name: string) => { await act(async () => { fireEvent.click(button(name)) }) }
const tick = async (ms: number) => { await act(() => vi.advanceTimersByTimeAsync(ms)) }

function setup() {
  const read = vi.fn<(...args: unknown[]) => Promise<typeof missing>>()
  const fetch = vi.fn()
  const client = { ...createOrderingClient(identity, { fetch }), transferNoticeStatus: read, transferNoticeInspection: read, transferNoticeAttempts: read, noticeCopies: read }
  return { client, read, fetch }
}
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

for (const [Panel, action, failure, absent] of [
  [TransferNoticeStatus, 'ตรวจสถานะใบแจ้งย้ายล่าสุด', 'อ่านสถานะใบแจ้งย้ายไม่ได้ กรุณาลองตรวจอีกครั้ง', 'ไม่มีข้อมูลใบแจ้งสำหรับการย้ายนี้'],
  [TransferNoticeInspection, 'ดูรายละเอียดการส่ง KITCHEN', 'อ่านรายละเอียดการส่งไม่ได้ กรุณาตรวจใหม่', 'ไม่มีรายละเอียดการส่งของงานนี้'],
  [TransferNoticeAttempts, 'ตรวจประวัติการส่ง KITCHEN', 'อ่านประวัติการส่งไม่ได้ กรุณาตรวจใหม่', 'ไม่มีประวัติสำหรับงานนี้'],
  [TransferNoticeCopies, 'ตรวจประวัติสำเนา KITCHEN', 'อ่านประวัติสำเนาไม่ได้ กรุณาตรวจใหม่', 'ไม่พบงานต้นฉบับสำหรับประวัติสำเนานี้'],
] as const) {
  it(action + ' releases an ignored abort without inventing a missing job or dispatching anything', async () => {
    const { client, read, fetch } = setup()
    let reject!: (reason: Error) => void
    read.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail })).mockResolvedValueOnce(missing)
    render(<Panel client={client} {...job} />)
    expect(read).not.toHaveBeenCalled()
    await click(action)
    const signal = read.mock.calls[0].at(-1) as AbortSignal
    await tick(9999)
    expect(button(action).hasAttribute('disabled')).toBe(true)
    expect(signal.aborted).toBe(false)
    await tick(1)
    expect(signal.aborted).toBe(true)
    expect(button(action).hasAttribute('disabled')).toBe(false)
    expect(screen.getByText(failure)).toBeDefined()
    expect(screen.queryByText(absent)).toBeNull()
    await tick(30000)
    expect(read).toHaveBeenCalledOnce()
    await click(action)
    expect(read.mock.calls[1].slice(0, -1)).toEqual(read.mock.calls[0].slice(0, -1))
    await act(async () => { reject(new Error('Late failure')) })
    expect(screen.getByText(absent)).toBeDefined()
    expect(screen.queryByText(failure)).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it(action + ' abandons a previous selection even when returning to its original identity', async () => {
    const { client, read } = setup()
    let release!: (value: typeof missing) => void
    read.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
      .mockImplementationOnce(() => { throw new Error('Offline') })
      .mockImplementationOnce(() => new Promise(() => {}))
    const original = <Panel client={client} {...job} />
    const view = render(original)
    await click(action)
    view.rerender(<Panel client={client} {...job} reference={{ ...reference, requestId: 'OTHER' }} />)
    expect((read.mock.calls[0].at(-1) as AbortSignal).aborted).toBe(true)
    view.rerender(original)
    expect(button(action).hasAttribute('disabled')).toBe(false)
    await click(action)
    await act(async () => { release(missing) })
    expect(screen.getByText(failure)).toBeDefined()
    expect(screen.queryByText(absent)).toBeNull()
    await click(action)
    view.unmount()
    await tick(0)
    expect((read.mock.calls[2].at(-1) as AbortSignal).aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
}

it.each(['copies', 'attempts'])('retains the exact %s cursor across a timeout and an explicit retry', async kind => {
  const client = createOrderingClient(identity)
  const common = { schemaVersion: 1, ...reference, transferEventId: 'EVENT', targetStationId: 'KITCHEN', totalCount: 21, nextCursor: 'OLDER' } as const
  const time = '2026-12-06T00:00:00Z'
  const copiesPage = Array.from({ length: 20 }, (_, index) => ({
    printJobId: 'COPY-' + index, queuedAt: time, status: 'PrintQueued' as const, attemptCount: 0,
  }))
  const attemptsPage = Array.from({ length: 20 }, (_, index) => ({
    printAttemptId: 'TRY-' + index, status: 'Failed' as const, startedAt: time, firstByteAt: null, finishedAt: time, automaticRetryAllowed: true,
  }))
  const copies = vi.fn(client.noticeCopies).mockResolvedValueOnce({ kind: 'ok', value: { ...common, originalPrintJobId: job.printJobId, items: copiesPage } })
  const attempts = vi.fn(client.transferNoticeAttempts).mockResolvedValueOnce({ kind: 'ok', value: { ...common, printJobId: job.printJobId, items: attemptsPage } })
  for (const read of [copies, attempts]) read.mockImplementationOnce(() => new Promise<never>(() => {})).mockResolvedValueOnce(missing)
  const copy = kind === 'copies'
  if (copy) render(<TransferNoticeCopies {...job} client={{ ...client, noticeCopies: copies }} />)
  else render(<TransferNoticeAttempts {...job} client={{ ...client, transferNoticeAttempts: attempts }} />)
  await click(copy ? 'ตรวจประวัติสำเนา KITCHEN' : 'ตรวจประวัติการส่ง KITCHEN')
  await click(copy ? 'ดูสำเนาก่อนหน้า' : 'ดูความพยายามก่อนหน้า')
  await tick(10000)
  const calls = (copy ? copies : attempts).mock.calls
  expect(calls).toHaveLength(2)
  await click(copy ? 'ลองอ่านหน้าสำเนาเดิมอีกครั้ง' : 'ลองอ่านหน้าประวัติเดิมอีกครั้ง')
  expect(calls[2].at(-2)).toEqual({ limit: 20, cursor: 'OLDER' })
  expect(calls[2].slice(0, -1)).toEqual(calls[1].slice(0, -1))
  expect(calls[2].at(-1)).not.toBe(calls[1].at(-1))
  expect(vi.getTimerCount()).toBe(0)
})
