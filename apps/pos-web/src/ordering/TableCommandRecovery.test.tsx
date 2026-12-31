import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { IDBDatabase, IDBFactory, IDBIndex, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import { createOrderingClient, type CommandQueryResult, type CommandResult } from '../api/orderingClient.ts'
import { createCommandJournal } from './commandJournal.ts'
import { OpenRegisteredTable } from './OpenRegisteredTable.tsx'
import { ChangeTable } from './ChangeTable.tsx'
import { CloseEmptyTable } from './CloseEmptyTable.tsx'
import { CancelPaymentActions } from './CancelPaymentActions.tsx'
import { previewDetail } from './preview.ts'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.test', employeeSessionToken: 'v1.session' }
const table = previewDetail('S-A08', 'A01')
const floor = [{ tableId: 'A02', displayName: 'A02' }]
const names = {
  open: ['กู้คำขอเปิดโต๊ะเดิม', 'อ่านคำขอเปิดโต๊ะอีกครั้ง', 'เปิดโต๊ะแล้ว', 'Branch ไม่รับคำขอเปิดโต๊ะ'],
  move: ['ตรวจผลย้ายโต๊ะ REQUEST', 'อ่านคำขอย้ายโต๊ะอีกครั้ง', 'ย้ายโต๊ะแล้ว', 'Branch ไม่รับคำขอย้ายโต๊ะ กรุณาตรวจสถานะล่าสุด'],
  close: ['ตรวจผลปิดโต๊ะ REQUEST', 'อ่านคำขอปิดโต๊ะอีกครั้ง', 'ปิดโต๊ะว่างแล้ว', 'Branch ไม่รับคำขอปิดโต๊ะ กรุณาตรวจสถานะล่าสุด'],
  payment: ['ตรวจผลคำขอยกเลิกเดิม', 'อ่านคำขอยกเลิกการชำระอีกครั้ง', 'ยกเลิกคำขอชำระเงินแล้ว', 'Branch ไม่รับคำขอ กรุณาตรวจสถานะโต๊ะล่าสุด'],
}
type Action = keyof typeof names
const actions = ['open', 'move', 'close'] as const
const all = [...actions, 'payment'] as const
const cleanup = 'ล้างคำขอที่ทราบผลแล้วในเครื่อง'
const warning = 'สาขาบันทึกผลแล้ว แต่ยังล้างคำขอในเครื่องไม่ได้'
const missing = { kind: 'noDurableResult', requestId: 'REQUEST' } as const
const button = (name: string) => screen.getByRole('button', { name })
const find = (name: string) => screen.findByRole('button', { name })
const absent = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull()
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
const click = (name: string) => fireEvent.click(button(name))
const tick = async (ms: number) => { await act(() => vi.advanceTimersByTimeAsync(ms)) }
const fail = () => { throw new Error('Local storage unavailable') }
function held<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); sessionStorage.clear() })

function harness(action: Action) {
  const factory = new IDBFactory(), journal = createCommandJournal(factory)
  const make = (requestId = 'REQUEST') => createOrderingClient(identity, { requestId: () => requestId, now: () => new Date('2026-12-01T00:00:00Z') })
  const base = make(), lookup = vi.fn(base.commandStatus), execute = vi.fn(base.execute), refresh = vi.fn()
  const client = { ...base, commandStatus: lookup, execute, availableTables: vi.fn(base.availableTables).mockResolvedValue(floor) }
  const [check, reread, success, rejection] = names[action]
  const retry = action === 'move' ? 'ยืนยันส่งคำขอย้ายโต๊ะเดิมซ้ำ' : action === 'close' ? 'ยืนยันส่งคำขอปิดโต๊ะเดิมซ้ำ' : 'ยืนยันส่งคำขอเดิมซ้ำ'
  const session = table.session.tableSessionId
  function snapshot(replace = false, id?: string) {
    const writer = make(id)
    return writer.snapshot(action === 'open' ? writer.prepareOpenTable(replace ? 'A03' : 'A02', 'PROPOSED')
      : action === 'move' ? writer.prepareChangeTable(session, 1, replace ? 'A03' : 'A02', 'Reason', [])
        : action === 'close' ? writer.prepareCloseTable(session, 1, replace ? 'Changed' : 'Reason')
          : writer.prepareCancelPaymentRequest(session, replace ? 9 : 1))
  }
  const original = snapshot(), changed = snapshot(true)
  async function replace(resolved = false) {
    await journal.resolve(original)
    await journal.finalize(original)
    await journal.add(changed)
    if (resolved) await journal.resolve(changed)
  }
  function receipt(accepted = true): Extract<CommandResult, { kind: 'durable' }> {
    return { kind: 'durable', response: { validationDetails: null, result: {
      schemaVersion: 1, requestId: original.requestId, tableSessionId: action === 'open' ? 'EXISTING' : session,
      status: accepted ? 'BranchAccepted' : 'Rejected', tableVersion: 2, tableSessionStatus: action === 'close' ? 'Closed' : 'Ordering',
      branchSequence: 1, errorCode: accepted ? null : 'TableVersionConflict', serverReceivedAt: '2026-12-01T00:00:00Z',
    } } }
  }
  lookup.mockResolvedValue(receipt())
  execute.mockResolvedValue(receipt())
  const panel = (owner = client, storage = factory, detail = table, version = 0) => {
    const port = { client: owner, factory: storage }
    return action === 'open' ? <OpenRegisteredTable port={port} refreshVersion={version} onOpened={refresh} />
      : action === 'move' ? <ChangeTable port={port} detail={detail} refresh={refresh} refreshVersion={version} />
        : action === 'close' ? <CloseEmptyTable port={port} detail={detail} refresh={refresh} />
          : <CancelPaymentActions port={port} detail={{ ...detail, session: { ...detail.session, status: 'PaymentPending' } }} refresh={refresh}>{() => <button>รับเงินสด</button>}</CancelPaymentActions>
  }
  async function confirm() {
    if (action === 'open') return find('เปิดโต๊ะ A02')
    if (action === 'move') {
      await screen.findByRole('option', { name: 'A02' })
      change('โต๊ะปลายทาง', 'A02'); change('เหตุผลย้ายโต๊ะ', 'Reason')
      click('ย้ายโต๊ะ')
      return button('ยืนยันย้ายโต๊ะ')
    }
    if (action === 'close') {
      await screen.findByLabelText('เหตุผลปิดโต๊ะ')
      change('เหตุผลปิดโต๊ะ', 'Reason'); click('ปิดโต๊ะว่าง')
      return button('ยืนยันปิดโต๊ะว่าง')
    }
    fireEvent.click(await find('ยกเลิกคำขอชำระเงิน'))
    return button('ยืนยันยกเลิกคำขอชำระเงิน')
  }
  return { client, factory, journal, lookup, execute, refresh, panel, check, retry, reread, success, rejection, original, changed, snapshot, replace, receipt, confirm }
}

for (const action of all) {
  it(action + ' rejects a valid replacement with the same ID before the first recovery GET', async () => {
    const h = harness(action)
    await h.journal.add(h.original)
    render(h.panel())
    const check = await find(h.check)
    await h.replace()
    fireEvent.click(check)
    fireEvent.click(await find(h.reread))
    await find(h.reread)
    absent(h.check)
    expect(h.lookup).not.toHaveBeenCalled()
    expect(h.execute).not.toHaveBeenCalled()
    expect(h.refresh).not.toHaveBeenCalled()
    absent(h.retry)
    expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.changed, state: 'pending' }])
  })
}

for (const action of actions) {
  it.each(['before', 'during'])(action + ' blocks a same-ID substitution %s the GET used to replay', async when => {
    const h = harness(action)
    await h.journal.add(h.original)
    render(h.panel())
    const check = await find(h.check)
    if (action !== 'open') {
      h.lookup.mockResolvedValueOnce(missing)
      fireEvent.click(check)
      await find(h.retry)
    }
    if (when === 'before') await h.replace()
    h.lookup.mockImplementationOnce(async () => {
      if (when === 'during') await h.replace()
      return missing
    })
    click(action === 'open' ? h.check : h.retry)
    await find(h.reread)
    absent(h.check); absent(h.retry)
    expect(h.lookup).toHaveBeenCalledTimes(Number(action !== 'open') + Number(when === 'during'))
    expect(h.execute).not.toHaveBeenCalled()
    expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.changed, state: 'pending' }])
  })

  it(action + ' never turns a resolved entry into replay after a contradictory absence', async () => {
    const h = harness(action)
    await h.journal.add(h.original)
    await h.journal.resolve(h.original)
    h.lookup.mockResolvedValueOnce(missing)
    render(h.panel())
    fireEvent.click(await find(h.check))
    await waitFor(() => expect(h.lookup).toHaveBeenCalledOnce())
    await waitFor(() => expect(button(h.check).hasAttribute('disabled')).toBe(false))
    absent(h.retry)
    expect(h.execute).not.toHaveBeenCalled()
    expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.original, state: 'resolved' }])
    click(h.check)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.execute).not.toHaveBeenCalled()
  })

  for (const source of ['post', 'lookup']) {
    for (const step of ['record', 'finalize']) {
      it.each([true, false])(action + ' keeps ' + source + ' acceptance=%s through a failed ' + step + ' and clears locally', async accepted => {
        const h = harness(action)
        if (source === 'lookup') await h.journal.add(h.original)
        h.lookup.mockResolvedValue(h.receipt(accepted))
        h.execute.mockResolvedValue(h.receipt(accepted))
        render(h.panel())
        const trigger = source === 'lookup' ? await find(h.check) : await h.confirm()
        if (step === 'record') vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(fail)
        else vi.spyOn(IDBIndex.prototype, 'count').mockImplementationOnce(fail)
        fireEvent.click(trigger)
        await screen.findByText(warning)
        expect(screen.getByText('ผลของคำขอ REQUEST')).toBeDefined()
        expect(screen.getByText(accepted ? h.success : h.rejection)).toBeDefined()
        absent(h.check); absent(h.retry)
        expect(h.refresh).not.toHaveBeenCalled()
        const rows = await h.journal.list(h.client.scope)
        expect(rows).toHaveLength(1)
        expect(rows[0].state).toBe(step === 'record' ? 'pending' : 'resolved')
        expect(rows[0].command.requestId).toBe('REQUEST')
        if (action === 'move' && accepted) expect(await screen.findByText(/สถานะใบแจ้งย้าย/)).toBeDefined()
        click(cleanup)
        await waitFor(() => absent(cleanup))
        expect(screen.getByText(accepted ? h.success : h.rejection)).toBeDefined()
        expect(screen.queryByText(warning)).toBeNull()
        expect(screen.queryByText('ผลของคำขอ REQUEST')).toBeNull()
        expect(h.refresh).toHaveBeenCalledTimes(Number(accepted || action !== 'open'))
        if (accepted && action === 'open') expect(h.refresh).toHaveBeenCalledWith('EXISTING')
        expect(h.lookup).toHaveBeenCalledTimes(Number(source === 'lookup'))
        expect(h.execute).toHaveBeenCalledTimes(Number(source === 'post'))
        expect(await h.journal.list(h.client.scope)).toEqual([])
      })
    }
  }

  it.each([true, false])(action + ' cleanup preserves a different same-ID command with resolved=%s', async resolved => {
    const h = harness(action)
    await h.journal.add(h.original)
    h.lookup.mockImplementationOnce(async () => { await h.replace(resolved); return h.receipt() })
    render(h.panel())
    fireEvent.click(await find(h.check))
    await screen.findByText(warning)
    click(cleanup)
    await waitFor(() => expect(button(cleanup).hasAttribute('disabled')).toBe(false))
    expect(screen.getByText(h.success)).toBeDefined()
    absent(h.retry); absent(h.check)
    expect(h.lookup).toHaveBeenCalledOnce()
    expect(h.execute).not.toHaveBeenCalled()
    expect(h.refresh).not.toHaveBeenCalled()
    expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.changed, state: resolved ? 'resolved' : 'pending' }])
  })

  it(action + ' handles cleanup completed in a different tab and preserves unrelated commands', async () => {
    const h = harness(action)
    await h.journal.add(h.original)
    const next = h.snapshot(true, 'SECOND')
    await h.journal.add(next)
    render(h.panel())
    const check = await find(h.check)
    if (action === 'open') expect(screen.getByText('คำขอเปิดโต๊ะ A02 · REQUEST')).toBeDefined()
    vi.spyOn(IDBIndex.prototype, 'count').mockImplementationOnce(fail)
    fireEvent.click(check)
    await screen.findByText(warning)
    await h.journal.finalize(h.original)
    click(cleanup)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    await find(h.check.replace('REQUEST', 'SECOND'))
    expect(screen.getByText('ผลของคำขอ REQUEST')).toBeDefined()
    if (action === 'open') {
      expect(screen.queryByText('คำขอเปิดโต๊ะ A02 · REQUEST')).toBeNull()
      expect(screen.getByText('คำขอเปิดโต๊ะ A03 · SECOND')).toBeDefined()
    }
    expect(await h.journal.list(h.client.scope)).toEqual([{ command: next, state: 'pending' }])
    expect(h.lookup).toHaveBeenCalledOnce()
    expect(h.execute).not.toHaveBeenCalled()
  })
}

/** Withhold only the success callback of a real, already committed command read. */
function holdRead(skip = 0) {
  const started = held<void>()
  let resume: () => void = fail
  const transact = IDBDatabase.prototype.transaction
  const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    const tx = transact.apply(this, args)
    if (tx.mode === 'readonly' && tx.objectStoreNames.contains('commands') && skip-- === 0) {
      tx.addEventListener('complete', event => {
        event.stopImmediatePropagation()
        resume = () => tx.oncomplete?.call(tx, event)
        started.resolve()
      }, { once: true })
    }
    return tx
  })
  return { started: started.promise, async finish() { spy.mockRestore(); await act(async () => resume()) } }
}

for (const action of all) {
  it(action + ' rereads after add fails, with no phantom command and no automatic submission', async () => {
    const h = harness(action)
    render(h.panel())
    const submit = await h.confirm()
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementationOnce(fail)
    fireEvent.click(submit)
    const reload = await find(h.reread)
    absent(h.check); absent(h.retry); absent('รับเงินสด')
    expect(await h.journal.list(h.client.scope)).toEqual([])
    fireEvent.click(reload)
    await h.confirm()
    expect(h.lookup).not.toHaveBeenCalled()
    expect(h.execute).not.toHaveBeenCalled()
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it(action + ' ends a stalled first reservation read at 10s and only restores the pending command on reread', async () => {
    const h = harness(action)
    render(h.panel())
    const submit = await h.confirm(), probe = holdRead()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fireEvent.click(submit)
    await act(async () => probe.started)
    await tick(9999)
    absent(h.reread); absent('รับเงินสด')
    expect(h.execute).not.toHaveBeenCalled()
    await tick(1)
    await probe.finish()
    vi.useRealTimers()
    fireEvent.click(await find(h.reread))
    await find(h.check)
    expect(h.lookup).not.toHaveBeenCalled()
    expect(h.execute).not.toHaveBeenCalled()
    expect((await h.journal.list(h.client.scope)).map(row => [row.command.requestId, row.state])).toEqual([['REQUEST', 'pending']])
    click(h.check)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.lookup).toHaveBeenCalledOnce()
    expect(h.execute).not.toHaveBeenCalled()
  })

  it.each(['lock', 'login', 'storage'])(action + ' discards a first POST across %s during its local preflight', async event => {
    const h = harness(action)
    const view = render(h.panel())
    const submit = await h.confirm(), probe = holdRead()
    fireEvent.click(submit)
    await act(async () => probe.started)
    if (event === 'lock') view.unmount()
    else view.rerender(h.panel(event === 'login' ? { ...h.client } : h.client, event === 'storage' ? new IDBFactory() : h.factory))
    await probe.finish()
    if (event === 'lock') render(h.panel())
    if (event === 'storage') await h.confirm()
    else await find(h.check)
    expect(h.lookup).not.toHaveBeenCalled()
    expect(h.execute).not.toHaveBeenCalled()
    expect(h.refresh).not.toHaveBeenCalled()
    expect((await h.journal.list(h.client.scope))[0].state).toBe('pending')
  })

  it(action + ' preserves an already dispatched POST past 10s but ignores the receipt in a new login', async () => {
    const h = harness(action), sent = held<void>(), response = held<CommandResult>()
    h.execute.mockImplementationOnce(() => { sent.resolve(); return response.promise })
    const view = render(h.panel())
    const submit = await h.confirm()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fireEvent.click(submit)
    await act(async () => sent.promise)
    await tick(20000)
    expect(h.execute).toHaveBeenCalledOnce()
    expect(button(h.check).hasAttribute('disabled')).toBe(true)
    vi.useRealTimers()
    view.rerender(h.panel({ ...h.client }))
    await waitFor(() => expect(button(h.check).hasAttribute('disabled')).toBe(false))
    await act(async () => response.resolve(h.receipt()))
    await waitFor(async () => expect((await h.journal.list(h.client.scope))[0].state).toBe('resolved'))
    expect(screen.queryByText(h.success)).toBeNull()
    expect(h.refresh).not.toHaveBeenCalled()
    expect(h.lookup).not.toHaveBeenCalled()
    click(h.check)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.lookup).toHaveBeenCalledOnce()
    expect(h.execute).toHaveBeenCalledOnce()
  })
}

for (const action of actions) {
  it.each(['timeout', 'login'])(action + ' abandons a cleanup reread on %s without losing the stored record', async event => {
    const h = harness(action)
    await h.journal.add(h.original)
    const view = render(h.panel())
    const check = await find(h.check)
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(fail)
    fireEvent.click(check)
    await find(cleanup)
    const probe = holdRead()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    click(cleanup)
    await act(async () => probe.started)
    if (event === 'login') view.rerender(h.panel({ ...h.client }))
    else {
      await tick(9999)
      expect(button(cleanup).hasAttribute('disabled')).toBe(true)
      await tick(1)
      expect(button(cleanup).hasAttribute('disabled')).toBe(false)
      expect(screen.getByText(h.success)).toBeDefined()
    }
    await probe.finish()
    vi.useRealTimers()
    expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.original, state: 'pending' }])
    expect(h.refresh).not.toHaveBeenCalled()
    expect(h.execute).not.toHaveBeenCalled()
    expect(h.lookup).toHaveBeenCalledOnce()
    if (event === 'login') {
      await find(h.check)
      expect(screen.queryByText(h.success)).toBeNull()
    } else {
      click(cleanup)
      await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
      expect(h.lookup).toHaveBeenCalledOnce()
    }
  })

  it(action + ' never replaces a verified receipt with a refresh error', async () => {
    const h = harness(action)
    h.refresh.mockImplementationOnce(fail)
    render(h.panel())
    fireEvent.click(await h.confirm())
    await screen.findByText(/อ่านข้อมูล.*ไม่ได้ กรุณารีเฟรชข้อมูล/)
    expect(screen.getByText(h.success)).toBeDefined()
    absent(h.check); absent(h.retry); absent(cleanup)
    expect(await h.journal.list(h.client.scope)).toEqual([])
    expect(h.execute).toHaveBeenCalledOnce()
  })

  it(action + ' ignores late absence after a new login, without issuing even an explicit retry', async () => {
    const h = harness(action), stage = held<CommandQueryResult>()
    await h.journal.add(h.original)
    const view = render(h.panel())
    if (action !== 'open') {
      h.lookup.mockResolvedValueOnce(missing)
      fireEvent.click(await find(h.check))
      await find(h.retry)
    }
    h.lookup.mockReturnValueOnce(stage.promise)
    fireEvent.click(await find(action === 'open' ? h.check : h.retry))
    await waitFor(() => expect(h.lookup).toHaveBeenCalledTimes(action === 'open' ? 1 : 2))
    view.rerender(h.panel({ ...h.client }))
    await act(async () => stage.resolve(missing))
    await find(h.check)
    absent(h.retry)
    expect(h.execute).not.toHaveBeenCalled()
    expect(h.refresh).not.toHaveBeenCalled()
    expect(await h.journal.list(h.client.scope)).toEqual([{ command: h.original, state: 'pending' }])
  })
}

for (const action of ['move', 'close'] as const) {
  it(action + ' cannot revive a confirmation after visiting another table and coming back', async () => {
    const h = harness(action)
    const view = render(h.panel())
    const label = (await h.confirm()).textContent!
    view.rerender(h.panel(h.client, h.factory, previewDetail('B', 'B01')))
    view.rerender(h.panel())
    if (action === 'move') {
      await screen.findByRole('option', { name: 'A02' })
      change('โต๊ะปลายทาง', 'A02')
    }
    absent(label)
    expect(h.execute).not.toHaveBeenCalled()
    expect(await h.journal.list(h.client.scope)).toEqual([])
  })

  it(action + ' cancels a selected-table start but keeps its committed reservation for global recovery', async () => {
    const h = harness(action)
    const view = render(h.panel())
    const submit = await h.confirm(), probe = holdRead()
    fireEvent.click(submit)
    await act(async () => probe.started)
    view.rerender(h.panel(h.client, h.factory, previewDetail('B', 'B01')))
    await probe.finish()
    fireEvent.click(await find(h.reread))
    await find(h.check)
    expect(h.execute).not.toHaveBeenCalled()
    expect(h.lookup).not.toHaveBeenCalled()
    const entries = await h.journal.list(h.client.scope)
    expect(entries.map(row => [row.command.tableSessionId, row.state])).toEqual([['S-A08', 'pending']])
    click(h.check)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.lookup).toHaveBeenCalledOnce()
    expect(h.execute).not.toHaveBeenCalled()
  })
}

for (const action of actions) {
  it(action + ' rechecks a missing result before retry and ignores a late second local read', async () => {
    const h = harness(action)
    await h.journal.add(h.original)
    h.lookup.mockResolvedValue(missing)
    render(h.panel())
    await find(h.check)
    const retry = action === 'open' ? h.check : h.retry
    if (action !== 'open') { click(h.check); await find(retry) }
    const probe = holdRead(1)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    click(retry)
    await act(async () => probe.started)
    await tick(9999)
    expect(button(h.check).hasAttribute('disabled')).toBe(true)
    await tick(1)
    await probe.finish()
    vi.useRealTimers()
    expect(button(h.check).hasAttribute('disabled')).toBe(false)
    expect(h.execute).not.toHaveBeenCalled()
    if (action !== 'open') { absent(retry); click(h.check); await find(retry) }
    click(retry)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.lookup).toHaveBeenCalledTimes(action === 'open' ? 2 : 4)
    expect(h.execute).toHaveBeenCalledOnce()
    expect(h.client.snapshot(h.execute.mock.calls[0][0])).toEqual(h.original)
  })

  it(action + ' does not reuse the old confirmation or feedback on an owner A-B-A sequence', async () => {
    const h = harness(action)
    const view = render(h.panel())
    const submit = await h.confirm()
    vi.spyOn(IDBIndex.prototype, 'count').mockImplementationOnce(fail)
    fireEvent.click(submit)
    await screen.findByText(warning)
    const next = { ...h.client }
    view.rerender(h.panel(next, new IDBFactory()))
    view.rerender(h.panel())
    await find(h.check)
    absent(cleanup)
    expect(screen.queryByText(h.success)).toBeNull()
    expect(screen.queryByText(warning)).toBeNull()
    expect(h.lookup).not.toHaveBeenCalled()
    expect(h.execute).toHaveBeenCalledOnce()
    click(h.check)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.execute).toHaveBeenCalledOnce()
  })

  it(action + ' retains one result and one refresh on consecutive clicks during a local cleanup', async () => {
    const h = harness(action)
    await h.journal.add(h.original)
    render(h.panel())
    const check = await find(h.check)
    vi.spyOn(IDBIndex.prototype, 'count').mockImplementationOnce(fail)
    fireEvent.click(check)
    await find(cleanup)
    const probe = holdRead()
    const clear = button(cleanup)
    act(() => { clear.click(); clear.click() })
    await act(async () => probe.started)
    expect(clear.hasAttribute('disabled')).toBe(true)
    await probe.finish()
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.execute).not.toHaveBeenCalled()
    expect(h.lookup).toHaveBeenCalledOnce()
    expect(await h.journal.list(h.client.scope)).toEqual([])
  })
}

it('a denied IndexedDB getter fails during the read and can be retried without remounting', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  try {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get: fail })
    const journal = createCommandJournal()
    await expect(journal.list(identity)).rejects.toThrow('Local storage unavailable')
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() })
    await expect(journal.list(identity)).resolves.toEqual([])
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  }
})
