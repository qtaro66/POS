import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import { createOrderingClient, type CommandQueryResult } from '../api/orderingClient.ts'
import { createCommandJournal } from './commandJournal.ts'
import { createRecoveryController } from './recoveryController.ts'
import { createCommandRecovery } from './commandRecovery.ts'
import { ChangeTable } from './ChangeTable.tsx'
import { CloseEmptyTable } from './CloseEmptyTable.tsx'
import { OpenRegisteredTable } from './OpenRegisteredTable.tsx'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.test', employeeSessionToken: 'v1.session' }
const requestId = 'PENDING'
const absent = { kind: 'noDurableResult', requestId } as const
const tick = async (ms: number) => { await act(() => vi.advanceTimersByTimeAsync(ms)) }
afterEach(() => { vi.useRealTimers(); sessionStorage.clear() })

function held<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { resolve, promise }
}

async function setup(action: 'OpenTable' | 'ChangeTable' | 'CloseTable') {
  const factory = new IDBFactory(), journal = createCommandJournal(factory)
  const base = createOrderingClient(identity, { requestId: () => requestId })
  const command = action === 'OpenTable' ? base.prepareOpenTable('A01', 'SESSION')
    : action === 'ChangeTable' ? base.prepareChangeTable('SESSION', 1, 'A02', 'Move')
      : base.prepareCloseTable('SESSION', 1, 'Empty')
  const snapshot = base.snapshot(command)
  await journal.add(snapshot)
  const status = vi.fn(base.commandStatus)
  const start = held<void>(), late = held<CommandQueryResult>()
  status.mockImplementationOnce(() => { start.resolve(); return late.promise })
  const execute = vi.fn(base.execute).mockResolvedValue({ kind: 'uncertain', reason: 'network', requestId })
  const client = { ...base, commandStatus: status, execute, availableTables: vi.fn(async () => []) }
  const refresh = vi.fn(), port = { client, factory }
  function mount() {
    return render(action === 'OpenTable' ? <OpenRegisteredTable port={port} refreshVersion={0} onOpened={refresh} />
      : action === 'ChangeTable' ? <ChangeTable port={port} detail={null} refresh={refresh} />
        : <CloseEmptyTable port={port} detail={null} refresh={refresh} />)
  }
  const receipt: CommandQueryResult = { kind: 'durable', response: { result: {
    schemaVersion: 1, requestId, tableSessionId: 'SESSION', tableVersion: 2, status: 'BranchAccepted',
    tableSessionStatus: action === 'CloseTable' ? 'Closed' : 'Ordering', branchSequence: null,
    errorCode: null, serverReceivedAt: '2026-12-01T00:00:00Z',
  }, validationDetails: null } }
  return { mount, client, journal, snapshot, status, execute, refresh, start, late, receipt }
}

for (const [action, check, failure] of [
  ['OpenTable', 'กู้คำขอเปิดโต๊ะเดิม', 'ยังยืนยันผลเปิดโต๊ะไม่ได้'],
  ['ChangeTable', 'ตรวจผลย้ายโต๊ะ PENDING', 'ยังยืนยันผลย้ายโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่'],
  ['CloseTable', 'ตรวจผลปิดโต๊ะ PENDING', 'ยังยืนยันผลปิดโต๊ะไม่ได้ ตรวจคำขอเดิมก่อนทำรายการใหม่'],
] as const) {
  it(action + ' keeps the journal pending on timeout and accepts only a new explicit lookup', async () => {
    const h = await setup(action)
    h.status.mockResolvedValueOnce(h.receipt)
    h.mount()
    const button = await screen.findByRole('button', { name: check })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fireEvent.click(button)
    await h.start.promise
    await tick(9999)
    expect(button.hasAttribute('disabled')).toBe(true)
    await tick(1)
    expect(h.status.mock.calls[0][1]?.aborted).toBe(true)
    expect(button.hasAttribute('disabled')).toBe(false)
    expect(screen.getByText(failure)).toBeDefined()
    expect(screen.queryByRole('button', { name: /ยืนยันส่งคำขอ/ })).toBeNull()
    await tick(20000)
    await act(async () => { h.late.resolve(h.receipt) })
    expect(await h.journal.load(h.client.scope, requestId)).toEqual({ state: 'pending', command: h.snapshot })
    expect(h.status).toHaveBeenCalledOnce()
    expect(h.execute).not.toHaveBeenCalled()
    expect(h.refresh).not.toHaveBeenCalled()
    vi.useRealTimers()
    fireEvent.click(button)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.status.mock.calls.map(call => call[0])).toEqual([requestId, requestId])
    expect(await h.journal.list(h.client.scope)).toEqual([])
    expect(h.execute).not.toHaveBeenCalled()
  })

  it(action + ' retires the lookup on exit and ignores a late absence', async () => {
    const h = await setup(action)
    const view = h.mount()
    fireEvent.click(await screen.findByRole('button', { name: check }))
    await h.start.promise
    view.unmount()
    await act(async () => { h.late.resolve(absent) })
    expect(h.status.mock.calls[0][1]?.aborted).toBe(true)
    expect(await h.journal.load(h.client.scope, requestId)).toEqual({ state: 'pending', command: h.snapshot })
    expect(h.execute).not.toHaveBeenCalled()
    expect(h.refresh).not.toHaveBeenCalled()
  })
}

it('a delayed absence cannot trigger a retry POST after the lookup deadline', async () => {
  const h = await setup('ChangeTable'), done = vi.fn()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const retry = createCommandRecovery(h.client, h.journal).retry(requestId).then(done)
  await h.start.promise
  await tick(10000)
  expect(done).toHaveBeenCalledWith({ result: { kind: 'unavailable', reason: 'timeout' }, recoveryRecorded: true })
  h.late.resolve(absent)
  await retry
  await tick(0)
  expect(h.execute).not.toHaveBeenCalled()
  expect(await h.journal.load(h.client.scope, requestId)).toEqual({ state: 'pending', command: h.snapshot })
  expect(vi.getTimerCount()).toBe(0)
})

it('an authorized exact retry remains in flight past the GET budget once its POST starts', async () => {
  const h = await setup('CloseTable'), done = vi.fn(), sent = held<void>()
  const response = held<Awaited<ReturnType<typeof h.client.execute>>>()
  h.execute.mockImplementationOnce(() => { sent.resolve(); return response.promise })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const retry = createCommandRecovery(h.client, h.journal).retry(requestId).then(done)
  await h.start.promise
  await tick(9999)
  h.late.resolve(absent)
  await sent.promise
  await tick(20000)
  expect(done).not.toHaveBeenCalled()
  expect(h.execute).toHaveBeenCalledOnce()
  expect(h.client.snapshot(h.execute.mock.calls[0][0])).toEqual(h.snapshot)
  response.resolve({ kind: 'uncertain', requestId, reason: 'network' })
  await retry
  expect(done).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('the pending-commands panel unlocks a stalled journal and each stalled request independently', async () => {
  const h = await setup('OpenTable')
  const rows = await h.journal.list(h.client.scope)
  const lateList = held<typeof rows>(), lateResult = held<{ result: CommandQueryResult; recoveryRecorded: boolean }>()
  const list = vi.fn().mockReturnValueOnce(lateList.promise).mockResolvedValueOnce(rows)
  const recover = vi.fn().mockReturnValueOnce(lateResult.promise).mockResolvedValueOnce({ result: h.receipt, recoveryRecorded: true })
  const controller = createRecoveryController({ list, recover })
  vi.useFakeTimers()
  const first = controller.refresh()
  await tick(10000)
  expect(controller.getSnapshot()).toEqual({ phase: 'unavailable', rows: [] })
  await first
  await controller.refresh()
  lateList.resolve([])
  const checking = controller.check(requestId)
  await tick(9999)
  expect(controller.getSnapshot().rows[0].phase).toBe('checking')
  await tick(1)
  await checking
  expect(recover.mock.calls[0][1].aborted).toBe(true)
  expect(controller.getSnapshot().rows[0]).toEqual({ entry: rows[0], phase: 'unavailable' })
  await tick(30000)
  expect(recover).toHaveBeenCalledOnce()
  await controller.check(requestId)
  lateResult.resolve({ result: absent, recoveryRecorded: true })
  await tick(0)
  expect(controller.getSnapshot().rows[0].outcome?.result).toEqual(h.receipt)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['recover', 'retry'] as const)('never continues %s from a late local command read into a GET or POST', async action => {
  const h = await setup('ChangeTable')
  const pending = held<Awaited<ReturnType<typeof h.journal.load>>>()
  const recovery = createCommandRecovery(h.client, { ...h.journal, load: () => pending.promise })
  vi.useFakeTimers()
  const stopped = expect(recovery[action](requestId)).rejects.toMatchObject({ name: 'AbortError' })
  await tick(10000)
  await stopped
  pending.resolve({ command: h.snapshot, state: 'pending' })
  await tick(0)
  expect(h.status).not.toHaveBeenCalled()
  expect(h.execute).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
