import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import { createOrderingClient } from '../api/orderingClient.ts'
import { DraftPriceRejected, parseDraftPriceReceipt, validateDraftPriceCommand, type DraftPriceCommand, type DraftPriceReceipt } from '../api/draftPriceContracts.ts'
import type { SessionMenu } from '../api/orderingContracts.ts'
import { createBasketEditor } from './basketEditor.ts'
import { createBasketStore } from './basketStore.ts'
import { createCommandJournal } from './commandJournal.ts'
import { basketWireLines } from './draftPriceBasket.ts'
import { BasketPanel } from './BasketPanel.tsx'
import { previewDetail } from './preview.ts'
import { orderingDatabaseName } from './orderingDatabase.ts'
import { parseDraftPriceHead } from '../api/draftPriceHeadContracts.ts'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
const scope = { serviceOrigin: identity.serviceOrigin, branchId: identity.branchId, deviceId: identity.deviceId, employeeId: identity.employeeId, tableSessionId: 'S-A04' }
const command = (): DraftPriceCommand => ({ schemaVersion: 1, commandRequestId: '11111111-2222-4333-8444-555555555555', tableSessionId: 'S-A04', expectedVersion: 1, draftLineId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', sellableItemId: 'F001', previousAuthorizationId: null, newUnitPrice: 20, reason: null })
const receipt = (value = command(), previous?: DraftPriceReceipt): DraftPriceReceipt => ({ schemaVersion: 1, branchId: identity.branchId, deviceId: identity.deviceId, requesterEmployeeId: identity.employeeId, initiatorEmployeeId: identity.employeeId, approverEmployeeId: 'APPROVER', command: value, masterUnitPrice: previous?.masterUnitPrice ?? 100, previousUnitPrice: previous?.effectiveUnitPrice ?? 100, effectiveUnitPrice: value.newUnitPrice, tableVersion: value.expectedVersion + 1, committedAt: '2026-12-07T00:00:00Z' })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const selection = { sellableItemId: 'F001', quantity: 1, options: [] }
function harness(factory = new IDBFactory()) {
  const availability = { existsInActivePackage: true, centralActive: true, branchEnabled: true, hasCurrentPrice: true, soldOut: false }
  const menu: SessionMenu = { schemaVersion: 1, tableSessionId: scope.tableSessionId, masterDataVersion: 'PREVIEW-MASTER', items: [
    { sellableItemId: 'F001', kind: 'Item', displayName: 'อาหารทดสอบ', unitPrice: 100, availability, optionGroups: [{ optionGroupId: 'TOP', displayName: 'Topping', optionType: 'Topping', minSelections: 0, maxSelections: 2, allowRepeatedOption: true, maxQuantityPerOption: 2, options: [{ sellableItemId: 'OPT', kind: 'Topping', displayName: 'ไข่ดาวทดสอบ', unitPrice: 10, availability, optionGroups: [] }] }] },
    { sellableItemId: 'F002', kind: 'Item', displayName: 'อาหารอื่น', unitPrice: 50, availability, optionGroups: [] },
  ] }
  const grants = new Map<string, DraftPriceReceipt>(), calls: { url: string; init: RequestInit }[] = []
  const state = { detail: previewDetail(), mode: 'ok', readMode: 'ok', submitMode: 'ok', acceptedOrder: false, hold: undefined as Promise<void> | undefined, beforePost: undefined as (() => Promise<void>) | undefined, headMode: 'ok', headHold: undefined as Promise<void> | undefined, onHeadRead: undefined as (() => void) | undefined }
  let ids = 0
  function order(id: string, accepted: boolean) { return { result: { schemaVersion: 1, requestId: id, status: accepted ? 'BranchAccepted' : 'NoDurableResult', tableSessionId: accepted ? scope.tableSessionId : null, tableSessionStatus: accepted ? 'Ordering' : null, tableVersion: accepted ? state.detail.session.tableVersion : null, serverReceivedAt: accepted ? '2026-12-07T00:00:00Z' : null, errorCode: null, branchSequence: accepted ? 4 : null }, validationDetails: null } }
  const fetch = async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    if (url.endsWith('/draft-price-authorizations') && init.method === 'POST') {
      await state.beforePost?.(); await state.hold
      const body = JSON.parse(String(init.body)), value = body.command as DraftPriceCommand
      if (state.mode === 'unsent') throw new Error('Unsent')
      if (state.mode === '401' || state.mode === '403') return json({}, Number(state.mode))
      if (state.mode === 'conflict') return json({ schemaVersion: 1, errorCode: 'RequestIdConflict' }, 409)
      if (state.mode === 'stale') { state.detail = { ...state.detail, session: { ...state.detail.session, tableVersion: state.detail.session.tableVersion + 1 } }; return json({ schemaVersion: 1, errorCode: 'TableVersionConflict' }, 409) }
      const saved = grants.get(value.commandRequestId) ?? receipt(value, grants.get(value.previousAuthorizationId ?? '')); grants.set(value.commandRequestId, saved); state.detail = { ...state.detail, session: { ...state.detail.session, tableVersion: saved.tableVersion } }
      if (state.mode === 'lost') throw new Error('Lost acknowledgement')
      return json(saved)
    }
    if (url.includes('/draft-price-authorizations/heads/')) {
      state.onHeadRead?.(); await state.headHold
      if (state.headMode === '503') return json({}, 503)
      if (state.headMode === 'missing') return json({ schemaVersion: 1, errorCode: 'DraftPriceHeadNotFound' }, 404)
      const draft = url.split('/').at(-1), latest = [...grants.values()].filter(value => value.command.draftLineId === draft).sort((a, b) => b.tableVersion - a.tableVersion)[0]
      if (!latest) return json({ schemaVersion: 1, errorCode: 'DraftPriceHeadNotFound' }, 404)
      const value = { schemaVersion: 1, receipt: state.headMode === 'foreign' ? { ...latest, requesterEmployeeId: 'OTHER' } : latest, sessionStatus: state.detail.session.status, tableVersion: state.detail.session.tableVersion, consumption: state.headMode === 'consumed' ? { orderRequestId: 'KNOWN-ORDER', orderLineId: 'KNOWN-LINE' } : null, observedAt: '2026-12-07T00:01:00Z' }
      return json(state.headMode === 'corrupt' ? { ...value, tableVersion: 0 } : value)
    }
    if (url.includes('/draft-price-authorizations/')) {
      if (state.readMode === 'bad404') return json({ schemaVersion: 2, errorCode: 'DraftPriceNotFound' }, 404)
      if (state.readMode === '503') return json({}, 503)
      const saved = grants.get(url.split('/').at(-1)!)
      return saved ? json(state.readMode === 'corrupt' ? { ...saved, effectiveUnitPrice: saved.effectiveUnitPrice + 1 } : state.readMode === 'foreign' ? { ...saved, requesterEmployeeId: 'OTHER' } : saved) : json({ schemaVersion: 1, errorCode: 'DraftPriceNotFound' }, 404)
    }
    if (url.endsWith('/orders')) {
      const id = JSON.parse(String(init.body)).context.requestId
      if (state.submitMode === 'invalid') return json({ schemaVersion: 1, errorCode: 'InvalidDraftPriceAuthorization' }, 409)
      state.acceptedOrder = true
      if (state.submitMode === 'lost') throw new Error('Lost order acknowledgement')
      return json(order(id, true))
    }
    if (url.includes('/commands/')) return json(order(url.split('/').at(-1)!, state.acceptedOrder), state.acceptedOrder ? 200 : 404)
    return json(url.endsWith('/menu') ? menu : state.detail)
  }
  const client = createOrderingClient(identity, { fetch, requestId: () => `ORDER-${++ids}` }), editor = createBasketEditor(client, scope.tableSessionId, factory), store = createBasketStore(factory)
  return { factory, client, editor, store, grants, calls, state, menu }
}
async function start(h: ReturnType<typeof harness>) { await h.editor.refresh(); await h.editor.addLine(selection) }
async function approve(h: ReturnType<typeof harness>, value = 20, reason: string | null = null) { await h.editor.approvePrice(0, value, reason, '654321', h.editor.getSnapshot().basket!) }
async function invalidHead(h: ReturnType<typeof harness>) { await start(h); await approve(h); h.state.submitMode = 'invalid'; await h.editor.submit(); await h.editor.refresh(); h.state.submitMode = 'ok' }
function newerHead(h: ReturnType<typeof harness>, value = 25) {
  const previous = [...h.grants.values()].sort((a, b) => b.tableVersion - a.tableVersion)[0], command = { ...previous.command, commandRequestId: crypto.randomUUID(), previousAuthorizationId: previous.command.commandRequestId, expectedVersion: previous.tableVersion, newUnitPrice: value }, latest = receipt(command, previous)
  h.grants.set(command.commandRequestId, latest); h.state.detail = { ...h.state.detail, session: { ...h.state.detail.session, tableVersion: latest.tableVersion } }; return latest
}

it('validates and freezes exact owner/command/chain prices and rejects private or contradictory fields', () => {
  const raw = receipt(), parsed = parseDraftPriceReceipt(raw, scope, command()); expect(Object.isFrozen(parsed.command)).toBe(true); expect(Object.isFrozen(parsed)).toBe(true)
  for (const value of [{ ...raw, branchId: 'OTHER' }, { ...raw, requesterEmployeeId: 'OTHER' }, { ...raw, deviceId: 'OTHER' }, { ...raw, initiatorEmployeeId: 'OTHER' }, { ...raw, pin: 'PRIVATE' }, { ...raw, tableVersion: 7 }, { ...raw, effectiveUnitPrice: 21 }, { ...raw, previousUnitPrice: 99 }, { ...raw, committedAt: '2026-12-07' }]) expect(() => parseDraftPriceReceipt(value, scope, command())).toThrow()
  for (const value of [{ ...command(), newUnitPrice: -1 }, { ...command(), newUnitPrice: Infinity }, { ...command(), expectedVersion: Number.MAX_SAFE_INTEGER }, { ...command(), pin: 'PRIVATE' }, { ...command(), draftLineId: 'BAD' }, { ...command(), previousAuthorizationId: 'BAD' }, { ...command(), reason: ' note ' }, { ...command(), reason: 'bad\ntext' }]) expect(() => validateDraftPriceCommand(value)).toThrow()
})
it('atomically reserves a PIN-free stable price target before POST and locks edits, deletion and submission', async () => {
  const h = harness(); await start(h); const before = h.editor.getSnapshot().basket!
  let release!: () => void; h.state.hold = new Promise(resolve => { release = resolve })
  h.state.beforePost = async () => { const saved = (await h.store.load(scope))!; expect(saved.formatVersion).toBe(2); expect(saved.pendingPrice).toBeDefined(); expect(JSON.stringify(saved)).not.toMatch(/pin|credential|token|654321/i); await expect(h.store.save({ ...saved, lines: [] }, saved)).rejects.toThrow(); await expect(h.store.remove(scope, saved)).rejects.toThrow(); await expect(h.store.stage(scope, saved, h.client.snapshot(h.client.prepareSubmitOrder(scope.tableSessionId, saved.lines)))).rejects.toThrow() }
  const pending = approve(h); await waitFor(() => expect(h.calls.some(call => call.init.method === 'POST')).toBe(true)); expect(await h.editor.replaceLine(0, { ...before.lines[0], quantity: 2 })).toBe(false); expect(await h.editor.submit()).toBeNull(); release(); await pending
  expect(h.editor.getSnapshot().basket!.draftPrices![0]!.receipt!.effectiveUnitPrice).toBe(20); expect(h.editor.getSnapshot().basket!.pendingPrice).toBeUndefined()
})
it.each([0, 150.125])('accepts zero/fractional price %s and carries approval through all four editable fields and reload', async value => {
  const h = harness(); await start(h); await approve(h, value, 'Approved note'); const first = h.editor.getSnapshot().basket!, id = first.draftPrices![0]!.draftLineId
  await h.editor.replaceLine(0, { ...first.lines[0], quantity: 3, fulfillmentType: 'Takeaway', comment: 'New note', options: [{ optionGroupId: 'TOP', sellableItemId: 'OPT', quantity: 2 }] }); await h.editor.refresh()
  const saved = h.editor.getSnapshot().basket!; expect(saved.draftPrices![0]!.draftLineId).toBe(id); expect(saved.draftPrices![0]!.receipt!.effectiveUnitPrice).toBe(value); expect(h.calls.filter(call => call.url.endsWith('/draft-price-authorizations') && call.init.method === 'POST')).toHaveLength(1)
  const lines = basketWireLines(saved); expect(lines[0]).toMatchObject({ quantity: 3, fulfillmentType: 'Takeaway', comment: 'New note', priceAuthorizationId: first.draftPrices![0]!.receipt!.command.commandRequestId }); expect(lines[0]).not.toHaveProperty('unitPrice'); expect(lines[0]).not.toHaveProperty('draftLineId')
  const outcome = await h.editor.submit(); expect(outcome?.kind).toBe('durable'); expect(await h.store.load(scope)).toBeNull(); const post = h.calls.find(call => call.url.endsWith('/orders'))!; expect(JSON.parse(String(post.init.body)).lines).toEqual(lines)
})
it('replaces only with a new fresh-PIN command, retaining stable draft ID and previous authorization/price', async () => {
  const h = harness(); await start(h); await approve(h); const first = h.editor.getSnapshot().basket!.draftPrices![0]!.receipt!; await approve(h, 30)
  const latest = h.editor.getSnapshot().basket!.draftPrices![0]!.receipt!; expect(latest.command.draftLineId).toBe(first.command.draftLineId); expect(latest.command.previousAuthorizationId).toBe(first.command.commandRequestId); expect(latest.command.commandRequestId).not.toBe(first.command.commandRequestId); expect(latest.previousUnitPrice).toBe(20)
})
it('does not copy grants to new lines, preserves association when an earlier row is removed and drops it for another item', async () => {
  const h = harness(); await start(h); await h.editor.addLine(selection); await h.editor.approvePrice(1, 20, null, '654321', h.editor.getSnapshot().basket!); const approved = h.editor.getSnapshot().basket!.draftPrices![1]!
  await h.editor.addLine(selection); let saved = h.editor.getSnapshot().basket!; expect(saved.draftPrices).toEqual([null, approved, null]); expect(basketWireLines(saved)[2].priceAuthorizationId).toBeUndefined()
  await h.editor.removeLine(0); saved = h.editor.getSnapshot().basket!; expect(saved.draftPrices).toEqual([approved, null]); await h.editor.removeLine(1); saved = h.editor.getSnapshot().basket!; expect(saved.draftPrices![0]).toEqual(approved)
  await h.editor.replaceLine(0, { ...saved.lines[0], sellableItemId: 'F002' }); expect(h.editor.getSnapshot().basket!.draftPrices![0]).toBeNull(); expect(basketWireLines(h.editor.getSnapshot().basket!)[0].priceAuthorizationId).toBeUndefined()
})
it.each(['lost', 'unsent'])('reload never sends or queries price automatically; %s resolves only through explicit recovery', async mode => {
  const h = harness(); await start(h); h.state.mode = mode; await approve(h); const original = (await h.store.load(scope))!.pendingPrice!
  h.editor.cancel(); const editor = createBasketEditor(h.client, scope.tableSessionId, h.factory); await editor.refresh(); expect(h.calls.filter(call => call.url.includes('/draft-price-authorizations/'))).toHaveLength(0); expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(1)
  await editor.recoverPrice()
  if (mode === 'unsent') { expect(editor.getSnapshot().priceNotFound).toBe(true); expect((await h.store.load(scope))!.pendingPrice).toEqual(original); h.state.mode = 'ok'; await editor.retryPrice('999999'); expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(2); expect(JSON.parse(String(h.calls.filter(call => call.init.method === 'POST')[1].init.body))).toEqual({ command: original, pin: '999999' }) }
  expect((await h.store.load(scope))!.pendingPrice).toBeUndefined(); expect((await h.store.load(scope))!.draftPrices![0]!.receipt!.effectiveUnitPrice).toBe(20)
})
it.each(['401', '403', 'conflict'])('retains the original uncertain price after %s and requires a GET404 before an exact fresh-PIN retry', async mode => {
  const h = harness(); await start(h); h.state.mode = mode; await approve(h); const saved = (await h.store.load(scope))!.pendingPrice!
  await h.editor.retryPrice('999999'); expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(1); await h.editor.recoverPrice(); expect(h.editor.getSnapshot().priceNotFound).toBe(true); h.state.mode = 'ok'; await h.editor.retryPrice('999999'); expect(h.grants.get(saved.commandRequestId)?.command).toEqual(saved)
})
it.each(['503', 'foreign', 'corrupt'])('keeps accepted-but-unconfirmed intent on %s GET without repair or replacement', async mode => {
  const h = harness(); await start(h); h.state.mode = 'lost'; await approve(h); const saved = (await h.store.load(scope))!.pendingPrice; h.state.readMode = mode; await h.editor.recoverPrice(); expect((await h.store.load(scope))!.pendingPrice).toEqual(saved); expect(h.editor.getSnapshot().priceNotFound).toBe(false); expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(1); h.state.readMode = 'ok'; await h.editor.recoverPrice(); expect((await h.store.load(scope))!.pendingPrice).toBeUndefined()
})
it('retires a known stale rejection with a persistent notice and requires explicit new price approval on refreshed data', async () => {
  const h = harness(); await start(h); h.state.mode = 'stale'; await approve(h); expect((await h.store.load(scope))!.pendingPrice).toBeUndefined(); expect(h.editor.getSnapshot().priceMessage).toContain('ข้อมูลโต๊ะหรือราคาเปลี่ยนแล้ว'); h.state.mode = 'ok'; await approve(h); expect(h.editor.getSnapshot().basket!.draftPrices![0]!.receipt!.command.expectedVersion).toBe(2)
})
it('ignores late acceptance after controller cancellation and leaves the original intent for explicit GET', async () => {
  const h = harness(); await start(h); let release!: () => void; h.state.hold = new Promise(resolve => { release = resolve }); const pending = approve(h); await waitFor(() => expect(h.calls.some(call => call.init.method === 'POST')).toBe(true)); h.editor.cancel(); release(); await pending; expect((await h.store.load(scope))!.pendingPrice).toBeDefined(); const other = { ...scope, employeeId: 'OTHER' }; expect(await h.store.load(other)).toBeNull(); await h.editor.refresh(); await h.editor.recoverPrice(); expect((await h.store.load(scope))!.pendingPrice).toBeUndefined()
})
it('recovers a lost SubmitOrder with frozen grant IDs and no second order/approval POST', async () => {
  const h = harness(); await start(h); await approve(h); h.state.submitMode = 'lost'; expect((await h.editor.submit())?.kind).toBe('pending'); const saved = (await h.store.load(scope))!; await h.editor.refresh(); expect((await h.editor.recover())?.kind).toBe('durable'); expect(await h.store.load(scope)).toBeNull(); expect(h.calls.filter(call => call.url.endsWith('/orders'))).toHaveLength(1); expect(h.calls.filter(call => call.url.endsWith('/draft-price-authorizations') && call.init.method === 'POST')).toHaveLength(1); expect(saved.pendingRequestId).not.toBeNull()
})
it('retires only a specifically rejected grant submission atomically and prevents silent fallback to Catalog', async () => {
  const h = harness(); await start(h); await approve(h); h.state.submitMode = 'invalid'; const outcome = await h.editor.submit(); expect(outcome).toMatchObject({ kind: 'blocked', reason: 'draftPriceRejected' }); const saved = (await h.store.load(scope))!; expect(saved.pendingRequestId).toBeNull(); expect(saved.draftPrices![0]!.invalid).toBe(true); expect(() => basketWireLines(saved)).toThrow(); expect(await createCommandJournal(h.factory).list(h.client.scope)).toHaveLength(0); await h.editor.refresh(); await h.editor.submit(); expect(h.calls.filter(call => call.url.endsWith('/orders'))).toHaveLength(1)
})
it('fails closed on corrupt price journal fields without automatic repair/network', async () => {
  const h = harness(); await start(h); h.state.mode = 'unsent'; await approve(h)
  const db = await new Promise<IDBDatabase>(resolve => { const request = h.factory.open(orderingDatabaseName, 2); request.onsuccess = () => resolve(request.result) })
  await new Promise<void>(resolve => { const transaction = db.transaction('baskets', 'readwrite'), store = transaction.objectStore('baskets'), request = store.getAll(); request.onsuccess = () => store.put({ ...request.result[0], pendingPrice: { ...request.result[0].pendingPrice, pin: 'PRIVATE' } }); transaction.oncomplete = () => resolve() }); db.close(); h.calls.splice(0); await h.editor.refresh(); expect(h.editor.getSnapshot().issue).toBe('storageUnavailable'); expect(h.calls).toHaveLength(0); await expect(h.store.load(scope)).rejects.toThrow()
})
it('rejects stale-tab price staging before POST and exposes the latest committed basket for review', async () => {
  const h = harness(); await start(h); const stale = h.editor.getSnapshot().basket!; const saved = await h.store.save({ ...stale, lines: [{ ...stale.lines[0], quantity: 2 }] }, stale)
  await approve(h); expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(0); expect(h.editor.getSnapshot().issue).toBe('localWriteFailed'); expect(await h.store.load(scope)).toEqual(saved)
})
it('does not POST on a transaction/storage failure after the basket was loaded', async () => {
  const factory = new IDBFactory(), original = factory.open.bind(factory); let failWrites = false
  const adapter = { open: (...args: Parameters<IDBFactory['open']>) => {
    const request = original(...args)
    request.addEventListener('success', () => { const db = request.result, transact = db.transaction.bind(db); db.transaction = ((names, mode, options) => { if (failWrites && mode === 'readwrite') throw new Error('Storage unavailable'); return transact(names, mode, options) }) as IDBDatabase['transaction'] })
    return request
  } } as unknown as IDBFactory
  const h = harness(adapter); await start(h); const saved = (await h.store.load(scope))!; failWrites = true; await approve(h); expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(0); expect(h.editor.getSnapshot().priceMessage).toBe('บันทึกคำสั่งราคาไม่ได้ อ่านข้อมูลล่าสุดก่อนดำเนินการ'); expect(await h.store.load(scope)).toEqual(saved)
})
it('clears an open PIN prompt when the basket revision changes before authorization', async () => {
  const h = harness(); await start(h); render(<BasketPanel controller={h.editor} />); await waitFor(() => expect((screen.getByLabelText('ราคาใหม่รายการ 1') as HTMLInputElement).disabled).toBe(false)); await userEvent.type(screen.getByLabelText('ราคาใหม่รายการ 1'), '20'); fireEvent.click(screen.getByRole('button', { name: '🔑 ยืนยันราคาตะกร้ารายการ 1' })); await userEvent.type(screen.getByLabelText('PIN ผู้อนุมัติราคาตะกร้า'), '654321')
  const saved = h.editor.getSnapshot().basket!
  const replacement = { ...saved.lines[0], quantity: 2 }
  expect(await h.editor.replaceLine(0, replacement, saved)).toBe(false)
  const updated = await h.store.save({ ...saved, lines: [replacement] }, saved)
  await act(async () => { await h.editor.refresh() })
  expect(h.editor.getSnapshot().basket).toEqual(updated)
  expect(h.editor.getSnapshot().priceEdit).toBeNull()
  expect(screen.queryByLabelText('PIN ผู้อนุมัติราคาตะกร้า')).toBeNull()
  expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(0)
})
it('allows only one concurrent staged price per basket and refuses mismatched local clears or receipts', async () => {
  const h = harness(); await start(h); const saved = (await h.store.load(scope))!, first = command(), second = { ...first, commandRequestId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff' }
  const results = await Promise.allSettled([h.store.stagePrice(scope, saved, 0, first), h.store.stagePrice(scope, saved, 0, second)]); expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  const pending = (await h.store.load(scope))!; await expect(h.store.rejectPrice(scope, pending, 'OTHER', true)).rejects.toThrow(); await expect(h.store.applyPrice(scope, pending, { ...receipt(pending.pendingPrice!), effectiveUnitPrice: 99 })).rejects.toThrow(); expect(await h.store.load(scope)).toEqual(pending)
})
it('rejects duplicated/foreign price associations and direct grant injection before any basket write', async () => {
  const h = harness(); await start(h); await approve(h); const saved = (await h.store.load(scope))!, association = saved.draftPrices![0]!
  await expect(h.store.save({ ...saved, lines: [...saved.lines, ...saved.lines], draftPrices: [association, association] }, saved)).rejects.toThrow()
  await expect(h.store.save({ ...saved, lines: saved.lines.map(line => ({ ...line, priceAuthorizationId: association.receipt!.command.commandRequestId })) }, saved)).rejects.toThrow()
  await expect(h.store.save({ ...saved, draftPrices: [{ ...association, receipt: { ...association.receipt!, requesterEmployeeId: 'OTHER' } }] }, saved)).rejects.toThrow(); expect(await h.store.load(scope)).toEqual(saved)
})
it('does not enable retry on an unrecognized404 and permits accepted owner recovery after payment lock', async () => {
  const h = harness(); await start(h); h.state.mode = 'unsent'; await approve(h); h.state.readMode = 'bad404'; await h.editor.recoverPrice(); expect(h.editor.getSnapshot().priceNotFound).toBe(false); await h.editor.retryPrice('654321'); expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(1)
  h.state.readMode = 'ok'; await h.editor.recoverPrice(); h.state.mode = 'lost'; await h.editor.retryPrice('654321'); h.state.detail = { ...h.state.detail, session: { ...h.state.detail.session, status: 'PaymentPending' } }; await h.editor.refresh(); expect(h.editor.getSnapshot().issue).toBe('sessionLocked'); await h.editor.recoverPrice(); expect((await h.store.load(scope))!.pendingPrice).toBeUndefined(); expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(2)
})
it('does not retire an unpriced order on an unbound InvalidDraftPriceAuthorization response', async () => {
  const h = harness(); await start(h); h.state.submitMode = 'invalid'; expect((await h.editor.submit())?.kind).toBe('pending'); const saved = (await h.store.load(scope))!; expect(saved.pendingRequestId).not.toBeNull(); expect(await createCommandJournal(h.factory).list(h.client.scope)).toHaveLength(1)
})
it('does not retire a priced submission on a mismatched adapter rejection identity', async () => {
  const h = harness(); await start(h); await approve(h); h.client.execute = async () => ({ kind: 'draftPriceRejected', requestId: 'OTHER' }); expect((await h.editor.submit())?.kind).toBe('pending'); expect((await h.store.load(scope))!.pendingRequestId).not.toBeNull(); expect(await createCommandJournal(h.factory).list(h.client.scope)).toHaveLength(1)
})
it('shows the PIN-free recovery panel, blocks new sends, then uses an empty fresh PIN field only after404', async () => {
  const h = harness(); await start(h); h.state.mode = 'unsent'; await approve(h); render(<BasketPanel controller={h.editor} />)
  const recovery = await screen.findByRole('region', { name: 'คำสั่งราคาตะกร้าที่ค้าง' }); await waitFor(() => expect((within(recovery).getByRole('button', { name: 'ตรวจผลราคาตะกร้าที่ค้าง' }) as HTMLButtonElement).disabled).toBe(false)); expect((screen.getByRole('button', { name: 'ส่งออเดอร์ 1 รายการ' }) as HTMLButtonElement).disabled).toBe(true); expect(screen.queryByLabelText('PIN ผู้อนุมัติราคาตะกร้า')).toBeNull(); fireEvent.click(within(recovery).getByRole('button', { name: 'ตรวจผลราคาตะกร้าที่ค้าง' })); fireEvent.click(await screen.findByRole('button', { name: '🔑 ใช้ PIN ใหม่กับคำสั่งราคาเดิม' })); expect((screen.getByLabelText('PIN ผู้อนุมัติราคาตะกร้า') as HTMLInputElement).value).toBe(''); h.state.mode = 'ok'; await userEvent.type(screen.getByLabelText('PIN ผู้อนุมัติราคาตะกร้า'), '654321'); fireEvent.submit(screen.getByRole('form', { name: 'ยืนยันคำสั่งราคาตะกร้าเดิม' })); await screen.findByText('ราคาอนุมัติ 20.00 บาทต่อหน่วย · ผู้อนุมัติ APPROVER'); expect(screen.queryByLabelText('PIN ผู้อนุมัติราคาตะกร้า')).toBeNull()
})
it('clears cancelled PIN, trims optional reason, displays unit precision and resets PIN on basket revision', async () => {
  const h = harness(); await start(h); const view = render(<BasketPanel controller={h.editor} />); await waitFor(() => expect((screen.getByLabelText('ราคาใหม่รายการ 1') as HTMLInputElement).disabled).toBe(false)); await userEvent.type(screen.getByLabelText('ราคาใหม่รายการ 1'), '150.125'); await userEvent.type(screen.getByLabelText('เหตุผลราคาตะกร้ารายการ 1 (ไม่บังคับ)'), '  Approved  '); fireEvent.click(screen.getByRole('button', { name: '🔑 ยืนยันราคาตะกร้ารายการ 1' })); await userEvent.type(screen.getByLabelText('PIN ผู้อนุมัติราคาตะกร้า'), '654321'); fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก PIN ราคาตะกร้า' })); expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(0); fireEvent.click(screen.getByRole('button', { name: '🔑 ยืนยันราคาตะกร้ารายการ 1' })); expect((screen.getByLabelText('PIN ผู้อนุมัติราคาตะกร้า') as HTMLInputElement).value).toBe(''); await userEvent.type(screen.getByLabelText('PIN ผู้อนุมัติราคาตะกร้า'), '654321'); fireEvent.submit(screen.getByRole('form', { name: 'อนุมัติราคาตะกร้ารายการ 1' })); await screen.findByText('ราคาอนุมัติ 150.125 บาทต่อหน่วย · ผู้อนุมัติ APPROVER'); expect([...h.grants.values()][0].command.reason).toBe('Approved'); view.unmount()
})
it('strictly binds a detached latest observation to owner, slot, master, version and consumption fields', () => {
  const old = receipt(), value = { schemaVersion: 1, receipt: old, sessionStatus: 'Ordering', tableVersion: old.tableVersion, consumption: { orderRequestId: 'ORDER', orderLineId: 'LINE' }, observedAt: '2026-12-07T00:01:00Z' }, parsed = parseDraftPriceHead(value, scope, old)
  expect(Object.isFrozen(parsed.consumption)).toBe(true); expect(Object.isFrozen(parsed)).toBe(true)
  for (const changed of [{ ...value, pin: 'PRIVATE' }, { ...value, schemaVersion: 2 }, { ...value, sessionStatus: 'Available' }, { ...value, tableVersion: 1 }, { ...value, observedAt: 'bad' }, { ...value, consumption: { orderRequestId: 'ORDER', orderLineId: 'LINE', pin: 'PRIVATE' } }, { ...value, receipt: { ...old, masterUnitPrice: 99, previousUnitPrice: 99 } }]) expect(() => parseDraftPriceHead(changed, scope, old)).toThrow()
})
it('requires explicit inspection and confirmation, rechecks the server and preserves mutable line data without POST', async () => {
  const h = harness(); await invalidHead(h); const original = h.editor.getSnapshot().basket!, latest = newerHead(h)
  await h.editor.replaceLine(0, { ...original.lines[0], quantity: 3, fulfillmentType: 'Takeaway', comment: 'Keep this', options: [{ optionGroupId: 'TOP', sellableItemId: 'OPT', quantity: 2 }] }); const before = (await h.store.load(scope))!, posts = h.calls.filter(call => call.init.method === 'POST').length
  await h.editor.refresh(); expect(h.calls.filter(call => call.url.includes('/heads/'))).toHaveLength(0); await h.editor.inspectPriceHead(0, h.editor.getSnapshot().basket!); expect((await h.store.load(scope))!.draftPrices![0]!.invalid).toBe(true); expect(h.editor.getSnapshot().priceHead?.value.receipt).toEqual(latest); expect(await h.editor.submit()).toBeNull(); expect(await h.editor.replaceLine(0, { ...before.lines[0], quantity: 4 })).toBe(false)
  await h.editor.acceptPriceHead(); const saved = (await h.store.load(scope))!; expect(saved.lines).toEqual(before.lines); expect(saved.draftPrices![0]!.receipt).toEqual(latest); expect(saved.draftPrices![0]!.invalid).toBeUndefined(); expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(posts); expect(h.calls.filter(call => call.url.includes('/heads/'))).toHaveLength(2)
  for (const call of h.calls.filter(call => call.url.includes('/heads/'))) { expect(call.init.method).toBe('GET'); expect(call.init.body).toBeUndefined(); expect(call.url).not.toContain('654321') }
  expect((await h.editor.submit())?.kind).toBe('durable'); expect(JSON.parse(String(h.calls.filter(call => call.url.endsWith('/orders')).at(-1)!.init.body)).lines[0].priceAuthorizationId).toBe(latest.command.commandRequestId)
})
it.each(['503', 'foreign', 'corrupt', 'missing'])('preserves the original invalid association on %s latest-head reads', async mode => {
  const h = harness(); await invalidHead(h); newerHead(h); const before = (await h.store.load(scope))!; h.state.headMode = mode; await h.editor.inspectPriceHead(0, before); expect(h.editor.getSnapshot().priceHead).toBeNull(); expect(await h.store.load(scope)).toEqual(before); expect(h.calls.filter(call => call.url.includes('/heads/'))).toHaveLength(1)
})
it('never reuses consumed or locked approvals and closing an observation changes no stored data', async () => {
  const h = harness(); await invalidHead(h); newerHead(h); const before = (await h.store.load(scope))!; h.state.headMode = 'consumed'; await h.editor.inspectPriceHead(0, before); expect(h.editor.getSnapshot().priceHead?.value.consumption?.orderRequestId).toBe('KNOWN-ORDER'); await h.editor.acceptPriceHead(); expect(await h.store.load(scope)).toEqual(before); h.editor.closePriceHead()
  h.state.headMode = 'ok'; h.state.detail = { ...h.state.detail, session: { ...h.state.detail.session, status: 'PaymentPending' } }; await h.editor.inspectPriceHead(0, before); expect(h.editor.getSnapshot().priceHead?.value.sessionStatus).toBe('PaymentPending'); await h.editor.acceptPriceHead(); expect(await h.store.load(scope)).toEqual(before); h.editor.closePriceHead(); expect(h.editor.getSnapshot().priceHead).toBeNull()
})
it('refuses an observation that changes between inspection and explicit acceptance', async () => {
  const h = harness(); await invalidHead(h); newerHead(h); const before = (await h.store.load(scope))!; await h.editor.inspectPriceHead(0, before); newerHead(h, 30); await h.editor.acceptPriceHead(); expect(await h.store.load(scope)).toEqual(before); expect(h.editor.getSnapshot().priceHead).toBeNull(); expect(h.editor.getSnapshot().priceMessage).toContain('เปลี่ยนอีกครั้ง')
})
it('rejects stale-tab reconciliation without overwriting new quantity and keeps invalid grants blocked', async () => {
  const h = harness(); await invalidHead(h); newerHead(h); const before = (await h.store.load(scope))!; await h.editor.inspectPriceHead(0, before); const other = await h.store.save({ ...before, lines: [{ ...before.lines[0], quantity: 7 }] }, before); await h.editor.acceptPriceHead(); expect(await h.store.load(scope)).toEqual(other); expect(h.editor.getSnapshot().issue).toBe('localWriteFailed'); expect(other.draftPrices![0]!.invalid).toBe(true)
})
it('ignores late latest-head reads after owner/controller replacement and does not persist a review', async () => {
  const h = harness(); await invalidHead(h); newerHead(h); let release!: () => void; h.state.headHold = new Promise(resolve => { release = resolve }); const before = (await h.store.load(scope))!, pending = h.editor.inspectPriceHead(0, before); await waitFor(() => expect(h.calls.some(call => call.url.includes('/heads/'))).toBe(true)); h.editor.cancel(); release(); await pending; expect(h.editor.getSnapshot().priceHead).toBeNull(); expect(await h.store.load(scope)).toEqual(before); await h.editor.refresh(); expect(h.editor.getSnapshot().priceHead).toBeNull()
})
it('shows an explicit price comparison with no PIN and clears the invalid marker only after confirmation', async () => {
  const h = harness(); await invalidHead(h); newerHead(h); render(<BasketPanel controller={h.editor} />); await screen.findByRole('button', { name: 'ตรวจราคาล่าสุดจากสาขารายการ 1' }); await waitFor(() => expect((screen.getByRole('button', { name: 'ตรวจราคาล่าสุดจากสาขารายการ 1' }) as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(screen.getByRole('button', { name: 'ตรวจราคาล่าสุดจากสาขารายการ 1' })); const review = await screen.findByRole('region', { name: 'ราคาอนุมัติล่าสุดจากสาขา' }); expect(within(review).getByText(/ราคาในเครื่อง 20.00 → สาขาล่าสุด 25.00/)).toBeDefined(); expect(screen.queryByLabelText('PIN ผู้อนุมัติราคาตะกร้า')).toBeNull(); expect((await h.store.load(scope))!.draftPrices![0]!.invalid).toBe(true); fireEvent.click(within(review).getByRole('button', { name: 'ยืนยันรับราคาล่าสุดกับรายการเดิม' })); await screen.findByText('ราคาอนุมัติ 25.00 บาทต่อหน่วย · ผู้อนุมัติ APPROVER'); expect((await h.store.load(scope))!.draftPrices![0]!.invalid).toBeUndefined()
})

it.each(['lost', 'unsent'])('an expired %s draft price lookup cannot apply a grant or enable a fresh PIN', async mode => {
  const h = harness()
  await start(h)
  h.state.mode = mode
  await approve(h)
  const before = (await h.store.load(scope))!
  const readPrice = h.client.readDraftPrice
  let resume!: () => void
  const late = new Promise<void>(resolve => { resume = resolve })
  const read = vi.spyOn(h.client, 'readDraftPrice').mockImplementationOnce(async intent => {
    const result = await readPrice(intent)
    await late
    return result
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const pending = h.editor.recoverPrice()
  await vi.advanceTimersByTimeAsync(9999)
  expect(h.editor.getSnapshot().activity).toBe('recoveringPrice')
  await vi.advanceTimersByTimeAsync(1)
  expect(read.mock.calls[0][1]?.aborted).toBe(true)
  await pending
  resume()
  await vi.advanceTimersByTimeAsync(20000)
  await h.editor.retryPrice('999999')
  expect(h.editor.getSnapshot()).toMatchObject({ activity: 'idle', basket: before, priceNotFound: false })
  expect(await h.editor.submit()).toBeNull()
  expect(await h.store.load(scope)).toEqual(before)
  expect(read).toHaveBeenCalledOnce()
  await h.editor.recoverPrice()
  expect(read.mock.calls.map(call => call[0])).toEqual([before.pendingPrice, before.pendingPrice])
  expect(h.editor.getSnapshot().priceNotFound).toBe(mode === 'unsent')
  expect(h.editor.getSnapshot().basket?.pendingPrice).toEqual(mode === 'unsent' ? before.pendingPrice : undefined)
  expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(1)
})

it('a lookup error cannot retire a pending price as a definitive POST rejection', async () => {
  const h = harness()
  await start(h)
  h.state.mode = 'lost'
  await approve(h)
  const before = await h.store.load(scope)
  vi.spyOn(h.client, 'readDraftPrice').mockRejectedValueOnce(new DraftPriceRejected('TableVersionConflict', true))
  await h.editor.recoverPrice()
  expect(await h.store.load(scope)).toEqual(before)
  expect(h.editor.getSnapshot().priceNotFound).toBe(false)
  expect(await h.editor.submit()).toBeNull()
})

it.each(['inspect', 'confirm'])('a timed out %s read cannot install a different price or consume the invalid marker', async phase => {
  const h = harness()
  await invalidHead(h)
  const before = (await h.store.load(scope))!, latest = newerHead(h)
  const inspect = () => h.editor.inspectPriceHead(0, before)
  if (phase === 'confirm') await inspect()
  const review = h.editor.getSnapshot().priceHead
  const current = h.client.readDraftPriceHead
  let resume!: () => void
  const late = new Promise<void>(resolve => { resume = resolve })
  const read = vi.spyOn(h.client, 'readDraftPriceHead').mockImplementationOnce(async old => {
    const snapshot = await current(old)
    await late
    return snapshot
  })
  const writes = h.calls.filter(call => call.init.method === 'POST').length
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const pending = phase === 'inspect' ? inspect() : h.editor.acceptPriceHead()
  await vi.advanceTimersByTimeAsync(10000)
  expect(read.mock.calls[0][1]?.aborted).toBe(true)
  await pending
  resume()
  await vi.advanceTimersByTimeAsync(10000)
  expect(h.editor.getSnapshot()).toMatchObject({ activity: 'idle', priceHead: review })
  expect(await h.store.load(scope)).toEqual(before)
  expect(read).toHaveBeenCalledOnce()
  if (phase === 'inspect') await inspect()
  expect(h.editor.getSnapshot().priceHead?.value.receipt).toEqual(latest)
  await h.editor.acceptPriceHead()
  expect((await h.store.load(scope))?.draftPrices?.[0]?.receipt).toEqual(latest)
  expect(h.calls.filter(call => call.init.method === 'POST')).toHaveLength(writes)
})

it('ignores an old price lookup when the displayed line differs at the same revision', async () => {
  const h = harness()
  await invalidHead(h)
  const current = h.editor.getSnapshot().basket!
  const previous = { ...current, lines: [{ ...current.lines[0], quantity: current.lines[0].quantity + 1 }] }
  await h.editor.inspectPriceHead(0, previous)
  expect(h.calls.filter(call => call.url.includes('/heads/'))).toHaveLength(0)
  expect(h.editor.getSnapshot().priceHead).toBeNull()
  expect(await h.store.load(scope)).toEqual(current)
})

async function pricePanel() {
  const h = harness(), user = userEvent.setup()
  await start(h)
  await h.editor.addLine({ ...selection, quantity: 2 })
  const before = await h.store.load(scope)
  const view = render(<BasketPanel controller={h.editor} />)
  await waitFor(() => expect(screen.getByLabelText('ราคาใหม่รายการ 2').closest('fieldset')?.disabled).toBe(false))
  const amount = screen.getByLabelText<HTMLInputElement>('ราคาใหม่รายการ 2')
  const reason = screen.getByLabelText<HTMLInputElement>('เหตุผลราคาตะกร้ารายการ 2 (ไม่บังคับ)')
  const send = screen.getByRole<HTMLButtonElement>('button', { name: 'ส่งออเดอร์ 2 รายการ' })
  const request = screen.getByRole<HTMLButtonElement>('button', { name: '🔑 ยืนยันราคาตะกร้ารายการ 2' })
  return { ...h, user, view, before, amount, reason, send, request }
}

it.each(['0', '21.25', '-5', '1e3'])('keeps an unconfirmed price %s out of storage and prevents a partial send', async value => {
  const { amount, user, send, request, store, before, calls } = await pricePanel()
  fireEvent.change(amount, { target: { value } })
  expect(send.disabled).toBe(true)
  expect(request.disabled).toBe(!['0', '21.25'].includes(value))
  await user.click(send)
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0)
  expect(await store.load(scope)).toEqual(before)
  await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ราคา รายการ 2' }))
  expect(send.disabled).toBe(false)
  expect(amount.value).toBe('')
  expect(document.activeElement).toBe(amount)
  expect(await store.load(scope)).toEqual(before)
})

it('keeps reason-only input on one line and returns to its editor without a write', async () => {
  const { amount, user, send, reason, request, store, before } = await pricePanel()
  await user.type(reason, 'Test')
  expect(send.disabled).toBe(true)
  expect(request.disabled).toBe(true)
  expect(screen.getByLabelText('ราคาใหม่รายการ 1').closest('fieldset')?.disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'อ่านข้อมูลล่าสุด' }).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: 'กลับไปแก้ราคา รายการ 2' }))
  expect(document.activeElement).toBe(amount)
  await user.clear(reason)
  expect(send.disabled).toBe(false)
  expect(await store.load(scope)).toEqual(before)
})

it('Escape in PIN clears only the credential and Escape in the amount discards the proposal', async () => {
  const { amount, user, send, request, store, before, calls } = await pricePanel()
  await user.type(amount, '20')
  await user.click(request)
  const pin = 'PIN ผู้อนุมัติราคาตะกร้า'
  await user.type(screen.getByLabelText(pin), '654321')
  expect(send.disabled).toBe(true)
  await user.keyboard('{Escape}')
  expect(screen.queryByLabelText(pin)).toBeNull()
  expect(amount.value).toBe('20')
  expect(send.disabled).toBe(true)
  await user.click(request)
  expect(screen.getByLabelText<HTMLInputElement>(pin).value).toBe('')
  await user.click(screen.getByRole('button', { name: 'ยกเลิก PIN ราคาตะกร้า' }))
  await user.click(amount)
  await user.keyboard('{Escape}')
  expect(amount.value).toBe('')
  expect(send.disabled).toBe(false)
  expect(calls.filter(c => c.init.method === 'POST')).toHaveLength(0)
  expect(await store.load(scope)).toEqual(before)
})

it('discarding a proposed replacement preserves the approved amount and its association', async () => {
  const h = harness(), user = userEvent.setup()
  await start(h)
  await approve(h, 19.25)
  const before = await h.store.load(scope)
  render(<BasketPanel controller={h.editor} />)
  await screen.findByText('ราคาอนุมัติ 19.25 บาทต่อหน่วย · ผู้อนุมัติ APPROVER')
  await waitFor(() => expect(screen.getByLabelText('ราคาใหม่รายการ 1').closest('fieldset')?.disabled).toBe(false))
  await user.type(screen.getByLabelText('ราคาใหม่รายการ 1'), '0')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'ส่งออเดอร์ 1 รายการ' }).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: 'ยกเลิกแก้ราคา รายการ 1' }))
  expect(await h.store.load(scope)).toEqual(before)
  expect(h.calls.filter(c => c.init.method === 'POST')).toHaveLength(1)
})

it('only the current proposal can request approval and no earlier confirmation can be replayed', async () => {
  const h = harness()
  await start(h)
  const before = h.editor.getSnapshot().basket!
  h.editor.changePriceEdit(0, before, null, '50', 'First')
  const first = h.editor.getSnapshot().priceEdit!
  h.editor.changePriceEdit(0, before, first, '25.25', '  Current  ')
  const current = h.editor.getSnapshot().priceEdit!
  h.editor.discardPriceEdit(first)
  await h.editor.confirmPriceEdit(first, '654321')
  await h.editor.approvePrice(0, 1, null, '654321', before)
  expect(h.editor.getSnapshot().priceEdit).toBe(current)
  expect(await h.editor.submit()).toBeNull()
  expect(h.calls.filter(c => c.init.method === 'POST')).toHaveLength(0)
  const saving = h.editor.confirmPriceEdit(current, '654321')
  await h.editor.confirmPriceEdit(current, '654321')
  await saving
  await h.editor.confirmPriceEdit(current, '654321')
  expect(h.calls.filter(c => c.init.method === 'POST')).toHaveLength(1)
  expect([...h.grants.values()][0].command).toMatchObject({ newUnitPrice: 25.25, reason: 'Current' })
  expect(h.editor.getSnapshot().priceEdit).toBeNull()
  expect(JSON.stringify(await h.store.load(scope))).not.toContain('654321')
})

it('does not authorize a different line when another editor replaces the target after price entry', async () => {
  const h = harness()
  await start(h)
  const original = h.editor.getSnapshot().basket!
  h.editor.changePriceEdit(0, original, null, '25', '')
  const edit = h.editor.getSnapshot().priceEdit!
  const updated = await h.store.save({ ...original, lines: [{ ...original.lines[0], quantity: 5 }] }, original)
  await h.editor.confirmPriceEdit(edit, '654321')
  expect(h.editor.getSnapshot().priceEdit).toBeNull()
  expect(h.editor.getSnapshot().issue).toBe('localWriteFailed')
  expect(await h.editor.submit()).toBeNull()
  expect(await h.store.load(scope)).toEqual(updated)
  expect(h.calls.filter(c => c.init.method === 'POST')).toHaveLength(0)
})
