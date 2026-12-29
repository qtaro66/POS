import { parseStoreCashSummary, parseStoreTableTotals, readClosingBlockedTables } from '../src/api/storeLifecycleContracts.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createOrderingClient, validateCommandSnapshot } from '../src/api/orderingClient.ts'
import { parseTransferNoticeStatus, snapshotTransferSelections } from '../src/api/transferNoticeContracts.ts'

const noticeStatusFixture = () => ({ schemaVersion: 1, requestId: 'MOVE-1', transferEventId: 'TRF-000001', tableSessionId: 'SESSION-1',
  sourceTableId: 'A01', destinationTableId: 'A02', createdAt: '2026-12-05T00:14:32.1234567+00:00', dispatchEnabled: false,
  jobs: [{ printJobId: 'JOB-1', targetStationId: null, status: 'PrintQueued' }, { printJobId: 'JOB-2', targetStationId: 'KITCHEN', status: 'Unknown' }] })

test('transfer choices are cloned, bounded and preserve explicit zero/empty versus omitted legacy body', () => {
  const input = [{ orderLineId: 'LINE-1', quantity: 0 }], saved = snapshotTransferSelections(input)
  input[0].quantity = 7; assert.equal(saved[0].quantity, 0); assert.ok(Object.isFrozen(saved[0]))
  assert.deepEqual(snapshotTransferSelections([]), [])
  for (const invalid of [null, [{ orderLineId: 'L', quantity: -1 }], [{ orderLineId: 'L', quantity: 1.5 }], [{ orderLineId: 'L', quantity: 2147483648 }], [{ orderLineId: 'L', quantity: 1, extra: true }], [{ orderLineId: 'L', quantity: 0 }, { orderLineId: 'L', quantity: 0 }]]) assert.throws(() => snapshotTransferSelections(invalid))
  const client = createOrderingClient({ serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' })
  const legacy = client.snapshot(client.prepareChangeTable('SESSION-1', 1, 'A02', 'Reason'))
  assert.equal(Object.hasOwn(JSON.parse(legacy.body), 'notificationSelections'), false); assert.deepEqual(validateCommandSnapshot(legacy), legacy)
  const explicit = client.snapshot(client.prepareChangeTable('SESSION-1', 1, 'A02', 'Reason', []))
  assert.deepEqual(JSON.parse(explicit.body).notificationSelections, []); assert.deepEqual(validateCommandSnapshot(explicit), explicit)
  const corrupt = { ...explicit, body: explicit.body.replace('"notificationSelections":[]', '"notificationSelections":[{"orderLineId":"L","quantity":-1}]') }
  assert.throws(() => validateCommandSnapshot(corrupt))
})

test('notice status binds the original request/session and freezes a validated nonempty one-cashier job set', () => {
  const fixture = noticeStatusFixture(), result = parseTransferNoticeStatus(fixture, 'MOVE-1', 'SESSION-1')
  fixture.jobs[0].status = 'Completed'; assert.equal(result.jobs[0].status, 'PrintQueued'); assert.ok(Object.isFrozen(result.jobs))
  const invalid = [
    { ...noticeStatusFixture(), requestId: 'OTHER' }, { ...noticeStatusFixture(), tableSessionId: 'OTHER' },
    { ...noticeStatusFixture(), destinationTableId: 'A01' }, { ...noticeStatusFixture(), jobs: [] },
    { ...noticeStatusFixture(), createdAt: '2026-02-30T00:00:00Z' }, { ...noticeStatusFixture(), createdAt: '2026-01-01T00:00:00+07:00' },
    { ...noticeStatusFixture(), jobs: [{ printJobId: 'JOB', targetStationId: 'K', status: 'PrintQueued' }] },
    { ...noticeStatusFixture(), jobs: [{ printJobId: 'JOB', targetStationId: null, status: 'OK' }] },
    { ...noticeStatusFixture(), jobs: [{ printJobId: 'JOB', targetStationId: null, status: 'Unknown' }, { printJobId: 'JOB', targetStationId: 'K', status: 'Unknown' }] },
    { ...noticeStatusFixture(), dispatchEnabled: 'false' }, { ...noticeStatusFixture(), privateField: true },
  ]
  for (const value of invalid) assert.throws(() => parseTransferNoticeStatus(value, 'MOVE-1', 'SESSION-1'))
})

test('notice client only reads status and distinguishes exact legacy not-found from unavailable/malformed results', async () => {
  const identity = { serviceOrigin: 'https://branch.test', branchId: 'BRANCH', deviceId: 'DEVICE', employeeId: 'EMPLOYEE', deviceCredential: 'v1.device', employeeSessionToken: 'v1.session' }
  const calls: RequestInit[] = []
  const client = createOrderingClient(identity, { fetch: async (_url, init) => { calls.push(init); return json(noticeStatusFixture()) } })
  assert.equal((await client.transferNoticeStatus('MOVE-1', 'SESSION-1')).kind, 'ok'); assert.deepEqual(calls.map(call => call.method), ['GET'])
  const missing = createOrderingClient(identity, { fetch: async () => json({ schemaVersion: 1, errorCode: 'TransferNoticeNotFound' }, 404) })
  assert.deepEqual(await missing.transferNoticeStatus('MOVE-1', 'SESSION-1'), { kind: 'notFound' })
  for (const status of [200, 401, 403, 404, 503]) {
    const failed = createOrderingClient(identity, { fetch: async () => json({ error: 'PRIVATE' }, status) })
    await assert.rejects(() => failed.transferNoticeStatus('MOVE-1', 'SESSION-1'))
  }
})
import { parsePrintAttentionPage } from '../src/api/printAttentionContracts.ts'
import { parseCloudOutboxPage } from '../src/api/cloudOutboxContracts.ts'
import { parseCloudReplayPage } from '../src/api/cloudReplayContracts.ts'
import { parsePrinterInventoryPage } from '../src/api/printerInventoryContracts.ts'

const attentionItem = { printJobId: 'PRINT-1', requestId: 'REQUEST-1', tableSessionId: 'SESSION-1', snapshotId: 'SNAPSHOT-1',
  purpose: 'KitchenOrder', targetStation: 'KITCHEN-1', status: 'Unknown', createdAt: '2026-11-02T03:00:00Z', assignedPrinterId: null,
  nextRetryAt: null, attentionReason: 'SendOutcomeUnknown', latestAttemptStatus: 'Unknown', latestAttemptFinishedAt: null }
const attentionPage = { schemaVersion: 1, observedAt: '2026-11-02T04:00:00Z', totalCount: 2, items: [attentionItem], nextCursor: 'NEXT-CURSOR' }
const cloudItem = { outboxId: 'EVENT-1', branchSequence: '9007199254740993', requestId: 'REQUEST-1', tableSessionId: 'SESSION-1', action: 'SubmitOrder',
  processingStatus: 'Failed', createdAt: '2026-11-02T03:00:00Z', retryCount: 2, nextRetryAt: null, leaseExpiresAt: null, lastFailedAt: null, expectedBranchSequence: '9007199254740992' }
const cloudPage = { schemaVersion: 1, observedAt: '2026-11-02T04:00:00Z', summary: { unacknowledgedCount: 1, pendingCount: 0, processingCount: 0, failedCount: 1, otherCount: 0 }, items: [cloudItem], nextAfterSequence: null }
const replayItem = { recoveryId: 'RECOVERY-1', outboxId: 'EVENT-1', expectedBranchSequence: '9007199254740993', receivedBranchSequence: '9223372036854775807',
  requestId: 'REQUEST-1', tableSessionId: 'SESSION-1', action: 'SubmitOrder', requestedAt: '2026-11-02T03:00:00Z', hasLease: false,
  retryCount: 2, nextRetryAt: null, leaseExpiresAt: null, lastFailedAt: null, lastExpectedBranchSequence: '9007199254740992' }
const replayPage = { schemaVersion: 1, observedAt: '2026-11-02T04:00:00Z', summary: { pendingCount: 1, leasedCount: 0, unleasedCount: 1, withRetriesCount: 1 }, items: [replayItem], nextAfterSequence: null }
const printerItem = { printerId: 'PRINTER-01', displayName: 'Example printer', productionStationId: 'CASHIER', host: 'printer.branch.test', port: 9100,
  protocol: 'RawTcpEscPos', compatibilityProfileId: 'TEST-PROFILE', manufacturer: 'Example', model: 'Thermal Example', productCode: null, firmwareVersion: null,
  paperWidthMillimeters: 80, statusMode: 'Unsupported', supportsCashDrawer: true, isActive: true, updatedAt: '2026-11-02T03:00:00Z' }
const printerPage = { schemaVersion: 1, observedAt: '2026-11-02T04:00:00Z', totalCount: 1, activeCount: 1, items: [printerItem], nextAfterPrinterId: null }

const session = {
  serviceOrigin: 'https://branch.example.test', branchId: 'BRANCH-01', deviceId: 'DEVICE-01', employeeId: 'EMP-01',
  deviceCredential: 'v1.aaaa', employeeSessionToken: 'v1.bbbb',
}
const line = { sellableItemId: 'ITEM-01', quantity: 1, fulfillmentType: 'DineIn' as const, comment: null, options: [] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

test('printer inventory uses authenticated Branch GET, encodes cursors and projects configuration-only public fields', async () => {
  let calls = 0
  const client = createOrderingClient(session, { fetch: async (url, init) => {
    calls++; assert.equal(url, `${session.serviceOrigin}/api/v1/ordering/printer-inventory?afterPrinterId=PRINTER%2F%2B00`)
    assert.equal(init.method, 'GET'); assert.equal(init.body, undefined); assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store'); assert.equal(init.credentials, 'omit')
    const headers = new Headers(init.headers)
    assert.equal(headers.get('Authorization'), `Device ${session.deviceCredential}`); assert.equal(headers.get('X-POS-Employee-Session'), session.employeeSessionToken)
    return json({ ...printerPage, items: [{ ...printerItem, printerId: 'PRINTER/+01', drawerPulseCommandHex: 'PRIVATE', statusCommandProfile: 'PRIVATE', deviceStatus: 'Online' }] })
  } })
  const result = await client.printerInventory('PRINTER/+00')
  assert.deepEqual(result, { kind: 'ok', value: { ...printerPage, items: [{ ...printerItem, printerId: 'PRINTER/+01' }] } })
  for (const cursor of ['', ' PRINTER', 'bad\nID', 'x'.repeat(129)]) await assert.rejects(client.printerInventory(cursor))
  assert.equal(calls, 1)
})

test('printer inventory validates counts, endpoints, capabilities and SQLite UTF-8 key ordering', () => {
  for (const body of [null, [], { ...printerPage, schemaVersion: 2 }, { ...printerPage, activeCount: 2 }, { ...printerPage, activeCount: -1 },
    { ...printerPage, totalCount: 0 }, { ...printerPage, nextAfterPrinterId: 'WRONG' }, { ...printerPage, items: Array(51).fill(printerItem) },
    { ...printerPage, items: [printerItem, printerItem] }]) assert.throws(() => parsePrinterInventoryPage(body))
  for (const patch of [{ port: 0 }, { port: 65536 }, { host: 'tcp://user:PRIVATE@printer.branch.test' }, { host: 'user:PRIVATE' },
    { protocol: 'Unknown' }, { statusMode: 'Online' }, { isActive: 1 }, { supportsCashDrawer: 'true' }, { paperWidthMillimeters: 0 },
    { updatedAt: '2026-02-30T04:00:00Z' }, { printerId: 'bad\nID' }, { displayName: '' }]) assert.throws(() => parsePrinterInventoryPage({ ...printerPage, items: [{ ...printerItem, ...patch }] }))
  for (const host of [null, '192.0.2.10', '2001:db8::10', '[2001:db8::10]', 'fe80::1%3', 'printer.branch.test']) {
    assert.equal(parsePrinterInventoryPage({ ...printerPage, items: [{ ...printerItem, host }] }).items[0].host, host)
  }
  assert.throws(() => parsePrinterInventoryPage(printerPage, printerItem.printerId))
  const bmp = { ...printerItem, printerId: 'PRINTER-\uE000' }, supplementary = { ...printerItem, printerId: 'PRINTER-\u{10000}' }
  const unicode = { ...printerPage, totalCount: 2, activeCount: 2, items: [bmp, supplementary] }
  assert.equal(parsePrinterInventoryPage(unicode).items.length, 2)
  assert.throws(() => parsePrinterInventoryPage({ ...unicode, items: [supplementary, bmp] }))
})

test('printer inventory failures or cancellation never imply no configured printers', async () => {
  for (const status of [401, 403, 404, 503]) {
    const client = createOrderingClient(session, { fetch: async () => json({ error: 'PRIVATE' }, status) })
    assert.deepEqual(await client.printerInventory(), { kind: 'unavailable', reason: 'http', httpStatus: status })
  }
  const malformed = createOrderingClient(session, { fetch: async () => json({ schemaVersion: 1 }) })
  assert.deepEqual(await malformed.printerInventory(), { kind: 'unavailable', reason: 'protocol' })
  const oversize = createOrderingClient(session, { maxResponseBytes: 8, fetch: async () => json(printerPage) })
  assert.deepEqual(await oversize.printerInventory(), { kind: 'unavailable', reason: 'protocol' })
  const abort = new AbortController(); abort.abort()
  assert.deepEqual(await malformed.printerInventory(undefined, abort.signal), { kind: 'unavailable', reason: 'aborted' })
})

test('replay status keeps exact sequences, authenticated read-only routes and public-field projection', async () => {
  let calls = 0
  const client = createOrderingClient(session, { fetch: async (url, init) => {
    calls++
    assert.equal(url, `${session.serviceOrigin}/api/v1/ordering/cloud-replay-status?afterSequence=9007199254740992`)
    assert.equal(init.method, 'GET'); assert.equal(init.body, undefined); assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store'); assert.equal(init.credentials, 'omit')
    const headers = new Headers(init.headers)
    assert.equal(headers.get('Authorization'), `Device ${session.deviceCredential}`); assert.equal(headers.get('X-POS-Employee-Session'), session.employeeSessionToken)
    return json({ ...replayPage, rawError: 'PRIVATE', summary: { ...replayPage.summary, secret: 'PRIVATE' }, items: [{ ...replayItem, leaseOwner: 'PRIVATE', errorCode: 'PRIVATE' }] })
  } })
  assert.deepEqual(await client.cloudReplayStatus('9007199254740992'), { kind: 'ok', value: replayPage })
  for (const invalid of ['', '0', '01', '-1', '1.0', '١', '9223372036854775808']) await assert.rejects(client.cloudReplayStatus(invalid))
  assert.equal(calls, 1)
})

test('replay status validates overlapping counts, sequence ranges, lease fields and keyset pages', () => {
  for (const body of [null, [], { ...replayPage, schemaVersion: 2 }, { ...replayPage, summary: null },
    { ...replayPage, summary: { ...replayPage.summary, pendingCount: 2 } }, { ...replayPage, summary: { ...replayPage.summary, withRetriesCount: 2 } },
    { ...replayPage, nextAfterSequence: '1' }, { ...replayPage, items: Array(51).fill(replayItem) },
    { ...replayPage, items: [replayItem, replayItem] }, { ...replayPage, observedAt: '2026-02-30T04:00:00Z' }]) assert.throws(() => parseCloudReplayPage(body))
  for (const patch of [{ expectedBranchSequence: Number('9007199254740993') }, { receivedBranchSequence: replayItem.expectedBranchSequence },
    { receivedBranchSequence: '9223372036854775808' }, { retryCount: -1 }, { hasLease: true }, { hasLease: 'false' },
    { lastExpectedBranchSequence: replayItem.expectedBranchSequence }, { lastFailedAt: 'PRIVATE' }, { action: '' }, { recoveryId: 'bad\nID' }]) {
    assert.throws(() => parseCloudReplayPage({ ...replayPage, items: [{ ...replayItem, ...patch }] }))
  }
  assert.throws(() => parseCloudReplayPage(replayPage, replayItem.expectedBranchSequence))
  assert.throws(() => parseCloudReplayPage({ ...replayPage, items: [{ ...replayItem, hasLease: true, leaseExpiresAt: '2026-11-02T01:00:00Z' }] }))
  assert.throws(() => parseCloudReplayPage({ ...replayPage, summary: { ...replayPage.summary, withRetriesCount: 0 } }))
  assert.equal(parseCloudReplayPage({ ...replayPage, summary: { ...replayPage.summary, leasedCount: 1, unleasedCount: 0 }, items: [{ ...replayItem, hasLease: true, leaseExpiresAt: '2026-11-02T01:00:00Z' }] }).items[0].hasLease, true)
  const next = { ...replayItem, recoveryId: 'RECOVERY-2', expectedBranchSequence: '9007199254740994' }
  assert.throws(() => parseCloudReplayPage({ ...replayPage, summary: { pendingCount: 2, leasedCount: 0, unleasedCount: 2, withRetriesCount: 2 }, items: [next, replayItem] }))
})

test('replay read failures and cancellation never become an empty successful queue', async () => {
  for (const status of [401, 403, 404, 503]) {
    const client = createOrderingClient(session, { fetch: async () => json({ error: 'PRIVATE' }, status) })
    assert.deepEqual(await client.cloudReplayStatus(), { kind: 'unavailable', reason: 'http', httpStatus: status })
  }
  const malformed = createOrderingClient(session, { fetch: async () => json({ schemaVersion: 1 }) })
  assert.deepEqual(await malformed.cloudReplayStatus(), { kind: 'unavailable', reason: 'protocol' })
  const oversize = createOrderingClient(session, { maxResponseBytes: 8, fetch: async () => json(replayPage) })
  assert.deepEqual(await oversize.cloudReplayStatus(), { kind: 'unavailable', reason: 'protocol' })
  const abort = new AbortController(); abort.abort()
  assert.deepEqual(await malformed.cloudReplayStatus(undefined, abort.signal), { kind: 'unavailable', reason: 'aborted' })
})

test('cloud outbox preserves exact int64 strings and uses authenticated same-origin read-only GET', async () => {
  let calls = 0
  const client = createOrderingClient(session, { fetch: async (url, init) => {
    calls++
    assert.equal(url, `${session.serviceOrigin}/api/v1/ordering/cloud-outbox-status?afterSequence=9007199254740992`)
    assert.equal(init.method, 'GET'); assert.equal(init.body, undefined); assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store'); assert.equal(init.credentials, 'omit')
    const headers = new Headers(init.headers)
    assert.equal(headers.get('Authorization'), `Device ${session.deviceCredential}`); assert.equal(headers.get('X-POS-Employee-Session'), session.employeeSessionToken)
    return json({ ...cloudPage, rawError: 'PRIVATE', summary: { ...cloudPage.summary, secret: 'PRIVATE' }, items: [{ ...cloudItem, lastError: 'PRIVATE', leaseOwner: 'PRIVATE' }] })
  } })
  assert.deepEqual(await client.cloudOutboxStatus('9007199254740992'), { kind: 'ok', value: cloudPage })
  for (const invalid of ['', '0', '01', '-1', '1.0', '١', '9223372036854775808', '../other']) await assert.rejects(client.cloudOutboxStatus(invalid))
  assert.equal(calls, 1)
  assert.equal(parseCloudOutboxPage({ ...cloudPage, items: [{ ...cloudItem, branchSequence: '9223372036854775807' }] }).items[0].branchSequence, '9223372036854775807')
})

test('cloud outbox validates counts, public states, keyset order and continuation boundaries', () => {
  for (const body of [null, [], { ...cloudPage, schemaVersion: 2 }, { ...cloudPage, summary: null },
    { ...cloudPage, summary: { ...cloudPage.summary, unacknowledgedCount: 2 } }, { ...cloudPage, summary: { ...cloudPage.summary, failedCount: -1 } },
    { ...cloudPage, nextAfterSequence: '1' }, { ...cloudPage, items: Array(51).fill(cloudItem) },
    { ...cloudPage, items: [cloudItem, cloudItem] }, { ...cloudPage, observedAt: '2026-02-30T04:00:00Z' }]) assert.throws(() => parseCloudOutboxPage(body))
  for (const patch of [{ branchSequence: Number('9007199254740993') }, { branchSequence: '9223372036854775808' }, { processingStatus: 'Completed' }, { retryCount: -1 },
    { expectedBranchSequence: cloudItem.branchSequence }, { expectedBranchSequence: '0' }, { lastFailedAt: 'PRIVATE' }, { action: '' }, { outboxId: 'bad\nID' }]) {
    assert.throws(() => parseCloudOutboxPage({ ...cloudPage, items: [{ ...cloudItem, ...patch }] }))
  }
  assert.throws(() => parseCloudOutboxPage(cloudPage, cloudItem.branchSequence))
  const second = { ...cloudItem, outboxId: 'EVENT-2', branchSequence: '9007199254740994' }
  assert.throws(() => parseCloudOutboxPage({ ...cloudPage, summary: { ...cloudPage.summary, unacknowledgedCount: 2, failedCount: 2 }, items: [second, cloudItem] }))
  assert.equal(parseCloudOutboxPage({ ...cloudPage, items: [], nextAfterSequence: null }).items.length, 0)
})

test('cloud outbox failures, cancellation and oversized data never become zero-pending success', async () => {
  for (const status of [401, 403, 404, 503]) {
    const client = createOrderingClient(session, { fetch: async () => json({ error: 'PRIVATE' }, status) })
    assert.deepEqual(await client.cloudOutboxStatus(), { kind: 'unavailable', reason: 'http', httpStatus: status })
  }
  const malformed = createOrderingClient(session, { fetch: async () => json({ schemaVersion: 1 }) })
  assert.deepEqual(await malformed.cloudOutboxStatus(), { kind: 'unavailable', reason: 'protocol' })
  const oversize = createOrderingClient(session, { maxResponseBytes: 8, fetch: async () => json(cloudPage) })
  assert.deepEqual(await oversize.cloudOutboxStatus(), { kind: 'unavailable', reason: 'protocol' })
  const abort = new AbortController(); abort.abort()
  assert.deepEqual(await malformed.cloudOutboxStatus(undefined, abort.signal), { kind: 'unavailable', reason: 'aborted' })
})

test('print attention uses bounded authenticated ordering GET routes, validates cursors before I/O and projects public fields', async () => {
  const urls: string[] = []
  const client = createOrderingClient(session, { fetch: async (url, init) => {
    urls.push(url)
    assert.equal(init.method, 'GET'); assert.equal(init.body, undefined)
    assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store'); assert.equal(init.credentials, 'omit')
    const headers = new Headers(init.headers)
    assert.equal(headers.get('Authorization'), `Device ${session.deviceCredential}`)
    assert.equal(headers.get('X-POS-Employee-Session'), session.employeeSessionToken)
    return json({ ...attentionPage, rawError: 'PRIVATE', items: [{ ...attentionItem, lastError: 'PRIVATE', latestErrorCode: 'PRIVATE' }] })
  } })
  assert.deepEqual(await client.printAttention(), { kind: 'ok', value: attentionPage })
  await client.printAttention('NEXT-CURSOR')
  assert.deepEqual(urls, [`${session.serviceOrigin}/api/v1/ordering/print-attention`, `${session.serviceOrigin}/api/v1/ordering/print-attention?cursor=NEXT-CURSOR`])
  for (const cursor of ['', 'a+b', '../escape', 'x'.repeat(1025)]) await assert.rejects(client.printAttention(cursor))
  assert.equal(urls.length, 2)
})

test('print attention rejects malformed, overlarge, duplicate or inconsistent public pages', () => {
  for (const body of [null, [], { ...attentionPage, schemaVersion: 2 }, { ...attentionPage, totalCount: -1 },
    { ...attentionPage, totalCount: Number.MAX_SAFE_INTEGER + 1 }, { ...attentionPage, observedAt: '2026-02-30T04:00:00Z' },
    { ...attentionPage, nextCursor: '' }, { ...attentionPage, items: [] }, { ...attentionPage, items: Array(51).fill(attentionItem) },
    { ...attentionPage, items: [attentionItem, attentionItem] }, { ...attentionPage, totalCount: 0 }]) assert.throws(() => parsePrintAttentionPage(body))
  for (const patch of [{ status: 'Completed' }, { status: 'constructor' }, { attentionReason: 'RawPrinterError' }, { targetStation: '' },
    { assignedPrinterId: ' ' }, { latestAttemptStatus: 'Completed' }, { createdAt: '2026-11-02T03:00:00+07:00' },
    { latestAttemptFinishedAt: 'private' }, { nextRetryAt: 0 }, { purpose: '1' }, { printJobId: 'bad\nID' }]) {
    assert.throws(() => parsePrintAttentionPage({ ...attentionPage, items: [{ ...attentionItem, ...patch }] }))
  }
  assert.deepEqual(parsePrintAttentionPage({ ...attentionPage, totalCount: 0, items: [], nextCursor: null }).items, [])
})

test('print attention maps disabled, unauthorized, failing and malformed responses to unavailable', async () => {
  for (const status of [401, 403, 404, 503]) {
    const client = createOrderingClient(session, { fetch: async () => json({ error: 'PRIVATE' }, status) })
    assert.deepEqual(await client.printAttention(), { kind: 'unavailable', reason: 'http', httpStatus: status })
  }
  const invalid = createOrderingClient(session, { fetch: async () => json({ schemaVersion: 1 }) })
  assert.deepEqual(await invalid.printAttention(), { kind: 'unavailable', reason: 'protocol' })
  const oversize = createOrderingClient(session, { maxResponseBytes: 16, fetch: async () => json(attentionPage) })
  assert.deepEqual(await oversize.printAttention(), { kind: 'unavailable', reason: 'protocol' })
  const canceled = new AbortController(); canceled.abort()
  assert.deepEqual(await invalid.printAttention(undefined, canceled.signal), { kind: 'unavailable', reason: 'aborted' })
})

for (const [method, path, field] of [
  ['dataSyncStatus', 'employee-data-sync-status', 'lastSynchronizedAt'],
  ['dataSentStatus', 'cloud-data-sent-status', 'lastSentAt'],
] as const) {
  test(`${method} uses the authenticated same-origin Branch GET and validates UTC timestamps`, async () => {
    let payload: unknown = { schemaVersion: 1, [field]: '2026-11-02T03:00:00.1234567+00:00' }
    const client = createOrderingClient(session, { fetch: async (url, init) => {
      assert.equal(url, `${session.serviceOrigin}/api/v1/${path}`)
      assert.equal(init.method, 'GET'); assert.equal(init.body, undefined)
      assert.equal(init.credentials, 'omit'); assert.equal(init.cache, 'no-store'); assert.equal(init.redirect, 'error')
      const headers = new Headers(init.headers)
      assert.equal(headers.get('Authorization'), `Device ${session.deviceCredential}`)
      assert.equal(headers.get('X-POS-Employee-Session'), session.employeeSessionToken)
      return json(payload)
    } })
    assert.deepEqual(await client[method](), { kind: 'ok', value: '2026-11-02T03:00:00.1234567+00:00' })
    payload = { schemaVersion: 1, [field]: null }
    assert.deepEqual(await client[method](), { kind: 'ok', value: null })
    for (const invalid of [undefined, '', '2026-11-02T03:00:00', '2026-11-02T03:00:00+07:00', '2026-02-30T03:00:00Z', '2026-11-02T24:00:00Z', 42, {}, 'secret stack trace']) {
      payload = { schemaVersion: 1, [field]: invalid }
      assert.deepEqual(await client[method](), { kind: 'unavailable', reason: 'protocol' })
    }
    for (const invalid of [null, [], { schemaVersion: 2, [field]: null }, { schemaVersion: 1 }]) {
      payload = invalid
      assert.deepEqual(await client[method](), { kind: 'unavailable', reason: 'protocol' })
    }
  })

  test(`${method} fails closed for disabled/unauthorized endpoints, oversized responses and cancellation`, async () => {
    for (const status of [401, 403, 404, 503]) {
      const client = createOrderingClient(session, { fetch: async () => json({ error: 'private diagnostic' }, status) })
      assert.deepEqual(await client[method](), { kind: 'unavailable', reason: 'http', httpStatus: status })
    }
    const client = createOrderingClient(session, { maxResponseBytes: 8, fetch: async () => json({ schemaVersion: 1, [field]: null }) })
    assert.deepEqual(await client[method](), { kind: 'unavailable', reason: 'protocol' })
    const abort = new AbortController(); abort.abort()
    assert.deepEqual(await client[method](abort.signal), { kind: 'unavailable', reason: 'aborted' })
  })
}
function receipt(status = 'BranchAccepted', requestId = 'REQUEST-01', tableSessionId = 'SESSION-01') {
  return {
    result: {
      schemaVersion: 1, requestId, status, tableSessionId, tableSessionStatus: 'Ordering', tableVersion: 1,
      errorCode: status === 'Rejected' ? 'CatalogValidationFailed' : null, serverReceivedAt: '2026-10-31T05:00:00.0000000+00:00', branchSequence: 2,
    },
    validationDetails: status === 'Rejected' ? { schemaVersion: 1, errors: [{ lineSequence: 1, code: 'itemSoldOut', sellableItemId: 'ITEM-01', optionGroupId: null }] } : null,
  }
}
function harness(responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = []
  const client = createOrderingClient(session, {
    requestId: () => 'REQUEST-01', now: () => new Date('2026-10-31T05:00:00Z'),
    fetch: async (url, init) => {
      calls.push({ url, init })
      const response = responses.shift()
      if (response instanceof Error) throw response
      assert.ok(response, 'Unexpected automatic request')
      return response
    },
  })
  return { client, calls }
}

test('open uses fixed HTTPS origin, exact identity and safe credential headers', async () => {
  const { client, calls } = harness([json(receipt('BranchAccepted', 'REQUEST-01', 'EXISTING-SESSION'))])
  const command = client.prepareOpenTable('A01', 'PROPOSED-SESSION')
  assert.equal((await client.execute(command)).kind, 'durable')
  assert.equal(calls[0].url, 'https://branch.example.test/api/v1/ordering/tables/open')
  assert.equal(calls[0].init.credentials, 'omit')
  assert.equal(calls[0].init.cache, 'no-store')
  assert.equal(calls[0].init.redirect, 'error')
  const headers = calls[0].init.headers as Record<string, string>
  assert.equal(headers.Authorization, `Device ${session.deviceCredential}`)
  assert.equal(headers['X-POS-Employee-Session'], session.employeeSessionToken)
  const body = JSON.parse(calls[0].init.body as string)
  assert.deepEqual(body.context, { requestId: 'REQUEST-01', branchId: 'BRANCH-01', deviceId: 'DEVICE-01', employeeId: 'EMP-01', tableSessionId: 'PROPOSED-SESSION', clientCreatedAt: '2026-10-31T05:00:00.000Z' })
  assert.ok(!JSON.stringify(command).includes(session.deviceCredential))
  assert.ok(!JSON.stringify(client).includes(session.employeeSessionToken))
})

test('submit snapshots basket and never sends prices or a caller batch ID', async () => {
  const { client, calls } = harness([json(receipt()), json(receipt())])
  const basket = [{ ...line, quantity: 2, unitPrice: 1, options: [{ optionGroupId: 'GROUP-1', sellableItemId: 'OPTION-1', quantity: 1 }] }]
  const command = client.prepareSubmitOrder('SESSION-01', basket)
  basket[0].quantity = 9; basket[0].options[0].quantity = 4
  await client.execute(command); await client.execute(command)
  assert.equal(calls[0].init.body, calls[1].init.body)
  const body = JSON.parse(calls[0].init.body as string)
  assert.equal(body.lines[0].quantity, 2)
  assert.equal(body.lines[0].options[0].quantity, 1)
  assert.ok(!('unitPrice' in body.lines[0]))
  assert.ok(!('orderBatchId' in body))
})

test('durable 409 retains machine-readable line rejection details', async () => {
  const body = receipt('Rejected')
  const { client } = harness([json(body, 409)])
  assert.deepEqual(await client.execute(client.prepareSubmitOrder('SESSION-01', [line])), { kind: 'durable', response: body })
})

for (const status of [400, 401, 403, 413]) {
  test(`HTTP ${status} is blocked without a fabricated durable rejection or retry`, async () => {
    const { client, calls } = harness([new Response(null, { status })])
    assert.deepEqual(await client.execute(client.prepareSubmitOrder('SESSION-01', [line])), { kind: 'blocked', requestId: 'REQUEST-01', httpStatus: status })
    assert.equal(calls.length, 1)
  })
}

test('network failure remains uncertain and command lookup preserves the same request ID', async () => {
  const { client, calls } = harness([new TypeError('synthetic network failure'), json(receipt())])
  const command = client.prepareSubmitOrder('SESSION-01', [line])
  assert.deepEqual(await client.execute(command), { kind: 'uncertain', requestId: 'REQUEST-01', reason: 'network' })
  assert.equal(calls.length, 1)
  assert.equal((await client.commandStatus(command.requestId)).kind, 'durable')
  assert.equal(calls[1].init.method, 'GET')
  assert.ok(calls[1].url.endsWith('/commands/REQUEST-01'))
})

test('503 is uncertain and never triggers an automatic mutation retry', async () => {
  const { client, calls } = harness([new Response(null, { status: 503 })])
  assert.deepEqual(await client.execute(client.prepareSubmitOrder('SESSION-01', [line])), { kind: 'uncertain', requestId: 'REQUEST-01', reason: 'http', httpStatus: 503 })
  assert.equal(calls.length, 1)
})

test('404 NoDurableResult does not become a rejected or accepted command', async () => {
  const unknown = receipt('NoDurableResult')
  for (const key of ['tableSessionId', 'tableSessionStatus', 'tableVersion', 'errorCode', 'serverReceivedAt', 'branchSequence']) (unknown.result as Record<string, unknown>)[key] = null
  unknown.validationDetails = null
  const { client } = harness([json(unknown, 404)])
  assert.deepEqual(await client.commandStatus('REQUEST-01'), { kind: 'noDurableResult', requestId: 'REQUEST-01' })
})

for (const change of ['requestId', 'tableSessionId', 'schemaVersion', 'status', 'tableVersion', 'serverReceivedAt']) {
  test(`mismatched or malformed ${change} cannot confirm an order`, async () => {
    const invalid = receipt()
    const values: Record<string, unknown> = { requestId: 'OTHER', tableSessionId: 'OTHER', schemaVersion: 2, status: 'NoDurableResult', tableVersion: -1, serverReceivedAt: 'invalid' }
    ;(invalid.result as Record<string, unknown>)[change] = values[change]
    const { client } = harness([json(invalid)])
    assert.deepEqual(await client.execute(client.prepareSubmitOrder('SESSION-01', [line])), { kind: 'uncertain', requestId: 'REQUEST-01', reason: 'protocol' })
  })
}

test('timeout and cancellation retain command identity without retry', async () => {
  let count = 0
  const fetch = async (_url: string, init: RequestInit): Promise<Response> => {
    count++
    return new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }))
  }
  const client = createOrderingClient(session, { fetch, timeoutMs: 10, requestId: () => 'REQUEST-01' })
  const command = client.prepareSubmitOrder('SESSION-01', [line])
  assert.deepEqual(await client.execute(command), { kind: 'uncertain', requestId: 'REQUEST-01', reason: 'timeout' })
  const cancellation = new AbortController(); cancellation.abort()
  assert.deepEqual(await client.execute(command, cancellation.signal), { kind: 'uncertain', requestId: 'REQUEST-01', reason: 'aborted' })
  assert.equal(count, 1)
})

test('non-JSON, corrupt UTF-8, and oversized response streams cannot confirm commands', async () => {
  const bodies = [
    new Response('<html>proxy error</html>'),
    new Response('not JSON', { headers: { 'Content-Type': 'application/json' } }),
    new Response(new Uint8Array([0xff]), { headers: { 'Content-Type': 'application/json' } }),
    new Response(new Uint8Array(100), { headers: { 'Content-Type': 'application/json' } }),
  ]
  for (const response of bodies) {
    const client = createOrderingClient(session, { requestId: () => 'REQUEST-01', maxResponseBytes: 64, fetch: async () => response })
    assert.equal((await client.execute(client.prepareSubmitOrder('SESSION-01', [line]))).kind, 'uncertain')
  }
})

test('active list preserves partial-floor-plan flag and refuses duplicate sessions', async () => {
  const active = { schemaVersion: 1, includesAvailableTables: false, sessions: [{ tableSessionId: 'SESSION-01', tableId: 'A01', status: 'Ordering', tableVersion: 1 }] }
  const { client } = harness([json(active), json({ ...active, sessions: [...active.sessions, ...active.sessions] })])
  assert.deepEqual(await client.activeTables(), { kind: 'ok', value: active })
  assert.deepEqual(await client.activeTables(), { kind: 'unavailable', reason: 'protocol' })
})

test('menu preserves frozen prices and current availability, with no client repricing', async () => {
  const menu = {
    schemaVersion: 1, tableSessionId: 'SESSION-01', masterDataVersion: 'MASTER-OLD', items: [{
      sellableItemId: 'ITEM-01', kind: 'Item', displayName: 'Test item', unitPrice: 100,
      availability: { existsInActivePackage: true, centralActive: true, branchEnabled: true, hasCurrentPrice: true, soldOut: true }, optionGroups: [],
    }],
  }
  const { client } = harness([json(menu), json({ ...menu, tableSessionId: 'OTHER' }), json({ schemaVersion: 1, errorCode: 'ActiveSessionMenuNotFound' }, 404)])
  assert.deepEqual(await client.sessionMenu('SESSION-01'), { kind: 'ok', value: menu })
  assert.deepEqual(await client.sessionMenu('SESSION-01'), { kind: 'unavailable', reason: 'protocol' })
  assert.deepEqual(await client.sessionMenu('SESSION-01'), { kind: 'notFound' })
})

test('insecure and credential-bearing origins are rejected before any request', () => {
  for (const serviceOrigin of ['http://branch.example.test', 'https://user:password@branch.example.test', 'https://branch.example.test/path', 'https://branch.example.test?query=1']) {
    assert.throws(() => createOrderingClient({ ...session, serviceOrigin }))
  }
})

test('menu retains SubItem and Topping group constraints and rejects contradictory limits', async () => {
  const availability = { existsInActivePackage: true, centralActive: true, branchEnabled: true, hasCurrentPrice: true, soldOut: false }
  const optionGroups = ['SubItem', 'Topping'].map(kind => ({
    optionGroupId: `GROUP-${kind}`, displayName: kind, optionType: kind, minSelections: 1, maxSelections: 1,
    allowRepeatedOption: false, maxQuantityPerOption: 1,
    options: [{ sellableItemId: `OPTION-${kind}`, kind, displayName: kind, unitPrice: 10, availability, optionGroups: [] }],
  }))
  const menu = { schemaVersion: 1, tableSessionId: 'SESSION-01', masterDataVersion: 'MASTER-OLD', items: [{ sellableItemId: 'ITEM-01', kind: 'Item', displayName: 'Test', unitPrice: 100, availability, optionGroups }] }
  const valid = json(menu)
  optionGroups[0].maxSelections = 0
  const { client } = harness([valid, json(menu)])
  const result = await client.sessionMenu('SESSION-01')
  assert.equal(result.kind, 'ok')
  if (result.kind === 'ok') {
    assert.equal(result.value.items[0].optionGroups[1].optionType, 'Topping')
    assert.equal(result.value.items[0].optionGroups[0].options[0].unitPrice, 10)
  }
  assert.deepEqual(await client.sessionMenu('SESSION-01'), { kind: 'unavailable', reason: 'protocol' })
})

test('prepared commands cannot cross employee sessions or reuse generated IDs', async () => {
  const first = harness([]).client, second = harness([]).client
  const command = first.prepareSubmitOrder('SESSION-01', [line])
  await assert.rejects(second.execute(command), /another ordering session/)
  assert.throws(() => first.prepareOpenTable('A02', 'SESSION-02'), /new request identifier/)
})

test('input validation rejects invalid quantities and oversized baskets before sending', () => {
  for (const quantity of [0, -1, 0.5, Infinity, NaN]) assert.throws(() => harness([]).client.prepareSubmitOrder('SESSION-01', [{ ...line, quantity }]))
  assert.throws(() => harness([]).client.prepareSubmitOrder('SESSION-01', [{ ...line, comment: 'x'.repeat(65536) }]), /64 KiB/)
  assert.throws(() => harness([]).client.prepareOpenTable('A01', '..'))
})

function sessionDetailFixture() {
  return {
    schemaVersion: 1, session: { tableSessionId: 'SESSION-01', tableId: 'A01', status: 'Ordering', tableVersion: 1 },
    asOf: '2026-10-31T05:00:00Z', hasOpenCancellationRequest: false,
    billPreviewTotals: {
      masterDataVersion: 'MASTER-OLD', calculationPolicyVersion: 'CALC-1', vatRate: 7, serviceChargeRate: 0,
      itemGrossAmount: 110, lineDiscountAmount: 0, itemNetAmount: 110, billDiscountAmount: 0,
      serviceChargeBase: 110, serviceChargeAmount: 0, totalBeforeRounding: 110,
      roundingAdjustment: 0, netTotal: 110, vatInclusiveAmount: 7.2, amountBeforeVat: 102.8,
    },
    batches: [{
      orderBatchId: 'BRANCH-01:REQUEST-01:batch:1', requestId: 'REQUEST-01', branchSequence: 2,
      serverReceivedAt: '2026-10-31T05:00:00Z', acceptanceStatus: 'BranchAccepted',
      activeGrossAmount: 110, activeLineDiscountAmount: 0, activeItemNetAmount: 110,
      lines: [{
        orderLineId: 'BRANCH-01:REQUEST-01:line:1', lineSequence: 1, sellableItemId: 'ITEM-01', displayName: 'Test item',
        originalQuantity: 1, activeQuantity: 1, status: 'Active', unitPrice: 100, fulfillmentType: 'Takeaway', comment: null,
        options: [{ sellableItemId: 'OPTION-1', optionGroupId: 'GROUP-1', displayName: 'Test option', quantityPerItem: 1, unitPrice: 10 }],
        activeGrossAmount: 110, activeDiscountAmount: 0, activeNetAmount: 110,
      }],
    }],
  }
}

test('session detail preserves authoritative batches, fulfillment, options and amounts unchanged', async () => {
  const body = sessionDetailFixture()
  const { client, calls } = harness([json(body)])
  assert.deepEqual(await client.sessionDetail('SESSION-01'), { kind: 'ok', value: body })
  assert.ok(calls[0].url.endsWith('/table-sessions/SESSION-01'))
  assert.equal(calls[0].init.method, 'GET')
})

test('empty and fully cancelled session detail have no active bill; missing session stays not found', async () => {
  const empty = { ...sessionDetailFixture(), batches: [], billPreviewTotals: null }
  const cancelled = sessionDetailFixture()
  cancelled.batches[0].lines[0].activeQuantity = 0
  cancelled.batches[0].lines[0].status = 'Cancelled'
  cancelled.batches[0].lines[0].activeGrossAmount = 0
  cancelled.batches[0].lines[0].activeNetAmount = 0
  cancelled.batches[0].activeGrossAmount = 0
  cancelled.batches[0].activeItemNetAmount = 0
  const noActiveBill = { ...cancelled, billPreviewTotals: null }
  const { client } = harness([json(empty), json(noActiveBill), json({ schemaVersion: 1, errorCode: 'ActiveTableSessionNotFound' }, 404)])
  assert.deepEqual(await client.sessionDetail('SESSION-01'), { kind: 'ok', value: empty })
  assert.deepEqual(await client.sessionDetail('SESSION-01'), { kind: 'ok', value: noActiveBill })
  assert.deepEqual(await client.sessionDetail('SESSION-01'), { kind: 'notFound' })
})

for (const fault of ['session', 'receipt', 'duplicateLine', 'missingTotals', 'negativeTotal', 'quantity', 'readTime']) {
  test(`invalid session-detail ${fault} does not become authoritative UI data`, async () => {
    const body = sessionDetailFixture()
    switch (fault) {
      case 'session': body.session.tableSessionId = 'OTHER'; break
      case 'receipt': body.batches[0].acceptanceStatus = 'Rejected'; break
      case 'duplicateLine': body.batches[0].lines.push(body.batches[0].lines[0]); break
      case 'missingTotals': (body as Record<string, unknown>).billPreviewTotals = null; break
      case 'negativeTotal': body.billPreviewTotals.netTotal = -1; break
      case 'quantity': body.batches[0].lines[0].activeQuantity = 2; break
      case 'readTime': body.asOf = 'invalid'; break
    }
    const { client } = harness([json(body)])
    assert.deepEqual(await client.sessionDetail('SESSION-01'), { kind: 'unavailable', reason: 'protocol' })
  })
}

test('store lifecycle reads current Branch state and posts the original request with transient PIN', async () => {
  const state = { storeSessionId: 'STORE-1', activeShiftId: 'SHIFT-1', isClosed: false, businessDate: '2026-11-19', openingCashAmount: 500, closing: null }
  const command = { requestId: 'REQUEST-1', storeSessionId: 'STORE-1', shiftId: 'SHIFT-1', operation: 'OpenStore' as const, cashAmount: 500 }
  const calls: string[] = []
  const client = createOrderingClient(session, { fetch: async (url, init) => {
    calls.push(url)
    assert.equal((init.headers as Record<string, string>).Authorization, 'Device ' + session.deviceCredential)
    if (init.method === 'POST') assert.deepEqual(JSON.parse(init.body as string), { ...command, pin: '123456' })
    return json(state)
  } })
  assert.deepEqual(await client.storeLifecycleCurrent(), { kind: 'ok', value: state })
  assert.deepEqual(await client.storeLifecycleCommand(command, '123456'), { status: 200, body: state })
  assert.equal(calls[0], session.serviceOrigin + '/api/v1/ordering/store-lifecycle/current')
  assert.equal(calls[1], session.serviceOrigin + '/api/v1/ordering/store-lifecycle')
})

test('store lifecycle distinguishes an absent store and rejects malformed success', async () => {
  let response = json({}, 404)
  const client = createOrderingClient(session, { fetch: async () => response })
  assert.deepEqual(await client.storeLifecycleCurrent(), { kind: 'notFound' })
  response = json({ isClosed: false })
  assert.deepEqual(await client.storeLifecycleCurrent(), { kind: 'unavailable', reason: 'protocol' })
  response = json({ storeSessionId: 'OTHER', activeShiftId: 'SHIFT', isClosed: false, businessDate: '2026-11-19', openingCashAmount: 0, closing: null })
  assert.deepEqual(await client.storeLifecycleCommand({ requestId: 'R', storeSessionId: 'EXPECTED', shiftId: 'SHIFT', operation: 'OpenStore', cashAmount: 0 }, '123456'), { reason: 'protocol' })
})

test('lifecycle recovery uses authenticated target-scoped reads and retirement with transient PIN', async () => {
  const command = { requestId: 'REQUEST/1', storeSessionId: 'STORE/1', shiftId: 'SHIFT/1', operation: 'CloseShift' as const, cashAmount: null }
  const urls: string[] = []
  const client = createOrderingClient(session, { fetch: async (url, init) => {
    urls.push(url)
    assert.equal((init.headers as Record<string, string>).Authorization, 'Device ' + session.deviceCredential)
    if (init.method === 'GET') {
      const parsed = new URL(url)
      assert.equal(parsed.searchParams.get('storeSessionId'), command.storeSessionId)
      assert.equal(parsed.searchParams.get('shiftId'), command.shiftId)
      assert.equal(parsed.searchParams.has('cashAmount'), false)
      assert.equal(init.body, undefined)
      return json({ status: 'NotFound', result: null })
    }
    assert.deepEqual(JSON.parse(init.body as string), { ...command, pin: '123456' })
    return json({ status: 'Retired', result: null })
  } })
  assert.deepEqual(await client.storeLifecycleRequestStatus(command), { status: 200, body: { status: 'NotFound', result: null } })
  assert.deepEqual(await client.retireStoreLifecycleRequest(command, '123456'), { status: 200, body: { status: 'Retired', result: null } })
  assert.match(urls[0], /requests\/REQUEST%2F1\?/)
  assert.equal(urls[1], session.serviceOrigin + '/api/v1/ordering/store-lifecycle/requests/retire')
})

test('an already retired store request lookup cannot reach the transport', async () => {
  const command = { requestId: 'REQUEST-1', storeSessionId: 'STORE-1', shiftId: 'SHIFT-1', operation: 'CloseShift' as const, cashAmount: null }
  const owner = new AbortController()
  let calls = 0
  const client = createOrderingClient(session, { fetch: async () => {
    calls++
    return json({ status: 'Retired', result: null })
  } })
  owner.abort()
  assert.deepEqual(await client.storeLifecycleRequestStatus(command, owner.signal), { reason: 'aborted' })
  assert.equal(calls, 0)
})

test('retiring one store request GET aborts its transport and leaves the next GET and PIN retirement independent', async () => {
  const command = { requestId: 'REQUEST/1', storeSessionId: 'STORE-1', shiftId: 'SHIFT-1', operation: 'CloseStore' as const, cashAmount: 0 }
  const owner = new AbortController()
  const calls: { path: string; init: RequestInit }[] = []
  const client = createOrderingClient(session, { fetch: async (url, init) => {
    calls.push({ path: url, init })
    return json({ status: init.method === 'GET' ? 'NotFound' : 'Retired', result: null })
  } })
  const first = client.storeLifecycleRequestStatus(command, owner.signal)
  owner.abort()
  assert.equal(calls[0].init.signal?.aborted, true)
  assert.deepEqual(await first, { reason: 'aborted' })
  assert.deepEqual(await client.storeLifecycleRequestStatus(command, new AbortController().signal), { status: 200, body: { status: 'NotFound', result: null } })
  assert.deepEqual(await client.retireStoreLifecycleRequest(command, '123456'), { status: 200, body: { status: 'Retired', result: null } })
  assert.deepEqual(calls.map(c => c.init.method), ['GET', 'GET', 'POST'])
  assert.equal(calls[0].path, calls[1].path)
  for (const call of calls.slice(0, 2)) {
    const uri = new URL(call.path)
    assert.ok(uri.pathname.endsWith('/store-lifecycle/requests/REQUEST%2F1'))
    assert.deepEqual(Object.fromEntries(uri.searchParams), { storeSessionId: 'STORE-1', shiftId: 'SHIFT-1', operation: 'CloseStore', cashAmount: '0' })
    assert.equal(call.init.body, undefined)
  }
  assert.equal(calls[1].init.signal?.aborted, false)
  assert.equal(calls[2].init.signal?.aborted, false)
  assert.deepEqual(JSON.parse(calls[2].init.body as string), { ...command, pin: '123456' })
})

test('lifecycle recovery rejects changed immutable cash and unsupported retirement responses', async () => {
  const command = { requestId: 'R', storeSessionId: 'S', shiftId: 'H', operation: 'CloseStore' as const, cashAmount: 500 }
  const completed = { storeSessionId: 'S', activeShiftId: null, isClosed: true, businessDate: '2026-11-20', openingCashAmount: 500,
    closing: { storeSessionId: 'S', shiftId: 'H', closesStore: true, expectedCashAmount: 500, actualCashAmount: 400, cashDifference: -100,
      reconciliationStatus: 'Reconciled', context: { employeeId: 'E', deviceId: 'D', occurredAt: '2026-11-20T00:00:00Z', branchLocalDate: '2026-11-20' } } }
  let response = json({ status: 'Completed', result: completed })
  const client = createOrderingClient(session, { fetch: async () => response })
  assert.deepEqual(await client.storeLifecycleRequestStatus(command), { reason: 'protocol' })
  response = json({ status: 'NotFound', result: null })
  assert.deepEqual(await client.retireStoreLifecycleRequest(command, '123456'), { reason: 'protocol' })
  response = json({ status: 'Completed', result: { ...completed, closing: { ...completed.closing, actualCashAmount: 500, cashDifference: 0 } } })
  const valid = await client.storeLifecycleRequestStatus(command)
  assert.ok('status' in valid && valid.status === 200 && valid.body.status === 'Completed')
})

test('store workspace and closing reads use scoped authenticated paths without PIN', async () => {
  const context = { employeeId: 'E1', deviceId: 'D1', occurredAt: '2026-11-20T01:00:00Z', branchLocalDate: '2026-11-20' }
  const closing = { storeSessionId: 'S/1', shiftId: 'H/1', closesStore: false, expectedCashAmount: 500, actualCashAmount: null, cashDifference: null, reconciliationStatus: 'NotReconciled', context }
  const entry = { storeSessionId: 'S/1', shiftId: 'H/1', openingCashAmount: 500, opened: context, closing }
  const workspace = { branchId: session.branchId, businessDate: '2026-11-20', asOf: '2026-11-20T03:00:00Z', current: null,
    stores: [{ storeSessionId: 'S/1', businessDate: '2026-11-20', openingCashAmount: 500, opened: context, isClosed: false, shifts: [entry] }] }
  const paths: string[] = []
  const client = createOrderingClient(session, { fetch: async (url, init) => {
    paths.push(url)
    assert.equal(init.method, 'GET')
    assert.equal(init.body, undefined)
    assert.equal((init.headers as Record<string, string>).Authorization, 'Device ' + session.deviceCredential)
    return json(url.endsWith('/workspace') ? workspace : entry)
  } })
  assert.deepEqual(await client.storeLifecycleWorkspace(), { kind: 'ok', value: workspace })
  assert.deepEqual(await client.storeShiftClosing('S/1', 'H/1'), { kind: 'ok', value: entry })
  assert.equal(paths[0], session.serviceOrigin + '/api/v1/ordering/store-lifecycle/workspace')
  assert.equal(paths[1], session.serviceOrigin + '/api/v1/ordering/store-lifecycle/S%2F1/shifts/H%2F1/closing')
})

test('store workspace rejects cross-Branch data and saved closing rejects another shift while retaining backward clock records', async () => {
  const context = { employeeId: 'E1', deviceId: 'D1', occurredAt: '2026-11-20T01:00:00Z', branchLocalDate: '2026-11-20' }
  const closing = { storeSessionId: 'S1', shiftId: 'H1', closesStore: false, expectedCashAmount: 500, actualCashAmount: null, cashDifference: null, reconciliationStatus: 'NotReconciled',
    context: { ...context, occurredAt: '2026-11-20T00:59:00Z' } }
  const entry = { storeSessionId: 'S1', shiftId: 'H1', openingCashAmount: 500, opened: context, closing }
  let response = json({ branchId: 'OTHER', businessDate: '2026-11-20', asOf: '2026-11-20T03:00:00Z', current: null, stores: [] })
  const client = createOrderingClient(session, { fetch: async () => response.clone() })
  assert.deepEqual(await client.storeLifecycleWorkspace(), { kind: 'unavailable', reason: 'protocol' })
  response = json(entry)
  assert.deepEqual(await client.storeShiftClosing('S1', 'H2'), { kind: 'unavailable', reason: 'protocol' })
  assert.deepEqual(await client.storeShiftClosing('S1', 'H1'), { kind: 'ok', value: entry })
  response = json({}, 404)
  assert.deepEqual(await client.storeShiftClosing('S1', 'H1'), { kind: 'notFound' })
})

test('store cash summaries preserve applied totals and captured closing data, with legacy absence supported', async () => {
  const context = { employeeId: 'E1', deviceId: 'D1', occurredAt: '2026-11-20T01:00:00Z', branchLocalDate: '2026-11-20' }
  const captured = { source: 'CashSales', store: { receiptCount: 1, appliedCashAmount: 100 }, shift: { receiptCount: 1, appliedCashAmount: 100 } }
  const entry = { storeSessionId: 'S1', shiftId: 'H1', openingCashAmount: 500, opened: context,
    cashSummary: captured, closing: { storeSessionId: 'S1', shiftId: 'H1', closesStore: false, expectedCashAmount: 600, actualCashAmount: null, cashDifference: null, reconciliationStatus: 'NotReconciled', context } }
  let response = json(entry)
  const client = createOrderingClient(session, { fetch: async () => response.clone() })
  assert.deepEqual(await client.storeShiftClosing('S1', 'H1'), { kind: 'ok', value: entry })
  const legacy = { ...entry, cashSummary: null }
  response = json(legacy)
  assert.deepEqual(await client.storeShiftClosing('S1', 'H1'), { kind: 'ok', value: legacy })
  response = json({ branchId: session.branchId, businessDate: '2026-11-20', asOf: '2026-11-20T03:00:00Z', current: null, stores: [],
    cashSummary: { source: 'CashSales', store: { receiptCount: 2, appliedCashAmount: 300 }, shift: null } })
  const result = await client.storeLifecycleWorkspace()
  assert.ok(result.kind === 'ok')
  assert.equal(result.value.cashSummary!.store.appliedCashAmount, 300)
})

test('store cash summaries reject malformed counts, values and unknown sources', async () => {
  const base = { branchId: session.branchId, businessDate: '2026-11-20', asOf: '2026-11-20T03:00:00Z', current: null, stores: [] }
  for (const cashSummary of [
    { source: 'Other', store: { receiptCount: 1, appliedCashAmount: 100 }, shift: null },
    { source: 'CashSales', store: { receiptCount: -1, appliedCashAmount: 100 }, shift: null },
    { source: 'CashSales', store: { receiptCount: 1, appliedCashAmount: '100' }, shift: null },
    { source: 'CashSales', store: { receiptCount: 1, appliedCashAmount: 100 }, shift: { receiptCount: 1.5, appliedCashAmount: 100 } },
  ]) {
    const client = createOrderingClient(session, { fetch: async () => json({ ...base, cashSummary }) })
    assert.deepEqual(await client.storeLifecycleWorkspace(), { kind: 'unavailable', reason: 'protocol' })
  }
})

test('cash summary preserves captured financial detail and accepts older totals without it', () => {
  const financials = { itemGrossAmount: 120, lineDiscountAmount: 10, billDiscountAmount: 5,
    serviceChargeAmount: 5.9, totalBeforeRounding: 110.9, roundingAdjustment: -0.9,
    amountDue: 110, vatInclusiveAmount: 7.26, amountBeforeVat: 103.64 }
  const summary = { source: 'CashSales' as const, store: { receiptCount: 1, appliedCashAmount: 110, financials }, shift: null }
  assert.deepEqual(parseStoreCashSummary(summary), summary)
  const previous = { source: 'CashSales', store: { receiptCount: 1, appliedCashAmount: 110 }, shift: null }
  assert.deepEqual(parseStoreCashSummary(previous), previous)
})

test('cash summary rejects incomplete, negative or mismatched captured financial detail', () => {
  const financials = { itemGrossAmount: 120, lineDiscountAmount: 10, billDiscountAmount: 5,
    serviceChargeAmount: 5.9, totalBeforeRounding: 110.9, roundingAdjustment: -0.9,
    amountDue: 110, vatInclusiveAmount: 7.26, amountBeforeVat: 103.64 }
  for (const changed of [{ vatInclusiveAmount: null }, { billDiscountAmount: -1 }, { amountDue: 120 }, { roundingAdjustment: 0.9 }]) {
    assert.throws(() => parseStoreCashSummary({ source: 'CashSales',
      store: { receiptCount: 1, appliedCashAmount: 110, financials: { ...financials, ...changed } }, shift: null }))
  }
})

test('table totals validate counts and preserve optional historical cash summary fields', () => {
  const tables = { openTableCount: 3, awaitingPaymentTableCount: 2, partiallyPaidTableCount: 1 }
  assert.deepEqual(parseStoreTableTotals(tables), tables)
  const summary = { source: 'CashSales', store: { receiptCount: 0, appliedCashAmount: 0 }, shift: null, tables }
  assert.deepEqual(parseStoreCashSummary(summary), summary)
  assert.throws(() => parseStoreTableTotals({ ...tables, openTableCount: 1 }))
  assert.throws(() => parseStoreTableTotals({ ...tables, partiallyPaidTableCount: -1 }))
  assert.throws(() => parseStoreTableTotals({ ...tables, awaitingPaymentTableCount: 1.5 }))
})

test('closing blockers require the structured Branch response and valid table identifiers', () => {
  const tables = [{ tableSessionId: 'SESSION-A', tableId: 'A01' }]
  assert.deepEqual(readClosingBlockedTables({ error: 'StoreLifecyclePartialPayments', tables }), tables)
  assert.equal(readClosingBlockedTables({ error: 'Other', tables }), null)
  assert.equal(readClosingBlockedTables({ error: 'StoreLifecyclePartialPayments', tables: [{}] }), null)
})

const closingQueue = { branchId: session.branchId, pendingCount: 3, leasedCount: 1, deliveredCount: 2, lastDeliveredAt: '2026-11-20T03:00:00.0000000+00:00' }
test('closing report queue is authenticated, branch-bound and projects only public status', async () => {
  const client = createOrderingClient(session, { fetch: async (url, init) => {
    assert.equal(url, `${session.serviceOrigin}/api/v1/ordering/store-lifecycle/closing-outbox`)
    assert.equal(init.method, 'GET'); assert.equal(init.body, undefined); assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store')
    const headers = new Headers(init.headers)
    assert.equal(headers.get('Authorization'), `Device ${session.deviceCredential}`)
    assert.equal(headers.get('X-POS-Employee-Session'), session.employeeSessionToken)
    return json({ ...closingQueue, payload: 'PRIVATE', leaseOwner: 'PRIVATE' })
  } })
  assert.deepEqual(await client.closingReportQueueStatus(), { kind: 'ok', value: closingQueue })
  const differentBranch = createOrderingClient(session, { fetch: async () => json({ ...closingQueue, branchId: 'OTHER' }) })
  assert.deepEqual(await differentBranch.closingReportQueueStatus(), { kind: 'unavailable', reason: 'protocol' })
})

test('closing report queue rejects inconsistent counts, timestamps and incomplete acknowledgements', async () => {
  const patches = [{ pendingCount: -1 }, { leasedCount: 4 }, { leasedCount: 0.5 }, { deliveredCount: Number.MAX_SAFE_INTEGER + 1 },
    { lastDeliveredAt: null }, { deliveredCount: 0 }, { lastDeliveredAt: '2026-02-30T03:00:00Z' },
    { lastDeliveredAt: '2026-11-20T03:00:00+07:00' }, { lastDeliveredAt: undefined }]
  for (const patch of patches) {
    const client = createOrderingClient(session, { fetch: async () => json({ ...closingQueue, ...patch }) })
    assert.deepEqual(await client.closingReportQueueStatus(), { kind: 'unavailable', reason: 'protocol' })
  }
  const empty = { ...closingQueue, pendingCount: 0, leasedCount: 0, deliveredCount: 0, lastDeliveredAt: null }
  const client = createOrderingClient(session, { fetch: async () => json(empty) })
  assert.deepEqual(await client.closingReportQueueStatus(), { kind: 'ok', value: empty })
})

test('closing report queue failures never become an empty or confirmed queue', async () => {
  for (const status of [401, 403, 404, 503]) {
    const client = createOrderingClient(session, { fetch: async () => json({ error: 'PRIVATE' }, status) })
    assert.deepEqual(await client.closingReportQueueStatus(), { kind: 'unavailable', reason: 'http', httpStatus: status })
  }
  const network = createOrderingClient(session, { fetch: async () => { throw new TypeError('offline') } })
  assert.deepEqual(await network.closingReportQueueStatus(), { kind: 'unavailable', reason: 'network' })
  const abort = new AbortController(); abort.abort()
  assert.deepEqual(await network.closingReportQueueStatus(abort.signal), { kind: 'unavailable', reason: 'aborted' })
})

const adjustmentBase = {
  schemaVersion: 1, commandRequestId: '11111111-2222-4333-8444-555555555555', tableSessionId: 'SESSION', expectedVersion: 1,
} as const
const discountIntent = { ...adjustmentBase, orderLineId: null, discountKind: 'FixedAmount', requestedValue: 10 } as const
const priceIntent = { ...adjustmentBase, orderLineId: 'LINE', newUnitPrice: 20, reason: null }
const cancellationIntent = { ...adjustmentBase, reason: null }
const draftIntent = {
  ...adjustmentBase, draftLineId: '11111111-2222-4333-8444-555555555556', sellableItemId: 'ITEM',
  newUnitPrice: 20, previousAuthorizationId: null, reason: null,
}
type AdjustmentClient = ReturnType<typeof createOrderingClient>
const adjustments = [
  ['Discount', client => client.readDiscount(discountIntent), client => client.applyDiscount(discountIntent, '123456')],
  ['PriceOverride', client => client.readPriceOverride(priceIntent), client => client.overrideItemPrice(priceIntent, '123456')],
  ['DraftPrice', client => client.readDraftPrice(draftIntent), client => client.authorizeDraftPrice(draftIntent, '123456')],
  ['CancelBill', client => client.readCancelBill(cancellationIntent), client => client.cancelBill(cancellationIntent, '123456')],
] as const satisfies readonly (readonly [string, (client: AdjustmentClient) => Promise<unknown>, (client: AdjustmentClient) => Promise<unknown>])[]

for (const [name, read, send] of adjustments) {
  const absent = { schemaVersion: 1, errorCode: name + 'NotFound' }
  const rejected = { schemaVersion: 1, errorCode: 'TableVersionConflict' }
  test(name + ' accepts only explicit absence and a definitive version conflict', async () => {
    const h = harness([json(absent, 404), json(rejected, 409)])
    assert.deepEqual(await read(h.client), { kind: 'notFound' })
    await assert.rejects(send(h.client), { code: 'TableVersionConflict', definitive: true })
    assert.deepEqual(h.calls.map(c => c.init.method), ['GET', 'POST'])
    assert.equal(h.calls[0].init.body, undefined)
    assert.equal(h.calls[0].url.includes('123456'), false)
  })

  for (const [issue, response] of [
    ['extra fields', { ...absent, status: 'accepted' }], ['non-string code', { ...absent, errorCode: [absent.errorCode] }],
    ['different action', { ...absent, errorCode: 'NotFound' }], ['wrong schema', { ...absent, schemaVersion: 2 }],
  ] as const) {
    test(name + ' does not offer a new PIN after a 404 with ' + issue, async () => {
      const h = harness([json(response, 404)])
      await assert.rejects(read(h.client))
      assert.deepEqual(h.calls.map(call => call.init.method), ['GET'])
    })
  }

  for (const [issue, response] of [
    ['extra fields', { ...rejected, receipt: {} }], ['non-string code', { ...rejected, errorCode: [rejected.errorCode] }],
    ['reused ID', { ...rejected, errorCode: 'RequestIdConflict' }], ['wrong schema', { ...rejected, schemaVersion: 2 }],
  ] as const) {
    test(name + ' keeps a 409 with ' + issue + ' unresolved', async () => {
      const h = harness([json(response, 409)])
      await assert.rejects(send(h.client), error => error instanceof Error && !('definitive' in error))
      assert.deepEqual(h.calls.map(call => call.init.method), ['POST'])
    })
  }
}
