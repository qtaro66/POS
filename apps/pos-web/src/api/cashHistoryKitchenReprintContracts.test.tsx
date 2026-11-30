import { expect, it, vi } from 'vitest'
import { createOrderingClient } from './orderingClient.ts'
import { parseCashHistoryKitchenReprintPage, parseCashHistoryKitchenReprintAttempts, sameKitchenReprintHistoryEntry, validateCashHistoryKitchenReprintQuery } from './cashHistoryKitchenReprintContracts.ts'
import { copyPage, copyEntry, copyAttempts, copySnapshot, copyOriginalJob, copyLine, copyTime } from './cashHistoryKitchenReprintTestFixtures.ts'
const parse = (value: unknown) => parseCashHistoryKitchenReprintPage(value, 'branch', 'cash/+1', copySnapshot.snapshotId, {}, copySnapshot, copyOriginalJob, [copyLine])
const parseAttempts = (value: unknown) => parseCashHistoryKitchenReprintAttempts(value, 'branch', 'cash/+1', copySnapshot.snapshotId, copyEntry().receipt.requestId, {}, copySnapshot, copyOriginalJob, [copyLine], copyEntry())
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const session = { serviceOrigin: 'https://branch.example.test', branchId: 'branch', deviceId: 'device', employeeId: 'reader', deviceCredential: 'v1.test-device', employeeSessionToken: 'v1.test-session' }

it('projects only recorded public fields and preserves row order without inferring timestamp chronology', () => {
  const second = copyEntry(2); second.receipt.queuedAt = '2026-11-27T01:00:00Z'
  const raw = { ...copyPage([copyEntry(), second]), privateField: 'do-not-show', items: [{ ...copyEntry(), pin: 'do-not-show', worker: 'do-not-show' }, second] }
  const parsed = parse(raw)
  expect(parsed.items.map(item => item.receipt.requestId)).toEqual([copyEntry().receipt.requestId, second.receipt.requestId])
  expect(JSON.stringify(parsed)).not.toContain('do-not-show'); expect(parsed.items[0].reason).toContain('<b>Recorded reason</b>')
})
it.each(['requesterEmployeeId', 'approverEmployeeId', 'deviceId', 'reason', 'status', 'attemptCount'] as const)('rejects malformed recorded %s', field => {
  const values = { requesterEmployeeId: ' other ', approverEmployeeId: '', deviceId: 'bad\u0085id', reason: 'bad\u0001reason', status: 'Queued', attemptCount: 2147483648 }
  expect(() => parse(copyPage([{ ...copyEntry(), [field]: values[field] }]))).toThrow()
})
it.each(['cashRequestId', 'tableSessionId', 'originalSnapshotId', 'orderBatchId', 'productionStationId', 'orderLineId', 'originalPrintJobId', 'reprintPrintJobId'] as const)('binds receipt %s to the selected original subject', field => {
  const entry = copyEntry(); entry.receipt[field] = 'foreign'
  expect(() => parse(copyPage([entry]))).toThrow()
})
it('rejects foreign envelopes, duplicate copies and invalid continuation while accepting current status changes', () => {
  for (const raw of [{ ...copyPage(), branchId: 'foreign' }, { ...copyPage(), tableSessionId: 'foreign' }, copyPage([copyEntry(), copyEntry()]), copyPage([], 'cursor'), copyPage([copyEntry()], 'bad=')]) expect(() => parse(raw)).toThrow()
  expect(parse(copyPage([{ ...copyEntry(), status: 'PrintDispatched', attemptCount: 4 }])).items[0].attemptCount).toBe(4)
  expect(() => parseCashHistoryKitchenReprintPage(copyPage(), 'branch', 'cash/+1', copySnapshot.snapshotId, {}, { ...copySnapshot, orderLineIds: ['foreign'] })).toThrow()
  expect(() => parseCashHistoryKitchenReprintPage(copyPage(), 'branch', 'cash/+1', copySnapshot.snapshotId, {}, copySnapshot, { ...copyOriginalJob, requestId: 'foreign' })).toThrow()
})
it.each([{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { cursor: '' }, { cursor: 'bad=' }, { cursor: 'a'.repeat(4097) }, { limit: 20, branchId: 'foreign' }])('rejects invalid query %j', query => {
  expect(() => validateCashHistoryKitchenReprintQuery(query)).toThrow()
})
it('validates attempt outcome facts and immutable copy identity but allows mutable observations', () => {
  const fresh = copyAttempts({ ...copyEntry(), status: 'PrintDispatched', attemptCount: 4 })
  expect(parseAttempts(fresh).entry.attemptCount).toBe(4)
  const equivalent = copyEntry(); equivalent.receipt.queuedAt = '2026-11-28T01:00:00.0000000+00:00'
  expect(sameKitchenReprintHistoryEntry(copyEntry(), equivalent)).toBe(true)
  equivalent.receipt.queuedAt = '2026-11-28T01:00:00.0000001Z'; expect(sameKitchenReprintHistoryEntry(copyEntry(), equivalent)).toBe(false)
  const attempt = copyAttempts().items[0]
  for (const changed of [{ ...attempt, automaticRetryAllowed: true }, { ...attempt, finishedAt: null }, { ...attempt, status: 'Failed', firstByteAt: copyTime }, { ...attempt, attemptNumber: 4 }, { ...attempt, startedAt: 'yesterday' }]) expect(() => parseAttempts({ ...copyAttempts(), items: [changed] })).toThrow()
  expect(() => parseAttempts({ ...copyAttempts(), items: [attempt, attempt] })).toThrow()
  expect(() => parseAttempts(copyAttempts({ ...copyEntry(), reason: 'changed' }))).toThrow()
  expect(() => parseAttempts({ ...copyAttempts(), entry: copyEntry(2) })).toThrow()
  expect(parseAttempts({ ...copyAttempts(), items: [] }).items).toEqual([])
})
it('performs bounded authenticated GETs only with encoded opaque paths and no PIN/body', async () => {
  const requests: { url: string; init: RequestInit }[] = []
  const client = createOrderingClient(session, { fetch: async (url, init) => { requests.push({ url, init }); return json(requests.length === 1 ? copyPage() : copyAttempts()) } })
  expect((await client.cashHistoryKitchenReprints('cash/+1', copySnapshot.snapshotId, { limit: 20 })).kind).toBe('ok')
  expect((await client.cashHistoryKitchenReprintAttempts('cash/+1', copySnapshot.snapshotId, copyEntry().receipt.requestId)).kind).toBe('ok')
  expect(requests[0].url).toContain('/cash%2F%2B1/production-orders/source%2F%2B1/reprints?limit=20')
  expect(requests[1].url).toContain('/reprints/' + copyEntry().receipt.requestId + '/attempts?limit=20')
  for (const request of requests) { expect(request.init.method).toBe('GET'); expect(request.init.body).toBeUndefined(); expect(request.init.cache).toBe('no-store'); expect(request.init.credentials).toBe('omit'); expect(request.init.headers).toMatchObject({ Authorization: 'Device v1.test-device', 'X-POS-Employee-Session': 'v1.test-session' }); expect(request.url).not.toContain('pin') }
})
it('fails closed before invalid reads and never turns rejected or corrupt history into an empty success', async () => {
  const fetcher = vi.fn(async () => json(copyPage())), client = createOrderingClient(session, { fetch: fetcher })
  expect((await client.cashHistoryKitchenReprints('cash/+1', copySnapshot.snapshotId, { limit: 0 })).kind).toBe('unavailable')
  expect((await client.cashHistoryKitchenReprintAttempts('cash/+1', copySnapshot.snapshotId, 'bad')).kind).toBe('unavailable'); expect(fetcher).not.toHaveBeenCalled()
  fetcher.mockResolvedValueOnce(json({}, 404)); expect((await client.cashHistoryKitchenReprints('cash/+1', copySnapshot.snapshotId)).kind).toBe('notFound')
  fetcher.mockResolvedValueOnce(json({}, 503)); expect((await client.cashHistoryKitchenReprints('cash/+1', copySnapshot.snapshotId)).kind).toBe('unavailable')
  fetcher.mockResolvedValueOnce(json({ ...copyPage(), branchId: 'foreign' })); expect((await client.cashHistoryKitchenReprints('cash/+1', copySnapshot.snapshotId)).kind).toBe('unavailable')
  fetcher.mockResolvedValueOnce(json(copyAttempts(copyEntry(2)))); expect((await client.cashHistoryKitchenReprintAttempts('cash/+1', copySnapshot.snapshotId, copyEntry().receipt.requestId)).kind).toBe('unavailable')
})
