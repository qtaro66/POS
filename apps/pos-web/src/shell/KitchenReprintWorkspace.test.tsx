import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KitchenReprintAction, KitchenReprintWorkspace, type KitchenReprintPort } from './KitchenReprintWorkspace.tsx'
import type { KitchenReprintReceipt, KitchenReprintResult, KitchenReprintStatus, KitchenReprintTarget } from '../api/kitchenReprintContracts.ts'
import { sameKitchenReprintCommand, type KitchenReprintJournal, type KitchenReprintRecoveryEntry } from '../ordering/kitchenReprintRecovery.ts'
import type { QueryResult } from '../api/orderingClient.ts'

const scope = { serviceOrigin: 'https://branch.invalid', branchId: 'branch', deviceId: 'device', employeeId: 'employee' }
const snapshot = { snapshotId: 'source', orderBatchId: 'batch', submittedRequestId: 'submit', tableSessionId: 'session', tableId: 'ORIGINAL', productionStationId: 'station', submittedAt: '2026-11-28T01:00:00Z', lineCount: 1, orderLineIds: ['line'] }
const line = { orderLineId: 'line', lineSequence: 1, displayName: 'Original item', quantity: 3, fulfillmentType: 'Takeaway' as const, comment: 'Original note', options: [{ optionGroupId: null, displayName: 'Original option', quantityPerItem: 2 }] }
const job = { printJobId: 'original', requestId: 'submit', snapshotId: 'source', productionStationId: 'station', status: 'Unknown' as const, attemptCount: 1, createdAt: snapshot.submittedAt, isReprint: false, originalPrintJobId: null }
const target: KitchenReprintTarget = { cashRequestId: 'cash', snapshotId: 'source', orderLineId: 'line', originalPrintJobId: 'original', tableSessionId: 'session', orderBatchId: 'batch', productionStationId: 'station' }
const commandId = '12345678-1234-1234-1234-123456789abc'
function receipt(id = commandId): KitchenReprintReceipt { return { schemaVersion: 1, branchId: 'branch', requestId: id, cashRequestId: 'cash', tableSessionId: 'session', orderBatchId: 'batch', orderLineId: 'line', originalSnapshotId: 'source', originalPrintJobId: 'original', reprintSnapshotId: `branch:${id}:kitchen-reprint-snapshot:1`, reprintPrintJobId: `branch:${id}:kitchen-reprint-print:1`, productionStationId: 'station', queuedAt: '2026-11-28T01:10:00Z' } }
function status(id = commandId, state: KitchenReprintStatus['status'] = 'Unknown'): QueryResult<KitchenReprintStatus> { return { kind: 'ok', value: { schemaVersion: 1, branchId: 'branch', asOf: '2026-11-28T01:11:00Z', receipt: receipt(id), status: state, attemptCount: 1 } } }
function port(): KitchenReprintPort {
  return { kitchenReprintScope: scope, kitchenReprint: vi.fn<KitchenReprintPort['kitchenReprint']>(async (_target, id) => ({ kind: 'queued', receipt: receipt(id) })), kitchenReprintStatus: vi.fn(async id => status(id)) }
}
function journal(initial: KitchenReprintRecoveryEntry | null = null) {
  let pending = initial
  const value: KitchenReprintJournal = {
    load: vi.fn(async () => pending),
    add: vi.fn(async command => { if (pending) throw new Error('Already pending'); pending = { formatVersion: 1, scope, ...command } }),
    clear: vi.fn(async (commandRequestId, target) => {
      if (pending && !sameKitchenReprintCommand(pending, { commandRequestId, target })) throw new Error('Wrong command')
      pending = null
    }),
  }
  return value
}
const action = <KitchenReprintAction requestId="cash" snapshot={snapshot} line={line} job={job} />
const open = () => screen.getByRole('button', { name: '🔒 พิมพ์ครัวซ้ำรายการนี้' })
const pin = () => screen.getByLabelText('PIN ผู้มีสิทธิ์พิมพ์ครัวซ้ำ') as HTMLInputElement
async function confirm(value = '111111') {
  await waitFor(() => expect((open() as HTMLButtonElement).disabled).toBe(false))
  await userEvent.click(open()); await userEvent.type(screen.getByLabelText('เหตุผลพิมพ์ครัวซ้ำ'), 'Operator requested copy')
  await userEvent.type(pin(), value)
}

describe('single-line kitchen copy workspace', () => {
  it('confirms the frozen original line and saves a PIN-free record before one double-click-safe POST', async () => {
    const client = port(), store = journal(), events: string[] = []
    const add = store.add; store.add = vi.fn(async entry => { events.push('save'); await add(entry) })
    let finish!: () => void
    client.kitchenReprint = vi.fn<KitchenReprintPort['kitchenReprint']>((_target, id, reason, entered) => { events.push('send'); expect(reason).toBe('Operator requested copy'); expect(entered).toBe('111111'); return new Promise<KitchenReprintResult>(resolve => { finish = () => resolve({ kind: 'queued', receipt: receipt(id) }) }) })
    render(<KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace>)
    await confirm()
    const form = screen.getByRole('form', { name: 'ยืนยันสำเนาครัวทีละรายการ' })
    expect(form.textContent).toContain('จำนวนตอนส่ง 3'); expect(form.textContent).toContain('โต๊ะตอนส่ง ORIGINAL'); expect(form.textContent).toContain('สถานีเดิม station'); expect(form.textContent).toContain('Original option ×2')
    fireEvent.submit(form); fireEvent.submit(form)
    await waitFor(() => expect(client.kitchenReprint).toHaveBeenCalledTimes(1)); expect(pin().value).toBe('')
    expect(events).toEqual(['save', 'send']); expect(JSON.stringify(vi.mocked(store.add).mock.calls)).not.toContain('111111')
    await act(async () => finish())
    await screen.findByText('สาขารับคำขอพิมพ์สำเนาแล้ว')
    expect(await store.load()).toBeNull(); expect(store.clear).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'ตรวจสถานะพิมพ์ครัวซ้ำ' }))
    await screen.findByText(/ไม่ทราบผล อาจมีกระดาษออกแล้ว/)
    expect(store.clear).toHaveBeenCalledTimes(1)
  })

  it('clears the PIN on rejection and requires a new PIN and new command on explicit retry', async () => {
    const client = port(), store = journal()
    vi.mocked(client.kitchenReprint).mockResolvedValueOnce({ kind: 'rejected', httpStatus: 401 })
    render(<KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace>)
    await confirm(); await userEvent.click(screen.getByRole('button', { name: 'ยืนยันพิมพ์สำเนารายการนี้' }))
    await screen.findByText('PIN ไม่ผ่าน กรุณายืนยันใหม่'); expect(pin().value).toBe('')
    const reason = screen.getByRole('textbox', { name: 'เหตุผลพิมพ์ครัวซ้ำ' }) as HTMLTextAreaElement
    expect(reason.value).toBe('Operator requested copy')
    expect(document.querySelector(`label[for="${reason.id}"]`)?.textContent).toBe('เหตุผลพิมพ์ครัวซ้ำ')
    await userEvent.clear(reason); await userEvent.type(reason, 'Operator retried after PIN rejection')
    expect(screen.getByRole('textbox', { name: 'เหตุผลพิมพ์ครัวซ้ำ' })).toBe(reason)
    expect((screen.getByRole('button', { name: 'ยืนยันพิมพ์สำเนารายการนี้' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.type(pin(), '222222'); await userEvent.click(screen.getByRole('button', { name: 'ยืนยันพิมพ์สำเนารายการนี้' }))
    await screen.findByText('สาขารับคำขอพิมพ์สำเนาแล้ว')
    const calls = vi.mocked(client.kitchenReprint).mock.calls
    expect(calls).toHaveLength(2); expect(calls[0][1]).not.toBe(calls[1][1]); expect(calls[1][3]).toBe('222222')
  })

  it('recovers a lost response with GET only after reload and displays Unknown without another POST', async () => {
    const client = port(), store = journal()
    vi.mocked(client.kitchenReprint).mockResolvedValue({ kind: 'uncertain', reason: 'network' })
    const view = render(<KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace>)
    await confirm(); await userEvent.click(screen.getByRole('button', { name: 'ยืนยันพิมพ์สำเนารายการนี้' }))
    await screen.findByText('ยังยืนยันผลคำขอพิมพ์ซ้ำไม่ได้ ห้ามสั่งซ้ำ'); expect((open() as HTMLButtonElement).disabled).toBe(true)
    const saved = await store.load(); expect(saved).not.toBeNull(); expect(JSON.stringify(saved)).not.toContain('111111'); expect(JSON.stringify(saved)).not.toContain('Operator requested copy')
    view.unmount()
    render(<KitchenReprintWorkspace port={client} journal={store}><p>History not selected</p></KitchenReprintWorkspace>)
    await screen.findByText(/ไม่ทราบผล อาจมีกระดาษออกแล้ว/)
    expect(client.kitchenReprint).toHaveBeenCalledTimes(1); expect(client.kitchenReprintStatus).toHaveBeenCalledTimes(1)
    expect(screen.queryByLabelText('PIN ผู้มีสิทธิ์พิมพ์ครัวซ้ำ')).toBeNull()
  })

  it.each(['notFound', 'foreign-target', 'network'] as const)('retains a pending request when status is %s and never resubmits', async fault => {
    const client = port(), store = journal({ formatVersion: 1, scope, commandRequestId: commandId, target })
    vi.mocked(client.kitchenReprintStatus).mockResolvedValue(fault === 'notFound' ? { kind: 'notFound' } : fault === 'network' ? { kind: 'unavailable', reason: 'network' } : { ...status(), value: { ...(status() as Extract<ReturnType<typeof status>, { kind: 'ok' }>).value, receipt: { ...receipt(), orderLineId: 'OTHER' } } } as QueryResult<KitchenReprintStatus>)
    render(<KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace>)
    await screen.findByText('ยังยืนยันผลคำขอพิมพ์ซ้ำไม่ได้ ห้ามสั่งซ้ำ')
    expect((open() as HTMLButtonElement).disabled).toBe(true); expect(store.clear).not.toHaveBeenCalled(); expect(client.kitchenReprint).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'ตรวจสถานะพิมพ์ครัวซ้ำ' })); await waitFor(() => expect(client.kitchenReprintStatus).toHaveBeenCalledTimes(2)); expect(await store.load()).not.toBeNull()
  })

  it('blocks sending if the recovery transaction fails and clears the entered PIN', async () => {
    const client = port(), store = journal(); vi.mocked(store.add).mockRejectedValue(new Error('Storage disabled'))
    render(<KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace>)
    await confirm(); await userEvent.click(screen.getByRole('button', { name: 'ยืนยันพิมพ์สำเนารายการนี้' }))
    await screen.findByText('ยังบันทึกข้อมูลกู้คำขอในเครื่องไม่ได้ จึงยังไม่ได้สั่งพิมพ์ซ้ำ')
    expect(pin().value).toBe(''); expect(client.kitchenReprint).not.toHaveBeenCalled()
  })

  it('clears confirmation on target navigation and ignores an old owner response', async () => {
    const client = port(), store = journal(); let finish!: (result: KitchenReprintResult) => void
    vi.mocked(client.kitchenReprint).mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const view = render(<KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace>)
    await confirm(); await userEvent.click(screen.getByRole('button', { name: 'ยืนยันพิมพ์สำเนารายการนี้' }))
    await waitFor(() => expect(client.kitchenReprint).toHaveBeenCalledOnce())
    view.rerender(<KitchenReprintWorkspace port={client} journal={store}><p>Another selection</p></KitchenReprintWorkspace>)
    expect(screen.queryByLabelText('PIN ผู้มีสิทธิ์พิมพ์ครัวซ้ำ')).toBeNull()
    const replacement = { ...port(), kitchenReprintScope: { ...scope, employeeId: 'OTHER' } }
    view.rerender(<KitchenReprintWorkspace port={replacement} journal={journal()}>{action}</KitchenReprintWorkspace>)
    await act(async () => finish({ kind: 'queued', receipt: receipt() }))
    expect(screen.queryByText('สาขารับคำขอพิมพ์สำเนาแล้ว')).toBeNull(); expect(await store.load()).not.toBeNull()
  })

  it('closing confirmation discards the PIN and legacy read-only ports expose no action', async () => {
    const client = port(), store = journal()
    const view = render(<KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace>)
    await confirm(); await userEvent.click(screen.getByRole('button', { name: 'ปิดการยืนยันพิมพ์ซ้ำ' }))
    await userEvent.click(open()); expect(pin().value).toBe('')
    view.rerender(<KitchenReprintWorkspace>{action}</KitchenReprintWorkspace>)
    expect(screen.queryByRole('button', { name: '🔒 พิมพ์ครัวซ้ำรายการนี้' })).toBeNull(); expect(client.kitchenReprint).not.toHaveBeenCalled()
  })

  it('ignores a delayed initial journal read after the journal owner is replaced', async () => {
    const client = port(), oldStore = journal(); let finish!: (entry: KitchenReprintRecoveryEntry | null) => void
    vi.mocked(oldStore.load).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const view = render(<KitchenReprintWorkspace port={client} journal={oldStore}>{action}</KitchenReprintWorkspace>)
    view.rerender(<KitchenReprintWorkspace port={client} journal={journal()}>{action}</KitchenReprintWorkspace>)
    await waitFor(() => expect((open() as HTMLButtonElement).disabled).toBe(false))
    await act(async () => finish({ formatVersion: 1, scope, commandRequestId: commandId, target }))
    expect(client.kitchenReprintStatus).not.toHaveBeenCalled(); expect(screen.queryByText(/มีคำขอพิมพ์ซ้ำรอตรวจผล/)).toBeNull()
  })

  it('ignores the first delayed effect read when StrictMode restarts the effect', async () => {
    const client = port(), store = journal(); let finish!: (entry: KitchenReprintRecoveryEntry | null) => void
    vi.mocked(store.load).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(<StrictMode><KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace></StrictMode>)
    await waitFor(() => expect((open() as HTMLButtonElement).disabled).toBe(false))
    await act(async () => finish({ formatVersion: 1, scope, commandRequestId: commandId, target }))
    expect(client.kitchenReprintStatus).not.toHaveBeenCalled()
  })

  it('allows a fresh action after a transient journal clear failure is resolved by another status read', async () => {
    const client = port(), store = journal({ formatVersion: 1, scope, commandRequestId: commandId, target })
    vi.mocked(store.clear).mockRejectedValueOnce(new Error('Transient storage failure'))
    render(<KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace>)
    await screen.findByText('ยังปรับข้อมูลกู้สถานะในเครื่องไม่ได้ กรุณาตรวจสถานะเดิมก่อนทำรายการใหม่')
    expect((open() as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'ตรวจสถานะพิมพ์ครัวซ้ำ' }))
    await userEvent.click(await screen.findByRole('button', { name: 'ปิดสถานะสำเนา' }))
    await waitFor(() => expect((open() as HTMLButtonElement).disabled).toBe(false))
    expect(await store.load()).toBeNull(); expect(client.kitchenReprint).not.toHaveBeenCalled()
  })

  it('does not send if secure command ID generation is unavailable', async () => {
    const client = port(), store = journal()
    render(<KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace>)
    await confirm()
    const random = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => { throw new Error('Unavailable') })
    try {
      await userEvent.click(screen.getByRole('button', { name: 'ยืนยันพิมพ์สำเนารายการนี้' }))
      await screen.findByText('ยังบันทึกข้อมูลกู้คำขอในเครื่องไม่ได้ จึงยังไม่ได้สั่งพิมพ์ซ้ำ')
      expect(pin().value).toBe(''); expect(client.kitchenReprint).not.toHaveBeenCalled(); expect(store.add).not.toHaveBeenCalled()
    } finally { random.mockRestore() }
  })
})

it('keeps the pending copy journal on status timeout and permits only a status GET on retry', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const client = port(), entry = { formatVersion: 1 as const, scope, commandRequestId: commandId, target }
    const store = journal(entry)
    let finish!: (result: QueryResult<KitchenReprintStatus>) => void
    const read = vi.mocked(client.kitchenReprintStatus)
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(<KitchenReprintWorkspace port={client} journal={store}>{action}</KitchenReprintWorkspace>)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    const retry = () => screen.getByRole('button', { name: 'ตรวจสถานะพิมพ์ครัวซ้ำ' }) as HTMLButtonElement
    await act(async () => { await vi.advanceTimersByTimeAsync(9999) })
    expect(retry().disabled).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(read.mock.calls[0][1]?.aborted).toBe(true)
    expect(screen.getByText('ยังยืนยันผลคำขอพิมพ์ซ้ำไม่ได้ ห้ามสั่งซ้ำ')).toBeTruthy()
    expect((open() as HTMLButtonElement).disabled).toBe(true)
    expect(retry().disabled).toBe(false)
    await act(async () => { finish(status()); await vi.advanceTimersByTimeAsync(10000) })
    expect(read).toHaveBeenCalledTimes(1)
    expect(store.clear).not.toHaveBeenCalled()
    expect(await store.load()).toEqual(entry)
    fireEvent.click(retry())
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(read.mock.calls.map(call => call[0])).toEqual([commandId, commandId])
    expect(store.clear).toHaveBeenCalledWith(commandId, target)
    expect(client.kitchenReprint).not.toHaveBeenCalled()
    expect(store.add).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})

describe('kitchen copy read interruptions', () => {
  const entry: KitchenReprintRecoveryEntry = { formatVersion: 1, scope, commandRequestId: commandId, target }
  const retry = 'อ่านคำขอพิมพ์ครัวซ้ำในเครื่องอีกครั้ง'
  const inspect = 'ตรวจสถานะพิมพ์ครัวซ้ำ'
  const dismiss = 'ปิดสถานะสำเนา'
  const accepted = 'สาขารับคำขอพิมพ์สำเนาแล้ว'
  const unavailable = 'ยังอ่านข้อมูลกู้คำขอพิมพ์ซ้ำในเครื่องไม่ได้ จึงยังสั่งพิมพ์ซ้ำไม่ได้'
  const unsent = 'ยังตรวจสอบคำขอที่บันทึกในเครื่องไม่ได้ จึงยังไม่ได้สั่งพิมพ์ซ้ำ'
  const warning = 'ยังปรับข้อมูลกู้สถานะในเครื่องไม่ได้ กรุณาตรวจสถานะเดิมก่อนทำรายการใหม่'
  const uncertain = 'ยังยืนยันผลคำขอพิมพ์ซ้ำไม่ได้ ห้ามสั่งซ้ำ'
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
  const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const view = (client: KitchenReprintPort, store: KitchenReprintJournal, show = true) =>
    <KitchenReprintWorkspace port={client} journal={store}>{show && action}</KitchenReprintWorkspace>
  function deferred<T>() {
    let resolve!: (value: T) => void, reject!: (error: Error) => void
    const promise = new Promise<T>((success, failure) => { resolve = success; reject = failure })
    return { promise, resolve, reject }
  }
  function submit() {
    fireEvent.click(open())
    expect(pin().value).toBe('')
    fireEvent.change(screen.getByLabelText('เหตุผลพิมพ์ครัวซ้ำ'), { target: { value: 'One line' } })
    fireEvent.change(pin(), { target: { value: '123456' } })
    fireEvent.submit(pin().closest('form')!)
  }
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
  afterEach(() => { vi.useRealTimers() })

  it.each(['resolve', 'reject'])('bounds the initial read, ignoring its late %s after an explicit reread', async mode => {
    const client = port(), store = journal()
    const late = deferred<typeof entry | null>()
    vi.mocked(store.load).mockReturnValueOnce(late.promise)
    render(view(client, store))
    await tick(9999)
    expect(screen.getByText('กำลังอ่านคำขอพิมพ์ซ้ำที่ค้างอยู่')).toBeTruthy()
    expect((open() as HTMLButtonElement).disabled).toBe(true)
    await tick(1)
    expect(screen.getByText(unavailable)).toBeTruthy()
    fireEvent.click(button(retry))
    await tick()
    expect((open() as HTMLButtonElement).disabled).toBe(false)
    if (mode === 'resolve') late.resolve(entry)
    else late.reject(new Error('Delayed browser error'))
    await tick(10001)
    expect(store.load).toHaveBeenCalledTimes(2)
    expect(client.kitchenReprintStatus).not.toHaveBeenCalled()
    expect(client.kitchenReprint).not.toHaveBeenCalled()
    expect(store.clear).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each(['throw', 'reject', 'malformed', 'owner', 'scope'])('blocks a %s journal until reread and recovers the original via GET only', async mode => {
    const client = port(), store = journal(entry), read = vi.mocked(store.load)
    if (mode === 'throw') read.mockImplementationOnce(() => { throw new Error('Denied') })
    if (mode === 'reject') read.mockRejectedValueOnce(new Error('Blocked'))
    if (mode === 'malformed') read.mockResolvedValueOnce({ ...entry, target: { ...target, orderLineId: '' } })
    if (mode === 'owner') read.mockResolvedValueOnce({ ...entry, scope: { ...scope, employeeId: 'other' } })
    if (mode === 'scope') read.mockResolvedValueOnce({ ...entry, scope: { ...scope, deviceId: 'other' } })
    render(view(client, store))
    await tick()
    expect(screen.getByText(unavailable)).toBeTruthy()
    expect((open() as HTMLButtonElement).disabled).toBe(true)
    expect(client.kitchenReprintStatus).not.toHaveBeenCalled()
    expect(store.clear).not.toHaveBeenCalled()
    fireEvent.click(button(retry))
    await tick()
    expect(screen.getByText(accepted)).toBeTruthy()
    expect(client.kitchenReprintStatus).toHaveBeenCalledTimes(1)
    expect(store.clear).toHaveBeenCalledWith(commandId, target)
    expect(client.kitchenReprint).not.toHaveBeenCalled()
  })

  it('bounds every local retry independently and discards a late empty result during the status read', async () => {
    const client = port(), store = journal(entry)
    const stale = deferred<null>(), response = deferred<QueryResult<KitchenReprintStatus>>()
    vi.mocked(store.load).mockRejectedValueOnce(new Error('Storage unavailable')).mockReturnValueOnce(stale.promise)
    vi.mocked(client.kitchenReprintStatus).mockReturnValueOnce(response.promise)
    render(view(client, store))
    await tick()
    fireEvent.click(button(retry))
    await tick(10000)
    fireEvent.click(button(retry))
    await tick()
    stale.resolve(null)
    await tick(9999)
    expect(button(inspect).disabled).toBe(true)
    expect((open() as HTMLButtonElement).disabled).toBe(true)
    await tick(1)
    expect(screen.getByText(uncertain)).toBeTruthy()
    response.resolve(status())
    await tick()
    expect(store.clear).not.toHaveBeenCalled()
    expect(button(inspect).disabled).toBe(false)
    expect(client.kitchenReprint).not.toHaveBeenCalled()
  })

  it.each(['reject', 'throw', 'timeout'])('keeps the PIN transient and never sends after a %s at reservation readback', async mode => {
    const client = port(), store = journal()
    render(view(client, store))
    await tick()
    const late = deferred<typeof entry | null>()
    const load = vi.mocked(store.load)
    if (mode === 'timeout') load.mockReturnValueOnce(late.promise)
    if (mode === 'reject') load.mockRejectedValueOnce(new Error('Storage'))
    if (mode === 'throw') load.mockImplementationOnce(() => { throw new Error('Storage') })
    submit()
    await tick(10000)
    expect(screen.getByText(unsent)).toBeTruthy()
    const command = vi.mocked(store.add).mock.calls[0][0]
    expect(Object.keys(command).sort()).toEqual(['commandRequestId', 'target'])
    late.resolve({ ...entry, ...command })
    await tick()
    expect(client.kitchenReprint).not.toHaveBeenCalled()
    fireEvent.click(button(retry))
    await tick()
    expect(client.kitchenReprintStatus).not.toHaveBeenCalled()
    expect(await store.load()).toBeNull()
    expect((open() as HTMLButtonElement).disabled).toBe(false)
    submit()
    await tick()
    expect(client.kitchenReprint).toHaveBeenCalledTimes(1)
    expect(vi.mocked(client.kitchenReprint).mock.calls[0][1]).not.toBe(command.commandRequestId)
  })

  it.each(Object.keys(target) as Array<keyof KitchenReprintTarget>)('does not send when the readback has a different %s for the same ID', async field => {
    const client = port(), store = journal()
    render(view(client, store))
    await tick()
    const load = store.load
    store.load = async () => {
      const saved = (await load())!
      return { ...saved, target: { ...saved.target, [field]: 'other' } }
    }
    submit()
    await tick()
    expect(client.kitchenReprint).not.toHaveBeenCalled()
    expect(store.clear).not.toHaveBeenCalled()
    expect(screen.getByText(unsent)).toBeTruthy()
    expect((open() as HTMLButtonElement).disabled).toBe(true)
  })

  it.each(['queued', 'rejected', 'observed'])('preserves a %s result through failed cleanup and retries only local cleanup', async mode => {
    const client = port(), store = journal(mode === 'observed' ? entry : null)
    if (mode === 'rejected') vi.mocked(client.kitchenReprint).mockResolvedValue({ kind: 'rejected', httpStatus: 401 })
    vi.mocked(store.clear).mockRejectedValueOnce(new Error('Storage failure'))
    render(view(client, store))
    await tick()
    if (mode !== 'observed') { submit(); await tick() }
    expect(screen.getByText(mode === 'rejected' ? 'PIN ไม่ผ่าน กรุณายืนยันใหม่' : accepted)).toBeTruthy()
    expect(screen.getByText(warning)).toBeTruthy()
    expect(screen.queryByText(uncertain)).toBeNull()
    expect((open() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(button(retry))
    await tick()
    expect(screen.queryByText(warning)).toBeNull()
    expect(store.clear).toHaveBeenCalledTimes(2)
    expect(await store.load()).toBeNull()
    if (mode !== 'rejected') fireEvent.click(button(dismiss))
    expect((open() as HTMLButtonElement).disabled).toBe(false)
    expect(client.kitchenReprint).toHaveBeenCalledTimes(mode === 'observed' ? 0 : 1)
    expect(client.kitchenReprintStatus).toHaveBeenCalledTimes(mode === 'observed' ? 1 : 0)
  })

  it.each(['lock', 'client', 'journal', 'employee'])('ignores a late status after %s, even when abort is ignored', async change => {
    const client = port(), store = journal(entry)
    const late = deferred<QueryResult<KitchenReprintStatus>>()
    vi.mocked(client.kitchenReprintStatus).mockReturnValueOnce(late.promise)
    const mounted = render(view(client, store))
    await tick()
    const signal = vi.mocked(client.kitchenReprintStatus).mock.calls[0][1]!
    if (change === 'lock') mounted.unmount()
    if (change === 'journal') mounted.rerender(view(client, journal()))
    if (change === 'client') mounted.rerender(view(port(), journal()))
    if (change === 'employee') mounted.rerender(view({ ...port(), kitchenReprintScope: { ...scope, employeeId: 'other' } }, journal()))
    expect(signal.aborted).toBe(true)
    late.resolve(status())
    await tick()
    expect(screen.queryByText(accepted)).toBeNull()
    expect(screen.queryByText(uncertain)).toBeNull()
    expect(store.clear).not.toHaveBeenCalled()
    expect(await store.load()).toEqual(entry)
    expect(client.kitchenReprint).not.toHaveBeenCalled()
  })

  it.each(['lock', 'selection', 'client'])('does not send after %s during the pre-send read and releases only the unsent reservation', async change => {
    const client = port(), store = journal()
    const mounted = render(view(client, store))
    await tick()
    const late = deferred<typeof entry | null>()
    vi.mocked(store.load).mockReturnValueOnce(late.promise)
    submit()
    await tick()
    const saved = await store.load()
    expect(saved).not.toBeNull()
    if (change === 'lock') mounted.unmount()
    if (change === 'client') mounted.rerender(view(port(), journal()))
    if (change === 'selection') mounted.rerender(view(client, store, false))
    await tick()
    expect(await store.load()).toBeNull()
    late.resolve(saved)
    await tick()
    expect(client.kitchenReprint).not.toHaveBeenCalled()
    expect(client.kitchenReprintStatus).not.toHaveBeenCalled()
    expect(screen.queryByText(accepted)).toBeNull()
    expect(screen.queryByLabelText('PIN ผู้มีสิทธิ์พิมพ์ครัวซ้ำ')).toBeNull()
  })

  it('keeps a pending command on lock during POST, even if the old transport reports acceptance', async () => {
    const client = port(), store = journal()
    const late = deferred<KitchenReprintResult>()
    vi.mocked(client.kitchenReprint).mockReturnValue(late.promise)
    const mounted = render(view(client, store))
    await tick()
    submit()
    await tick()
    const [, id, , , signal] = vi.mocked(client.kitchenReprint).mock.calls[0]
    mounted.unmount()
    expect(signal!.aborted).toBe(true)
    late.resolve({ kind: 'queued', receipt: receipt(id) })
    await tick()
    expect(store.clear).not.toHaveBeenCalled()
    expect((await store.load())?.commandRequestId).toBe(id)
    vi.mocked(client.kitchenReprintStatus).mockResolvedValue(status(id))
    render(view(client, store))
    await tick()
    expect(screen.getByText(accepted)).toBeTruthy()
    expect(client.kitchenReprint).toHaveBeenCalledTimes(1)
    expect(client.kitchenReprintStatus).toHaveBeenCalledTimes(1)
  })

  it.each(['add', 'post', 'clear'])('does not use the read deadline to abandon a slow %s', async mode => {
    const client = port(), store = journal()
    const wait = deferred<void>(), add = store.add, clear = store.clear
    if (mode === 'add') store.add = async command => { await wait.promise; await add(command) }
    if (mode === 'post') vi.mocked(client.kitchenReprint).mockImplementation(async (_target, id) => {
      await wait.promise
      return { kind: 'queued', receipt: receipt(id) }
    })
    if (mode === 'clear') store.clear = async (id, original) => { await wait.promise; await clear(id, original) }
    render(view(client, store))
    await tick()
    submit()
    await tick(30001)
    expect((open() as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
    if (mode === 'add') expect(client.kitchenReprint).not.toHaveBeenCalled()
    if (mode === 'post') expect(vi.mocked(client.kitchenReprint).mock.calls[0][4]?.aborted).toBe(false)
    if (mode === 'clear') expect(screen.getByText(accepted)).toBeTruthy()
    wait.resolve()
    await tick()
    expect(client.kitchenReprint).toHaveBeenCalledTimes(1)
    expect(screen.getByText(accepted)).toBeTruthy()
    expect(await store.load()).toBeNull()
  })

  it.each(['timeout', 'absent', 'changed', 'foreign'])('retains the confirmed copy and last observation after a %s on refresh', async mode => {
    const client = port(), store = journal(entry)
    render(view(client, store))
    await tick()
    const read = vi.mocked(client.kitchenReprintStatus)
    const late = deferred<QueryResult<KitchenReprintStatus>>()
    if (mode === 'timeout') read.mockReturnValueOnce(late.promise)
    else if (mode === 'absent') read.mockResolvedValueOnce({ kind: 'notFound' })
    else {
      const observed = status(commandId, 'PrintDispatched')
      if (observed.kind !== 'ok') throw new Error('Invalid fixture')
      if (mode === 'changed') observed.value.receipt.queuedAt = '2026-11-28T01:10:10Z'
      else observed.value.receipt.originalPrintJobId = 'other'
      read.mockResolvedValueOnce(observed)
    }
    fireEvent.click(button(inspect))
    await tick(10000)
    late.resolve(status(commandId, 'PrintDispatched'))
    await tick()
    expect(screen.getByText(accepted)).toBeTruthy()
    expect(screen.getByText(/ไม่ทราบผล อาจมีกระดาษออกแล้ว/)).toBeTruthy()
    expect(screen.getByText(/ยังอ่านสถานะล่าสุดไม่ได้/)).toBeTruthy()
    expect(screen.queryByText(uncertain)).toBeNull()
    expect(client.kitchenReprint).not.toHaveBeenCalled()
    expect(store.clear).toHaveBeenCalledTimes(1)
    read.mockResolvedValueOnce(status(commandId, 'PrintDispatched'))
    fireEvent.click(button(inspect))
    await tick()
    expect(screen.getByText(/ส่งข้อมูลแล้ว ไม่ใช่การยืนยันว่ากระดาษออก/)).toBeTruthy()
    expect(store.clear).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('rechecks a replacement independently instead of applying the old outcome to another target', async () => {
    const client = port(), store = journal(entry)
    const response = deferred<QueryResult<KitchenReprintStatus>>()
    vi.mocked(client.kitchenReprintStatus).mockReturnValueOnce(response.promise)
    render(view(client, store))
    await tick()
    const replacement = { commandRequestId: commandId, target: { ...target, orderLineId: 'other' } }
    await store.clear(commandId, target)
    await store.add(replacement)
    response.resolve(status())
    await tick()
    expect(screen.getByText(accepted)).toBeTruthy()
    expect(screen.getByText(warning)).toBeTruthy()
    expect(await store.load()).toEqual({ ...entry, ...replacement })
    fireEvent.click(button(retry))
    await tick()
    expect(screen.getByText(uncertain)).toBeTruthy()
    expect(screen.queryByText(accepted)).toBeNull()
    expect(client.kitchenReprintStatus).toHaveBeenCalledTimes(2)
    expect(client.kitchenReprint).not.toHaveBeenCalled()
    expect(await store.load()).toEqual({ ...entry, ...replacement })
    expect((open() as HTMLButtonElement).disabled).toBe(true)
  })

  it('recovers a competing reservation after add fails without clearing it or resending on a missing result', async () => {
    const client = port(), store = journal()
    render(view(client, store))
    await tick()
    await store.add({ commandRequestId: commandId, target })
    vi.mocked(client.kitchenReprintStatus).mockResolvedValue({ kind: 'notFound' })
    submit()
    await tick()
    expect(pin().value).toBe('')
    expect(pin().disabled).toBe(true)
    fireEvent.click(button(retry))
    await tick()
    expect(screen.getByText(uncertain)).toBeTruthy()
    expect(client.kitchenReprintStatus).toHaveBeenCalledWith(commandId, expect.any(AbortSignal))
    expect(client.kitchenReprint).not.toHaveBeenCalled()
    expect(await store.load()).toEqual(entry)
    expect(store.clear).not.toHaveBeenCalled()
  })

  it('allows closing a blocked prompt without enabling a new command until local state is checked', async () => {
    const client = port(), store = journal()
    vi.mocked(store.add).mockRejectedValueOnce(new Error('Storage denied'))
    render(view(client, store))
    await tick()
    submit()
    await tick()
    expect(pin().disabled).toBe(true)
    fireEvent.click(button('ปิดการยืนยันพิมพ์ซ้ำ'))
    expect(screen.queryByLabelText('PIN ผู้มีสิทธิ์พิมพ์ครัวซ้ำ')).toBeNull()
    expect((open() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(button(retry))
    await tick()
    expect((open() as HTMLButtonElement).disabled).toBe(false)
    expect(client.kitchenReprint).not.toHaveBeenCalled()
  })

  it('keeps confirmation when another tab has completed cleanup and no new entry exists', async () => {
    const client = port(), store = journal(entry)
    vi.mocked(store.clear).mockRejectedValueOnce(new Error('Unavailable'))
    render(view(client, store))
    await tick()
    await store.clear(commandId, target)
    fireEvent.click(button(retry))
    await tick()
    expect(screen.getByText(accepted)).toBeTruthy()
    expect(screen.queryByText(warning)).toBeNull()
    expect(store.clear).toHaveBeenCalledTimes(2)
    expect(client.kitchenReprintStatus).toHaveBeenCalledTimes(1)
    expect(client.kitchenReprint).not.toHaveBeenCalled()
  })

  it('never treats a replaced entry as the original unsent reservation', async () => {
    const client = port(), store = journal()
    render(view(client, store))
    await tick()
    vi.mocked(store.load).mockRejectedValueOnce(new Error('Cannot verify saved target'))
    submit()
    await tick()
    const saved = (await store.load())!
    await store.clear(saved.commandRequestId, target)
    const replacement = { commandRequestId: saved.commandRequestId, target: { ...target, orderLineId: 'other' } }
    await store.add(replacement)
    vi.mocked(client.kitchenReprintStatus).mockResolvedValue({ kind: 'notFound' })
    fireEvent.click(button(retry))
    await tick()
    expect(store.clear).toHaveBeenCalledTimes(1)
    expect(await store.load()).toEqual({ ...entry, ...replacement })
    expect(client.kitchenReprintStatus).toHaveBeenCalledTimes(1)
    expect(client.kitchenReprint).not.toHaveBeenCalled()
    expect(screen.getByText(uncertain)).toBeTruthy()
  })
})
