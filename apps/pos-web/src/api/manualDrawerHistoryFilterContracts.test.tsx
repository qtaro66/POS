import { describe, expect, it, vi } from 'vitest'
import { createOrderingClient } from './orderingClient.ts'
import { parseManualDrawerHistory, validateManualDrawerHistoryQuery, type ManualDrawerHistoryItem, type ManualDrawerHistoryQuery, type ManualDrawerPublicationFilter } from './manualDrawerHistoryContracts.ts'

const branch = 'BRANCH-01'
const at = '2026-12-02T06:00:00.1234567Z'
const request = '00000000-0000-4000-8000-000000000001'
const scope = { serviceOrigin: 'https://branch.example', branchId: branch, deviceId: 'DEVICE', employeeId: 'EMPLOYEE',
  deviceCredential: 'synthetic-device', employeeSessionToken: 'synthetic-session' }
function item(delivered = false, pendingPhysical = false): ManualDrawerHistoryItem {
  const statuses = pendingPhysical ? ['Pending'] as const : ['Pending', 'Dispatching', 'Unknown'] as const
  const total = statuses.length
  return { receipt: { schemaVersion: 1, branchId: branch, requestId: request, drawerEventId: `${branch}:${request}:drawer-event:1`,
    storeSessionId: 'STORE', shiftId: 'SHIFT', queuedAt: at }, status: pendingPhysical ? 'Pending' : 'Unknown', attemptCount: pendingPhysical ? 0 : 1,
    transitions: statuses.map(status => ({ status, attemptCount: status === 'Pending' ? 0 : 1, occurredAt: at })),
    auditDelivery: { totalCount: total, pendingCount: delivered ? 0 : total, deliveredCount: delivered ? total : 0,
      leasedCount: 0, lastAcknowledgedAt: delivered ? at : null } }
}
function page(items: ManualDrawerHistoryItem[] = [item()], publication?: ManualDrawerPublicationFilter | null) {
  return { schemaVersion: 1, branchId: branch, asOf: at, items, nextCursor: null,
    ...(publication !== undefined ? { publication } : {}) }
}
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('owned drawer history publication filters', () => {
  it('preserves legacy All responses and authentic explicit All echo without fabricating filter coverage', () => {
    const { auditDelivery: _removed, ...legacy } = item()
    const saved = page([legacy])
    expect(parseManualDrawerHistory(saved, branch)).toEqual(saved)
    expect(Object.prototype.hasOwnProperty.call(parseManualDrawerHistory(saved, branch), 'publication')).toBe(false)
    expect(parseManualDrawerHistory(page([item()], null), branch).publication).toBeNull()
  })

  it.each<ManualDrawerPublicationFilter>(['Pending', 'Delivered'])('accepts exact %s echo and a matching empty page', publication => {
    const saved = page([], publication)
    expect(parseManualDrawerHistory(saved, branch, { publication })).toEqual(saved)
  })

  it('filters publication independently of physical Unknown or Pending', () => {
    expect(parseManualDrawerHistory(page([item()], 'Pending'), branch, { publication: 'Pending' }).items[0].status).toBe('Unknown')
    expect(parseManualDrawerHistory(page([item(true)], 'Delivered'), branch, { publication: 'Delivered' }).items[0].status).toBe('Unknown')
    expect(parseManualDrawerHistory(page([item(true, true)], 'Delivered'), branch, { publication: 'Delivered' }).items[0].status).toBe('Pending')
    const mixed = item(); mixed.auditDelivery = { totalCount: 3, pendingCount: 1, deliveredCount: 2, leasedCount: 1, lastAcknowledgedAt: at }
    expect(parseManualDrawerHistory(page([mixed], 'Pending'), branch, { publication: 'Pending' }).items[0].auditDelivery).toEqual(mixed.auditDelivery)
    expect(() => parseManualDrawerHistory(page([mixed], 'Delivered'), branch, { publication: 'Delivered' })).toThrow()
  })

  it.each(['Pending', 'Delivered'] as const)('rejects missing or wrong %s echo even for empty pages', publication => {
    for (const value of [page([]), page([], null), page([], publication === 'Pending' ? 'Delivered' : 'Pending'),
      { ...page([], publication), publication: undefined }, { ...page([], publication), publication: publication.toLowerCase() }]) {
      expect(() => parseManualDrawerHistory(value, branch, { publication })).toThrow('Invalid manual drawer history.')
    }
  })

  it.each(['Pending', 'Delivered'] as const)('rejects missing or mismatching item publication under %s', publication => {
    const { auditDelivery: _removed, ...legacy } = item()
    expect(() => parseManualDrawerHistory(page([legacy], publication), branch, { publication })).toThrow()
    expect(() => parseManualDrawerHistory(page([item(publication === 'Pending')], publication), branch, { publication })).toThrow()
  })

  it.each(['Pending', 'Delivered', 'All', '', undefined, 1, false])('rejects an unsolicited malformed/non-All echo %j', publication => {
    expect(() => parseManualDrawerHistory({ ...page([]), publication }, branch)).toThrow()
  })

  it.each(['pending', 'delivered', 'All', '', 'Pending&owner=OTHER', null, 1, true])('rejects invalid query filter %j before transport', async publication => {
    const query = { publication } as unknown as ManualDrawerHistoryQuery
    expect(() => validateManualDrawerHistoryQuery(query)).toThrow()
    const fetch = vi.fn(async () => response(page()))
    const client = createOrderingClient(scope, { fetch })
    expect(await client.manualDrawerHistory(query)).toEqual({ kind: 'unavailable', reason: 'protocol' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('projects only the applied echo and public item summary without weakening owner or limit checks', () => {
    const saved = page([item()], 'Pending')
    expect(parseManualDrawerHistory({ ...saved, owner: 'private', pin: 'private', items: [{ ...item(), leaseOwner: 'private' }] }, branch,
      { publication: 'Pending', limit: 1 })).toEqual(saved)
    expect(() => parseManualDrawerHistory({ ...saved, branchId: 'OTHER' }, branch, { publication: 'Pending' })).toThrow()
    expect(() => parseManualDrawerHistory({ ...saved, items: [item(), item()] }, branch, { publication: 'Pending', limit: 1 })).toThrow()
  })

  it('sends only the canonical authenticated GET filter and binds its query snapshot across the await', async () => {
    let release!: (value: Response) => void
    const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(resolve => { release = resolve }))
    const client = createOrderingClient(scope, { fetch })
    const query: ManualDrawerHistoryQuery = { limit: 1, cursor: 'opaque_cursor', publication: 'Pending' }
    const pending = client.manualDrawerHistory(query)
    query.limit = 2; query.cursor = 'changed_cursor'; query.publication = 'Delivered'
    release(response(page([item()], 'Pending')))
    expect(await pending).toEqual({ kind: 'ok', value: page([item()], 'Pending') })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toBe('https://branch.example/api/v1/ordering/manual-drawer/history?limit=1&cursor=opaque_cursor&publication=Pending')
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', cache: 'no-store', credentials: 'omit' })
    expect(fetch.mock.calls[0][1].body).toBeUndefined()
  })

  it('does not send a filter for All and never retries or falls back after unsupported or dishonest filtered responses', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => response(page([], null)))
    const client = createOrderingClient(scope, { fetch })
    expect((await client.manualDrawerHistory()).kind).toBe('ok')
    expect(fetch.mock.calls[0][0]).toBe('https://branch.example/api/v1/ordering/manual-drawer/history?limit=20')
    for (const result of [response({}, 400), response(page([])), response(page([], null))]) {
      const filteredFetch = vi.fn(async (_url: string, _init: RequestInit) => result)
      const filteredClient = createOrderingClient(scope, { fetch: filteredFetch })
      expect((await filteredClient.manualDrawerHistory({ publication: 'Pending' })).kind).toBe('unavailable')
      expect(filteredFetch).toHaveBeenCalledTimes(1)
      expect(filteredFetch.mock.calls[0][0]).toContain('publication=Pending')
    }
  })
})
