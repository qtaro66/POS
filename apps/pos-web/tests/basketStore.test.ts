import test from 'node:test'
import assert from 'node:assert/strict'
import { IDBFactory, forceCloseDatabase } from 'fake-indexeddb'
import { createOrderingClient } from '../src/api/orderingClient.ts'
import { createBasketStore } from '../src/ordering/basketStore.ts'
import { createCommandJournal } from '../src/ordering/commandJournal.ts'
import { createCommandRecovery } from '../src/ordering/commandRecovery.ts'
import { basketsStore, commandsStore, orderingDatabaseName } from '../src/ordering/orderingDatabase.ts'

const identity = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH-01', deviceId: 'DEVICE-01', employeeId: 'EMP-01' }
const scope = { ...identity, tableSessionId: 'SESSION-01' }
const line = { sellableItemId: 'ITEM-01', quantity: 2, fulfillmentType: 'Takeaway' as const, comment: 'ไม่เผ็ด', options: [{ optionGroupId: 'TOP', sellableItemId: 'EGG', quantity: 1 }] }
const input = () => ({ ...scope, sessionMasterDataVersion: 'MASTER-01', lines: structuredClone([line]) })
function client(replies: (Response | Error)[] = [], requestId = 'REQUEST-01', overrides = {}) {
  const calls: RequestInit[] = []
  const api = createOrderingClient({ ...identity, deviceCredential: 'v1.aaaa', employeeSessionToken: 'v1.bbbb', ...overrides }, {
    requestId: () => requestId, now: () => new Date('2026-10-31T10:00:00Z'),
    fetch: async (_url, init) => {
      calls.push(init)
      const reply = replies.shift()
      if (reply instanceof Error) throw reply
      assert.ok(reply, 'Unexpected network operation')
      return reply
    },
  })
  const snapshot = api.snapshot(api.prepareSubmitOrder(scope.tableSessionId, [line]))
  return { api, snapshot, calls }
}
function receipt(status = 'BranchAccepted') {
  const missing = status === 'NoDurableResult'
  return { result: { schemaVersion: 1, requestId: 'REQUEST-01', status, tableSessionId: missing ? null : 'SESSION-01', tableSessionStatus: missing ? null : 'Ordering', tableVersion: missing ? null : 1, errorCode: status === 'Rejected' ? 'SoldOut' : null, serverReceivedAt: missing ? null : '2026-10-31T10:00:00Z', branchSequence: missing ? null : 1 }, validationDetails: null }
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
async function open(factory: IDBFactory, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => { const request = factory.open(orderingDatabaseName, version); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
}
async function write(db: IDBDatabase, store: string, value: unknown) {
  await new Promise<void>((resolve, reject) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(value); tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error) })
}

test('basket survives reload, copies input and strips caller price/token fields', async () => {
  const factory = new IDBFactory(), store = createBasketStore(factory), draft = { ...input(), deviceCredential: 'forbidden', lines: [{ ...line, unitPrice: 1 }] }
  const saved = await store.save(draft, null)
  draft.lines[0].quantity = 9
  const reloaded = await createBasketStore(factory).load(scope)
  assert.deepEqual(reloaded, saved)
  assert.equal(reloaded?.lines[0].quantity, 2)
  assert.ok(!JSON.stringify(reloaded).includes('unitPrice') && !JSON.stringify(reloaded).includes('forbidden'))
  assert.equal(reloaded?.sessionMasterDataVersion, 'MASTER-01')
})

test('owner and session partitioning isolates employee, device, branch and origin', async () => {
  const store = createBasketStore(new IDBFactory())
  await store.save(input(), null)
  for (const changed of [{ employeeId: 'OTHER' }, { deviceId: 'OTHER' }, { branchId: 'OTHER' }, { serviceOrigin: 'https://other.example.test' }, { tableSessionId: 'OTHER' }]) assert.equal(await store.load({ ...scope, ...changed }), null)
  assert.equal((await store.list(identity)).length, 1)
  assert.deepEqual(await store.list({ ...identity, employeeId: 'OTHER' }), [])
})

test('compare-and-swap prevents concurrent tabs from silently overwriting a basket', async () => {
  const factory = new IDBFactory(), store = createBasketStore(factory)
  const saved = await store.save(input(), null)
  const results = await Promise.allSettled([store.save({ ...input(), lines: [{ ...line, quantity: 3 }] }, saved), createBasketStore(factory).save({ ...input(), lines: [{ ...line, quantity: 4 }] }, saved)])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.filter(result => result.status === 'rejected').length, 1)
  assert.equal((await store.load(scope))?.revision, 2)
  await assert.rejects(store.save(input(), null))
  await assert.rejects(store.remove(scope, saved))
})

test('empty editable baskets can be saved/deleted but session master version cannot be replaced', async () => {
  const store = createBasketStore(new IDBFactory())
  const saved = await store.save({ ...input(), lines: [] }, null)
  await assert.rejects(store.save({ ...input(), sessionMasterDataVersion: 'NEW-MASTER' }, saved))
  await store.remove(scope, saved)
  assert.equal(await store.load(scope), null)
})

test('a stale tab cannot overwrite or stage a deleted and recreated basket at the same scope', async () => {
  const store = createBasketStore(new IDBFactory()), h = client()
  const original = await store.save(input(), null)
  await store.remove(scope, original)
  const recreated = await store.save(input(), null)
  assert.equal(recreated.revision, original.revision)
  assert.notEqual(recreated.basketId, original.basketId)
  await assert.rejects(store.save(input(), original))
  await assert.rejects(store.remove(scope, original))
  await assert.rejects(store.stage(scope, original, h.snapshot))
  assert.deepEqual(await store.load(scope), recreated)
})

test('version tokens are snapshotted before asynchronous work', async () => {
  const store = createBasketStore(new IDBFactory())
  const original = await store.save(input(), null)
  const updated = await store.save({ ...input(), lines: [{ ...line, quantity: 3 }] }, original)
  const mutable = { ...original }
  const staleSave = store.save(input(), mutable)
  mutable.revision = updated.revision
  await assert.rejects(staleSave)
  assert.deepEqual(await store.load(scope), updated)
})

test('invalid scopes, quantities, sizes and revisions cannot create drafts', async () => {
  const store = createBasketStore(new IDBFactory())
  for (const value of [{ ...input(), serviceOrigin: 'http://branch.example.test' }, { ...input(), employeeId: '' }, { ...input(), sessionMasterDataVersion: '' }, { ...input(), lines: [{ ...line, quantity: 0 }] }, { ...input(), lines: [{ ...line, comment: 'a'.repeat(65537) }] }]) await assert.rejects(store.save(value, null))
  await assert.rejects(store.save(input(), 1))
  assert.deepEqual(await store.list(identity), [])
})

test('staging atomically freezes basket and journals original bytes across reload', async () => {
  const factory = new IDBFactory(), store = createBasketStore(factory), journal = createCommandJournal(factory), h = client()
  const draft = await store.save(input(), null)
  const pending = await store.stage(scope, draft, h.snapshot)
  assert.equal(pending.pendingRequestId, 'REQUEST-01')
  assert.deepEqual(await createBasketStore(factory).load(scope), pending)
  assert.deepEqual((await journal.load(identity, 'REQUEST-01'))?.command, h.snapshot)
  assert.equal(h.calls.length, 0)
  await assert.rejects(store.save(input(), pending))
  await assert.rejects(store.remove(scope, pending))
  await journal.resolve(h.snapshot)
  await assert.rejects(journal.finalize(h.snapshot))
  assert.ok(await journal.load(identity, 'REQUEST-01'))
})

test('mismatched snapshots and actions cannot bind a saved basket', async () => {
  const factory = new IDBFactory(), store = createBasketStore(factory), journal = createCommandJournal(factory)
  const draft = await store.save(input(), null), h = client()
  const body = JSON.parse(h.snapshot.body)
  const wrongLines = { ...h.snapshot, body: JSON.stringify({ ...body, lines: [{ ...body.lines[0], fulfillmentType: 'DineIn' }] }) }
  const openClient = createOrderingClient({ ...identity, deviceCredential: 'v1.aaaa', employeeSessionToken: 'v1.bbbb' })
  const openSnapshot = openClient.snapshot(openClient.prepareOpenTable('A01', 'SESSION-01'))
  for (const snapshot of [wrongLines, client([], 'REQUEST-02', { employeeId: 'OTHER' }).snapshot, openSnapshot]) await assert.rejects(store.stage(scope, draft, snapshot))
  assert.deepEqual(await journal.list(identity), [])
  assert.deepEqual(await store.load(scope), draft)
})

test('an existing request ID cannot be attached to a new basket even with identical bytes', async () => {
  const factory = new IDBFactory(), store = createBasketStore(factory), journal = createCommandJournal(factory), h = client()
  const draft = await store.save(input(), null)
  await journal.add(h.snapshot)
  await assert.rejects(store.stage(scope, draft, h.snapshot))
  assert.deepEqual(await store.load(scope), draft)
  assert.equal((await journal.list(identity)).length, 1)
})

test('lost response recovers with original request and atomically clears accepted basket plus journal', async () => {
  const factory = new IDBFactory(), store = createBasketStore(factory), h = client([json(receipt('NoDurableResult'), 404), new Error('Connection lost')])
  const draft = await store.save(input(), null), pending = await store.stage(scope, draft, h.snapshot)
  const recovery = createCommandRecovery(h.api, createCommandJournal(factory))
  assert.equal((await recovery.retry('REQUEST-01')).result.kind, 'uncertain')
  assert.equal(h.calls[1].body, h.snapshot.body)
  const next = client([json(receipt())]), journal = createCommandJournal(factory)
  const checked = await createCommandRecovery(next.api, journal).recover('REQUEST-01')
  assert.equal(checked.result.kind, 'durable')
  if (checked.result.kind !== 'durable') throw new Error('Expected durable receipt')
  assert.deepEqual(await createBasketStore(factory).apply(scope, pending, h.snapshot, checked.result.response), { kind: 'accepted', basket: null })
  assert.equal(await store.load(scope), null)
  assert.equal(await journal.load(identity, 'REQUEST-01'), null)
  assert.equal(next.calls.length, 1)
  assert.equal(next.calls[0].method, 'GET')
})

test('rejection retains the original basket for review and atomically removes its old command', async () => {
  const factory = new IDBFactory(), store = createBasketStore(factory), journal = createCommandJournal(factory), h = client()
  const draft = await store.save(input(), null), pending = await store.stage(scope, draft, h.snapshot)
  await journal.resolve(h.snapshot)
  const applied = await store.apply(scope, pending, h.snapshot, receipt('Rejected'))
  assert.equal(applied.kind, 'rejected')
  assert.deepEqual(applied.basket?.lines, draft.lines)
  assert.equal(applied.basket?.pendingRequestId, null)
  assert.equal(applied.basket?.revision, pending.revision + 1)
  assert.equal(await journal.load(identity, 'REQUEST-01'), null)
  await assert.rejects(store.apply(scope, pending, h.snapshot, receipt('Rejected')))
  const revised = client([], 'REQUEST-02')
  assert.equal((await store.stage(scope, applied.basket!, revised.snapshot)).pendingRequestId, 'REQUEST-02')
})

test('unresolved or mismatched receipts never clear basket or recovery evidence', async () => {
  const factory = new IDBFactory(), store = createBasketStore(factory), journal = createCommandJournal(factory), h = client()
  const draft = await store.save(input(), null), pending = await store.stage(scope, draft, h.snapshot)
  await assert.rejects(store.apply(scope, pending, h.snapshot, receipt()))
  await journal.resolve(h.snapshot)
  for (const response of [receipt('NoDurableResult'), { ...receipt(), result: { ...receipt().result, requestId: 'OTHER' } }, { ...receipt(), result: { ...receipt().result, tableSessionId: 'OTHER' } }, { ...receipt(), result: { ...receipt().result, schemaVersion: 2 } }]) await assert.rejects(store.apply(scope, pending, h.snapshot, response))
  assert.deepEqual(await store.load(scope), pending)
  assert.equal((await journal.load(identity, 'REQUEST-01'))?.state, 'resolved')
})

test('schema-1 migration preserves pending commands byte-for-byte', async () => {
  const factory = new IDBFactory(), h = client()
  const old = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(orderingDatabaseName, 1)
    request.onupgradeneeded = () => { const store = request.result.createObjectStore(commandsStore, { keyPath: ['command.serviceOrigin', 'command.branchId', 'command.deviceId', 'command.requestId'] }); store.createIndex('scope', ['command.serviceOrigin', 'command.branchId', 'command.deviceId']) }
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error)
  })
  await write(old, commandsStore, { command: h.snapshot, state: 'pending' }); old.close()
  const store = createBasketStore(factory), journal = createCommandJournal(factory)
  assert.deepEqual(await store.list(identity), [])
  assert.equal((await journal.load(identity, 'REQUEST-01'))?.command.body, h.snapshot.body)
  await store.save(input(), null)
  assert.equal((await journal.load(identity, 'REQUEST-01'))?.state, 'pending')
})

test('a blocked schema upgrade fails closed and retries after the old connection closes', async () => {
  const factory = new IDBFactory(), h = client()
  const old = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(orderingDatabaseName, 1)
    request.onupgradeneeded = () => { const store = request.result.createObjectStore(commandsStore, { keyPath: ['command.serviceOrigin', 'command.branchId', 'command.deviceId', 'command.requestId'] }); store.createIndex('scope', ['command.serviceOrigin', 'command.branchId', 'command.deviceId']) }
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error)
  })
  await write(old, commandsStore, { command: h.snapshot, state: 'pending' })
  const baskets = createBasketStore(factory)
  await assert.rejects(baskets.list(identity), /could not be opened/)
  old.close()
  assert.deepEqual(await baskets.list(identity), [])
  assert.equal((await createCommandJournal(factory).load(identity, 'REQUEST-01'))?.command.body, h.snapshot.body)
})

test('constraint failure after journal insertion rolls back both staging writes', async () => {
  const factory = new IDBFactory(), store = createBasketStore(factory), journal = createCommandJournal(factory), h = client()
  const draft = await store.save(input(), null)
  const db = await open(factory)
  // Isolated corruption creates an index conflict, forcing abort after journal.add succeeds.
  await write(db, basketsStore, { ...draft, tableSessionId: 'OTHER-SESSION', pendingRequestId: 'REQUEST-01' }); db.close()
  await assert.rejects(store.stage(scope, draft, h.snapshot))
  assert.deepEqual(await store.load(scope), draft)
  assert.equal(await journal.load(identity, 'REQUEST-01'), null)
})

test('abort after journal deletion rolls back accepted basket cleanup', async () => {
  const factory = new IDBFactory(), originalOpen = factory.open.bind(factory)
  let abortDeletion = false
  factory.open = (...args) => {
    const request = originalOpen(...args)
    request.addEventListener('success', () => {
      const db = request.result, originalTransaction = db.transaction.bind(db)
      db.transaction = (...txArgs) => {
        const tx = originalTransaction(...txArgs), originalStore = tx.objectStore.bind(tx)
        tx.objectStore = name => {
          const store = originalStore(name)
          if (name === commandsStore && abortDeletion) {
            const originalDelete = store.delete.bind(store)
            store.delete = query => { const deletion = originalDelete(query); deletion.addEventListener('success', () => tx.abort()); return deletion }
          }
          return store
        }
        return tx
      }
    })
    return request
  }
  const store = createBasketStore(factory), journal = createCommandJournal(factory), h = client()
  const draft = await store.save(input(), null), pending = await store.stage(scope, draft, h.snapshot)
  await journal.resolve(h.snapshot); abortDeletion = true
  await assert.rejects(store.apply(scope, pending, h.snapshot, receipt()))
  assert.deepEqual(await createBasketStore(factory).load(scope), pending)
  assert.equal((await journal.load(identity, 'REQUEST-01'))?.state, 'resolved')
})

test('a browser-closed connection is reopened on the next read without dropping a staged order', async () => {
  const factory = new IDBFactory(), open = factory.open.bind(factory)
  const connections: IDBDatabase[] = []
  factory.open = (...args) => {
    const request = open(...args)
    request.addEventListener('success', () => connections.push(request.result))
    return request
  }
  const store = createBasketStore(factory), { snapshot, calls } = client([])
  const draft = await store.save(input(), null)
  const pending = await store.stage(scope, draft, snapshot)
  const first = connections[0]
  const closed = new Promise<void>(resolve => first.addEventListener('close', () => resolve()))
  forceCloseDatabase(first)
  await closed
  assert.equal(connections.length, 1)
  assert.deepEqual(await store.load(scope), pending)
  assert.equal(connections.length, 2)
  assert.equal((await createCommandJournal(factory).load(identity, snapshot.requestId))?.state, 'pending')
  assert.deepEqual(calls, [])
})

// Reuse the same ID and revision deliberately. No edit can inherit an older price confirmation.
const draftPrice = {
  schemaVersion: 1, commandRequestId: '10000000-0000-4000-8000-000000000001', expectedVersion: 1,
  tableSessionId: scope.tableSessionId, sellableItemId: line.sellableItemId, draftLineId: '20000000-0000-4000-8000-000000000001',
  newUnitPrice: 40, previousAuthorizationId: null, reason: 'Original',
} as const
const grant = {
  schemaVersion: 1, branchId: scope.branchId, deviceId: scope.deviceId, requesterEmployeeId: scope.employeeId,
  initiatorEmployeeId: scope.employeeId, approverEmployeeId: 'APPROVER', command: draftPrice, tableVersion: 2,
  committedAt: '2026-12-01T00:00:00Z', masterUnitPrice: 100, previousUnitPrice: 100, effectiveUnitPrice: 40,
} as const
const head = {
  schemaVersion: 1, receipt: grant, sessionStatus: 'Ordering', tableVersion: 2, consumption: null,
  observedAt: '2026-12-01T00:01:00Z',
} as const
async function priceStore() {
  const factory = new IDBFactory(), store = createBasketStore(factory)
  const saved = await store.save(input(), null)
  async function overwrite(record: unknown) {
    const db = await open(factory)
    try { await write(db, basketsStore, record) } finally { db.close() }
  }
  return { store, saved, overwrite }
}

for (const [field, change] of [
  ['quantity', { quantity: 5 }], ['fulfillment', { fulfillmentType: 'DineIn' }], ['note', { comment: 'Edited' }],
  ['options', { options: [] }],
] as const) {
  for (const operation of ['save', 'remove']) {
    test('basket ' + operation + ' preserves a same-revision change to ' + field, async () => {
      const { store, saved, overwrite } = await priceStore()
      const other = { ...saved, lines: [{ ...saved.lines[0], ...change }] }
      await overwrite(other)
      await assert.rejects(operation === 'save' ? store.save({ ...saved, lines: [] }, saved) : store.remove(scope, saved))
      assert.deepEqual(await store.load(scope), other)
    })
  }
  for (const operation of ['stage', 'apply', 'reject', 'reconcile']) {
    test('draft price ' + operation + ' refuses a same-revision change to ' + field, async () => {
      const { store, saved, overwrite } = await priceStore()
      const expected = operation === 'stage' ? saved
        : operation === 'reconcile'
          ? await store.save({ ...saved, draftPrices: [{ draftLineId: draftPrice.draftLineId, receipt: grant, invalid: true }] }, saved)
          : await store.stagePrice(scope, saved, 0, draftPrice)
      const other = { ...expected, lines: [{ ...expected.lines[0], ...change }] }
      await overwrite(other)
      const write = operation === 'stage' ? store.stagePrice(scope, expected, 0, draftPrice)
        : operation === 'apply' ? store.applyPrice(scope, expected, grant)
          : operation === 'reject' ? store.rejectPrice(scope, expected, draftPrice.commandRequestId, true)
            : store.reconcilePrice(scope, expected, grant, head)
      await assert.rejects(write)
      assert.deepEqual(await store.load(scope), other)
    })
  }
}
for (const change of [{ reason: 'Replaced' }, { newUnitPrice: 1 }, { expectedVersion: 2 }]) {
  test('a draft rejection cannot erase a changed ' + Object.keys(change)[0] + ' under the same ID', async () => {
    const { store, saved, overwrite } = await priceStore()
    const pending = await store.stagePrice(scope, saved, 0, draftPrice)
    const other = { ...pending, pendingPrice: { ...draftPrice, ...change } }
    await overwrite(other)
    await assert.rejects(store.rejectPrice(scope, pending, draftPrice.commandRequestId, true))
    assert.deepEqual(await store.load(scope), other)
  })
}
for (const outcome of ['accepted', 'rejected']) {
  test('a ' + outcome + ' draft result belongs to the original row even when two lines share a SKU', async () => {
    const { store, saved, overwrite } = await priceStore()
    const duplicate = await store.save({ ...saved, lines: [line, line] }, saved)
    const pending = await store.stagePrice(scope, duplicate, 0, draftPrice)
    const other = { ...pending, draftPrices: [null, pending.draftPrices![0]] }
    await overwrite(other)
    await assert.rejects(outcome === 'accepted' ? store.applyPrice(scope, pending, grant)
      : store.rejectPrice(scope, pending, draftPrice.commandRequestId, false))
    assert.deepEqual(await store.load(scope), other)
  })
}

test('a draft price write validates its owner and complete expectation before waiting for IndexedDB', async () => {
  const { store, saved } = await priceStore()
  const pending = await store.stagePrice(scope, saved, 0, draftPrice)
  await assert.rejects(store.applyPrice(scope, { ...pending, employeeId: 'OTHER' }, grant))
  await assert.rejects(store.rejectPrice(scope, { ...pending, sessionMasterDataVersion: 'CHANGED' }, draftPrice.commandRequestId, false))
  const expected = structuredClone(pending)
  const write = store.applyPrice(scope, expected, grant)
  Object.assign(expected.lines[0], { quantity: 99 })
  const applied = await write
  assert.equal(applied.lines[0].quantity, line.quantity)
  assert.deepEqual(applied.draftPrices?.[0]?.receipt, grant)
  assert.equal(applied.pendingPrice, undefined)
  assert.equal(applied.revision, pending.revision + 1)
})

test('a competing draft apply and rejection can commit exactly one result', async () => {
  const { store, saved } = await priceStore()
  const pending = await store.stagePrice(scope, saved, 0, draftPrice)
  const results = await Promise.allSettled([
    store.applyPrice(scope, pending, grant), store.rejectPrice(scope, pending, draftPrice.commandRequestId, false),
  ])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const after = await store.load(scope)
  assert.equal(after?.pendingPrice, undefined)
  assert.equal(after?.revision, pending.revision + 1)
  assert.deepEqual(after?.draftPrices?.[0]?.receipt, results[0].status === 'fulfilled' ? grant : null)
})

const successor = {
  ...grant, tableVersion: 3, previousUnitPrice: 40, effectiveUnitPrice: 35,
  command: { ...draftPrice, commandRequestId: '10000000-0000-4000-8000-000000000002', expectedVersion: 2,
    newUnitPrice: 35, previousAuthorizationId: draftPrice.commandRequestId },
}
for (const [name, changed] of [
  ['original amount', { ...grant, command: { ...grant.command, newUnitPrice: 39 }, effectiveUnitPrice: 39 }],
  ['original approver', { ...grant, approverEmployeeId: 'DIFFERENT' }],
  ['original reason', { ...grant, command: { ...grant.command, reason: 'Different' } }],
  ['original commit time', { ...grant, committedAt: '2026-12-02T00:00:00Z' }],
  ['reused ID at a higher version', { ...grant, tableVersion: 3, command: { ...grant.command, expectedVersion: 2 } }],
  ['second root', { ...successor, previousUnitPrice: 100, command: { ...successor.command, previousAuthorizationId: null } }],
  ['self-reference', { ...successor, command: { ...successor.command, previousAuthorizationId: successor.command.commandRequestId } }],
  ['direct predecessor price', { ...successor, previousUnitPrice: 99 }],
] as const) {
  test('cannot adopt contradictory draft head evidence for ' + name, async () => {
    const { store, saved } = await priceStore()
    const before = await store.save({ ...saved, draftPrices: [{ draftLineId: draftPrice.draftLineId, receipt: grant, invalid: true }] }, saved)
    await assert.rejects(store.reconcilePrice(scope, before, grant, { ...head, tableVersion: 4, receipt: changed }))
    assert.deepEqual(await store.load(scope), before)
  })
}
for (const [name, valid] of [
  ['same receipt', grant], ['direct successor', successor],
  ['later successor', { ...successor, previousUnitPrice: 25, tableVersion: 5,
    command: { ...successor.command, commandRequestId: '10000000-0000-4000-8000-000000000004',
      previousAuthorizationId: '10000000-0000-4000-8000-000000000003', expectedVersion: 4 } }],
] as const) {
  test('can reconcile the ' + name + ' with a new observation time and unchanged order details', async () => {
    const { store, saved } = await priceStore()
    const before = await store.save({ ...saved, draftPrices: [{ draftLineId: draftPrice.draftLineId, receipt: grant, invalid: true }] }, saved)
    const adopted = await store.reconcilePrice(scope, before, grant, { ...head, tableVersion: 5, receipt: valid })
    assert.deepEqual(adopted.draftPrices, [{ draftLineId: draftPrice.draftLineId, receipt: valid }])
    assert.deepEqual(adopted.lines, before.lines)
    assert.equal(adopted.revision, before.revision + 1)
  })
}

async function pricedSubmission() {
  const factory = new IDBFactory(), store = createBasketStore(factory), journal = createCommandJournal(factory)
  const api = createOrderingClient({ ...identity, deviceCredential: 'v1.aaaa', employeeSessionToken: 'v1.bbbb' }, { requestId: () => 'REQUEST-01' })
  const draft = await store.save({ ...input(), draftPrices: [{ draftLineId: draftPrice.draftLineId, receipt: grant }] }, null)
  const command = api.snapshot(api.prepareSubmitOrder(scope.tableSessionId, [{ ...line, priceAuthorizationId: draftPrice.commandRequestId }]))
  return { factory, store, journal, draft, command }
}

for (const phase of ['stage', 'read', 'apply', 'invalidate'] as const) {
  test('priced submission ' + phase + ' compares local approval evidence beyond the wire ID', async () => {
    const { factory, store, journal, draft, command } = await pricedSubmission()
    const expected = phase === 'stage' ? draft : await store.stage(scope, draft, command)
    const changed = { ...expected, draftPrices: [{ draftLineId: draftPrice.draftLineId, receipt: { ...grant, approverEmployeeId: 'DIFFERENT' } }] }
    const db = await open(factory)
    try { await write(db, basketsStore, changed) } finally { db.close() }
    if (phase === 'apply') await journal.resolve(command)
    if (phase === 'stage') await assert.rejects(store.stage(scope, draft, command))
    if (phase === 'read') await assert.rejects(store.loadSubmission(scope, expected, command))
    if (phase === 'apply') await assert.rejects(store.apply(scope, expected, command, receipt()))
    if (phase === 'invalidate') await assert.rejects(store.retireDraftSubmission(scope, expected, command))
    assert.deepEqual(await store.load(scope), changed)
    assert.deepEqual(await journal.list(identity), phase === 'stage' ? [] : [{ command, state: phase === 'apply' ? 'resolved' : 'pending' }])
  })
}

for (const action of ['apply', 'invalidate'] as const) {
  test('a changed creation timestamp cannot authorize local ' + action + ' with the same order ID', async () => {
    const { factory, store, journal, draft, command } = await pricedSubmission()
    const pending = await store.stage(scope, draft, command)
    const payload = JSON.parse(command.body)
    payload.context.clientCreatedAt = '2026-12-02T00:00:00.000Z'
    const replacement = { command: { ...command, body: JSON.stringify(payload) }, state: action === 'apply' ? 'resolved' : 'pending' }
    const db = await open(factory)
    try { await write(db, commandsStore, replacement) } finally { db.close() }
    if (action === 'apply') await assert.rejects(store.apply(scope, pending, command, receipt()))
    else await assert.rejects(store.retireDraftSubmission(scope, pending, command))
    assert.deepEqual(await store.load(scope), pending)
    assert.deepEqual(await journal.list(identity), [replacement])
  })
}

for (const operation of ['save', 'remove']) {
  for (const difference of ['approval position', 'approval evidence', 'employee', 'session']) {
    test('basket ' + operation + ' rejects a reused revision with different ' + difference, async () => {
      const { store, saved, overwrite } = await priceStore()
      const price = { draftLineId: draftPrice.draftLineId, receipt: grant }
      const before = difference === 'employee' || difference === 'session' ? saved
        : await store.save({ ...saved, lines: [line, line], draftPrices: [price, null] }, saved)
      const other = { ...before, ...(difference === 'employee' ? { employeeId: 'OTHER' }
        : difference === 'session' ? { tableSessionId: 'OTHER' }
          : difference === 'approval position' ? { draftPrices: [null, price] }
            : { draftPrices: [{ ...price, receipt: { ...grant, approverEmployeeId: 'SECOND' } }, null] }) }
      await overwrite(other)
      assert.deepEqual(await store.load(other), other)
      await assert.rejects(operation === 'save' ? store.save({ ...other, lines: [], draftPrices: [] }, before) : store.remove(other, before))
      assert.deepEqual(await store.load(other), other)
    })
  }
}

test('basket edit keeps the original nested comparison and new lines until commit', async () => {
  const { store, saved } = await priceStore()
  const expected = structuredClone(saved), changed = input()
  const pending = store.save(changed, expected)
  Object.assign(expected.lines[0], { quantity: 99 })
  changed.lines[0].options[0].quantity = 99
  const result = await pending
  assert.deepEqual(result.lines, saved.lines)
  assert.equal(result.revision, saved.revision + 1)
  assert.deepEqual(await store.load(scope), result)
})
