import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory, IDBIndex, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import type { CommandResponse } from '../api/orderingContracts.ts'
import { createCommandJournal } from './commandJournal.ts'
import { createCommandRecovery } from './commandRecovery.ts'
import { previewDetail } from './preview.ts'
import { CancelPaymentActions } from './CancelPaymentActions.tsx'

const session = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH-01', deviceId: 'DEVICE-01', employeeId: 'EMP-01', deviceCredential: 'v1.aaaa', employeeSessionToken: 'v1.bbbb' }
const detail = { ...previewDetail('SESSION-01', 'B12'), session: { tableSessionId: 'SESSION-01', tableId: 'B12', status: 'PaymentPending' as const, tableVersion: 2 } }
function receipt(status = 'BranchAccepted', sessionId: string | null = 'SESSION-01') {
  const missing = status === 'NoDurableResult'
  return { result: { schemaVersion: 1, requestId: 'REQUEST-01', status,
    tableSessionId: missing ? null : sessionId, tableSessionStatus: missing ? null : 'Ordering',
    tableVersion: missing ? null : 3, errorCode: status === 'Rejected' ? 'TableVersionConflict' : null,
    serverReceivedAt: missing ? null : '2026-12-04T05:00:00Z', branchSequence: null }, validationDetails: null }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
function harness(replies: (Response | Error)[] = [], factory = new IDBFactory(), employeeId = session.employeeId) {
  const calls: { url: string; init: RequestInit }[] = []
  const client = createOrderingClient({ ...session, employeeId }, {
    requestId: () => 'REQUEST-01', now: () => new Date('2026-12-04T05:00:00Z'),
    fetch: async (url, init) => { calls.push({ url, init }); const result = replies.shift(); if (result instanceof Error) throw result; if (!result) throw new Error('Unexpected request'); return result },
  })
  return { port: { client, factory }, calls }
}
const cash = <button>รับเงินสด</button>

describe('cancel payment request workspace', () => {
  it('fails closed before POST when local recovery storage is unavailable', async () => {
    const h = harness()
    vi.spyOn(h.port.factory, 'open').mockImplementation(() => { throw new Error('Storage denied') })
    render(<CancelPaymentActions port={h.port} detail={detail} refresh={vi.fn()}>{cash}</CancelPaymentActions>)
    await screen.findByText('อ่านคำขอยกเลิกการชำระในเครื่องไม่ได้ ยังทำรายการชำระเงินไม่ได้')
    expect(screen.getAllByRole('button')).toEqual([button(reload)])
    missing(cancel); missing('รับเงินสด')
    expect(h.calls).toHaveLength(0)
  })

  it('ignores a late accepted result after the employee workspace is replaced', async () => {
    const user = userEvent.setup(), h = harness(), refresh = vi.fn()
    let finish!: (value: Awaited<ReturnType<typeof h.port.client.execute>>) => void
    vi.spyOn(h.port.client, 'execute').mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const view = render(<CancelPaymentActions port={h.port} detail={detail} refresh={refresh}>{cash}</CancelPaymentActions>)
    await user.click(await screen.findByRole('button', { name: 'ยกเลิกคำขอชำระเงิน' }))
    await user.click(screen.getByRole('button', { name: 'ยืนยันยกเลิกคำขอชำระเงิน' }))
    await waitFor(() => expect(finish).toBeDefined())
    view.unmount()
    const next = harness([], h.port.factory, 'EMP-02')
    render(<CancelPaymentActions port={next.port} detail={detail} refresh={vi.fn()}>{cash}</CancelPaymentActions>)
    await screen.findByText('มีคำขอค้างของพนักงานเดิม กรุณาให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผล')
    await act(async () => { finish({ kind: 'durable', response: receipt() as CommandResponse }) })
    expect(refresh).not.toHaveBeenCalled()
    expect(next.calls).toHaveLength(0)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('requires confirmation, saves before POST and hides payment while resolving the command', async () => {
    const user = userEvent.setup(), h = harness([json(receipt())]), refresh = vi.fn()
    render(<StrictMode><CancelPaymentActions port={h.port} detail={detail} refresh={refresh}>{cash}</CancelPaymentActions></StrictMode>)
    await screen.findByRole('button', { name: 'รับเงินสด' })
    expect(h.calls).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'ยกเลิกคำขอชำระเงิน' }))
    expect(screen.queryByRole('button', { name: 'รับเงินสด' })).toBeNull()
    expect(h.calls).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'ยืนยันยกเลิกคำขอชำระเงิน' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0].url).toMatch(/\/tables\/cancel-payment-request$/)
    expect(JSON.parse(h.calls[0].init.body as string).expectedVersion).toBe(2)
    expect(await createCommandJournal(h.port.factory).list(h.port.client.scope)).toEqual([])
    expect(screen.queryByRole('button', { name: 'ยกเลิกคำขอชำระเงิน' })).toBeNull()
  })

  it('survives a lost response and reload, reads GET first, then explicitly reuses the original bytes', async () => {
    const user = userEvent.setup(), first = harness([new Error('Lost response')]), refresh = vi.fn()
    const view = render(<CancelPaymentActions port={first.port} detail={detail} refresh={refresh}>{cash}</CancelPaymentActions>)
    await user.click(await screen.findByRole('button', { name: 'ยกเลิกคำขอชำระเงิน' }))
    await user.click(screen.getByRole('button', { name: 'ยืนยันยกเลิกคำขอชำระเงิน' }))
    await screen.findByText('ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่')
    view.unmount()
    const second = harness([json(receipt('NoDurableResult'), 404), json(receipt('NoDurableResult'), 404), json(receipt())], first.port.factory)
    render(<CancelPaymentActions port={second.port} detail={detail} refresh={refresh}>{cash}</CancelPaymentActions>)
    const check = await screen.findByRole('button', { name: 'ตรวจผลคำขอยกเลิกเดิม' })
    expect(second.calls).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'รับเงินสด' })).toBeNull()
    await user.click(check)
    expect(second.calls.map(call => call.init.method)).toEqual(['GET'])
    await user.click(await screen.findByRole('button', { name: 'ยืนยันส่งคำขอเดิมซ้ำ' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(second.calls.map(call => call.init.method)).toEqual(['GET', 'GET', 'POST'])
    expect(second.calls[2].init.body).toBe(first.calls[0].init.body)
  })

  it('recovers an already accepted result with GET only even when the table is already Ordering', async () => {
    const h = harness([new Error('Lost response')])
    await createCommandRecovery(h.port.client, createCommandJournal(h.port.factory)).send(h.port.client.prepareCancelPaymentRequest('SESSION-01', 2))
    const next = harness([json(receipt())], h.port.factory), refresh = vi.fn(), user = userEvent.setup()
    render(<CancelPaymentActions port={next.port} detail={{ ...detail, session: { ...detail.session, status: 'Ordering', tableVersion: 3 } }} refresh={refresh}>{cash}</CancelPaymentActions>)
    await user.click(await screen.findByRole('button', { name: 'ตรวจผลคำขอยกเลิกเดิม' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(next.calls.map(call => call.init.method)).toEqual(['GET'])
  })

  it('blocks a replacement employee from sending, reading or taking over the previous request', async () => {
    const h = harness(), command = h.port.client.prepareCancelPaymentRequest('SESSION-01', 2)
    await createCommandJournal(h.port.factory).add(h.port.client.snapshot(command))
    const next = harness([], h.port.factory, 'EMP-02')
    render(<CancelPaymentActions port={next.port} detail={detail} refresh={vi.fn()}>{cash}</CancelPaymentActions>)
    await screen.findByText('มีคำขอค้างของพนักงานเดิม กรุณาให้พนักงานเดิมเข้าสู่ระบบเพื่อตรวจผล')
    expect(screen.queryByRole('button')).toBeNull()
    expect(next.calls).toHaveLength(0)
  })

  it('keeps an unavailable or mismatched status unresolved without exposing a retry', async () => {
    const h = harness(), command = h.port.client.prepareCancelPaymentRequest('SESSION-01', 2)
    await createCommandJournal(h.port.factory).add(h.port.client.snapshot(command))
    const next = harness([json(receipt('BranchAccepted', 'OTHER'))], h.port.factory), user = userEvent.setup()
    render(<CancelPaymentActions port={next.port} detail={detail} refresh={vi.fn()}>{cash}</CancelPaymentActions>)
    await user.click(await screen.findByRole('button', { name: 'ตรวจผลคำขอยกเลิกเดิม' }))
    await screen.findByText('ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่')
    expect(screen.queryByRole('button', { name: 'ยืนยันส่งคำขอเดิมซ้ำ' })).toBeNull()
    expect((await createCommandJournal(h.port.factory).list(h.port.client.scope))[0].state).toBe('pending')
  })

  it('applies a durable rejection and refreshes the latest table without a new mutation', async () => {
    const h = harness([json(receipt('Rejected'), 409)]), user = userEvent.setup(), refresh = vi.fn()
    render(<CancelPaymentActions port={h.port} detail={detail} refresh={refresh}>{cash}</CancelPaymentActions>)
    await user.click(await screen.findByRole('button', { name: 'ยกเลิกคำขอชำระเงิน' }))
    await user.click(screen.getByRole('button', { name: 'ยืนยันยกเลิกคำขอชำระเงิน' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(h.calls).toHaveLength(1)
    expect(await createCommandJournal(h.port.factory).list(h.port.client.scope)).toEqual([])
  })
})

const cancel = 'ยกเลิกคำขอชำระเงิน'
const confirm = 'ยืนยันยกเลิกคำขอชำระเงิน'
const check = 'ตรวจผลคำขอยกเลิกเดิม'
const retry = 'ยืนยันส่งคำขอเดิมซ้ำ'
const reload = 'อ่านคำขอยกเลิกการชำระอีกครั้ง'
const uncertain = 'ยังยืนยันผลไม่ได้ ตรวจผลคำขอเดิมก่อนทำรายการใหม่'
const absent = { kind: 'noDurableResult', requestId: 'REQUEST-01' } as const
const accepted = { kind: 'durable', response: receipt() as CommandResponse } as const
const button = (name: string) => screen.getByRole('button', { name })
const missing = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull()
const clock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
const tick = async (ms: number) => { await act(() => vi.advanceTimersByTimeAsync(ms)) }
function hold<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

async function pendingPayment(resolved = false) {
  const { port, calls } = harness(), { client, factory } = port
  const journal = createCommandJournal(factory)
  const saved = client.snapshot(client.prepareCancelPaymentRequest('SESSION-01', 2))
  await journal.add(saved)
  if (resolved) await journal.resolve(saved)
  const refresh = vi.fn(), lookup = vi.spyOn(client, 'commandStatus'), execute = vi.spyOn(client, 'execute')
  const panel = (owner = port, selection = detail) => <CancelPaymentActions port={owner} detail={selection} refresh={refresh}>{cash}</CancelPaymentActions>
  return { client, port, factory, journal, saved, calls, refresh, lookup, execute, panel }
}

it('keeps cash and new cancellations blocked until an explicit journal reread succeeds', async () => {
  const h = await pendingPayment()
  const open = vi.spyOn(h.factory, 'open').mockImplementationOnce(() => ({} as IDBOpenDBRequest))
  clock()
  render(h.panel())
  await tick(9999)
  missing(reload)
  await tick(1)
  expect(button(reload)).toBeDefined()
  missing(cancel); missing('รับเงินสด'); missing(retry)
  await tick(20000)
  expect(open).toHaveBeenCalledOnce()
  vi.useRealTimers()
  fireEvent.click(button(reload))
  await screen.findByRole('button', { name: check })
  missing(cancel); missing('รับเงินสด'); missing(retry)
  expect(h.calls).toHaveLength(0)
  expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.saved, state: 'pending' }])
})

it.each(['client', 'factory', 'employee', 'session', 'version'])('drops a stale confirmation on %s replacement without opening a command', async change => {
  const { port, calls } = harness(), refresh = vi.fn()
  const panel = (owner = port, selection = detail) => <CancelPaymentActions port={owner} detail={selection} refresh={refresh}>{cash}</CancelPaymentActions>
  const view = render(panel())
  fireEvent.click(await screen.findByRole('button', { name: cancel }))
  expect(button(confirm)).toBeDefined()
  const owner = change === 'client' ? { ...port, client: { ...port.client } } : change === 'factory' ? { ...port, factory: new IDBFactory() }
    : change === 'employee' ? harness([], port.factory, 'EMP-02').port : port
  const selection = { ...detail, session: { ...detail.session, tableSessionId: change === 'session' ? 'OTHER' : 'SESSION-01', tableVersion: change === 'version' ? 4 : 2 } }
  view.rerender(panel(owner, selection))
  missing(confirm)
  await screen.findByRole('button', { name: cancel })
  expect(calls).toHaveLength(0)
  expect(refresh).not.toHaveBeenCalled()
})

it.each(['timeout', 'session', 'client', 'lock'])('retires an explicit retry GET on %s before a late absence can trigger a POST', async change => {
  const h = await pendingPayment(), started = hold<void>(), late = hold<typeof absent>()
  h.lookup.mockResolvedValueOnce(absent).mockImplementationOnce(() => { started.resolve(); return late.promise })
  const view = render(h.panel())
  fireEvent.click(await screen.findByRole('button', { name: check }))
  const replay = await screen.findByRole('button', { name: retry })
  clock()
  await act(async () => { fireEvent.click(replay); await started.promise })
  const signal = h.lookup.mock.calls[1][1]!
  expect(signal.aborted).toBe(false)
  if (change === 'timeout') {
    await tick(9999)
    expect(button(check).hasAttribute('disabled')).toBe(true)
    await tick(1)
    expect(button(check).hasAttribute('disabled')).toBe(false)
    expect(screen.getByText(uncertain)).toBeDefined()
  } else if (change === 'session') view.rerender(h.panel(h.port, { ...detail, session: { ...detail.session, tableSessionId: 'OTHER' } }))
  else if (change === 'client') view.rerender(h.panel({ ...h.port, client: { ...h.client } }))
  else view.unmount()
  expect(signal.aborted).toBe(true)
  await act(async () => { late.resolve(absent) })
  await tick(20000)
  missing(retry)
  expect(h.lookup).toHaveBeenCalledTimes(2)
  expect(h.execute).not.toHaveBeenCalled()
  expect(h.refresh).not.toHaveBeenCalled()
  expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.saved, state: 'pending' }])
})

it('ignores a late acceptance and permits an explicit GET to settle only the same payment cancellation', async () => {
  const h = await pendingPayment(), started = hold<void>(), late = hold<typeof accepted>()
  h.lookup.mockImplementationOnce(() => { started.resolve(); return late.promise }).mockResolvedValueOnce(accepted)
  render(h.panel())
  const read = await screen.findByRole('button', { name: check })
  clock()
  await act(async () => { fireEvent.click(read); await started.promise })
  await tick(10000)
  await act(async () => { late.resolve(accepted) })
  expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.saved, state: 'pending' }])
  expect(h.refresh).not.toHaveBeenCalled()
  missing(retry); missing('รับเงินสด')
  vi.useRealTimers()
  fireEvent.click(read)
  await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
  expect(h.execute).not.toHaveBeenCalled()
  expect(await h.journal.list(h.client.scope)).toEqual([])
})

it('never replays a locally resolved request on a contradictory absence', async () => {
  const h = await pendingPayment(true)
  h.lookup.mockResolvedValueOnce(absent)
  render(h.panel())
  fireEvent.click(await screen.findByRole('button', { name: check }))
  await screen.findByText(uncertain)
  missing(retry); missing('รับเงินสด')
  expect(h.execute).not.toHaveBeenCalled()
  expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.saved, state: 'resolved' }])
})

it.each(['before', 'during'])('never sends a replacement snapshot inserted %s the second GET, even under the same ID', async when => {
  const h = await pendingPayment()
  const writer = harness().port.client
  const other = writer.snapshot(writer.prepareCancelPaymentRequest('ANOTHER', 7))
  async function replace() {
    await h.journal.resolve(h.saved)
    await h.journal.finalize(h.saved)
    await h.journal.add(other)
  }
  h.lookup.mockResolvedValueOnce(absent).mockImplementationOnce(async () => {
    if (when === 'during') await replace()
    return absent
  })
  render(h.panel())
  fireEvent.click(await screen.findByRole('button', { name: check }))
  const replay = await screen.findByRole('button', { name: retry })
  if (when === 'before') await replace()
  fireEvent.click(replay)
  await screen.findByText(uncertain)
  missing(retry); missing('รับเงินสด')
  expect(h.lookup).toHaveBeenCalledTimes(when === 'before' ? 1 : 2)
  expect(h.execute).not.toHaveBeenCalled()
  expect(await h.journal.list(h.client.scope)).toEqual([{ command: other, state: 'pending' }])
})

it('checks two saved payment cancellations separately and never exposes cash between them', async () => {
  const h = await pendingPayment(), another = createOrderingClient(session, { requestId: () => 'REQUEST-02' })
  const second = another.snapshot(another.prepareCancelPaymentRequest('SESSION-01', 2))
  await h.journal.add(second)
  h.lookup.mockResolvedValueOnce(accepted)
  render(h.panel())
  fireEvent.click(await screen.findByRole('button', { name: check }))
  await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
  expect(screen.getByText('คำขอเดิม: REQUEST-02')).toBeDefined()
  expect(button(check).hasAttribute('disabled')).toBe(false)
  missing(cancel); missing('รับเงินสด'); missing(retry)
  expect(await h.journal.list(h.client.scope)).toEqual([{ command: second, state: 'pending' }])
})

it('preserves the slow authorized payment cancellation POST after a successful explicit preflight', async () => {
  const h = await pendingPayment(), started = hold<void>(), late = hold<typeof accepted>()
  h.lookup.mockResolvedValue(absent)
  h.execute.mockImplementationOnce(() => { started.resolve(); return late.promise })
  render(h.panel())
  fireEvent.click(await screen.findByRole('button', { name: check }))
  const replay = await screen.findByRole('button', { name: retry })
  clock()
  await act(async () => { fireEvent.click(replay); await started.promise })
  await tick(20000)
  expect(h.execute.mock.calls[0][1]?.aborted).not.toBe(true)
  expect(button(check).hasAttribute('disabled')).toBe(true)
  missing('รับเงินสด')
  vi.useRealTimers()
  await act(async () => { late.resolve(accepted) })
  await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
  expect(h.lookup).toHaveBeenCalledTimes(2)
  expect(h.execute).toHaveBeenCalledOnce()
  expect(h.client.snapshot(h.execute.mock.calls[0][0])).toEqual(h.saved)
  expect(await h.journal.list(h.client.scope)).toEqual([])
})

it.each(['record', 'finalize'])('keeps a confirmed payment cancellation visible after a local %s failure', async step => {
  const h = await pendingPayment()
  h.lookup.mockResolvedValueOnce(accepted).mockResolvedValueOnce(absent).mockResolvedValueOnce(accepted)
  render(h.panel())
  const read = await screen.findByRole('button', { name: check })
  const fail = () => { throw new Error('storage unavailable') }
  if (step === 'record') vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(fail)
  else vi.spyOn(IDBIndex.prototype, 'count').mockImplementationOnce(fail)
  fireEvent.click(read)
  const warning = 'สาขาบันทึกผลแล้ว แต่บันทึกในเครื่องยังไม่ครบ ตรวจผลคำขอเดิมอีกครั้ง'
  await screen.findByText(warning)
  expect(screen.getByText('ยกเลิกคำขอชำระเงินแล้ว')).toBeDefined()
  expect(h.refresh).not.toHaveBeenCalled()
  expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.saved, state: step === 'record' ? 'pending' : 'resolved' }])
  fireEvent.click(read)
  await waitFor(() => expect(h.lookup).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(read.hasAttribute('disabled')).toBe(false))
  expect(screen.getByText(warning)).toBeDefined()
  expect(screen.queryByText(uncertain)).toBeNull()
  missing(retry); missing(cancel); missing('รับเงินสด')
  fireEvent.click(read)
  await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
  expect(h.execute).not.toHaveBeenCalled()
  expect(await h.journal.list(h.client.scope)).toEqual([])
})

it('preserves a confirmed payment cancellation after the separate table refresh fails', async () => {
  const h = await pendingPayment()
  h.lookup.mockResolvedValueOnce(accepted)
  h.refresh.mockImplementationOnce(() => { throw new Error('stale table') })
  render(h.panel())
  fireEvent.click(await screen.findByRole('button', { name: check }))
  await screen.findByText('อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล')
  expect(screen.getByText('ยกเลิกคำขอชำระเงินแล้ว')).toBeDefined()
  missing(check); missing(retry); missing(cancel); missing('รับเงินสด')
  expect(await h.journal.list(h.client.scope)).toEqual([])
  expect(h.execute).not.toHaveBeenCalled()
})
