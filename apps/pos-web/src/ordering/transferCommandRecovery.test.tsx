import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import type { NoticeCopyIntent, NoticeCopyReceipt } from '../api/noticeReprintContracts.ts'
import type { TransferItemsRequest, TransferItemsReceipt } from '../api/transferItemsContracts.ts'
import { TransferItemsRejected } from '../api/transferItemsContracts.ts'
import { NoticeReprint } from './NoticeReprint.tsx'
import { TransferItems } from './TransferItems.tsx'
import { createTransferItemsJournal } from './transferItemsJournal.ts'
import { createNoticeCopyJournal } from './noticeReprintJournal.ts'
import { previewDetail } from './preview.ts'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'STAFF', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const target = { requestId: 'MOVE', tableSessionId: 'SOURCE', printJobId: 'ORIGINAL' }
const commandRequestId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const transfer: TransferItemsRequest = {
  schemaVersion: 1, commandRequestId, sourceSessionId: 'SOURCE', sourceVersion: 2, destinationSessionId: 'DESTINATION', destinationVersion: 7,
  reason: 'Move guests', items: [{ orderLineId: 'LINE', quantity: 2, notifyQuantity: 1 }], previewToken: 'A'.repeat(64),
}
const copy: NoticeCopyIntent = { schemaVersion: 1, commandRequestId, reason: 'Checked', printerInspected: true, duplicateRiskAccepted: true }
const amount = (value: number) => ({ itemGrossAmount: value, lineDiscountAmount: 0, billDiscountAmount: 0, serviceChargeAmount: 0, vatInclusiveAmount: 0, roundingAdjustment: 0, amountDue: value })
function moved(body: TransferItemsRequest): TransferItemsReceipt {
  return { schemaVersion: 1, committedAt: '2026-12-06T00:00:00Z', sourceVersion: body.sourceVersion + 1, destinationVersion: body.destinationVersion + 1,
    preview: { schemaVersion: 1, commandRequestId: body.commandRequestId, branchId: identity.branchId,
      sourceSessionId: body.sourceSessionId, destinationSessionId: body.destinationSessionId, sourceTableId: 'A01', destinationTableId: 'A02',
      sourceVersion: body.sourceVersion, destinationVersion: body.destinationVersion, sourceBefore: amount(30), sourceAfter: amount(10),
      destinationBefore: amount(0), destinationAfter: amount(20), previewToken: 'A'.repeat(64),
      lines: [{ sourceOrderLineId: 'LINE', destinationOrderLineId: 'NEW', displayName: 'Test', availableQuantity: 3, movedQuantity: 2, remainingQuantity: 1,
        originalDiscountRequested: null, remainingDiscountAllocation: null, movedDiscountAllocation: null }] } }
}
function queued(body: NoticeCopyIntent): NoticeCopyReceipt {
  return { schemaVersion: 1, commandRequestId: body.commandRequestId, branchId: identity.branchId, moveRequestId: target.requestId,
    tableSessionId: target.tableSessionId, originalPrintJobId: target.printJobId, reprintPrintJobId: 'NEW', transferEventId: 'TRF-000001',
    targetStationId: null, queuedAt: '2026-12-06T00:00:00Z' }
}
function source() {
  const detail = previewDetail('SOURCE', 'A01'), batch = detail.batches[0]!
  return { ...detail, session: { ...detail.session, status: 'Ordering' as const, tableVersion: 2 }, hasOpenCancellationRequest: false,
    batches: [{ ...batch, lines: [{ ...batch.lines[0]!, orderLineId: 'LINE', displayName: 'Test', originalQuantity: 3, activeQuantity: 3, status: 'Active' as const, productionStationId: 'KITCHEN' }] }] }
}
const button = (name: string) => screen.getByRole('button', { name })
const find = (name: string) => screen.findByRole('button', { name })
const none = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull()
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const labels = {
  transfer: { send: 'ยืนยันย้ายรายการตามยอดนี้', retry: 'ยืนยันส่งคำสั่งย้ายรายการเดิมซ้ำ', read: 'ตรวจผลย้ายรายการเดิม', reread: 'อ่านคำขอย้ายรายการอีกครั้ง' },
  copy: { send: 'ยืนยันสร้างงานสำเนาใหม่', retry: 'ส่งคำสั่งสำเนาเดิมอีกครั้ง', read: 'ตรวจสถานะคำสั่งสำเนาเดิม', reread: 'อ่านคำขอสำเนาอีกครั้ง' },
}
function setup(kind: keyof typeof labels) {
  const factory = new IDBFactory(), base = createOrderingClient(identity), scope = base.noticeReprintScope
  const moves = createTransferItemsJournal(scope, factory), copies = createNoticeCopyJournal(scope, target, factory)
  const move = vi.fn(base.commitTransferItems).mockImplementation(async intent => moved(intent))
  const queue = vi.fn(base.queueNoticeReprint).mockImplementation(async (_target, intent) => queued(intent))
  const lookup = vi.fn(base.readTransferItems).mockResolvedValue({ kind: 'ok', value: moved(transfer) })
  const status = vi.fn(base.noticeReprintStatus).mockResolvedValue({ kind: 'ok', value: { receipt: queued(copy), status: 'Unknown', attemptCount: 1 } })
  const tables = vi.fn(base.activeTables).mockResolvedValue({ kind: 'ok', value: { schemaVersion: 1, includesAvailableTables: false,
    sessions: [{ tableSessionId: 'DESTINATION', tableId: 'A02', status: 'Ordering', tableVersion: 7 }] } })
  const preview = vi.fn(base.previewTransferItems).mockImplementation(async request => moved(request).preview)
  const client = { ...base, commitTransferItems: move, queueNoticeReprint: queue, readTransferItems: lookup, noticeReprintStatus: status, activeTables: tables, previewTransferItems: preview }
  const refresh = vi.fn(), moving = kind === 'transfer', { send, retry, read, reread } = labels[kind]
  const panel = (owner = client, storage = factory, version = 2) => moving
    ? <TransferItems port={{ client: owner, factory: storage }} detail={{ ...source(), session: { ...source().session, tableVersion: version } }} refresh={refresh} />
    : <NoticeReprint client={owner} target={target} factory={storage} />
  const reserve = (reason?: string, id = commandRequestId) => moving
    ? moves.add({ ...transfer, reason: reason ?? transfer.reason, commandRequestId: id })
    : copies.add({ ...copy, reason: reason ?? copy.reason, commandRequestId: id })
  const remove = () => moving ? moves.clear(transfer) : copies.clear(copy)
  const journal = moving ? moves : copies
  const post = moving ? move : queue, get = moving ? lookup : status
  async function prepare() {
    if (moving) {
      await screen.findByRole('option', { name: 'A02' })
      change('โต๊ะรับรายการ', 'DESTINATION'); change('เหตุผลย้ายรายการ', transfer.reason)
      change('จำนวนย้ายรายการ 1', '2'); change('จำนวนแจ้งสถานีรายการ 1', '1')
      fireEvent.click(button('แสดงยอดทั้งสองโต๊ะก่อนย้าย'))
      await find(send)
    } else {
      change('เหตุผลพิมพ์สำเนาใบแจ้งย้าย', copy.reason)
      for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box)
    }
    await waitFor(() => expect(button(send).hasAttribute('disabled')).toBe(false))
  }
  return { factory, moves, copies, panel, reserve, remove, journal, client, move, queue, lookup, status, refresh, post, get, prepare, preview, send, retry, read, reread }
}

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); sessionStorage.clear() })

describe.each(['transfer', 'copy'] as const)('%s command recovery', kind => {
  it.each(['absent', 'changed', 'unavailable'])('blocks replay when the saved reservation is %s without modifying the record', async mode => {
    const { factory, panel, reserve, remove, journal, post, get, retry, reread, read } = setup(kind)
    await reserve(); render(panel())
    const replay = await find(retry)
    if (mode === 'unavailable') vi.spyOn(factory, 'open').mockImplementationOnce(() => { throw new Error('Denied') })
    else { await remove(); if (mode === 'changed') await reserve('Different request') }
    fireEvent.click(replay)
    await find(reread)
    expect(post).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled()
    none(retry)
    expect((await journal.load())?.reason).toBe(mode === 'absent' ? undefined : mode === 'changed' ? 'Different request' : kind === 'transfer' ? transfer.reason : copy.reason)
    if (mode === 'absent') await reserve()
    fireEvent.click(button(reread))
    if (mode === 'changed') {
      await waitFor(() => expect(button(reread).hasAttribute('disabled')).toBe(false))
      none(retry); none(read)
    } else await find(read)
    expect(post).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled()
  })

  it.each(['client', 'storage'])('revokes an unfinished confirmation on same-identity %s replacement', async mode => {
    const { panel, prepare, send, post, client, factory } = setup(kind)
    const view = render(panel()); await prepare()
    view.rerender(panel(mode === 'client' ? { ...client } : client, mode === 'storage' ? new IDBFactory() : factory))
    if (kind === 'transfer') {
      await screen.findByRole('option', { name: 'A02' })
      none(send)
      expect((screen.getByLabelText('เหตุผลย้ายรายการ') as HTMLInputElement).value).toBe('')
    } else {
      expect(screen.getAllByRole('checkbox').every(box => !(box as HTMLInputElement).checked)).toBe(true)
      expect((screen.getByLabelText('เหตุผลพิมพ์สำเนาใบแจ้งย้าย') as HTMLTextAreaElement).value).toBe('')
      expect(button(send).hasAttribute('disabled')).toBe(true)
    }
    expect(post).not.toHaveBeenCalled()
  })

  it('discards the draft and offers local recovery after a competing tab wins the reservation', async () => {
    const { panel, reserve, journal, prepare, post, get, reread, send, read } = setup(kind)
    render(panel()); await prepare()
    await reserve('Other tab')
    fireEvent.click(button(send)); fireEvent.click(await find(reread))
    await find(read)
    expect(screen.getByText(/Other tab/)).toBeDefined()
    expect((await journal.load())?.reason).toBe('Other tab')
    expect(post).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled()
    none(send)
  })

  it.each(['post', 'lookup'])('retains the confirmed %s outcome on a cleanup failure and retries only the local delete', async via => {
    const { factory, panel, reserve, journal, post, get, refresh, reread, retry, read, send, client } = setup(kind)
    await reserve()
    const view = render(panel())
    const buttonToClick = await find(via === 'post' ? retry : read)
    const open = factory.open.bind(factory)
    const spy = vi.spyOn(factory, 'open').mockImplementation((name, version) => {
      if (get.mock.calls.length || post.mock.calls.length) throw new Error('Cannot delete')
      return open(name, version)
    })
    fireEvent.click(buttonToClick)
    await find(reread)
    if (kind === 'transfer') { expect(refresh).toHaveBeenCalledOnce(); view.rerender(panel(client, factory, 3)) }
    const confirmed = kind === 'transfer' ? /ย้ายรายการแล้ว/ : via === 'post' ? /บันทึกงานสำเนาแล้ว: PrintQueued/ : /บันทึกงานสำเนาแล้ว: Unknown/
    expect(screen.getByText(confirmed)).toBeDefined()
    none(retry); none(read); none(send)
    fireEvent.click(button(reread))
    await waitFor(() => expect(button(reread).hasAttribute('disabled')).toBe(false))
    expect(screen.getByText(confirmed)).toBeDefined(); none(retry)
    spy.mockRestore()
    expect((await journal.load())?.commandRequestId).toBe(commandRequestId)
    fireEvent.click(button(reread))
    await waitFor(() => none(reread))
    expect(await journal.load()).toBeNull()
    expect(get).toHaveBeenCalledTimes(via === 'post' ? 0 : 1)
    expect(post).toHaveBeenCalledTimes(via === 'post' ? 1 : 0)
    if (kind === 'transfer') expect(refresh).toHaveBeenCalledOnce()
    else expect(screen.getByText(confirmed)).toBeDefined()
  })
})

function held<T>() {
  let release!: (value: T) => void
  const promise = new Promise<T>(resolve => { release = resolve })
  return { promise, release }
}

// Delay delivery of a real open success, independently of the application's AbortSignal.
function holdOpen(factory: IDBFactory, skip = 0) {
  const opened = held<void>(), proceed = held<void>(), original = factory.open.bind(factory)
  const spy = vi.spyOn(factory, 'open')
  for (let n = 0; n < skip; n++) spy.mockImplementationOnce(original)
  spy.mockImplementationOnce((name, version) => {
    const request = original(name, version)
    request.addEventListener('success', event => {
      event.stopImmediatePropagation()
      opened.release()
      void proceed.promise.then(() => request.onsuccess?.call(request, event))
    })
    return request
  })
  return { opened: opened.promise, resume: () => proceed.release() }
}

const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

describe.each(['transfer', 'copy'] as const)('%s read deadlines and owner changes', kind => {
  it.each(['new', 'replay'])('requires a completed local read before the %s POST, even after a late successful open', async mode => {
    const { factory, panel, reserve, prepare, journal, send, retry, read, reread, post, get } = setup(kind)
    if (mode === 'replay') await reserve()
    render(panel())
    if (mode === 'new') await prepare()
    const action = await find(mode === 'new' ? send : retry)
    const pause = holdOpen(factory, mode === 'new' ? 1 : 0)
    fakeClock()
    await act(async () => { fireEvent.click(action); await pause.opened })
    const saved = await journal.load()
    expect(saved?.reason).toBe(kind === 'transfer' ? transfer.reason : copy.reason)
    await tick(9_999)
    none(reread)
    await tick(1)
    expect(button(reread).hasAttribute('disabled')).toBe(false)
    none(retry)
    await act(async () => { pause.resume(); await journal.load() })
    expect(await journal.load()).toEqual(saved)
    expect(post).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled()
    vi.useRealTimers()
    fireEvent.click(button(reread))
    await find(read)
    expect(post).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled()
    fireEvent.click(button(retry))
    await waitFor(() => expect(post).toHaveBeenCalledOnce())
    const args = post.mock.calls[0]!
    expect(args[kind === 'transfer' ? 0 : 1]).toEqual(saved)
    await waitFor(async () => expect(await journal.load()).toBeNull())
  })

  it('compares the original reservation with a competing same-ID payload before the first POST', async () => {
    const { factory, panel, prepare, journal, moves, copies, send, reread, read, retry, post, get } = setup(kind)
    render(panel()); await prepare()
    const pause = holdOpen(factory, 1)
    await act(async () => { fireEvent.click(button(send)); await pause.opened })
    if (kind === 'transfer') {
      const original = (await moves.load())!
      await moves.clear(original)
      await moves.add({ ...original, items: original.items.map(item => ({ ...item, notifyQuantity: 0 })) })
    } else {
      const original = (await copies.load())!
      await copies.clear(original)
      await copies.add({ ...original, reason: 'Changed declaration' })
    }
    const replacement = await journal.load()
    await act(async () => { pause.resume() })
    fireEvent.click(await find(reread))
    await waitFor(() => expect(button(reread).hasAttribute('disabled')).toBe(false))
    none(retry); none(read); none(send)
    expect(await journal.load()).toEqual(replacement)
    expect(post).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled()
  })

  it('keeps a reservation write in progress beyond the read deadline and prevents a second submission', async () => {
    const { factory, panel, prepare, journal, send, reread, post, get } = setup(kind)
    render(panel()); await prepare()
    const action = button(send), pause = holdOpen(factory)
    fakeClock()
    await act(async () => { fireEvent.click(action); fireEvent.click(action); await pause.opened })
    await tick(30_000)
    none(send); none(reread)
    expect(post).not.toHaveBeenCalled()
    vi.useRealTimers()
    await act(async () => { pause.resume() })
    await waitFor(() => expect(post).toHaveBeenCalledOnce())
    await waitFor(async () => expect(await journal.load()).toBeNull())
    expect(get).not.toHaveBeenCalled()
  })

  it('keeps a stale write local when the owner is replaced before the reservation read returns', async () => {
    const { factory, panel, prepare, journal, send, retry, client, post, get } = setup(kind)
    const view = render(panel()); await prepare()
    const pause = holdOpen(factory, 1)
    await act(async () => { fireEvent.click(button(send)); await pause.opened })
    const saved = await journal.load()
    expect(saved).not.toBeNull()
    view.rerender(panel({ ...client }))
    await find(retry)
    await act(async () => { pause.resume(); await journal.load() })
    expect(post).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled()
    expect(await journal.load()).toEqual(saved)
    expect(button(retry).hasAttribute('disabled')).toBe(false)
  })

  it('does not time out a POST and ignores its late receipt after same-employee login', async () => {
    const { panel, reserve, journal, retry, read, post, move, queue, refresh, client, get } = setup(kind)
    const reply = held<void>()
    move.mockImplementationOnce(async intent => { await reply.promise; return moved(intent) })
    queue.mockImplementationOnce(async (_, intent) => { await reply.promise; return queued(intent) })
    await reserve()
    const view = render(panel())
    fireEvent.click(await find(retry))
    await waitFor(() => expect(post).toHaveBeenCalledOnce())
    const signal = post.mock.calls[0]!.at(-1) as AbortSignal
    fakeClock()
    await tick(30_000)
    expect(signal.aborted).toBe(false)
    expect(button(retry).hasAttribute('disabled')).toBe(true)
    fireEvent.click(button(retry)); fireEvent.click(button(read))
    expect(get).not.toHaveBeenCalled(); expect(post).toHaveBeenCalledOnce()
    vi.useRealTimers()
    view.rerender(panel({ ...client }))
    expect(signal.aborted).toBe(true)
    await find(read)
    await act(async () => { reply.release() })
    expect(await journal.load()).toEqual(kind === 'transfer' ? transfer : copy)
    expect(refresh).not.toHaveBeenCalled()
    expect(screen.queryByText(/ย้ายรายการแล้ว|บันทึกงานสำเนาแล้ว/)).toBeNull()
    expect(button(read).hasAttribute('disabled')).toBe(false)
  })

  it('keeps the verified observation when a competing tab changes only the reason during GET', async () => {
    const { panel, reserve, remove, journal, retry, read, reread, post, lookup, status, get } = setup(kind)
    const reply = held<void>()
    lookup.mockImplementationOnce(async () => { await reply.promise; return { kind: 'ok', value: moved(transfer) } })
    status.mockImplementationOnce(async () => { await reply.promise; return { kind: 'ok', value: { receipt: queued(copy), status: 'Unknown', attemptCount: 1 } } })
    await reserve()
    render(panel())
    fireEvent.click(await find(read))
    expect(get).toHaveBeenCalledOnce()
    await remove(); await reserve('A different reason')
    await act(async () => { reply.release() })
    await waitFor(() => expect(button(reread).hasAttribute('disabled')).toBe(false))
    fireEvent.click(button(reread))
    await waitFor(() => expect(button(reread).hasAttribute('disabled')).toBe(false))
    none(read); none(retry)
    expect(screen.getByText(/ย้ายรายการแล้ว|บันทึกงานสำเนาแล้ว: Unknown/)).toBeDefined()
    expect((await journal.load())?.reason).toBe('A different reason')
    expect(post).not.toHaveBeenCalled(); expect(get).toHaveBeenCalledOnce()
  })

  it('shows a distinct reservation after local reread without sending it or accepting its outcome', async () => {
    const { panel, reserve, remove, journal, retry, read, reread, post, get } = setup(kind)
    const otherId = 'dddddddd-bbbb-4ccc-8ddd-eeeeeeeeeeee'
    await reserve()
    render(panel())
    await find(retry)
    await remove(); await reserve('Another command', otherId)
    fireEvent.click(button(retry))
    fireEvent.click(await find(reread))
    await find(read)
    expect(screen.getByText(/Another command/).textContent).toContain(otherId)
    expect((await journal.load())?.commandRequestId).toBe(otherId)
    expect(post).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled()
  })
})

it('never presents a definitive transfer rejection as a replay after cleanup failure or table refresh', async () => {
  const { panel, factory, reserve, journal, client, retry, read, reread, move, lookup, refresh, send } = setup('transfer')
  move.mockRejectedValueOnce(new TransferItemsRejected('TransferPreviewChanged'))
  await reserve()
  const view = render(panel())
  await find(retry)
  const open = factory.open.bind(factory)
  vi.spyOn(factory, 'open').mockImplementationOnce(open).mockImplementationOnce(() => { throw new Error('Cannot delete') })
  fireEvent.click(button(retry))
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  view.rerender(panel(client, factory, 3))
  expect(screen.getByText(/Branch ปฏิเสธการย้าย/)).toBeDefined()
  expect(await journal.load()).toEqual(transfer)
  none(send); none(retry); none(read)
  fireEvent.click(button(reread))
  await screen.findByRole('option', { name: 'A02' })
  none(send); none(retry); none(read)
  expect(await journal.load()).toBeNull()
  expect(move).toHaveBeenCalledOnce(); expect(lookup).not.toHaveBeenCalled(); expect(refresh).toHaveBeenCalledOnce()
})

it('preserves confirmed transfer evidence if refreshing the workspace or saving its notice reference fails', async () => {
  const { panel, reserve, journal, retry, read, reread, move, lookup, refresh } = setup('transfer')
  await reserve()
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Denied') })
  refresh.mockImplementationOnce(() => { throw new Error('Unavailable') })
  render(panel())
  fireEvent.click(await find(read))
  await screen.findByText('ย้ายรายการแล้ว แต่บันทึกลิงก์ใบแจ้งในเครื่องไม่ได้')
  expect(screen.getByText('อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล')).toBeDefined()
  expect(button('ตรวจสถานะใบแจ้งย้ายล่าสุด')).toBeDefined()
  expect(await journal.load()).toBeNull()
  none(retry); none(read); none(reread)
  expect(move).not.toHaveBeenCalled(); expect(lookup).toHaveBeenCalledOnce()
})

it('invalidates a previous preview after a failed refresh and keeps the draft available to preview again', async () => {
  const { panel, prepare, send, preview, journal, move } = setup('transfer')
  render(panel()); await prepare()
  preview.mockRejectedValueOnce(new Error('Unreadable response'))
  fireEvent.click(button('แสดงยอดทั้งสองโต๊ะก่อนย้าย'))
  await screen.findByText(/แสดงยอดไม่ได้/)
  none(send)
  expect(screen.getByDisplayValue(transfer.reason)).toBeDefined()
  fireEvent.click(button('แสดงยอดทั้งสองโต๊ะก่อนย้าย'))
  await find(send)
  expect(preview).toHaveBeenCalledTimes(3)
  expect(await journal.load()).toBeNull(); expect(move).not.toHaveBeenCalled()
})

it('aborts a delayed transfer reservation when the source changes before dispatch', async () => {
  const { panel, client, factory, prepare, send, journal, move, lookup, refresh, read } = setup('transfer')
  const view = render(panel()); await prepare()
  const pause = holdOpen(factory, 1)
  await act(async () => { fireEvent.click(button(send)); await pause.opened })
  const intent = await journal.load()
  expect(intent).not.toBeNull()
  view.rerender(panel(client, factory, 3))
  await find(read)
  await act(async () => { pause.resume(); await journal.load() })
  expect(await journal.load()).toEqual(intent)
  expect(move).not.toHaveBeenCalled(); expect(lookup).not.toHaveBeenCalled(); expect(refresh).not.toHaveBeenCalled()
  none(send)
})

it('never carries a delayed notice receipt or approvals to another job or back to the original', async () => {
  const { panel, client, factory, prepare, send, journal, queue, status, read } = setup('copy')
  const reply = held<void>()
  queue.mockImplementationOnce(async (_, intent) => { await reply.promise; return queued(intent) })
  const view = render(panel()); await prepare()
  fireEvent.click(button(send))
  await waitFor(() => expect(queue).toHaveBeenCalledOnce())
  const original = await journal.load()
  expect(original).not.toBeNull()
  view.rerender(<NoticeReprint client={client} factory={factory} target={{ ...target, printJobId: 'ANOTHER' }} />)
  expect(queue.mock.calls[0]![2]?.aborted).toBe(true)
  expect(screen.getAllByRole('checkbox').every(box => !(box as HTMLInputElement).checked)).toBe(true)
  none(read)
  view.rerender(panel())
  await find(read)
  await act(async () => { reply.release() })
  expect(await journal.load()).toEqual(original)
  expect(screen.queryByText(/บันทึกงานสำเนาแล้ว/)).toBeNull()
  expect(queue).toHaveBeenCalledOnce(); expect(status).not.toHaveBeenCalled()
})

it('allows local cleanup to finish while the accepted transfer refreshes both table versions', async () => {
  const { panel, factory, reserve, journal, client, retry, read, reread, move, lookup, refresh } = setup('transfer')
  await reserve()
  const view = render(panel())
  await find(read)
  vi.spyOn(factory, 'open').mockImplementationOnce(() => { throw new Error('Cannot delete') })
  fireEvent.click(button(read))
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  const pause = holdOpen(factory)
  await act(async () => { fireEvent.click(button(reread)); await pause.opened })
  view.rerender(panel(client, factory, 3))
  expect(button(reread).hasAttribute('disabled')).toBe(true)
  none(retry); none(read)
  await act(async () => { pause.resume() })
  await waitFor(() => none(reread))
  expect(await journal.load()).toBeNull()
  expect(move).not.toHaveBeenCalled(); expect(lookup).toHaveBeenCalledOnce(); expect(refresh).toHaveBeenCalledOnce()
})

describe.each(['transfer', 'copy'] as const)('%s local cleanup ownership', kind => {
  it('retires the cleanup reread on login replacement even if the previous attempt confirmed the command', async () => {
    const { panel, factory, reserve, journal, client, read, reread, post, get } = setup(kind)
    await reserve()
    const view = render(panel())
    await find(read)
    vi.spyOn(factory, 'open').mockImplementationOnce(() => { throw new Error('Cannot delete') })
    fireEvent.click(button(read))
    await waitFor(() => expect(button(reread).hasAttribute('disabled')).toBe(false))
    const pause = holdOpen(factory)
    await act(async () => { fireEvent.click(button(reread)); await pause.opened })
    view.rerender(panel({ ...client }))
    await find(read)
    await act(async () => { pause.resume(); await journal.load() })
    expect(await journal.load()).toEqual(kind === 'transfer' ? transfer : copy)
    expect(get).toHaveBeenCalledOnce(); expect(post).not.toHaveBeenCalled()
    none(reread)
  })

  it('finishes a confirmed command when another tab already cleared it', async () => {
    const { panel, factory, reserve, remove, read, retry, reread, journal, post, get } = setup(kind)
    await reserve()
    render(panel())
    await find(read)
    vi.spyOn(factory, 'open').mockImplementationOnce(() => { throw new Error('Cannot delete') })
    fireEvent.click(button(read))
    await waitFor(() => expect(button(reread).hasAttribute('disabled')).toBe(false))
    await remove()
    fireEvent.click(button(reread))
    await waitFor(() => none(reread))
    expect(screen.getByText(/ย้ายรายการแล้ว|บันทึกงานสำเนาแล้ว: Unknown/)).toBeDefined()
    none(read); none(retry)
    expect(await journal.load()).toBeNull()
    expect(get).toHaveBeenCalledOnce(); expect(post).not.toHaveBeenCalled()
  })
})

it.each(['transfer', 'copy'] as const)('clears the previous %s error for the entire next status check or replay', async kind => {
  const { panel, reserve, read, retry, lookup, status, move, queue, journal, post, get } = setup(kind)
  const response = held<void>(), replay = held<void>()
  move.mockRejectedValueOnce(new Error('Lost')).mockImplementationOnce(async intent => { await replay.promise; return moved(intent) })
  queue.mockRejectedValueOnce(new Error('Lost')).mockImplementationOnce(async (_, intent) => { await replay.promise; return queued(intent) })
  lookup.mockImplementationOnce(async () => { await response.promise; return { kind: 'notFound' } })
  status.mockImplementationOnce(async () => { await response.promise; return { kind: 'notFound' } })
  await reserve()
  render(panel())
  fireEvent.click(await find(retry))
  await screen.findByText(/^ยังยืนยันผล/)
  fireEvent.click(button(read))
  expect(button(read).hasAttribute('disabled')).toBe(true)
  expect(screen.queryByRole('alert')).toBeNull()
  await act(async () => { response.release() })
  expect(screen.getByText(/^ยังไม่พบคำสั่งเดิม/)).toBeDefined()
  expect(button(retry).hasAttribute('disabled')).toBe(false)
  fireEvent.click(button(retry))
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  expect(button(read).hasAttribute('disabled')).toBe(true)
  expect(screen.queryByRole('alert')).toBeNull()
  await act(async () => { replay.release() })
  await waitFor(async () => expect(await journal.load()).toBeNull())
  expect(get).toHaveBeenCalledOnce()
})
