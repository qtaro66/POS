import { describe, expect, it } from 'vitest'
import { parseDeliveryOverview } from './deliveryOverviewContracts.ts'
import { at, branch, deliveryChannel, deliveryView, legacyDeliveryView } from './deliveryOverviewTestFixtures.ts'
import { createOrderingClient } from './orderingClient.ts'

const session = { serviceOrigin: 'https://branch.example.test', branchId: branch, deviceId: 'DEVICE-01', employeeId: 'EMP-01', deviceCredential: 'v1.aaaa', employeeSessionToken: 'v1.bbbb' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('unified delivery contract', () => {
  it.each([0, 1])('derives all three-source pending combinations with %i table items', tables => {
    for (const reports of [0, 1]) for (const replay of [0, 1]) {
      const value = deliveryView(tables, reports, replay, 2)
      expect(parseDeliveryOverview(value, branch).snapshot.state).toBe(tables || reports || replay ? 'Pending' : 'Current')
    }
  })
  it('distinguishes no history from current and includes replay confirmation in exact timestamp maximum', () => {
    expect(parseDeliveryOverview(deliveryView(), branch).snapshot.state).toBe('NoHistory')
    const value = deliveryView(0, 0, 0, 1)
    value.snapshot.tableEvents.lastConfirmedAt = '2026-11-21T03:00:00.1234560+00:00'
    value.snapshot.closingReports = deliveryChannel(0, 1)
    value.snapshot.closingReports.lastConfirmedAt = '2026-11-21T03:00:00.1234566Z'
    value.snapshot.replayCompletedCount = 1
    value.snapshot.replayLastConfirmedAt = at
    expect(parseDeliveryOverview(value, branch).snapshot.lastConfirmedAt).toBe(at)
    value.snapshot.lastConfirmedAt = '2026-11-21T03:00:00.1234566Z'
    expect(() => parseDeliveryOverview(value, branch)).toThrow()
  })
  it('keeps a drawer-only pending queue pending even when every older queue is confirmed', () => {
    const value = deliveryView(0, 0, 0, 1, 0, 2)
    const parsed = parseDeliveryOverview(value, branch)
    expect(parsed.schemaVersion).toBe(3)
    expect(parsed.snapshot.state).toBe('Pending')
    if (parsed.schemaVersion !== 3) throw new Error('Expected complete coverage.')
    expect(parsed.snapshot.drawerAudits.pendingCount).toBe(2)
    expect(parsed.drawerAuditDeliveryEnabled).toBe(true)
    value.snapshot.state = 'Current'
    expect(() => parseDeliveryOverview(value, branch)).toThrow()
  })
  it('includes drawer-only confirmations and their exact timestamp in the aggregate', () => {
    const value = deliveryView(0, 0, 0, 0, 0, 0, 1)
    expect(parseDeliveryOverview(value, branch).snapshot.state).toBe('Current')
    value.snapshot.tableEvents = deliveryChannel(0, 1)
    value.snapshot.tableEvents.lastConfirmedAt = '2026-11-21T03:00:00.1234566+00:00'
    expect(parseDeliveryOverview(value, branch).snapshot.lastConfirmedAt).toBe(at)
    value.snapshot.lastConfirmedAt = value.snapshot.tableEvents.lastConfirmedAt
    expect(() => parseDeliveryOverview(value, branch)).toThrow()
  })
  it('preserves genuine version 2 coverage without inventing a drawer queue or configuration', () => {
    const legacy = legacyDeliveryView(0, 0, 0, 1)
    const parsed = parseDeliveryOverview({ ...legacy, drawerAuditDeliveryEnabled: true,
      snapshot: { ...legacy.snapshot, drawerAudits: deliveryChannel(5) } }, branch)
    expect(parsed.schemaVersion).toBe(2)
    expect(parsed.snapshot.state).toBe('Current')
    expect(parsed.snapshot).not.toHaveProperty('drawerAudits')
    expect(parsed).not.toHaveProperty('drawerAuditDeliveryEnabled')
  })
  it.each([
    ['missing drawer queue', (value: ReturnType<typeof deliveryView>) => { Reflect.deleteProperty(value.snapshot, 'drawerAudits') }],
    ['missing drawer flag', (value: ReturnType<typeof deliveryView>) => { Reflect.deleteProperty(value, 'drawerAuditDeliveryEnabled') }],
    ['wrong drawer flag type', (value: ReturnType<typeof deliveryView>) => { Object.assign(value, { drawerAuditDeliveryEnabled: 'true' }) }],
    ['unsafe drawer count', (value: ReturnType<typeof deliveryView>) => { value.snapshot.drawerAudits.totalCount = Number.MAX_SAFE_INTEGER + 1 }],
    ['drawer sum overflow', (value: ReturnType<typeof deliveryView>) => {
      value.snapshot.drawerAudits = { ...deliveryChannel(1, 1), totalCount: Number.MAX_SAFE_INTEGER, pendingCount: Number.MAX_SAFE_INTEGER }
    }],
    ['overlapping drawer leases', (value: ReturnType<typeof deliveryView>) => { value.snapshot.drawerAudits.inFlightCount = 1; value.snapshot.drawerAudits.expiredLeaseCount = 1 }],
    ['missing drawer pending time', (value: ReturnType<typeof deliveryView>) => { value.snapshot.drawerAudits.oldestPendingAt = null }],
    ['non-UTC drawer time', (value: ReturnType<typeof deliveryView>) => { value.snapshot.drawerAudits.oldestPendingAt = '2026-11-21T10:00:00+07:00' }],
    ['fabricated drawer ACK', (value: ReturnType<typeof deliveryView>) => { value.snapshot.drawerAudits.lastConfirmedAt = at }],
    ['unknown drawer count beyond pending', (value: ReturnType<typeof deliveryView>) => { value.snapshot.drawerAudits.unknownCount = 2 }],
  ])('rejects version 3 %s without a legacy fallback', (_name, mutate) => {
    const value = deliveryView(0, 0, 0, 1, 0, 1)
    mutate(value)
    expect(() => parseDeliveryOverview(value, branch)).toThrow()
  })
  it.each(['', ' BRANCH-01', 'BRANCH-01 ', 'BRANCH-\u0000'])('rejects a noncanonical matching Branch identity %j', id => {
    const value = deliveryView()
    value.snapshot.branchId = id
    expect(() => parseDeliveryOverview(value, id)).toThrow()
  })
  it.each([
    ['schema version', (value: ReturnType<typeof deliveryView>) => { value.schemaVersion = 1 as 3 }],
    ['scope', (value: ReturnType<typeof deliveryView>) => { value.snapshot.branchId = 'OTHER' }],
    ['false current', (value: ReturnType<typeof deliveryView>) => { value.snapshot.state = 'Current' }],
    ['unsafe count', (value: ReturnType<typeof deliveryView>) => { value.snapshot.tableEvents.pendingCount = Number.MAX_SAFE_INTEGER + 1 }],
    ['count mismatch', (value: ReturnType<typeof deliveryView>) => { value.snapshot.tableEvents.totalCount = 20 }],
    ['overlapping active classifications', (value: ReturnType<typeof deliveryView>) => { value.snapshot.tableEvents.inFlightCount = 1; value.snapshot.tableEvents.delayedCount = 1 }],
    ['missing pending time', (value: ReturnType<typeof deliveryView>) => { value.snapshot.tableEvents.oldestPendingAt = null }],
    ['missing replay time', (value: ReturnType<typeof deliveryView>) => { value.snapshot.replayOldestPendingAt = null }],
    ['invalid UTC', (value: ReturnType<typeof deliveryView>) => { value.snapshot.asOf = '2026-11-21T10:00:00+07:00' }],
    ['fabricated confirmation', (value: ReturnType<typeof deliveryView>) => { value.snapshot.lastConfirmedAt = at }],
  ])('rejects %s instead of fabricating an aggregate state', (_name, mutate) => {
    const value = deliveryView(1, 0, 1)
    mutate(value)
    expect(() => parseDeliveryOverview(value, branch)).toThrow()
  })
  it('projects only public fields and allows unknown count overlap while keeping lease classes disjoint', () => {
    const value = deliveryView(2)
    value.snapshot.tableEvents.unknownCount = 2
    value.snapshot.tableEvents.inFlightCount = 1
    value.snapshot.tableEvents.expiredLeaseCount = 1
    const projected = parseDeliveryOverview({ ...value, rawToken: 'private', snapshot: { ...value.snapshot, worker: 'private',
      tableEvents: { ...value.snapshot.tableEvents, rawFailure: 'private' }, drawerAudits: { ...value.snapshot.drawerAudits, rawWorker: 'private' } } }, branch)
    expect(JSON.stringify(projected)).not.toContain('private')
    expect(projected.snapshot.tableEvents.unknownCount).toBe(2)
  })
  it('uses an authenticated GET and rejects modern 404 without substituting legacy timestamps', async () => {
    let request: RequestInit | undefined
    let requested = ''
    const client = createOrderingClient(session, { fetch: async (url, init) => { requested = url; request = init; return json(deliveryView(0, 1, 0, 1)) } })
    const result = await client.deliveryOverview()
    expect(result.kind).toBe('ok')
    expect(requested).toBe('https://branch.example.test/api/v1/ordering/delivery-overview')
    expect(request?.method).toBe('GET')
    expect(request?.body).toBeUndefined()
    expect(new Headers(request?.headers).get('Authorization')).toBeTruthy()
    const absent = createOrderingClient(session, { fetch: async () => json({ error: 'NotFound' }, 404) })
    expect((await absent.deliveryOverview()).kind).toBe('unavailable')
  })
  it('treats foreign protocol responses and partial storage failures as unavailable', async () => {
    const client = createOrderingClient(session, { fetch: async () => json(deliveryView(1), 503) })
    expect((await client.deliveryOverview()).kind).toBe('unavailable')
    const foreign = deliveryView(); foreign.snapshot.branchId = 'OTHER'
    const forged = createOrderingClient(session, { fetch: async () => json(foreign) })
    expect((await forged.deliveryOverview()).kind).toBe('unavailable')
  })
})
