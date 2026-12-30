import test from 'node:test'
import assert from 'node:assert/strict'
import { IDBFactory } from 'fake-indexeddb'
import { createOrderingClient } from '../src/api/orderingClient.ts'
import { createBasketEditor } from '../src/ordering/basketEditor.ts'
import { createBasketStore } from '../src/ordering/basketStore.ts'
import { createCommandJournal } from '../src/ordering/commandJournal.ts'
import { previewDetail } from '../src/ordering/preview.ts'
import type { OrderLine, SessionMenu } from '../src/api/orderingContracts.ts'

const identity = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH-01', deviceId: 'DEVICE-01', employeeId: 'EMP-01' }
const scope = { ...identity, tableSessionId: 'S-A04' }
const selection = { sellableItemId: 'F001', quantity: 1, comment: 'ไม่เผ็ด', options: [] }

test('revision-bound line replacement rejects stale or different basket tokens without changing committed data', async () => {
  const h = harness()
  await h.editor.refresh(); await h.editor.addLine(selection)
  const original = h.editor.getSnapshot().basket!
  assert.equal(await h.editor.replaceLine(0, { ...original.lines[0], quantity: 2 }), true)
  const current = h.editor.getSnapshot().basket!
  assert.equal(await h.editor.replaceLine(0, { ...original.lines[0], quantity: 5 }, original), false)
  assert.equal(await h.editor.replaceLine(0, { ...original.lines[0], quantity: 5 }, { ...current, basketId: 'WRONG-BASKET' }), false)
  assert.deepEqual(h.editor.getSnapshot().basket, current)
  assert.equal(await h.editor.replaceLine(0, { ...current.lines[0], quantity: 3 }, current), true)
  assert.equal(h.editor.getSnapshot().basket!.lines[0].quantity, 3)
  assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 0)
})
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done }); return { promise, resolve } }
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
function receipt(id: string, accepted = true) {
  return { result: { schemaVersion: 1, requestId: id, status: accepted ? 'BranchAccepted' : 'NoDurableResult', tableSessionId: accepted ? 'S-A04' : null, tableSessionStatus: accepted ? 'Ordering' : null, tableVersion: accepted ? 1 : null, serverReceivedAt: accepted ? '2026-11-01T04:00:00Z' : null, errorCode: null, branchSequence: accepted ? 4 : null }, validationDetails: null }
}
function harness(factory = new IDBFactory(), employeeId = identity.employeeId) {
  const state = {
    detail: previewDetail(), detailStatus: 200, menuStatus: 200, accepted: false, losePost: false,
    menu: { schemaVersion: 1, tableSessionId: 'S-A04', masterDataVersion: 'PREVIEW-MASTER', items: [{ sellableItemId: 'F001', kind: 'Item', displayName: 'ตัวอย่างอาหาร', unitPrice: 185, availability: { existsInActivePackage: true, centralActive: true, branchEnabled: true, hasCurrentPrice: true, soldOut: false }, optionGroups: [] }] } as SessionMenu,
    holdReads: undefined as Promise<void> | undefined,
    onRead: undefined as (() => void) | undefined,
    holdPost: undefined as Promise<void> | undefined,
    onPost: undefined as (() => void) | undefined,
  }
  const calls: { url: string; init: RequestInit }[] = []
  let ids = 0
  const client = createOrderingClient({ ...identity, employeeId, deviceCredential: 'v1.aaaa', employeeSessionToken: 'v1.bbbb' }, {
    requestId: () => `REQUEST-${++ids}`, fetch: async (url, init) => {
      calls.push({ url, init })
      if (init.method === 'POST') { state.onPost?.(); await state.holdPost; if (state.losePost) throw new Error('Lost response'); state.accepted = true; return json(receipt(JSON.parse(init.body as string).context.requestId)) }
      if (url.includes('/commands/')) { const id = url.split('/').at(-1)!; return json(receipt(id, state.accepted), state.accepted ? 200 : 404) }
      const value = url.endsWith('/menu') ? state.menu : state.detail, status = url.endsWith('/menu') ? state.menuStatus : state.detailStatus
      state.onRead?.(); await state.holdReads
      return json(value, status)
    },
  })
  return { factory, state, calls, client, editor: createBasketEditor(client, scope.tableSessionId, factory), baskets: createBasketStore(factory), journal: createCommandJournal(factory) }
}

test('construction does no I/O; refresh does not create an empty persisted basket or query commands', async () => {
  const h = harness()
  assert.equal(h.calls.length, 0)
  assert.equal(h.editor.getSnapshot().phase, 'idle')
  await h.editor.refresh()
  assert.equal(h.editor.getSnapshot().phase, 'ready')
  assert.equal(h.editor.getSnapshot().basket, null)
  assert.equal(h.editor.getSnapshot().issue, null)
  assert.equal(await h.baskets.load(scope), null)
  assert.equal(h.calls.length, 2)
})

test('dine-in is the default; changing new fulfillment affects only subsequently persisted lines', async () => {
  const h = harness()
  await h.editor.refresh()
  const first = h.editor.addLine(selection)
  assert.equal(h.editor.getSnapshot().activity, 'saving')
  assert.equal(h.editor.getSnapshot().basket, null)
  h.editor.setNewFulfillment('Takeaway')
  assert.equal(await first, true)
  assert.equal(await h.editor.addLine(selection), true)
  assert.deepEqual(h.editor.getSnapshot().basket?.lines.map(line => line.fulfillmentType), ['DineIn', 'Takeaway'])
  const reloaded = createBasketEditor(h.client, scope.tableSessionId, h.factory)
  await reloaded.refresh()
  assert.deepEqual(reloaded.getSnapshot().basket?.lines, h.editor.getSnapshot().basket?.lines)
  assert.equal(reloaded.getSnapshot().newFulfillment, 'DineIn')
  assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 0)
})

test('replace/remove persist whole draft revisions without changing master data or other lines', async () => {
  const h = harness()
  await h.editor.refresh(); await h.editor.addLine(selection); await h.editor.addLine(selection)
  const changed: OrderLine = { ...selection, quantity: 3, fulfillmentType: 'Takeaway', comment: 'หวานน้อย' }
  assert.equal(await h.editor.replaceLine(0, changed), true)
  assert.equal(h.editor.getSnapshot().basket?.lines[1].quantity, 1)
  assert.equal(h.editor.getSnapshot().basket?.sessionMasterDataVersion, 'PREVIEW-MASTER')
  assert.equal(await h.editor.removeLine(1), true)
  assert.equal(await h.editor.removeLine(0), true)
  assert.deepEqual(h.editor.getSnapshot().basket?.lines, [])
  assert.equal(await h.editor.replaceLine(-1, changed), false)
  assert.equal(await h.editor.removeLine(0), false)
  assert.deepEqual(await h.journal.list(identity), [])
})

test('invalid lines and Sold Out additions are rejected without changing the committed basket', async () => {
  const h = harness()
  await h.editor.refresh()
  assert.equal(await h.editor.addLine({ ...selection, quantity: 0 }), false)
  assert.equal(h.editor.getSnapshot().editError, 'invalidLine')
  h.state.menu = { ...h.state.menu, items: h.state.menu.items.map(item => ({ ...item, availability: { ...item.availability, soldOut: true } })) }
  await h.editor.refresh()
  assert.equal(await h.editor.addLine(selection), false)
  assert.equal(h.editor.getSnapshot().editError, 'selectionUnavailable')
  assert.equal(await h.baskets.load(scope), null)
})

test('removing unavailable old lines remains possible even when other old lines are unavailable', async () => {
  const h = harness()
  await h.editor.refresh(); await h.editor.addLine(selection); await h.editor.addLine(selection)
  h.state.menu = { ...h.state.menu, items: [] }
  await h.editor.refresh()
  assert.equal(await h.editor.removeLine(0), true)
  assert.equal(h.editor.getSnapshot().basket?.lines.length, 1)
  assert.equal(await h.editor.removeLine(0), true)
})

for (const mode of ['locked', 'versionChanged', 'unavailable'] as const) {
  test(`${mode} preserves original saved data and blocks edits`, async () => {
    const h = harness()
    await h.editor.refresh(); await h.editor.addLine(selection)
    const saved = h.editor.getSnapshot().basket
    if (mode === 'locked') h.state.detail = { ...h.state.detail, session: { ...h.state.detail.session, status: 'PaymentPending' } }
    else if (mode === 'versionChanged') h.state.menu = { ...h.state.menu, masterDataVersion: 'NEW-MASTER' }
    else h.state.menuStatus = 503
    await h.editor.refresh()
    assert.equal(h.editor.getSnapshot().issue, mode === 'locked' ? 'sessionLocked' : mode === 'versionChanged' ? 'catalogChanged' : 'catalogUnavailable')
    assert.deepEqual(h.editor.getSnapshot().basket, saved)
    assert.equal(await h.editor.addLine(selection), false)
    assert.equal(await h.editor.removeLine(0), false)
    assert.equal(await h.editor.submit(), null)
    assert.deepEqual(await h.baskets.load(scope), saved)
  })
}

test('a stale-tab write failure retains the committed view and requires refresh before editing', async () => {
  const h = harness()
  await h.editor.refresh(); await h.editor.addLine(selection)
  const saved = h.editor.getSnapshot().basket!
  const updated = await h.baskets.save({ ...saved, lines: [{ ...saved.lines[0], quantity: 4 }] }, saved)
  assert.equal(await h.editor.addLine(selection), false)
  assert.equal(h.editor.getSnapshot().issue, 'localWriteFailed')
  assert.deepEqual(h.editor.getSnapshot().basket, saved)
  assert.deepEqual(await h.baskets.load(scope), updated)
  assert.equal(await h.editor.removeLine(0), false)
  await h.editor.refresh()
  assert.deepEqual(h.editor.getSnapshot().basket, updated)
})

test('only one save runs at a time; unmount/cancel ignores obsolete read results and can restart', async () => {
  const h = harness()
  await h.editor.refresh()
  const first = h.editor.addLine(selection)
  assert.equal(await h.editor.addLine(selection), false)
  assert.equal(await first, true)
  const waiting = deferred<void>()
  const started = deferred<void>()
  h.state.holdReads = waiting.promise
  h.state.onRead = () => started.resolve()
  const refresh = h.editor.refresh()
  await started.promise
  h.editor.cancel()
  waiting.resolve(); await refresh
  assert.equal(h.editor.getSnapshot().phase, 'loading')
  h.state.holdReads = undefined
  await h.editor.refresh()
  assert.equal(h.editor.getSnapshot().phase, 'ready')
  assert.equal(h.editor.getSnapshot().basket?.lines.length, 1)
})

test('a late superseded menu response cannot overwrite fresh session-version checks', async () => {
  const h = harness()
  await h.editor.refresh(); await h.editor.addLine(selection)
  const waiting = deferred<void>(), started = deferred<void>()
  h.state.holdReads = waiting.promise; h.state.onRead = () => started.resolve()
  const older = h.editor.refresh()
  await started.promise
  h.state.menu = { ...h.state.menu, masterDataVersion: 'NEW-MASTER' }
  h.state.holdReads = undefined
  await h.editor.refresh()
  const fresh = h.editor.getSnapshot()
  assert.equal(fresh.issue, 'catalogChanged')
  waiting.resolve(); await older
  assert.equal(h.editor.getSnapshot(), fresh)
})

test('a replacement authenticated editor starts empty and cannot inherit another employee basket', async () => {
  const h = harness()
  await h.editor.refresh(); await h.editor.addLine(selection)
  const saved = h.editor.getSnapshot().basket
  const next = harness(h.factory, 'OTHER-EMPLOYEE')
  assert.equal(next.editor.getSnapshot().basket, null)
  await next.editor.refresh()
  assert.equal(next.editor.getSnapshot().basket, null)
  await next.editor.addLine(selection)
  assert.equal(next.editor.getSnapshot().basket?.employeeId, 'OTHER-EMPLOYEE')
  assert.deepEqual(await h.baskets.load(scope), saved)
})

test('unavailable storage is an explicit failure rather than an editable empty basket', async () => {
  const h = harness(), editor = createBasketEditor(h.client, scope.tableSessionId, undefined)
  await editor.refresh()
  assert.equal(editor.getSnapshot().issue, 'storageUnavailable')
  assert.equal(await editor.addLine(selection), false)
  assert.equal(h.calls.length, 0)
})

test('cancelling an in-flight submission ignores UI completion while preserving its staged request', async () => {
  const h = harness()
  await h.editor.refresh(); await h.editor.addLine(selection)
  const waiting = deferred<void>(), started = deferred<void>()
  h.state.holdPost = waiting.promise; h.state.onPost = () => started.resolve(); h.state.losePost = true
  const sending = h.editor.submit()
  await started.promise
  h.editor.cancel()
  waiting.resolve(); await sending
  assert.equal(h.editor.getSnapshot().outcome, null)
  await h.editor.refresh()
  assert.ok(h.editor.getSnapshot().basket?.pendingRequestId)
  assert.equal(await h.editor.addLine(selection), false)
  assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 1)
})

test('submission applies acceptance, keeps its durable outcome and requires fresh Branch data before more edits', async () => {
  const h = harness()
  await h.editor.refresh(); await h.editor.addLine(selection)
  const result = await h.editor.submit()
  assert.equal(result?.kind, 'durable')
  assert.equal(h.editor.getSnapshot().outcome, result)
  assert.equal(h.editor.getSnapshot().basket, null)
  assert.equal(h.editor.getSnapshot().issue, 'refreshRequired')
  assert.equal(await h.editor.addLine(selection), false)
  await h.editor.refresh()
  assert.equal(await h.editor.addLine(selection), true)
  assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 1)
})

test('reload restores unknown submissions frozen; GET recovery works even when current table is locked', async () => {
  const h = harness()
  await h.editor.refresh(); await h.editor.addLine(selection)
  h.state.losePost = true
  assert.equal((await h.editor.submit())?.kind, 'pending')
  const bound = h.editor.getSnapshot().basket!
  assert.ok(bound.pendingRequestId)
  await h.editor.refresh()
  assert.equal(await h.editor.addLine(selection), false)
  assert.equal(await h.editor.removeLine(0), false)
  h.state.accepted = true
  h.state.detail = { ...h.state.detail, session: { ...h.state.detail.session, status: 'PaymentPending' } }
  const reloaded = createBasketEditor(h.client, scope.tableSessionId, h.factory)
  await reloaded.refresh()
  const posts = h.calls.filter(call => call.init.method === 'POST').length
  assert.equal((await reloaded.recover())?.kind, 'durable')
  assert.equal(reloaded.getSnapshot().basket, null)
  assert.equal(h.calls.filter(call => call.init.method === 'POST').length, posts)
})

test('retry is explicit and retains original bytes, while editable baskets expose no retry action', async () => {
  const h = harness()
  await h.editor.refresh(); await h.editor.addLine(selection)
  assert.equal(await h.editor.retry(), null)
  h.state.losePost = true
  await h.editor.submit()
  const firstBody = h.calls.find(call => call.init.method === 'POST')!.init.body
  h.state.losePost = false
  assert.equal((await h.editor.retry())?.kind, 'durable')
  assert.equal(h.calls.filter(call => call.init.method === 'POST')[1].init.body, firstBody)
})

for (const action of ['edit', 'remove', 'approve']) {
  test('a stale ' + action + ' target cannot act on a different line under the same revision', async () => {
    const h = harness()
    await h.editor.refresh(); await h.editor.addLine(selection)
    const current = h.editor.getSnapshot().basket!
    const previous = { ...current, lines: [{ ...current.lines[0], comment: 'Previous' }] }
    if (action === 'edit') assert.equal(await h.editor.replaceLine(0, { ...previous.lines[0], quantity: 3 }, previous), false)
    if (action === 'remove') assert.equal(await h.editor.removeLine(0, previous), false)
    if (action === 'approve') await h.editor.approvePrice(0, 25, null, '654321', previous)
    assert.deepEqual(h.editor.getSnapshot().basket, current)
    assert.deepEqual(await h.baskets.load(scope), current)
    assert.equal(h.calls.filter(call => call.init.method === 'POST').length, 0)
  })
}

async function editingComment() {
  const h = harness()
  await h.editor.refresh()
  await h.editor.addLine(selection)
  await h.editor.addLine(selection)
  const original = h.editor.getSnapshot().basket!
  h.editor.changeComment(1, 'Second only', original)
  return { ...h, original, edit: h.editor.getSnapshot().commentEdit! }
}

test('typing a comment prevents order, price and line mutations even outside the panel', async () => {
  const { editor, baskets, original, calls, edit } = await editingComment()
  const count = calls.length
  assert.equal(await editor.submit(), null)
  assert.equal(await editor.addLine(selection), false)
  assert.equal(await editor.removeLine(0, original), false)
  assert.equal(await editor.replaceLine(1, { ...original.lines[1], quantity: 7 }, original), false)
  await editor.approvePrice(1, 25, null, '654321', original)
  editor.changeComment(0, 'Other row', original)
  assert.equal(editor.getSnapshot().commentEdit, edit)
  assert.equal(calls.length, count)
  assert.deepEqual(await baskets.load(scope), original)
})

test('applying twice saves one revision on exactly the chosen duplicate and sends only the committed text', async () => {
  const { editor, baskets, original, calls, edit } = await editingComment()
  const saving = editor.applyComment(edit)
  assert.equal(await editor.applyComment(edit), false)
  editor.discardComment(edit)
  assert.equal(await saving, true)
  assert.equal(editor.getSnapshot().commentEdit, null)
  const saved = (await baskets.load(scope))!
  assert.equal(saved.revision, original.revision + 1)
  assert.deepEqual(saved.lines, [original.lines[0], { ...original.lines[1], comment: edit.text }])
  assert.equal(await editor.applyComment(edit), false)
  assert.equal((await editor.submit())?.kind, 'durable')
  const posts = calls.filter(call => call.init.method === 'POST')
  assert.equal(posts.length, 1)
  assert.deepEqual(JSON.parse(posts[0].init.body as string).lines, saved.lines)
})

test('obsolete comment actions and a stale basket cannot overwrite the current text', async () => {
  const { editor, original, edit } = await editingComment()
  editor.changeComment(1, 'Latest', original)
  const latest = editor.getSnapshot().commentEdit
  editor.discardComment(edit)
  assert.equal(await editor.applyComment(edit), false)
  editor.changeComment(1, 'Stale', { ...original, lines: [original.lines[0]] })
  assert.equal(editor.getSnapshot().commentEdit, latest)
  editor.discardComment(latest!)
  editor.changeComment(-1, 'Invalid', original)
  editor.changeComment(2, 'Invalid', original)
  assert.equal(editor.getSnapshot().commentEdit, null)
})

test('a second editor removing the first duplicate invalidates the original comment write', async () => {
  const { editor, factory, baskets, original, edit } = await editingComment()
  const second = harness(factory)
  await second.editor.refresh()
  assert.equal(second.editor.getSnapshot().commentEdit, null)
  assert.equal(await second.editor.removeLine(0, original), true)
  const latest = await baskets.load(scope)
  assert.equal(await editor.applyComment(edit), false)
  assert.equal(editor.getSnapshot().issue, 'localWriteFailed')
  assert.equal(editor.getSnapshot().commentEdit, edit)
  assert.equal(await editor.submit(), null)
  editor.discardComment(edit)
  await editor.refresh()
  assert.equal(await editor.applyComment(edit), false)
  assert.deepEqual(editor.getSnapshot().basket, latest)
  assert.deepEqual(await baskets.load(scope), latest)
})

test('reloading an identical basket invalidates old input and apply events', async () => {
  const { editor, edit, original } = await editingComment()
  await editor.refresh()
  editor.changeComment(1, 'Late event', original)
  assert.equal(await editor.applyComment(edit), false)
  assert.equal(editor.getSnapshot().commentEdit, null)
  assert.deepEqual(editor.getSnapshot().basket, original)
})

test('pending requests and locked sessions reject new comment drafts', async () => {
  const { editor, edit, state, original } = await editingComment()
  editor.discardComment(edit)
  state.detail.session.status = 'PaymentPending'
  await editor.refresh()
  editor.changeComment(1, 'Locked', editor.getSnapshot().basket!)
  assert.equal(editor.getSnapshot().commentEdit, null)
  state.detail.session.status = 'Ordering'
  await editor.refresh()
  state.losePost = true
  await editor.submit()
  const pending = editor.getSnapshot().basket!
  assert.ok(pending.pendingRequestId)
  editor.changeComment(1, 'Pending', pending)
  assert.equal(editor.getSnapshot().commentEdit, null)
  assert.deepEqual(pending.lines, original.lines)
})

async function choosingItem() {
  const h = harness()
  await h.editor.refresh()
  await h.editor.addLine(selection)
  const original = h.editor.getSnapshot().basket!
  const item = h.editor.getSnapshot().menu!.items[0]
  const addition = h.editor.beginAddition(item)!
  assert.ok(addition)
  return { ...h, original, item, addition }
}

test('a proposed menu item protects an existing basket from concurrent commands and edits', async () => {
  const { editor, original, calls, baskets, addition } = await choosingItem()
  const count = calls.length
  assert.equal(await editor.submit(), null)
  assert.equal(await editor.addLine(selection), false)
  assert.equal(await editor.removeLine(0, original), false)
  assert.equal(await editor.replaceLine(0, { ...original.lines[0], quantity: 4 }, original), false)
  editor.changeComment(0, 'Other edit', original)
  assert.equal(editor.getSnapshot().commentEdit, null)
  await editor.approvePrice(0, 25, null, '654321', original)
  assert.equal(calls.length, count)
  assert.deepEqual(await baskets.load(scope), original)
  editor.cancelAddition(addition)
  assert.equal((await editor.submit())?.kind, 'durable')
  const posts = calls.filter(call => call.init.method === 'POST')
  assert.equal(posts.length, 1)
  assert.deepEqual(JSON.parse(posts[0].init.body as string).lines, original.lines)
})

test('only the current selection may add the intended root and old cancellation is harmless', async () => {
  const { editor, item, addition, original, baskets } = await choosingItem()
  const latest = editor.beginAddition(item)!
  assert.notEqual(latest, addition)
  editor.cancelAddition(addition)
  assert.equal(editor.getSnapshot().addition, latest)
  assert.equal(await editor.addLine(selection, addition), false)
  assert.equal(await editor.addLine({ ...selection, sellableItemId: 'F002' }, latest), false)
  assert.equal(await editor.submit(), null)
  assert.deepEqual(await baskets.load(scope), original)
  assert.equal(await editor.addLine(selection, latest), true)
  assert.equal(editor.getSnapshot().addition, null)
  assert.equal(await editor.addLine(selection, latest), false)
  assert.equal((await baskets.load(scope))?.revision, original.revision + 1)
})

test('double confirmation and cancellation during an addition produce one revision with mixed fulfillment', async () => {
  const { editor, addition, original, baskets } = await choosingItem()
  editor.setNewFulfillment('Takeaway')
  const saving = editor.addLine(selection, addition)
  assert.equal(editor.getSnapshot().activity, 'saving')
  editor.cancelAddition(addition)
  assert.equal(editor.getSnapshot().addition, addition)
  assert.equal(await editor.addLine(selection, addition), false)
  assert.equal(await saving, true)
  const saved = (await baskets.load(scope))!
  assert.equal(saved.revision, original.revision + 1)
  assert.deepEqual(saved.lines, [original.lines[0], { ...original.lines[0], fulfillmentType: 'Takeaway' }])
})

test('invalid options keep the addition open and block sending until cancellation', async () => {
  const { editor, addition, original, baskets } = await choosingItem()
  assert.equal(await editor.addLine({ ...selection, options: [{ optionGroupId: 'OLD', sellableItemId: 'UNKNOWN', quantity: 1 }] }, addition), false)
  assert.equal(editor.getSnapshot().editError, 'selectionUnavailable')
  assert.equal(editor.getSnapshot().addition, addition)
  assert.equal(await editor.submit(), null)
  editor.cancelAddition(addition)
  assert.equal(editor.getSnapshot().editError, null)
  assert.equal(await editor.addLine(selection, addition), false)
  assert.deepEqual(await baskets.load(scope), original)
})

test('refresh discards the proposal and rejects events from an earlier menu and a sold out root', async () => {
  const { editor, item, addition, state, original, baskets } = await choosingItem()
  await editor.refresh()
  assert.equal(editor.getSnapshot().addition, null)
  assert.equal(editor.beginAddition(item), null)
  assert.equal(await editor.addLine(selection, addition), false)
  state.menu = { ...state.menu, items: [{ ...item, availability: { ...item.availability, soldOut: true } }] }
  await editor.refresh()
  assert.equal(editor.beginAddition(editor.getSnapshot().menu!.items[0]), null)
  assert.deepEqual(await baskets.load(scope), original)
})

test('comment ownership and pending order recovery prevent a new menu selection', async () => {
  const { editor, item, addition, original, state } = await choosingItem()
  editor.cancelAddition(addition)
  editor.changeComment(0, 'Proposed', original)
  assert.equal(editor.beginAddition(item), null)
  editor.discardComment(editor.getSnapshot().commentEdit!)
  state.losePost = true
  await editor.submit()
  assert.ok(editor.getSnapshot().basket?.pendingRequestId)
  assert.equal(editor.beginAddition(item), null)
  assert.equal(editor.getSnapshot().addition, null)
})

test('an unconfirmed price prevents command, line, menu and comment writes on the same saved basket', async () => {
  const { editor, calls, baskets } = harness()
  await editor.refresh()
  await editor.addLine(selection)
  const before = editor.getSnapshot().basket!, item = editor.getSnapshot().menu!.items[0]
  editor.changePriceEdit(0, before, null, '0', 'Sample')
  const edit = editor.getSnapshot().priceEdit!
  assert.ok(edit)
  assert.equal(await editor.submit(), null)
  assert.equal(await editor.addLine(selection), false)
  assert.equal(await editor.replaceLine(0, { ...before.lines[0], quantity: 9 }), false)
  assert.equal(await editor.removeLine(0), false)
  assert.equal(editor.beginAddition(item), null)
  editor.changeComment(0, 'Different', before)
  assert.equal(editor.getSnapshot().commentEdit, null)
  assert.equal(editor.getSnapshot().priceEdit, edit)
  assert.deepEqual(await baskets.load(scope), before)
  assert.equal(calls.filter(c => c.init.method === 'POST').length, 0)
  editor.discardPriceEdit(edit)
  assert.equal((await editor.submit())?.kind, 'durable')
  const posts = calls.filter(c => c.init.method === 'POST')
  assert.equal(posts.length, 1)
  assert.deepEqual(JSON.parse(posts[0].init.body as string).lines, before.lines)
})

test('obsolete events cannot restore a discarded proposal or cross rows and refresh boundaries', async () => {
  const { editor, calls } = harness()
  await editor.refresh()
  await editor.addLine(selection)
  await editor.addLine(selection)
  const basket = editor.getSnapshot().basket!
  editor.changePriceEdit(0, basket, null, '20', '')
  const first = editor.getSnapshot().priceEdit!
  editor.changePriceEdit(1, basket, first, '70', '')
  assert.equal(editor.getSnapshot().priceEdit, first)
  editor.discardPriceEdit(first)
  editor.changePriceEdit(0, basket, first, '80', '')
  assert.equal(editor.getSnapshot().priceEdit, null)
  editor.changePriceEdit(1, basket, null, '30', '')
  const next = editor.getSnapshot().priceEdit!
  await editor.refresh()
  editor.changePriceEdit(0, basket, null, '40', '')
  await editor.confirmPriceEdit(next, '654321')
  assert.equal(editor.getSnapshot().priceEdit, null)
  assert.equal(calls.filter(c => c.init.method === 'POST').length, 0)
})

test('invalid and incomplete prices never reach Branch even if confirmation is called directly', async () => {
  const { editor, calls, baskets } = harness()
  await editor.refresh()
  await editor.addLine({ ...selection, quantity: 2 })
  const basket = editor.getSnapshot().basket!
  for (const value of ['', '-1', '1e3', 'abc', '1.', '9007199254740991']) {
    editor.changePriceEdit(0, basket, editor.getSnapshot().priceEdit, value, 'Reason')
    await editor.confirmPriceEdit(editor.getSnapshot().priceEdit!, '654321')
    assert.equal(await editor.submit(), null)
  }
  assert.equal(calls.filter(c => c.init.method === 'POST').length, 0)
  assert.deepEqual(await baskets.load(scope), basket)
})

test('an in-flight order, comment or menu choice cannot be replaced by a new price proposal', async () => {
  const { editor, addition, original, state } = await choosingItem()
  const tryEdit = () => {
    editor.changePriceEdit(0, editor.getSnapshot().basket!, null, '10', '')
    assert.equal(editor.getSnapshot().priceEdit, null)
  }
  tryEdit()
  editor.cancelAddition(addition)
  editor.changeComment(0, 'Draft', original)
  tryEdit()
  editor.discardComment(editor.getSnapshot().commentEdit!)
  state.losePost = true
  await editor.submit()
  assert.ok(editor.getSnapshot().basket?.pendingRequestId)
  tryEdit()
})

test('observed payment lock blocks new work without writing the saved basket or contacting Branch', async () => {
  const { editor, state, baskets, calls } = harness()
  await editor.refresh()
  await editor.addLine(selection)
  const saved = editor.getSnapshot().basket!, count = calls.length
  editor.observeSession({ ...state.detail.session, status: 'PaymentPending', tableVersion: 2 })
  assert.equal(editor.getSnapshot().issue, 'sessionLocked')
  assert.equal(editor.beginAddition(state.menu.items[0]), null)
  assert.equal(await editor.addLine(selection), false)
  assert.equal(await editor.replaceLine(0, { ...saved.lines[0], quantity: 2 }, saved), false)
  assert.equal(await editor.removeLine(0, saved), false)
  editor.changeComment(0, 'new', saved)
  assert.equal(editor.getSnapshot().commentEdit, null)
  await editor.approvePrice(0, 25, null, '654321', saved)
  assert.equal(await editor.submit(), null)
  assert.equal(calls.length, count)
  assert.deepEqual(await baskets.load(scope), saved)
})

test('a delayed ordering read cannot reopen a locked editor until a newer basket refresh', async () => {
  const { editor, state } = harness()
  const release = deferred<void>(), started = deferred<void>()
  state.holdReads = release.promise
  state.onRead = () => started.resolve()
  const first = editor.refresh()
  await started.promise
  editor.observeSession({ ...state.detail.session, tableVersion: 4, status: 'PaymentInProgress' })
  editor.observeSession({ ...state.detail.session, tableVersion: 2, status: 'PaymentPending' })
  release.resolve()
  await first
  assert.equal(editor.getSnapshot().issue, 'sessionLocked')
  state.detail = { ...state.detail, session: { ...state.detail.session, tableVersion: 4 } }
  await editor.refresh()
  assert.equal(editor.getSnapshot().issue, 'sessionLocked')
  state.detail = { ...state.detail, session: { ...state.detail.session, tableVersion: 5 } }
  editor.observeSession(state.detail.session)
  assert.equal(editor.getSnapshot().issue, 'sessionLocked')
  await editor.refresh()
  assert.equal(editor.getSnapshot().issue, null)
  assert.equal(await editor.addLine(selection), true)
})

test('an unrelated session, older lock and concurrent append cannot freeze a current ordering basket', async () => {
  const { editor, state } = harness()
  state.detail = { ...state.detail, session: { ...state.detail.session, tableVersion: 3 } }
  await editor.refresh()
  editor.observeSession({ ...state.detail.session, tableSessionId: 'OTHER', tableVersion: 7, status: 'PaymentPending' })
  editor.observeSession({ ...state.detail.session, tableVersion: 2, status: 'Closed' })
  editor.observeSession({ ...state.detail.session, tableVersion: 4 })
  assert.equal(editor.getSnapshot().issue, null)
  assert.equal(await editor.addLine(selection), true)
  await editor.refresh()
  assert.equal(editor.getSnapshot().issue, null)
})

test('a lock preserves pending order recovery by request ID without a second POST', async () => {
  const { editor, state, calls } = harness()
  await editor.refresh()
  await editor.addLine(selection)
  state.losePost = true
  assert.equal((await editor.submit())?.kind, 'pending')
  const id = editor.getSnapshot().basket!.pendingRequestId
  assert.ok(id)
  editor.observeSession({ ...state.detail.session, status: 'PaymentPending', tableVersion: 2 })
  assert.equal(editor.getSnapshot().basket!.pendingRequestId, id)
  state.accepted = true
  assert.equal((await editor.recover())?.kind, 'durable')
  assert.equal(editor.getSnapshot().basket, null)
  assert.equal(calls.filter(call => call.init.method === 'POST').length, 1)
})

test('a lock keeps an open note available for copying or discard without allowing its application', async () => {
  const { editor, state, baskets } = harness()
  await editor.refresh()
  await editor.addLine(selection)
  const saved = editor.getSnapshot().basket!
  editor.changeComment(0, 'proposal', saved)
  const edit = editor.getSnapshot().commentEdit!
  editor.observeSession({ ...state.detail.session, status: 'PartiallyPaid', tableVersion: 2 })
  assert.equal(await editor.applyComment(edit), false)
  assert.equal(editor.getSnapshot().commentEdit, edit)
  editor.discardComment(edit)
  assert.equal(editor.getSnapshot().commentEdit, null)
  assert.deepEqual(await baskets.load(scope), saved)
})

test('a move found at submission keeps the draft unstaged until the new table is read', async () => {
  const { editor, state, calls, baskets } = harness()
  await editor.refresh()
  await editor.addLine(selection)
  const saved = editor.getSnapshot().basket!
  state.detail = previewDetail('S-A04', 'A08')
  state.detail = { ...state.detail, session: { ...state.detail.session, tableVersion: 2 } }
  assert.deepEqual(await editor.submit(), { kind: 'blocked', reason: 'tableChanged' })
  assert.equal(calls.some(call => call.init.method === 'POST'), false)
  assert.deepEqual(await baskets.load(scope), saved)
  await editor.refresh()
  assert.equal(editor.getSnapshot().detail?.session.tableId, 'A08')
  assert.equal((await editor.submit())?.kind, 'durable')
  const posts = calls.filter(call => call.init.method === 'POST')
  assert.equal(posts.length, 1)
  const body = JSON.parse(posts[0].init.body as string)
  assert.equal(body.context.tableSessionId, scope.tableSessionId)
  assert.equal(body.context.requestId, 'REQUEST-1')
  assert.deepEqual(body.lines, saved.lines)
})

test('a move during the menu check stops staging even when preflight detail was current', async () => {
  const { editor, state, baskets, calls } = harness()
  await editor.refresh()
  await editor.addLine(selection)
  const saved = editor.getSnapshot().basket!
  let reads = 0
  state.onRead = () => {
    if (++reads === 2) editor.observeSession({ ...state.detail.session, tableVersion: 2, tableId: 'A08' })
  }
  assert.deepEqual(await editor.submit(), { kind: 'blocked', reason: 'tableChanged' })
  assert.deepEqual(await baskets.load(scope), saved)
  assert.equal(calls.some(call => call.init.method === 'POST'), false)
})

test('a move blocks resending a frozen request until review and then reuses its exact bytes', async () => {
  const { editor, state, calls, baskets } = harness()
  await editor.refresh()
  await editor.addLine(selection)
  state.losePost = true
  assert.equal((await editor.submit())?.kind, 'pending')
  const frozen = editor.getSnapshot().basket!
  state.losePost = false
  state.detail = { ...state.detail, session: { ...state.detail.session, tableVersion: 2, tableId: 'A08' } }
  assert.deepEqual(await editor.retry(), { kind: 'blocked', requestId: frozen.pendingRequestId, reason: 'tableChanged' })
  assert.deepEqual(await baskets.load(scope), frozen)
  assert.equal(calls.filter(call => call.init.method === 'POST').length, 1)
  await editor.refresh()
  assert.equal((await editor.retry())?.kind, 'durable')
  const posts = calls.filter(call => call.init.method === 'POST')
  assert.equal(posts.length, 2)
  assert.equal(posts[1].init.body, posts[0].init.body)
})

test('GET recovery of an already accepted order remains available after an observed move', async () => {
  const { editor, state, calls } = harness()
  await editor.refresh()
  await editor.addLine(selection)
  state.losePost = true
  assert.equal((await editor.submit())?.kind, 'pending')
  state.accepted = true
  editor.observeSession({ ...state.detail.session, tableVersion: 3, tableId: 'A08' })
  assert.equal((await editor.recover())?.kind, 'durable')
  assert.equal(editor.getSnapshot().basket, null)
  assert.equal(calls.filter(call => call.init.method === 'POST').length, 1)
})

test('an older destination cannot override a later move or lift a payment lock', async () => {
  const { editor, state } = harness()
  const session = state.detail.session
  await editor.refresh()
  editor.observeSession({ ...session, tableVersion: 4, tableId: 'A09' })
  editor.observeSession({ ...session, tableVersion: 3, tableId: 'A08' })
  state.detail = { ...state.detail, session: { ...session, tableVersion: 3, tableId: 'A08' } }
  await editor.refresh()
  assert.equal(editor.getSnapshot().issue, 'tableChanged')
  state.detail = { ...state.detail, session: { ...session, tableVersion: 4, tableId: 'A09' } }
  await editor.refresh()
  assert.equal(editor.getSnapshot().issue, null)
  editor.observeSession({ ...session, tableVersion: 3 })
  assert.equal(editor.getSnapshot().issue, null)
  editor.observeSession({ ...session, tableVersion: 5, tableId: 'A08' })
  editor.observeSession({ ...session, tableVersion: 6, tableId: 'A08', status: 'PaymentPending' })
  assert.equal(editor.getSnapshot().issue, 'sessionLocked')
})

test('a move from another session and a same-table append leave the basket editable', async () => {
  const { editor, state } = harness()
  await editor.refresh()
  editor.observeSession({ ...state.detail.session, tableSessionId: 'OTHER', tableVersion: 9, tableId: 'A08' })
  editor.observeSession({ ...state.detail.session, tableVersion: 2 })
  assert.equal(await editor.addLine(selection), true)
  assert.equal((await editor.submit())?.kind, 'durable')
})

test('conflicting tables at the same version require a newer authoritative read', async () => {
  const { editor, state } = harness()
  await editor.refresh()
  const conflicting = { ...state.detail.session, tableId: 'A08' }
  editor.observeSession(conflicting)
  assert.equal(editor.getSnapshot().issue, 'tableChanged')
  await editor.refresh()
  assert.equal(await editor.addLine(selection), false)
  state.detail = { ...state.detail, session: { ...conflicting, tableVersion: conflicting.tableVersion + 1 } }
  await editor.refresh()
  assert.equal(editor.getSnapshot().issue, null)
  assert.equal(await editor.addLine(selection), true)
})
