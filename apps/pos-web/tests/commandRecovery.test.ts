import test from 'node:test'
import assert from 'node:assert/strict'
import { IDBFactory } from 'fake-indexeddb'
import { createOrderingClient, validateCommandSnapshot, type PreparedCommand } from '../src/api/orderingClient.ts'
import { createRecoveryController } from '../src/ordering/recoveryController.ts'
import { createCommandJournal, readJournalEntry } from '../src/ordering/commandJournal.ts'
import { createBasketStore } from '../src/ordering/basketStore.ts'
import { createCommandRecovery } from '../src/ordering/commandRecovery.ts'

const session = { serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH-01', deviceId: 'DEVICE-01', employeeId: 'EMP-01', deviceCredential: 'v1.aaaa', employeeSessionToken: 'v1.bbbb' }
const line = { sellableItemId: 'ITEM-01', quantity: 2, fulfillmentType: 'Takeaway' as const, comment: 'ไม่เผ็ด', options: [{ optionGroupId: 'TOPPING', sellableItemId: 'EGG', quantity: 1 }] }
function response(status = 'BranchAccepted', tableSessionId: string | null = 'SESSION-01') {
  return {
    result: { schemaVersion: 1, requestId: 'REQUEST-01', status, tableSessionId: status === 'NoDurableResult' ? null : tableSessionId, tableSessionStatus: status === 'NoDurableResult' ? null : 'Ordering', tableVersion: status === 'NoDurableResult' ? null : 1, errorCode: status === 'Rejected' ? 'SoldOut' : null, serverReceivedAt: status === 'NoDurableResult' ? null : '2026-10-31T05:00:00Z', branchSequence: status === 'NoDurableResult' ? null : 1 },
    validationDetails: null,
  }
}
function harness(replies: (Response | Error)[] = [], overrides = {}) {
  const calls: { url: string; init: RequestInit }[] = []
  const client = createOrderingClient({ ...session, ...overrides }, {
    requestId: () => 'REQUEST-01', now: () => new Date('2026-10-31T05:00:00Z'),
    fetch: async (url, init) => {
      calls.push({ url, init })
      const reply = replies.shift()
      if (reply instanceof Error) throw reply
      assert.ok(reply, 'Unexpected network operation')
      return reply
    },
  })
  return { client, calls }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const missing = () => json(response('NoDurableResult'), 404)
const command = (client: ReturnType<typeof createOrderingClient>) => client.prepareSubmitOrder('SESSION-01', [line])

test('cancel-payment reload retries the same version, identity and timestamp on its own route', async () => {
  const factory = new IDBFactory(), first = harness([new Error('Lost')])
  const original = first.client.prepareCancelPaymentRequest('SESSION-01', 2)
  const snapshot = first.client.snapshot(original)
  assert.equal(snapshot.action, 'CancelPaymentRequest')
  assert.equal(JSON.parse(snapshot.body).expectedVersion, 2)
  await createCommandRecovery(first.client, createCommandJournal(factory)).send(original)
  const accepted = response()
  accepted.result.tableVersion = 3
  const second = harness([missing(), json(accepted)])
  const recovery = createCommandRecovery(second.client, createCommandJournal(factory))
  assert.equal((await recovery.list()).length, 1)
  assert.equal(second.calls.length, 0)
  assert.equal((await recovery.retry('REQUEST-01')).result.kind, 'durable')
  assert.equal(second.calls[1].init.body, snapshot.body)
  assert.ok(second.calls[1].url.endsWith('/tables/cancel-payment-request'))
  await recovery.finalize('REQUEST-01')
  assert.equal((await recovery.list()).length, 0)
})

test('cancel-payment snapshot rejects invalid versions, injected fields and alternate actions', () => {
  const { client } = harness(), saved = client.snapshot(client.prepareCancelPaymentRequest('SESSION-01', 2))
  for (const expectedVersion of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '2']) {
    const body = JSON.stringify({ ...JSON.parse(saved.body), expectedVersion })
    assert.throws(() => validateCommandSnapshot({ ...saved, body }))
  }
  assert.throws(() => validateCommandSnapshot({ ...saved, body: JSON.stringify({ ...JSON.parse(saved.body), lines: [line] }) }))
  assert.throws(() => validateCommandSnapshot({ ...saved, action: 'SubmitOrder' }))
})

test('cancel-payment never resolves an accepted receipt with the wrong resulting state or version', async () => {
  for (const [tableSessionStatus, tableVersion] of [['PaymentPending', 3], ['Ordering', 2], ['Completed', 3]] as const) {
    const accepted = response()
    accepted.result.tableSessionStatus = tableSessionStatus
    accepted.result.tableVersion = tableVersion
    const h = harness([json(accepted), json(accepted)]), journal = createCommandJournal(new IDBFactory())
    const recovery = createCommandRecovery(h.client, journal)
    assert.equal((await recovery.send(h.client.prepareCancelPaymentRequest('SESSION-01', 2))).result.kind, 'uncertain')
    assert.equal((await recovery.recover('REQUEST-01')).result.kind, 'unavailable')
    assert.equal((await recovery.list())[0].state, 'pending')
    await assert.rejects(() => recovery.finalize('REQUEST-01'))
    assert.deepEqual(h.calls.map(call => call.init.method), ['POST', 'GET'])
  }
})

test('reload restores original bytes and credentials never enter the journal', async () => {
  const factory = new IDBFactory(), store = createCommandJournal(factory)
  const first = harness([new Error('Connection lost')])
  const recovery = createCommandRecovery(first.client, store)
  assert.equal((await recovery.send(command(first.client))).result.kind, 'uncertain')
  const second = harness([missing(), json(response())])
  const reloaded = createCommandRecovery(second.client, createCommandJournal(factory))
  const entries = await reloaded.list()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].state, 'pending')
  const stored = JSON.stringify(entries)
  assert.ok(!stored.includes(session.deviceCredential) && !stored.includes(session.employeeSessionToken))
  assert.equal(second.calls.length, 0)
  assert.equal((await reloaded.retry('REQUEST-01')).result.kind, 'durable')
  assert.equal(second.calls[0].init.method, 'GET')
  assert.equal(second.calls[1].init.body, first.calls[0].init.body)
  assert.equal((await reloaded.list())[0].state, 'resolved')
  await reloaded.finalize('REQUEST-01')
  assert.deepEqual(await reloaded.list(), [])
})

test('recovery performs GET only and NoDurableResult retains the pending entry', async () => {
  const store = createCommandJournal(new IDBFactory()), h = harness([missing()])
  await store.add(h.client.snapshot(command(h.client)))
  const recovery = createCommandRecovery(h.client, store)
  assert.equal((await recovery.recover('REQUEST-01')).result.kind, 'noDurableResult')
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].init.method, 'GET')
  assert.equal((await recovery.list())[0].state, 'pending')
  await assert.rejects(recovery.finalize('REQUEST-01'))
})

for (const status of ['BranchAccepted', 'Rejected']) {
  test(`explicit retry reconciles ${status} without sending another POST`, async () => {
    const store = createCommandJournal(new IDBFactory()), h = harness([json(response(status))])
    await store.add(h.client.snapshot(command(h.client)))
    const recovery = createCommandRecovery(h.client, store)
    assert.equal((await recovery.retry('REQUEST-01')).result.kind, 'durable')
    assert.equal(h.calls.length, 1)
    assert.equal(h.calls[0].init.method, 'GET')
    assert.equal((await recovery.list())[0].state, 'resolved')
  })
}

test('unavailable lookup prevents retry POST', async () => {
  const store = createCommandJournal(new IDBFactory()), h = harness([new Response(null, { status: 503 })])
  await store.add(h.client.snapshot(command(h.client)))
  assert.equal((await createCommandRecovery(h.client, store).retry('REQUEST-01')).result.kind, 'unavailable')
  assert.equal(h.calls.length, 1)
  assert.equal((await store.list(h.client.scope))[0].state, 'pending')
})

test('missing storage and transaction abort fail closed before POST', async () => {
  for (const store of [createCommandJournal(undefined), {
    ...createCommandJournal(new IDBFactory()), add: async () => { throw new Error('Quota exceeded') },
  }]) {
    const h = harness()
    await assert.rejects(createCommandRecovery(h.client, store).send(command(h.client)))
    assert.equal(h.calls.length, 0)
  }
})

test('accepted Branch result survives local resolve failure and remains recoverable', async () => {
  const store = createCommandJournal(new IDBFactory()), h = harness([json(response()), json(response())])
  const failing = { ...store, resolve: async () => { throw new Error('Disk full') } }
  const outcome = await createCommandRecovery(h.client, failing).send(command(h.client))
  assert.equal(outcome.result.kind, 'durable')
  assert.equal(outcome.recoveryRecorded, false)
  assert.equal((await store.list(h.client.scope))[0].state, 'pending')
  assert.equal((await createCommandRecovery(h.client, store).recover('REQUEST-01')).result.kind, 'durable')
  assert.equal(h.calls[1].init.method, 'GET')
})

test('atomic journal add never overwrites a reused ID with different payload', async () => {
  const factory = new IDBFactory(), store = createCommandJournal(factory), h = harness()
  const snapshot = h.client.snapshot(command(h.client))
  assert.deepEqual((await Promise.all([store.add(snapshot), createCommandJournal(factory).add(snapshot)])).sort(), [false, true])
  const payload = JSON.parse(snapshot.body)
  payload.lines[0].quantity = 3
  await assert.rejects(store.add({ ...snapshot, body: JSON.stringify(payload) }))
  assert.equal((await store.load(h.client.scope, snapshot.requestId))?.command.body, snapshot.body)
})

test('scopes isolate service origins, branches and devices; employees can query but cannot resend another identity', async () => {
  const store = createCommandJournal(new IDBFactory()), h = harness()
  await store.add(h.client.snapshot(command(h.client)))
  for (const scope of [{ ...h.client.scope, serviceOrigin: 'https://other.example.test' }, { ...h.client.scope, branchId: 'OTHER' }, { ...h.client.scope, deviceId: 'OTHER' }]) {
    assert.deepEqual(await store.list(scope), [])
    assert.equal(await store.load(scope, 'REQUEST-01'), null)
  }
  const other = harness([missing()], { employeeId: 'EMP-02' })
  await assert.rejects(createCommandRecovery(other.client, store).retry('REQUEST-01'), /original ordering identity/)
  assert.equal(other.calls.length, 1)
  assert.equal(other.calls[0].init.method, 'GET')
})

test('submit recovery rejects a receipt for a different session; OpenTable permits existing session', async () => {
  const store = createCommandJournal(new IDBFactory()), h = harness([json(response('BranchAccepted', 'OTHER-SESSION'))])
  await store.add(h.client.snapshot(command(h.client)))
  assert.equal((await createCommandRecovery(h.client, store).recover('REQUEST-01')).result.kind, 'unavailable')
  const openStore = createCommandJournal(new IDBFactory()), open = harness([new Error('Lost'), json(response('BranchAccepted', 'EXISTING-SESSION'))])
  const openRecovery = createCommandRecovery(open.client, openStore)
  await openRecovery.send(open.client.prepareOpenTable('A01', 'PROPOSED-SESSION'))
  assert.equal((await openRecovery.recover('REQUEST-01')).result.kind, 'durable')
})

test('canonical snapshots reject malformed, extra-field, modified-context and oversized bodies', () => {
  const h = harness(), snapshot = h.client.snapshot(command(h.client))
  const payload = JSON.parse(snapshot.body)
  for (const value of [
    { ...snapshot, formatVersion: 2 }, { ...snapshot, credential: 'forbidden' },
    { ...snapshot, body: snapshot.body + ' ' }, { ...snapshot, body: '{broken' },
    { ...snapshot, body: JSON.stringify({ ...payload, unitPrice: 5 }) },
    { ...snapshot, requestId: 'DIFFERENT' }, { ...snapshot, employeeId: 'DIFFERENT' },
    { ...snapshot, serviceOrigin: 'http://branch.example.test' },
    { ...snapshot, body: JSON.stringify({ ...payload, lines: [{ ...payload.lines[0], quantity: -1 }] }) },
    { ...snapshot, body: 'a'.repeat(65537) },
  ]) assert.throws(() => validateCommandSnapshot(value))
  assert.deepEqual(validateCommandSnapshot(JSON.parse(JSON.stringify(snapshot))), snapshot)
})

test('restore reserves the original ID and rejects collisions within the client', () => {
  const first = harness(), second = harness()
  const snapshot = first.client.snapshot(command(first.client))
  second.client.restore(snapshot)
  assert.throws(() => command(second.client), /new request identifier/)
  const body = JSON.parse(snapshot.body); body.lines[0].quantity = 7
  assert.throws(() => second.client.restore({ ...snapshot, body: JSON.stringify(body) }), /another payload/)
})

test('existing journal entries cannot be submitted through send again', async () => {
  const h = harness([new Error('Lost')]), recovery = createCommandRecovery(h.client, createCommandJournal(new IDBFactory()))
  const prepared = command(h.client)
  await recovery.send(prepared)
  await assert.rejects(recovery.send(prepared), /already journaled/)
  assert.equal(h.calls.length, 1)
})

test('real IndexedDB collision abort prevents a send from replacing an existing command', async () => {
  const store = createCommandJournal(new IDBFactory()), first = harness(), next = harness()
  await store.add(first.client.snapshot(command(first.client)))
  const changed = next.client.prepareSubmitOrder('SESSION-01', [{ ...line, quantity: 9 }])
  await assert.rejects(createCommandRecovery(next.client, store).send(changed))
  assert.equal(next.calls.length, 0)
  assert.equal(JSON.parse((await store.list(first.client.scope))[0].command.body).lines[0].quantity, 2)
})

test('a previously resolved command is never resent if Branch later reports no durable result', async () => {
  const store = createCommandJournal(new IDBFactory()), h = harness([json(response()), missing()])
  const recovery = createCommandRecovery(h.client, store)
  await recovery.send(command(h.client))
  assert.equal((await recovery.retry('REQUEST-01')).result.kind, 'noDurableResult')
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].init.method, 'GET')
})

test('resolved entries remain visible across reload and are freshly checked before retry', async () => {
  const factory = new IDBFactory(), h = harness([json(response())])
  await createCommandRecovery(h.client, createCommandJournal(factory)).send(command(h.client))
  const next = harness([new Response(null, { status: 503 })]), recovery = createCommandRecovery(next.client, createCommandJournal(factory))
  assert.equal((await recovery.list())[0].state, 'resolved')
  assert.equal((await recovery.retry('REQUEST-01')).result.kind, 'unavailable')
  assert.equal(next.calls.length, 1)
})

test('leaving a payment confirmation during local staging keeps the original for lookup and never starts the POST', async () => {
  const h = harness(), store = createCommandJournal(new IDBFactory()), view = new AbortController()
  const original = h.client.prepareCancelPaymentRequest('SESSION-01', 2)
  const staged = h.client.snapshot(original)
  const recovery = createCommandRecovery(h.client, {
    ...store,
    async add(value) {
      const saved = await store.add(value)
      view.abort()
      return saved
    },
  })
  await assert.rejects(recovery.send(original, undefined, view.signal), { name: 'AbortError' })
  assert.deepEqual(await recovery.list(), [{ command: staged, state: 'pending' }])
  assert.deepEqual(h.calls, [])
})

test('a checked payment snapshot cannot finalize a different resolved command with the same request ID', async () => {
  const first = harness(), other = harness(), store = createCommandJournal(new IDBFactory())
  const original = first.client.snapshot(first.client.prepareCancelPaymentRequest('SESSION-01', 2))
  const current = other.client.snapshot(other.client.prepareCancelPaymentRequest('SESSION-01', 4))
  await store.add(current)
  await store.resolve(current)
  const recovery = createCommandRecovery(first.client, store)
  await assert.rejects(recovery.finalize(original))
  assert.deepEqual(await recovery.list(), [{ command: current, state: 'resolved' }])
  assert.deepEqual(first.calls, [])
})

test('payment finalization checks the displayed snapshot inside the delete transaction without a second detached load', async () => {
  const h = harness(), store = createCommandJournal(new IDBFactory())
  const original = h.client.snapshot(h.client.prepareCancelPaymentRequest('SESSION-01', 2))
  await store.add(original)
  await store.resolve(original)
  const recovery = createCommandRecovery(h.client, { ...store, load: async () => { throw new Error('unexpected read') } })
  await recovery.finalize(original)
  assert.deepEqual(await recovery.list(), [])
  assert.deepEqual(h.calls, [])
})

test('a payment resolved in another tab during a missing status lookup cannot be retried', async () => {
  const h = harness([missing()]), store = createCommandJournal(new IDBFactory())
  const original = h.client.snapshot(h.client.prepareCancelPaymentRequest('SESSION-01', 2))
  await store.add(original)
  let reads = 0
  const recovery = createCommandRecovery(h.client, {
    ...store,
    async load(scope, id) {
      if (++reads === 2) await store.resolve(original)
      return store.load(scope, id)
    },
  })
  await assert.rejects(recovery.retry(original), /already resolved/)
  assert.deepEqual(h.calls.map(call => call.init.method), ['GET'])
  assert.deepEqual(await recovery.list(), [{ command: original, state: 'resolved' }])
})

test('the payment retry owner can retire the final journal read before a late completion', async () => {
  const h = harness([missing()]), store = createCommandJournal(new IDBFactory()), owner = new AbortController()
  const original = h.client.snapshot(h.client.prepareCancelPaymentRequest('SESSION-01', 2))
  await store.add(original)
  let reads = 0
  const recovery = createCommandRecovery(h.client, {
    ...store,
    async load(scope, id) {
      const row = await store.load(scope, id)
      if (++reads === 2) owner.abort()
      return row
    },
  })
  await assert.rejects(recovery.retry(original, undefined, owner.signal), { name: 'AbortError' })
  assert.deepEqual(h.calls.map(call => call.init.method), ['GET'])
  assert.deepEqual(await recovery.list(), [{ command: original, state: 'pending' }])
})

const tableCommands = [
  ['open', (client, changed) => client.prepareOpenTable(changed ? 'B02' : 'A01', 'PROPOSED')],
  ['move', (client, changed) => client.prepareChangeTable('SESSION-01', 2, 'B01', 'Move', [{ orderLineId: 'LINE-1', quantity: changed ? 0 : 1 }])],
  ['close', (client, changed) => client.prepareCloseTable('SESSION-01', 2, changed ? 'Different reason' : 'Empty')],
  ['cancel payment', (client, changed) => client.prepareCancelPaymentRequest('SESSION-01', changed ? 9 : 2)],
] as const satisfies readonly (readonly [string, (client: ReturnType<typeof createOrderingClient>, changed: boolean) => PreparedCommand])[]

for (const [name, prepare] of tableCommands) {
  for (const change of ['missing', 'resolved', 'replaced', 'unreadable']) {
    test(name + ' refuses a first POST if the committed reservation is ' + change, async () => {
      const h = harness(), other = harness(), store = createCommandJournal(new IDBFactory())
      const original = prepare(h.client, false), expected = h.client.snapshot(original)
      const replacement = other.client.snapshot(prepare(other.client, true))
      const recovery = createCommandRecovery(h.client, {
        ...store,
        async load(scope, id) {
          assert.deepEqual(await store.load(scope, id), { command: expected, state: 'pending' })
          if (change === 'unreadable') throw new Error('local read unavailable')
          await store.resolve(expected)
          if (change !== 'resolved') await store.finalize(expected)
          if (change === 'replaced') await store.add(replacement)
          return store.load(scope, id)
        },
      })
      await assert.rejects(recovery.send(original))
      assert.deepEqual(h.calls, [])
      assert.deepEqual(await store.list(h.client.scope), change === 'missing' ? [] : [{
        command: change === 'replaced' ? replacement : expected, state: change === 'resolved' ? 'resolved' : 'pending',
      }])
    })
  }

  test(name + ' stops after the saved record read if the initiating view left', async () => {
    const h = harness(), store = createCommandJournal(new IDBFactory()), view = new AbortController()
    const original = prepare(h.client, false)
    const recovery = createCommandRecovery(h.client, {
      ...store,
      async load(scope, id) {
        const entry = await store.load(scope, id)
        view.abort()
        return entry
      },
    })
    await assert.rejects(recovery.send(original, undefined, view.signal), { name: 'AbortError' })
    assert.deepEqual(await recovery.list(), [{ command: h.client.snapshot(original), state: 'pending' }])
    assert.deepEqual(h.calls, [])
  })

  test(name + ' checks the original bytes again after a missing GET even for a request-ID retry', async () => {
    const h = harness([missing()]), store = createCommandJournal(new IDBFactory()), other = harness()
    const original = h.client.snapshot(prepare(h.client, false)), replacement = other.client.snapshot(prepare(other.client, true))
    await store.add(original)
    let reads = 0
    const recovery = createCommandRecovery(h.client, {
      ...store,
      async load(scope, id) {
        if (++reads === 2) {
          await store.resolve(original)
          await store.finalize(original)
          await store.add(replacement)
        }
        return store.load(scope, id)
      },
    })
    await assert.rejects(recovery.retry(original.requestId), /changed/)
    assert.deepEqual(h.calls.map(call => call.init.method), ['GET'])
    assert.deepEqual(await store.list(h.client.scope), [{ command: replacement, state: 'pending' }])
  })
}

test('the recovery panel verifies the command it displayed even if another tab reuses the ID', async () => {
  const first = harness(), other = harness(), store = createCommandJournal(new IDBFactory())
  const original = first.client.snapshot(first.client.prepareOpenTable('A01', 'PROPOSED'))
  const replacement = other.client.snapshot(other.client.prepareOpenTable('A02', 'PROPOSED'))
  await store.add(original)
  const panel = createRecoveryController(createCommandRecovery(first.client, store))
  await panel.refresh()
  await store.resolve(original)
  await store.finalize(original)
  await store.add(replacement)
  await panel.check(original.requestId)
  assert.equal(panel.getSnapshot().rows[0].phase, 'unavailable')
  assert.deepEqual(first.calls, [])
  assert.deepEqual(await store.list(first.client.scope), [{ command: replacement, state: 'pending' }])
})

test('a damaged command wrapper never authorizes a new table command', () => {
  const first = harness()
  const command = first.client.snapshot(first.client.prepareOpenTable('A01', 'PROPOSED'))
  const valid = { command, state: 'pending' }
  assert.deepEqual(readJournalEntry(valid), valid)
  for (const row of [{ ...valid, other: true }, { command }, { ...valid, state: 'unconfirmed' }, [valid]]) {
    assert.throws(() => readJournalEntry(row))
  }
})

function closeFixture(replies: Response[]) {
  const h = harness(replies), factory = new IDBFactory()
  const journal = createCommandJournal(factory), baskets = createBasketStore(factory)
  const scope = { ...h.client.scope, employeeId: session.employeeId, tableSessionId: 'SESSION-01' }
  const command = h.client.prepareCloseTable(scope.tableSessionId, 1, 'Empty')
  const original = h.client.snapshot(command)
  return { ...h, journal, baskets, scope, command, original, draft: { ...scope, sessionMasterDataVersion: 'MENU', lines: [line] } }
}

test('close dispatch blocks a new draft arriving between the initial basket check and command reservation', async () => {
  const h = closeFixture([])
  const recovery = createCommandRecovery(h.client, { ...h.journal, async add(command) {
    const added = await h.journal.add(command)
    await h.baskets.save(h.draft, null)
    return added
  } })
  await assert.rejects(recovery.send(h.command), /basket/i)
  assert.deepEqual(h.calls, [])
  assert.equal((await h.baskets.load(h.scope))?.lines.length, 1)
  assert.deepEqual(await h.journal.list(h.client.scope), [{ command: h.original, state: 'pending' }])
})

test('close dispatch checks the original basket after the retry GET and retains the exact request for later', async () => {
  const h = closeFixture([missing(), missing(), missing(), new Response(null, { status: 503 })])
  await h.journal.add(h.original)
  const recovery = createCommandRecovery(h.client, h.journal)
  assert.equal((await recovery.recover(h.original)).result.kind, 'noDurableResult')
  const duringLookup = createCommandRecovery({ ...h.client, async commandStatus(id, signal) {
    const reply = await h.client.commandStatus(id, signal)
    await h.baskets.save(h.draft, null)
    return reply
  } }, h.journal)
  await assert.rejects(duringLookup.retry(h.original), /basket/i)
  assert.deepEqual(h.calls.map(call => call.init.method), ['GET', 'GET'])
  assert.deepEqual(await h.journal.list(h.client.scope), [{ command: h.original, state: 'pending' }])
  const saved = await h.baskets.load(h.scope)
  assert.ok(saved)
  await h.baskets.remove(h.scope, saved)
  await recovery.retry(h.original)
  assert.deepEqual(h.calls.map(call => call.init.method), ['GET', 'GET', 'GET', 'POST'])
  assert.equal(h.calls[3].init.body, h.original.body)
})

test('close dispatch can recover an accepted receipt by GET even with a later local draft', async () => {
  const closed = response()
  Object.assign(closed.result, { tableVersion: 2, tableSessionStatus: 'Closed', branchSequence: null })
  const h = closeFixture([json(closed)])
  await h.journal.add(h.original)
  const draft = await h.baskets.save(h.draft, null)
  const result = await createCommandRecovery(h.client, h.journal).retry(h.original)
  assert.equal(result.result.kind, 'durable')
  assert.deepEqual(h.calls.map(call => call.init.method), ['GET'])
  assert.deepEqual(await h.baskets.load(h.scope), draft)
})

test('close dispatch fails closed when the journal cannot confirm the basket snapshot', async () => {
  const h = closeFixture([missing()])
  await h.journal.add(h.original)
  const recovery = createCommandRecovery(h.client, { ...h.journal, load: (scope, id) => h.journal.load(scope, id) })
  await assert.rejects(recovery.retry(h.original), /basket was not checked/i)
  assert.deepEqual(h.calls.map(call => call.init.method), ['GET'])
  assert.deepEqual(await h.journal.list(h.client.scope), [{ command: h.original, state: 'pending' }])
})

for (const difference of ['employee', 'session', 'device', 'empty']) {
  test('close dispatch isolates a basket for a different owner or session or an empty draft: ' + difference, async () => {
    const h = closeFixture([missing(), new Response(null, { status: 503 })])
    const draft = { ...h.draft }
    if (difference === 'employee') draft.employeeId = 'OTHER'
    if (difference === 'session') draft.tableSessionId = 'SESSION-02'
    if (difference === 'device') draft.deviceId = 'DEVICE-02'
    if (difference === 'empty') draft.lines = []
    await h.journal.add(h.original)
    const saved = await h.baskets.save(draft, null)
    await createCommandRecovery(h.client, h.journal).retry(h.original)
    assert.deepEqual(h.calls.map(call => call.init.method), ['GET', 'POST'])
    assert.equal(h.calls[1].init.body, h.original.body)
    assert.deepEqual(await h.baskets.load(draft), saved)
  })
}
