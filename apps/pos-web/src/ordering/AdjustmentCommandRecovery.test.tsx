import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import type { CancelBillCommand } from '../api/cancelBillContracts.ts'
import type { PriceOverrideCommand } from '../api/priceOverrideContracts.ts'
import type { DiscountCommand } from '../api/discountContracts.ts'
import { createCancelBillJournal } from './cancelBillJournal.ts'
import { createDiscountJournal } from './discountJournal.ts'
import { createPriceOverrideJournal } from './priceOverrideJournal.ts'
import { DiscountWorkspace } from './DiscountWorkspace.tsx'
import { PriceOverrideWorkspace } from './PriceOverrideWorkspace.tsx'
import { CancelBillWorkspace } from './CancelBillWorkspace.tsx'
import { previewDetail } from './preview.ts'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.test', employeeSessionToken: 'v1.session' }
const table = previewDetail('SOURCE', 'A01')
const line = table.batches[0].lines[0].orderLineId
const id = '11111111-2222-4333-8444-555555555555'
const common = { schemaVersion: 1, commandRequestId: id, tableSessionId: 'SOURCE', expectedVersion: 1 } as const
const cleanup = 'ล้างคำขอที่ทราบผลแล้วในเครื่อง'
const actions = {
  Discount: {
    Panel: DiscountWorkspace, command: { ...common, orderLineId: null, discountKind: 'FixedAmount', requestedValue: 20 },
    newCommand: '🔑 ยืนยันส่วนลด', pin: 'PIN ผู้อนุมัติส่วนลด', send: 'ยืนยัน PIN และส่งส่วนลด',
    lookup: 'ตรวจผลส่วนลดที่ค้าง', retry: '🔑 ตรวจยืนยันคำสั่งเดิมกับสาขา', reload: 'อ่านคำสั่งส่วนลดอีกครั้ง',
    accepted: 'ผลส่วนลดที่ยืนยันแล้ว', rejected: 'โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่',
  },
  PriceOverride: {
    Panel: PriceOverrideWorkspace, command: { ...common, orderLineId: line, newUnitPrice: 20, reason: null },
    newCommand: '🔑 ยืนยันเปลี่ยนราคา', pin: 'PIN ผู้อนุมัติเปลี่ยนราคา', send: 'ยืนยัน PIN และส่งราคา',
    lookup: 'ตรวจผลเปลี่ยนราคาที่ค้าง', retry: '🔑 ตรวจยืนยันราคาเดิมกับสาขา', reload: 'อ่านคำสั่งราคาอีกครั้ง',
    accepted: 'ผลเปลี่ยนราคาที่บันทึกแล้ว', rejected: 'โต๊ะหรือรายการเปลี่ยนแล้ว โหลดข้อมูลล่าสุดก่อนเริ่มคำสั่งใหม่',
  },
  CancelBill: {
    Panel: CancelBillWorkspace, command: { ...common, reason: null },
    newCommand: '🔑 ยืนยันยกเลิกทั้งบิล', pin: 'PIN ผู้อนุมัติยกเลิกบิล', send: 'ยืนยัน PIN และยกเลิกบิล',
    lookup: 'ตรวจผลยกเลิกบิลที่ค้าง', retry: '🔑 ใช้ PIN ใหม่กับคำขอยกเลิกบิลเดิม', reload: 'อ่านคำขอยกเลิกบิลอีกครั้ง',
    accepted: 'ผลยกเลิกบิลที่บันทึกแล้ว', rejected: 'ยังยกเลิกบิลไม่ได้ ตรวจรายการ D06 คำขอชำระ และสถานะโต๊ะล่าสุดก่อนเริ่มคำขอใหม่',
  },
} as const
type Action = keyof typeof actions
type Intent = DiscountCommand | PriceOverrideCommand | CancelBillCommand
const amounts = (gross: number, discount = 0) => ({ itemGrossAmount: gross, lineDiscountAmount: 0, billDiscountAmount: discount,
  serviceChargeAmount: 0, vatInclusiveAmount: 0, roundingAdjustment: 0, amountDue: gross - discount })
const noDiscount = (eligibleBase: number) => ({ kind: null, requestedValue: null, eligibleBase, requestedAmount: 0, appliedAmount: 0 })
function receipt(command: Intent) {
  const base = { schemaVersion: 1, branchId: 'BRANCH', deviceId: 'DEVICE', requesterEmployeeId: 'EMPLOYEE',
    initiatorEmployeeId: 'EMPLOYEE', approverEmployeeId: 'APPROVER', command, tableVersion: 2, committedAt: '2026-12-07T00:00:00Z' }
  if ('discountKind' in command) return { ...base, before: noDiscount(100),
    after: { kind: 'FixedAmount', requestedValue: 20, eligibleBase: 100, requestedAmount: 20, appliedAmount: 20 },
    beforeTotals: amounts(100), afterTotals: amounts(100, 20) }
  if ('newUnitPrice' in command) return { ...base, masterUnitPrice: 100, previousUnitPrice: 100, effectiveUnitPrice: 20,
    beforeLineDiscount: noDiscount(100), afterLineDiscount: noDiscount(20), beforeBillDiscount: noDiscount(100),
    afterBillDiscount: noDiscount(20), beforeTotals: amounts(100), afterTotals: amounts(20) }
  return { ...base, tableId: 'A01', previousStatus: 'Ordering', status: 'Cancelled', historicalLineCount: 0, previousAmountDue: 0 }
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const find = (name: string) => screen.findByRole('button', { name })
const button = (name: string) => screen.getByRole('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const absent = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull()
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const tick = async (ms: number) => { await act(() => vi.advanceTimersByTimeAsync(ms)) }
const useClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
function held<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function holdTransaction(mode: IDBTransactionMode = 'readonly') {
  const started = held<void>()
  let release!: () => void
  const transact = IDBDatabase.prototype.transaction
  const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    const tx = transact.apply(this, args)
    if (tx.mode === mode && !release) {
      tx.addEventListener('complete', event => {
        event.stopImmediatePropagation()
        release = () => tx.oncomplete?.call(tx, event)
        spy.mockRestore()
        started.resolve()
      }, { once: true })
    }
    return tx
  })
  return { started: started.promise, async finish() { await act(async () => release()) } }
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

function harness(action: Action) {
  const labels = actions[action], { Panel, command } = labels
  const factory = new IDBFactory(), refresh = vi.fn()
  const journal = action === 'Discount' ? createDiscountJournal(identity, factory)
    : action === 'PriceOverride' ? createPriceOverrideJournal(identity, factory) : createCancelBillJournal(identity, factory)
  const other: Intent = 'discountKind' in command ? { ...command, requestedValue: 15 }
    : 'newUnitPrice' in command ? { ...command, newUnitPrice: 0 } : { ...command, reason: 'Replaced' }
  async function save(value: Intent = command) {
    if ('discountKind' in value) await createDiscountJournal(identity, factory).add(value)
    else if ('newUnitPrice' in value) await createPriceOverrideJournal(identity, factory).add(value)
    else await createCancelBillJournal(identity, factory).add(value)
  }
  async function remove() {
    if ('discountKind' in command) await createDiscountJournal(identity, factory).clear(command)
    else if ('newUnitPrice' in command) await createPriceOverrideJournal(identity, factory).clear(command)
    else await createCancelBillJournal(identity, factory).clear(command)
  }
  async function replace(value = other) { await remove(); await save(value) }
  const missing = () => json({ schemaVersion: 1, errorCode: action + 'NotFound' }, 404)
  const reject = () => json({ schemaVersion: 1, errorCode: 'TableVersionConflict' }, 409)
  const accepted = () => json(receipt(command))
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => accepted())
  const client = createOrderingClient(identity, { fetch })
  const methods = () => fetch.mock.calls.map(call => call[1].method)
  const detail = action === 'CancelBill' ? { ...table, batches: [] } : table
  const panel = (owner = client, storage = factory, current = detail) => <Panel port={{ client: owner, factory: storage }} detail={current} refresh={refresh} />
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(id)
  async function prompt() {
    if (action === 'Discount') {
      await waitFor(() => expect(screen.getByLabelText('ค่าส่วนลด').closest('fieldset')?.disabled).toBe(false))
      change('ค่าส่วนลด', '20')
    } else if (action === 'PriceOverride') {
      await waitFor(() => expect(screen.getByLabelText('ราคาใหม่ต่อหน่วย').closest('fieldset')?.disabled).toBe(false))
      change('รายการที่ต้องการเปลี่ยนราคา', line)
      change('ราคาใหม่ต่อหน่วย', '20')
    }
    await waitFor(() => expect(button(labels.newCommand).hasAttribute('disabled')).toBe(false))
    click(labels.newCommand)
    change(labels.pin, '123456')
  }
  async function retry() {
    fetch.mockResolvedValueOnce(missing())
    fireEvent.click(await find(labels.lookup))
    fireEvent.click(await find(labels.retry))
    expect((screen.getByLabelText(labels.pin) as HTMLInputElement).value).toBe('')
    change(labels.pin, '654321')
  }
  function assertHidden() {
    absent(labels.retry)
    expect(screen.queryByLabelText(labels.pin)).toBeNull()
    expect(document.body.textContent).not.toMatch(/123456|654321/)
  }
  function confirmResult(rejected = false) {
    if (rejected) expect(screen.getByText(labels.rejected)).toBeDefined()
    else expect(screen.getByRole('region', { name: labels.accepted })).toBeDefined()
    assertHidden()
  }
  return { labels, client, factory, panel, prompt, retry, refresh, methods, fetch, accepted, reject, missing, command,
    other, journal, save, remove, replace, detail, assertHidden, confirmResult }
}

for (const action of Object.keys(actions) as Action[]) {
  it(action + ' drops a new PIN if the just-committed reservation cannot be read', async () => {
    const h = harness(action)
    render(h.panel())
    await h.prompt()
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementationOnce(() => { throw new Error('unavailable') })
    click(h.labels.send)
    await find(h.labels.reload)
    h.assertHidden()
    expect(h.methods()).toEqual([])
    expect(await h.journal.load()).toEqual(h.command)
    click(h.labels.reload)
    await find(h.labels.lookup)
    expect(h.methods()).toEqual([])
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it.each(['missing', 'replaced'])('%s reservation cannot inherit a PIN after an absent ' + action + ' lookup', async change => {
    const h = harness(action)
    await h.save()
    h.fetch.mockImplementationOnce(async () => {
      if (change === 'missing') await h.remove()
      else await h.replace()
      return h.missing()
    })
    render(h.panel())
    fireEvent.click(await find(h.labels.lookup))
    fireEvent.click(await find(h.labels.reload))
    h.assertHidden()
    if (change === 'missing') await h.prompt()
    else await find(h.labels.lookup)
    expect(h.methods()).toEqual(['GET'])
    expect(await h.journal.load()).toEqual(change === 'missing' ? null : h.other)
  })

  it.each(['missing', 'replaced'])(action + ' rechecks a %s reservation after fresh PIN entry', async change => {
    const h = harness(action)
    await h.save()
    render(h.panel())
    await h.retry()
    if (change === 'missing') await h.remove()
    else await h.replace()
    click(h.labels.send)
    await find(h.labels.reload)
    h.assertHidden()
    expect(h.methods()).toEqual(['GET'])
    expect(h.refresh).not.toHaveBeenCalled()
    expect(await h.journal.load()).toEqual(change === 'missing' ? null : h.other)
  })

  for (const source of ['accepted POST', 'accepted GET', 'definitive rejection']) {
    const lookup = source === 'accepted GET', rejected = source === 'definitive rejection'
    it(action + ' preserves ' + source + ' and cleans locally after an aborted delete', async () => {
      const h = harness(action)
      if (lookup) await h.save()
      if (rejected) h.fetch.mockResolvedValueOnce(h.reject())
      render(h.panel())
      if (!lookup) await h.prompt()
      vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => { throw new Error('interrupted') })
      fireEvent.click(await find(lookup ? h.labels.lookup : h.labels.send))
      await find(cleanup)
      h.confirmResult(rejected)
      absent(h.labels.newCommand)
      expect(await h.journal.load()).toEqual(h.command)
      expect(h.refresh).not.toHaveBeenCalled()
      click(cleanup)
      await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
      h.confirmResult(rejected)
      absent(cleanup)
      expect(await h.journal.load()).toBeNull()
      expect(h.methods()).toEqual([lookup ? 'GET' : 'POST'])
    })

    it(action + ' keeps a different same-ID record during ' + source + ' and a local cleanup retry', async () => {
      const h = harness(action)
      if (lookup) await h.save()
      h.fetch.mockImplementationOnce(async () => { await h.replace(); return rejected ? h.reject() : h.accepted() })
      render(h.panel())
      if (!lookup) await h.prompt()
      fireEvent.click(await find(lookup ? h.labels.lookup : h.labels.send))
      fireEvent.click(await find(cleanup))
      await waitFor(() => expect(button(cleanup).hasAttribute('disabled')).toBe(false))
      h.confirmResult(rejected)
      expect(h.refresh).not.toHaveBeenCalled()
      expect(await h.journal.load()).toEqual(h.other)
      expect(h.methods()).toEqual([lookup ? 'GET' : 'POST'])
    })
  }
}

for (const action of Object.keys(actions) as Action[]) {
  for (const stage of ['new', 'absence', 'replay']) {
    async function enter() {
      const h = harness(action)
      if (stage !== 'new') await h.save()
      const view = render(h.panel())
      if (stage === 'new') await h.prompt()
      if (stage === 'absence') {
        await find(h.labels.lookup)
        h.fetch.mockResolvedValueOnce(h.missing())
      }
      if (stage === 'replay') await h.retry()
      const send = () => click(stage === 'absence' ? h.labels.lookup : h.labels.send)
      const methods = stage === 'new' ? [] : ['GET']
      return { h, view, send, methods }
    }

    it(action + ' ignores a late ' + stage + ' local read at the ten-second boundary', async () => {
      const { h, send, methods } = await enter()
      const probe = holdTransaction()
      useClock()
      await act(async () => { send(); await probe.started })
      await tick(9999)
      absent(h.labels.reload)
      h.assertHidden()
      expect(h.methods()).toEqual(methods)
      await tick(1)
      expect(button(h.labels.reload)).toBeDefined()
      await probe.finish()
      vi.useRealTimers()
      click(h.labels.reload)
      await waitFor(() => expect(button(h.labels.lookup).hasAttribute('disabled')).toBe(false))
      h.assertHidden()
      expect(h.methods()).toEqual(methods)
      expect(h.refresh).not.toHaveBeenCalled()
      expect(await h.journal.load()).toEqual(h.command)
      click(h.labels.lookup)
      await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
      h.confirmResult()
      expect(h.methods()).toEqual([...methods, 'GET'])
    })

    it.each(['lock', 'login', 'storage', 'table', 'version', 'status'])(action + ' retires ' + stage + ' verification on %s', async event => {
      const { h, view, send, methods } = await enter()
      const probe = holdTransaction()
      await act(async () => { send(); await probe.started })
      if (event === 'lock') view.unmount()
      else if (event === 'login') view.rerender(h.panel({ ...h.client }))
      else if (event === 'storage') view.rerender(h.panel(h.client, new IDBFactory()))
      else {
        const patch = event === 'table' ? { tableSessionId: 'OTHER' } : event === 'version' ? { tableVersion: 2 } : { status: 'PaymentPending' as const }
        view.rerender(h.panel(h.client, h.factory, { ...h.detail, session: { ...h.detail.session, ...patch } }))
      }
      await probe.finish()
      if (event === 'lock') render(h.panel())
      else view.rerender(h.panel())
      await find(h.labels.lookup)
      h.assertHidden()
      expect(h.methods()).toEqual(methods)
      expect(h.refresh).not.toHaveBeenCalled()
      expect(await h.journal.load()).toEqual(h.command)
    })
  }

  it(action + ' never upgrades a known result to replay after table selection, failed cleanup and an absent GET', async () => {
    const h = harness(action)
    const view = render(h.panel())
    await h.prompt()
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => { throw new Error('failed') })
    click(h.labels.send)
    await find(cleanup)
    view.rerender(h.panel(h.client, h.factory, previewDetail('SECOND', 'A02')))
    h.confirmResult()
    h.fetch.mockResolvedValueOnce(h.missing())
    click(h.labels.lookup)
    await waitFor(() => expect(h.methods()).toEqual(['POST', 'GET']))
    await find(cleanup)
    h.confirmResult()
    expect(await h.journal.load()).toEqual(h.command)
    click(cleanup)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    expect(h.methods()).toEqual(['POST', 'GET'])
    expect(await h.journal.load()).toBeNull()
  })

  it.each(['same employee', 'storage'])(action + ' hides the previous result during a %s replacement and a return to A', async replacement => {
    const h = harness(action)
    await h.save()
    const view = render(h.panel())
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => { throw new Error('failed') })
    fireEvent.click(await find(h.labels.lookup))
    await find(cleanup)
    h.confirmResult()
    view.rerender(replacement === 'storage' ? h.panel(h.client, new IDBFactory()) : h.panel({ ...h.client }))
    absent(cleanup)
    expect(screen.queryByRole('region', { name: h.labels.accepted })).toBeNull()
    view.rerender(h.panel())
    await find(h.labels.lookup)
    expect(screen.queryByRole('region', { name: h.labels.accepted })).toBeNull()
    absent(cleanup)
    h.assertHidden()
    expect(h.methods()).toEqual(['GET'])
    expect(await h.journal.load()).toEqual(h.command)
  })

  it.each(['timeout', 'lock'])(action + ' cannot complete local cleanup after a late read on %s', async event => {
    const h = harness(action)
    const view = render(h.panel())
    await h.prompt()
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => { throw new Error('failed') })
    click(h.labels.send)
    const clear = await find(cleanup), probe = holdTransaction()
    useClock()
    await act(async () => { clear.click(); clear.click(); await probe.started })
    if (event === 'timeout') {
      await tick(9999)
      absent(cleanup)
      await tick(1)
      expect(button(cleanup)).toBeDefined()
      h.confirmResult()
    } else view.unmount()
    await probe.finish()
    vi.useRealTimers()
    expect(h.refresh).not.toHaveBeenCalled()
    expect(h.methods()).toEqual(['POST'])
    expect(await h.journal.load()).toEqual(h.command)
    if (event === 'timeout') {
      click(cleanup)
      await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
      expect(h.methods()).toHaveLength(1)
    }
  })

  it.each(['removed', 'next'])(action + ' recognizes a command %s in another tab without deleting its successor', async state => {
    const h = harness(action)
    await h.save()
    render(h.panel())
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => { throw new Error('failed') })
    fireEvent.click(await find(h.labels.lookup))
    await find(cleanup)
    const next = { ...h.other, commandRequestId: '11111111-2222-4333-8444-555555555556' }
    if (state === 'next') await h.replace(next)
    else await h.remove()
    click(cleanup)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    absent(cleanup)
    h.confirmResult()
    if (state === 'next') expect(button(h.labels.lookup)).toBeDefined()
    expect(await h.journal.load()).toEqual(state === 'next' ? next : null)
    expect(h.methods()).toEqual(['GET'])
  })

  it.each(['accepted', 'rejected'])(action + ' keeps the %s result separate from a refresh exception', async outcome => {
    const h = harness(action)
    if (outcome === 'rejected') h.fetch.mockResolvedValueOnce(h.reject())
    h.refresh.mockImplementationOnce(() => { throw new Error('unavailable') })
    render(h.panel())
    await h.prompt()
    click(h.labels.send)
    await screen.findByText('อ่านข้อมูลโต๊ะล่าสุดไม่ได้ กรุณารีเฟรชข้อมูล')
    h.confirmResult(outcome === 'rejected')
    absent(cleanup)
    expect(button(h.labels.newCommand).hasAttribute('disabled')).toBe(true)
    expect(h.methods()).toEqual(['POST'])
    expect(await h.journal.load()).toBeNull()
  })
}

for (const action of Object.keys(actions) as Action[]) {
  it.each(['missing', 'replaced'])(action + ' does not dispatch a %s command between commit and the first read', async change => {
    const h = harness(action)
    render(h.panel())
    await h.prompt()
    const add = holdTransaction('readwrite')
    await act(async () => { click(h.labels.send); await add.started })
    h.assertHidden()
    expect(await h.journal.load()).toEqual(h.command)
    if (change === 'missing') await h.remove()
    else await h.replace()
    await add.finish()
    await find(h.labels.reload)
    h.assertHidden()
    expect(h.methods()).toEqual([])
    expect(h.refresh).not.toHaveBeenCalled()
    expect(await h.journal.load()).toEqual(change === 'missing' ? null : h.other)
  })

  it(action + ' rechecks a same-ID replacement inside the delete transaction after a successful reread', async () => {
    const h = harness(action)
    render(h.panel())
    await h.prompt()
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => { throw new Error('interrupted') })
    click(h.labels.send)
    const clear = await find(cleanup), read = holdTransaction()
    await act(async () => { clear.click(); await read.started })
    await h.replace()
    await read.finish()
    await find(cleanup)
    h.confirmResult()
    expect(h.methods()).toEqual(['POST'])
    expect(h.refresh).not.toHaveBeenCalled()
    expect(await h.journal.load()).toEqual(h.other)
  })

  it(action + ' does not attribute a prior rejection to a new attempt with an uncertain result', async () => {
    const h = harness(action)
    h.fetch.mockResolvedValueOnce(h.reject()).mockRejectedValueOnce(new Error('lost response'))
    const view = render(h.panel())
    await h.prompt()
    click(h.labels.send)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledOnce())
    view.rerender(h.panel(h.client, h.factory, { ...h.detail, session: { ...h.detail.session, tableVersion: 2 } }))
    h.confirmResult(true)
    const next = '11111111-2222-4333-8444-555555555556'
    vi.mocked(crypto.randomUUID).mockReturnValue(next)
    await h.prompt()
    click(h.labels.send)
    await waitFor(() => expect(h.methods()).toEqual(['POST', 'POST']))
    await waitFor(() => expect(button(h.labels.lookup).hasAttribute('disabled')).toBe(false))
    h.assertHidden()
    expect(screen.queryByText(h.labels.rejected)).toBeNull()
    expect(await h.journal.load()).toEqual({ ...h.command, commandRequestId: next, expectedVersion: 2 })
  })
}
