import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import type { DraftPriceCommand, DraftPriceReceipt } from '../api/draftPriceContracts.ts'
import { BasketPanel } from './BasketPanel.tsx'
import { createBasketEditor } from './basketEditor.ts'
import { createBasketStore, type BasketRecord } from './basketStore.ts'
import { basketsStore, orderingDatabaseName } from './orderingDatabase.ts'
import { previewDetail } from './preview.ts'

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE' }
const detail = previewDetail()
const scope = { ...identity, tableSessionId: detail.session.tableSessionId }
const line = { sellableItemId: 'F001', quantity: 2, fulfillmentType: 'DineIn' as const, comment: 'Original', options: [] }
const version = 'PREVIEW-MASTER'
const menu = { schemaVersion: 1, tableSessionId: scope.tableSessionId, masterDataVersion: version, items: [
  { sellableItemId: line.sellableItemId, kind: 'Item', displayName: 'อาหารทดสอบ', unitPrice: 100, optionGroups: [],
    availability: { existsInActivePackage: true, centralActive: true, branchEnabled: true, hasCurrentPrice: true, soldOut: false } },
] }
const initial: DraftPriceCommand = {
  schemaVersion: 1, tableSessionId: scope.tableSessionId, commandRequestId: '11111111-2222-4333-8444-555555555551',
  draftLineId: '11111111-2222-4333-8444-555555555552', expectedVersion: detail.session.tableVersion, sellableItemId: line.sellableItemId,
  previousAuthorizationId: null, newUnitPrice: 40, reason: 'Original',
}
const approved = (command: DraftPriceCommand): DraftPriceReceipt => ({
  schemaVersion: 1, branchId: scope.branchId, deviceId: scope.deviceId, command, requesterEmployeeId: scope.employeeId,
  initiatorEmployeeId: scope.employeeId, approverEmployeeId: 'APPROVER', masterUnitPrice: 100, previousUnitPrice: 100,
  effectiveUnitPrice: command.newUnitPrice, tableVersion: command.expectedVersion + 1, committedAt: '2026-12-07T00:00:00Z',
})
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const missing = () => json({ schemaVersion: 1, errorCode: 'DraftPriceNotFound' }, 404)
const conflict = () => json({ schemaVersion: 1, errorCode: 'TableVersionConflict' }, 409)
const lookup = 'ตรวจผลราคาตะกร้าที่ค้าง', retry = '🔑 ใช้ PIN ใหม่กับคำสั่งราคาเดิม', finish = 'บันทึกผลราคาที่ทราบแล้วในเครื่อง'
const pin = 'PIN ผู้อนุมัติราคาตะกร้า', confirm = 'ยืนยัน PIN ราคาตะกร้า', start = '🔑 ยืนยันราคาตะกร้ารายการ 1'
const button = (name: string) => screen.getByRole('button', { name })
const absent = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull()
const enabled = async (name: string) => waitFor(() => expect(button(name).hasAttribute('disabled')).toBe(false))
const click = (name: string) => fireEvent.click(button(name))
const useClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

function held<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

// Withhold completion of an actual transaction so another tab can act before its caller resumes.
function holdTransaction(mode: IDBTransactionMode = 'readonly') {
  const started = held<void>()
  let release!: () => void
  const original = IDBDatabase.prototype.transaction
  const spy = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    const tx = original.apply(this, args)
    if (tx.mode === mode && tx.objectStoreNames.contains(basketsStore)) {
      spy.mockRestore()
      tx.addEventListener('complete', event => {
        event.stopImmediatePropagation()
        release = () => tx.oncomplete?.call(tx, event)
        started.resolve()
      }, { once: true })
    }
    return tx
  })
  return { started: started.promise, release() { release() } }
}

function failApply() {
  const original = IDBObjectStore.prototype.put
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === basketsStore && !(args[0] as BasketRecord).pendingPrice) {
      spy.mockRestore()
      throw new Error('Local write interrupted')
    }
    return original.apply(this, args)
  })
}

async function fixture(pending = false) {
  const factory = new IDBFactory(), store = createBasketStore(factory)
  const saved = await store.save({ ...scope, sessionMasterDataVersion: version, lines: [line] }, null)
  const before = pending ? await store.stagePrice(scope, saved, 0, initial) : saved
  const price = vi.fn(async (method: string, command: DraftPriceCommand) => json(approved(method === 'GET' ? initial : command)))
  const unexpected = vi.fn()
  let posted: DraftPriceCommand | null = null
  const fetch = async (url: string, init: RequestInit) => {
    if (url.endsWith('/draft-price-authorizations') && init.method === 'POST') {
      const command = JSON.parse(String(init.body)).command as DraftPriceCommand
      posted = command
      return price('POST', command)
    }
    const known = url.endsWith('/draft-price-authorizations/' + initial.commandRequestId) ? initial
      : posted && url.endsWith('/draft-price-authorizations/' + posted.commandRequestId) ? posted : null
    if (init.method === 'GET' && !init.body && known) return price('GET', known)
    if (init.method === 'GET' && url.endsWith('/menu')) return json(menu)
    if (init.method === 'GET' && url.endsWith('/' + scope.tableSessionId)) return json(detail)
    unexpected()
    throw new Error('Unexpected transport')
  }
  const client = createOrderingClient({ ...identity, employeeSessionToken: 'v1.session', deviceCredential: 'v1.test' }, { fetch })
  const editor = createBasketEditor(client, scope.tableSessionId, factory)
  const submit = () => editor.approvePrice(0, 40, 'Original', '123456', saved)
  const load = () => store.load(scope)
  const methods = () => price.mock.calls.map(([method]) => method)
  async function replace(value: BasketRecord | null) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(orderingDatabaseName, 2)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(basketsStore, 'readwrite'), rows = tx.objectStore(basketsStore)
        if (value) rows.put(value)
        else rows.clear()
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
    } finally { db.close() }
  }
  await editor.refresh()
  expect(editor.getSnapshot().issue).toBeNull()
  expect(unexpected).not.toHaveBeenCalled()
  return { editor, factory, client, submit, before, load, methods, replace, price, unexpected, state: editor.getSnapshot }
}

for (const stage of ['new', 'absence', 'retry']) {
  for (const change of ['removed', 'command', 'quantity', 'revision']) {
    it('blocks a stale draft at the ' + stage + ' boundary after a local change to ' + change, async () => {
      const h = await fixture(stage !== 'new')
      if (stage !== 'new') h.price.mockResolvedValueOnce(missing())
      if (stage === 'retry') await h.editor.recoverPrice()
      const hold = stage === 'new' ? holdTransaction('readwrite') : null
      const first = hold ? h.submit() : null
      if (hold) await hold.started
      const original = (await h.load())!
      const replacement = change === 'removed' ? null
        : change === 'command' ? { ...original, pendingPrice: { ...original.pendingPrice!, newUnitPrice: 1 } }
          : change === 'quantity' ? { ...original, lines: [{ ...line, quantity: 8 }] }
            : { ...original, revision: original.revision + 1 }
      await h.replace(replacement)
      hold?.release()
      if (first) await first
      else if (stage === 'absence') await h.editor.recoverPrice()
      else await h.editor.retryPrice('654321')
      expect(h.state().priceNotFound).toBe(false)
      expect(h.state().issue).not.toBeNull()
      expect(h.methods()).toEqual(stage === 'new' ? [] : ['GET'])
      expect(await h.editor.submit()).toBeNull()
      expect(h.unexpected).not.toHaveBeenCalled()
      expect(await h.load()).toEqual(replacement)
      await h.editor.refresh()
      expect(h.state().basket).toEqual(replacement)
      expect(h.state().priceNotFound).toBe(false)
      expect(h.methods()).toEqual(stage === 'new' ? [] : ['GET'])
    })
  }
}

for (const [source, methods] of [['POST', ['POST']], ['GET', ['GET']], ['rejection', ['POST']]] as const) {
  it('keeps the known ' + source + ' through local failure and finishes without Branch replay', async () => {
    const h = await fixture(source === 'GET')
    if (source === 'rejection') h.price.mockResolvedValueOnce(conflict())
    failApply()
    if (source === 'GET') await h.editor.recoverPrice()
    else await h.submit()
    const pending = (await h.load())!
    expect(pending.pendingPrice).toBeDefined()
    expect(h.state().priceResolution?.basket).toEqual(pending)
    expect(JSON.stringify(h.state())).not.toMatch(/"pin"|"123456"|"654321"|v1\.test|v1\.session/)
    expect(h.state().priceResolution?.receipt).toEqual(source === 'rejection' ? null : approved(pending.pendingPrice!))
    await h.editor.recoverPrice()
    await h.editor.retryPrice('654321')
    expect(await h.editor.submit()).toBeNull()
    expect(await h.editor.removeLine(0)).toBe(false)
    await h.editor.refresh()
    expect(h.state().priceResolution?.basket).toEqual(pending)
    expect(h.methods()).toEqual(methods)
    await Promise.all([h.editor.finishPrice(), h.editor.finishPrice()])
    const after = (await h.load())!
    expect(after.revision).toBe(pending.revision + 1)
    expect(after.pendingPrice).toBeUndefined()
    expect(after.draftPrices?.[0]?.receipt).toEqual(source === 'rejection' ? null : approved(pending.pendingPrice!))
    expect(after.lines).toEqual(pending.lines)
    expect(h.state().priceResolution).toBeNull()
    expect(h.methods()).toEqual(methods)
    expect(h.unexpected).not.toHaveBeenCalled()
  })
}

for (const stage of ['reservation', 'absence', 'retry', 'local completion']) {
  async function setup() {
    const h = await fixture(stage !== 'reservation')
    if (stage === 'absence' || stage === 'retry') h.price.mockResolvedValueOnce(missing())
    if (stage === 'local completion') failApply()
    if (stage === 'retry' || stage === 'local completion') await h.editor.recoverPrice()
    const action = () => stage === 'reservation' ? h.submit() : stage === 'absence' ? h.editor.recoverPrice()
      : stage === 'retry' ? h.editor.retryPrice('654321') : h.editor.finishPrice()
    const methods = stage === 'reservation' ? [] : ['GET']
    return { h, action, methods }
  }

  it('ignores a stalled ' + stage + ' reread after its own ten-second deadline', async () => {
    const { h, action, methods } = await setup()
    const read = holdTransaction()
    useClock()
    const work = action()
    await read.started
    const original = await h.load()
    expect(original?.pendingPrice).toBeDefined()
    await vi.advanceTimersByTimeAsync(9999)
    expect(h.state().activity).not.toBe('idle')
    await vi.advanceTimersByTimeAsync(1)
    await work
    expect(h.state().activity).toBe('idle')
    expect(h.state().priceNotFound).toBe(false)
    read.release()
    await vi.advanceTimersByTimeAsync(20000)
    vi.useRealTimers()
    await h.editor.retryPrice('654321')
    expect(h.methods()).toEqual(methods)
    expect(await h.load()).toEqual(original)
    expect(h.unexpected).not.toHaveBeenCalled()
    if (stage === 'local completion') {
      expect(h.state().priceResolution?.receipt).toEqual(approved(initial))
      await h.editor.finishPrice()
      expect((await h.load())?.draftPrices?.[0]?.receipt).toEqual(approved(initial))
    } else {
      expect(h.state().issue).toBe('storageUnavailable')
      await h.editor.refresh()
      expect(h.state().basket).toEqual(original)
      expect(h.state().priceMessage).toBeNull()
      expect(h.state().priceNotFound).toBe(false)
    }
    expect(h.methods()).toEqual(methods)
  })

  it.each(['cancel', 'refresh'])('retires the ' + stage + ' reread on %s and rejects duplicate clicks', async event => {
    const { h, action, methods } = await setup()
    const read = holdTransaction()
    const work = action()
    await read.started
    await action()
    const original = await h.load()
    if (event === 'cancel') h.editor.cancel()
    else await h.editor.refresh()
    read.release()
    await work
    const next = event === 'refresh' ? h.editor : createBasketEditor(h.client, scope.tableSessionId, h.factory)
    if (event === 'cancel') await next.refresh()
    expect(next.getSnapshot().basket).toEqual(original)
    expect(next.getSnapshot().priceNotFound).toBe(false)
    if (event === 'cancel') expect(next.getSnapshot().priceResolution).toBeNull()
    expect(h.methods()).toEqual(methods)
    expect(h.unexpected).not.toHaveBeenCalled()
    expect(await h.load()).toEqual(original)
  })
}

it('recovers from a denied IndexedDB getter without remounting the price editor', async () => {
  const h = await fixture(true)
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  try {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get() { throw new Error('Denied') } })
    const editor = createBasketEditor(h.client, scope.tableSessionId)
    await editor.refresh()
    expect(editor.getSnapshot().issue).toBe('storageUnavailable')
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: h.factory })
    await editor.refresh()
    expect(editor.getSnapshot().basket).toEqual(h.before)
    expect(h.methods()).toEqual([])
    await editor.recoverPrice()
    expect(h.methods()).toEqual(['GET'])
    expect((await h.load())?.draftPrices?.[0]?.receipt).toEqual(approved(initial))
  } finally {
    if (previous) Object.defineProperty(globalThis, 'indexedDB', previous)
    else Reflect.deleteProperty(globalThis, 'indexedDB')
  }
})

for (const outcome of ['approved', 'rejected']) {
  async function recorded() {
    const h = await fixture(outcome === 'approved')
    failApply()
    if (outcome === 'approved') await h.editor.recoverPrice()
    else { h.price.mockResolvedValueOnce(conflict()); await h.submit() }
    const original = (await h.load())!
    expect(h.state().priceResolution?.basket).toEqual(original)
    return { h, original, methods: h.methods() }
  }

  it.each(['before', 'during'])('preserves a changed same-ID row %s the local write for an ' + outcome + ' price', async stage => {
    const { h, original, methods } = await recorded()
    const changed = { ...original, pendingPrice: { ...original.pendingPrice!, newUnitPrice: 2 } }
    const read = stage === 'during' ? holdTransaction() : null
    const work = read ? h.editor.finishPrice() : null
    if (read) await read.started
    await h.replace(changed)
    read?.release()
    await (work ?? h.editor.finishPrice())
    expect(h.state().priceResolution).toBeNull()
    expect(h.state().basket).toEqual(changed)
    expect(h.state().priceNotFound).toBe(false)
    expect(h.state().priceMessage).toContain('ข้อมูลคำขอในเครื่องไม่ตรงกับผลที่สาขายืนยัน')
    expect(h.methods()).toEqual(methods)
    expect(h.state().phase).toBe('ready')
    expect(h.state().activity).toBe('idle')
    expect(h.state().issue).toBeNull()
    expect(h.state().basket?.pendingPrice).toBeTruthy()
    await h.editor.recoverPrice()
    expect(h.methods()).toEqual([...methods, 'GET'])
    expect(h.state().priceMessage).toContain('ยังยืนยันผลราคาไม่ได้')
    expect(h.state().basket).toEqual(changed)
    await h.editor.retryPrice('654321')
    expect(await h.editor.submit()).toBeNull()
    expect(h.methods()).toEqual([...methods, 'GET'])
    expect(await h.load()).toEqual(changed)
    expect(h.unexpected).not.toHaveBeenCalled()
  })

  if (outcome === 'approved') it('allows a deliberate owner lookup to recover a known grant after an unrelated same-ID row edit', async () => {
    const { h, original, methods } = await recorded()
    const changed = { ...original, lines: [{ ...original.lines[0], comment: 'Edited in another tab' }] }
    await h.replace(changed)
    await h.editor.finishPrice()
    expect(h.state().priceResolution).toBeNull()
    expect(h.state().basket).toEqual(changed)
    expect(h.methods()).toEqual(methods)
    await h.editor.recoverPrice()
    expect(h.methods()).toEqual([...methods, 'GET'])
    const saved = (await h.load())!
    expect(saved.pendingPrice).toBeUndefined()
    expect(saved.lines[0].comment).toBe('Edited in another tab')
    expect(saved.draftPrices?.[0]?.receipt?.command.commandRequestId).toBe(original.pendingPrice?.commandRequestId)
    expect(h.unexpected).not.toHaveBeenCalled()
  })

  it.each(['missing', 'changed', 'applied'])('honors a basket %s in a second tab after an ' + outcome + ' response', async event => {
    const { h, original, methods } = await recorded()
    const command = original.pendingPrice!
    const other = createBasketStore(h.factory)
    if (event === 'missing') await h.replace(null)
    if (event === 'changed') await h.replace({ ...original, pendingPrice: { ...command, commandRequestId: crypto.randomUUID() } })
    if (event === 'applied') {
      if (outcome === 'approved') await other.applyPrice(scope, original, approved(command))
      else await other.rejectPrice(scope, original, command.commandRequestId, false)
    }
    const expected = await h.load()
    await h.editor.refresh()
    expect(h.state().priceResolution?.basket).toEqual(original)
    expect(await h.editor.submit()).toBeNull()
    expect(await h.editor.addLine(line)).toBe(false)
    await h.editor.finishPrice()
    expect(h.state().priceResolution).toBeNull()
    expect(h.state().priceNotFound).toBe(false)
    expect(h.state().basket).toEqual(expected)
    expect(await h.load()).toEqual(expected)
    expect(h.methods()).toEqual(methods)
    expect(h.unexpected).not.toHaveBeenCalled()
  })
}

it('does not treat a contradictory replacement receipt as an approval with a local failure', async () => {
  const h = await fixture(true)
  await h.editor.recoverPrice()
  const before = (await h.load())!
  h.price.mockImplementationOnce(async (_, intent) => json({ ...approved(intent), previousUnitPrice: 70 }))
  await h.editor.approvePrice(0, 15, null, '654321', before)
  expect(h.state().priceResolution).toBeNull()
  expect(h.state().priceMessage).toContain('ยังยืนยันผลราคาไม่ได้')
  expect(h.state().basket?.pendingPrice?.previousAuthorizationId).toBe(initial.commandRequestId)
  expect((await h.load())?.draftPrices).toEqual(before.draftPrices)
  expect(await h.editor.submit()).toBeNull()
  expect(h.methods()).toEqual(['GET', 'POST'])
})

async function showNewPrompt() {
  await waitFor(() => expect(screen.getByLabelText('ราคาใหม่รายการ 1').closest('fieldset')?.disabled).toBe(false))
  fireEvent.change(screen.getByLabelText('ราคาใหม่รายการ 1'), { target: { value: '40' } })
  click(start)
  fireEvent.change(screen.getByLabelText(pin), { target: { value: '123456' } })
}
const noApproval = () => {
  absent(retry)
  expect(screen.queryByLabelText(pin)).toBeNull()
  expect(document.body.textContent).not.toMatch(/123456|654321/)
}

it('identifies the exact second draft line through confirmation, pending intent and known result', async () => {
  const h = await fixture()
  expect(await h.editor.addLine({ ...line, quantity: 3 })).toBe(true)
  const response = held<Response>()
  h.price.mockImplementationOnce(async () => response.promise)
  render(<BasketPanel controller={h.editor} />)
  await waitFor(() => expect(screen.getByLabelText('ราคาใหม่รายการ 2').closest('fieldset')?.disabled).toBe(false))
  fireEvent.change(screen.getByLabelText('ราคาใหม่รายการ 2'), { target: { value: '40' } })
  click('🔑 ยืนยันราคาตะกร้ารายการ 2')
  expect(screen.getByText('ยืนยันราคา 40.00 บาทต่อหน่วย · รายการที่ 2 · F001 · จำนวน 3')).toBeDefined()
  fireEvent.change(screen.getByLabelText(pin), { target: { value: '123456' } })
  click(confirm)
  await screen.findByText(/รายการที่ 2 · F001 · จำนวน 3 · ราคาใหม่ 40.00 บาท/)
  const pending = (await h.load())!
  const command = pending.pendingPrice!
  expect(command.sellableItemId).toBe(line.sellableItemId)
  expect(pending.draftPrices?.[0]).toBeNull()
  expect(pending.draftPrices?.[1]?.draftLineId).toBe(command.draftLineId)
  noApproval()
  failApply()
  await act(async () => { response.resolve(json(approved(command))); await response.promise })
  await enabled(finish)
  expect(screen.getByText('รายการที่ 2 · F001 · จำนวน 3 · ราคาที่ขอ 40.00 บาทต่อหน่วย')).toBeDefined()
  noApproval()
  click(finish)
  await waitFor(() => expect(h.state().basket?.pendingPrice).toBeUndefined())
  const completed = (await h.load())!
  expect(completed.draftPrices?.[0]).toBeNull()
  expect(completed.draftPrices?.[1]?.receipt?.command.draftLineId).toBe(command.draftLineId)
  expect(completed.lines.map(value => value.quantity)).toEqual([2, 3])
  expect(h.methods()).toEqual(['POST'])
  expect(h.unexpected).not.toHaveBeenCalled()
})

it.each(['POST', 'GET', 'rejected'])('shows the verified %s outcome and offers only local completion on a write failure', async mode => {
  const h = await fixture(mode === 'GET')
  if (mode === 'rejected') h.price.mockResolvedValueOnce(conflict())
  render(<BasketPanel controller={h.editor} />)
  if (mode === 'GET') await enabled(lookup)
  else await showNewPrompt()
  failApply()
  click(mode === 'GET' ? lookup : confirm)
  await enabled(finish)
  const heading = mode === 'rejected' ? 'สาขาปฏิเสธคำขอราคาแล้ว' : 'สาขาอนุมัติราคาแล้ว'
  expect(screen.getByRole('heading', { name: heading })).toBeDefined()
  const original = (await h.load())!
  expect(document.body.textContent).toContain(original.pendingPrice!.commandRequestId)
  expect(button('ส่งออเดอร์ 1 รายการ').hasAttribute('disabled')).toBe(true)
  expect(button(start).hasAttribute('disabled')).toBe(true)
  absent(lookup)
  noApproval()
  click('อ่านข้อมูลล่าสุด')
  await enabled(finish)
  expect(screen.getByRole('heading', { name: heading })).toBeDefined()
  absent(lookup)
  click(finish)
  await waitFor(() => expect(h.state().phase === 'ready' && h.state().priceResolution === null).toBe(true))
  absent(finish)
  noApproval()
  expect(h.methods()).toEqual([mode === 'GET' ? 'GET' : 'POST'])
  expect(h.unexpected).not.toHaveBeenCalled()
  if (mode === 'rejected') expect(screen.getByText(/ข้อมูลโต๊ะหรือราคาเปลี่ยนแล้ว/)).toBeDefined()
  else expect(screen.getByText(/ราคาอนุมัติ 40.00 บาทต่อหน่วย/)).toBeDefined()
  await enabled('ส่งออเดอร์ 1 รายการ')
  expect((await h.load())?.pendingPrice).toBeUndefined()
})

it('discards a typed fresh PIN and requires a local reread after the pending row changes', async () => {
  const h = await fixture(true)
  h.price.mockResolvedValueOnce(missing())
  render(<BasketPanel controller={h.editor} />)
  await enabled(lookup)
  expect(document.body.textContent).toContain(initial.commandRequestId)
  click(lookup)
  await enabled(retry)
  click(retry)
  fireEvent.change(screen.getByLabelText(pin), { target: { value: '654321' } })
  const other = { ...h.before, pendingPrice: { ...initial, reason: 'Different' } }
  await h.replace(other)
  click(confirm)
  await screen.findByText(/ตรวจคำขอราคาเดิมในเครื่องไม่ได้/)
  noApproval()
  absent(lookup)
  expect(button('ส่งออเดอร์ — รายการ').hasAttribute('disabled')).toBe(true)
  click('อ่านข้อมูลล่าสุด')
  await enabled(lookup)
  noApproval()
  expect(screen.getByText('เหตุผลที่บันทึก Different')).toBeDefined()
  expect(h.methods()).toEqual(['GET'])
  expect(await h.load()).toEqual(other)
})

it.each(['prompt', 'retry', 'result'])('discards a previous %s across a new client for the same employee', async stage => {
  const h = await fixture(stage !== 'prompt')
  const view = render(<BasketPanel controller={h.editor} />)
  if (stage === 'prompt') await showNewPrompt()
  else {
    await enabled(lookup)
    if (stage === 'retry') h.price.mockResolvedValueOnce(missing())
    else failApply()
    click(lookup)
    if (stage === 'retry') {
      await enabled(retry)
      click(retry)
      fireEvent.change(screen.getByLabelText(pin), { target: { value: '654321' } })
    } else await enabled(finish)
  }
  const before = await h.load()
  const next = createBasketEditor({ ...h.client }, scope.tableSessionId, h.factory)
  view.rerender(<BasketPanel controller={next} />)
  await waitFor(() => expect(next.getSnapshot().phase).toBe('ready'))
  noApproval()
  absent(finish)
  if (stage !== 'prompt') await enabled(lookup)
  expect(next.getSnapshot().priceResolution).toBeNull()
  expect(h.methods()).toEqual(stage === 'prompt' ? [] : ['GET'])
  expect(await h.load()).toEqual(before)
})

it('drops the open PIN prompt when options editing starts without a basket revision change', async () => {
  const h = await fixture()
  const view = render(<BasketPanel controller={h.editor} />)
  await showNewPrompt()
  view.rerender(<BasketPanel controller={h.editor} editing />)
  noApproval()
  view.rerender(<BasketPanel controller={h.editor} />)
  noApproval()
  expect(h.methods()).toEqual([])
  expect(await h.load()).toEqual(h.before)
})

it.each(['POST', 'GET'])('ignores a late %s acceptance when the previous editor is unmounted', async mode => {
  const h = await fixture(mode === 'GET')
  const started = held<DraftPriceCommand>(), response = held<Response>()
  h.price.mockImplementationOnce(async (_, command) => { started.resolve(command); return response.promise })
  const view = render(<BasketPanel controller={h.editor} />)
  if (mode === 'POST') await showNewPrompt()
  else await enabled(lookup)
  await act(async () => { click(mode === 'GET' ? lookup : confirm); await started.promise })
  const command = await started.promise
  const pending = await h.load()
  expect(pending?.pendingPrice).toEqual(command)
  noApproval()
  view.unmount()
  await act(async () => { response.resolve(json(approved(command))); await response.promise })
  expect(await h.load()).toEqual(pending)
  const next = createBasketEditor(h.client, scope.tableSessionId, h.factory)
  render(<BasketPanel controller={next} />)
  await enabled(lookup)
  absent(finish)
  noApproval()
  expect(h.methods()).toEqual([mode])
  expect(h.unexpected).not.toHaveBeenCalled()
})

it.each(['InvalidDraftPriceTarget', 'DraftPriceAuthorizationChanged', 'DraftPriceAlreadyConsumed'])(
  'preserves invalidation on a delayed local %s rejection', async errorCode => {
    const h = await fixture(true)
    await h.editor.recoverPrice()
    const previous = (await h.load())!
    failApply()
    h.price.mockResolvedValueOnce(json({ schemaVersion: 1, errorCode }, 409))
    await h.editor.approvePrice(0, 25, null, '654321', previous)
    expect(h.state().priceResolution?.receipt).toBeNull()
    await h.editor.finishPrice()
    const after = (await h.load())!
    expect(after.draftPrices?.[0]).toEqual({ ...previous.draftPrices![0], invalid: true })
    expect(after.pendingPrice).toBeUndefined()
    expect(await h.editor.submit()).toMatchObject({ kind: 'blocked', reason: 'draftPriceRejected' })
    expect(h.methods()).toEqual(['GET', 'POST'])
    expect(h.unexpected).not.toHaveBeenCalled()
  })

it('clears the retry PIN on Sent and Escape without changing or retrying the persisted command', async () => {
  const h = await fixture(true)
  h.price.mockResolvedValueOnce(missing())
  const view = render(<BasketPanel controller={h.editor} />)
  await enabled(lookup)
  click(lookup)
  await enabled(retry)
  click(retry)
  fireEvent.change(screen.getByLabelText(pin), { target: { value: '654321' } })
  view.rerender(<BasketPanel controller={h.editor} visible={false} />)
  expect(screen.queryByLabelText(pin)).toBeNull()
  view.rerender(<BasketPanel controller={h.editor} />)
  await enabled(retry)
  click(retry)
  const field = screen.getByLabelText<HTMLInputElement>(pin)
  expect(field.value).toBe('')
  fireEvent.change(field, { target: { value: '654321' } })
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(screen.queryByLabelText(pin)).toBeNull()
  await enabled(retry)
  expect(h.methods()).toEqual(['GET'])
  expect(await h.load()).toEqual(h.before)
})
