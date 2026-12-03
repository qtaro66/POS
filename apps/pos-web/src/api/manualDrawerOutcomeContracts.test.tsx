import { expect, it, vi } from 'vitest'
import { createOrderingClient } from './orderingClient.ts'
import { parseManualDrawerHistory, validateManualDrawerHistoryQuery, type ManualDrawerHistoryQuery, type ManualDrawerHistoryStatus } from './manualDrawerHistoryContracts.ts'

const branch = 'BRANCH', at = '2026-12-03T04:00:00Z', requestId = '00000000-0000-4000-8000-000000000001'
const scope = { serviceOrigin: 'https://branch.example', branchId: branch, deviceId: 'DEVICE', employeeId: 'EMPLOYEE',
  deviceCredential: 'synthetic-device', employeeSessionToken: 'synthetic-session' }
function page(status: ManualDrawerHistoryStatus | null = null, publication: 'Pending' | 'Delivered' | null = null, empty = false) {
  const physical = status ?? 'Pending'
  const states = physical === 'Pending' ? ['Pending'] : physical === 'Failed' ? ['Pending', 'Failed'] :
    physical === 'Dispatching' ? ['Pending', 'Dispatching'] : ['Pending', 'Dispatching', physical]
  return { schemaVersion: 1, branchId: branch, asOf: at, status, publication, nextCursor: null,
    items: empty ? [] : [{ receipt: { schemaVersion: 1, branchId: branch, requestId, drawerEventId: `${branch}:${requestId}:drawer-event:1`,
      storeSessionId: 'STORE', shiftId: 'SHIFT', queuedAt: at }, status: physical, attemptCount: physical === 'Pending' || physical === 'Failed' ? 0 : 1,
      transitions: states.map(status => ({ status, attemptCount: status === 'Pending' || status === 'Failed' ? 0 : 1, occurredAt: at })),
      auditDelivery: { totalCount: states.length, pendingCount: publication === 'Delivered' ? 0 : states.length,
        deliveredCount: publication === 'Delivered' ? states.length : 0, leasedCount: 0, lastAcknowledgedAt: publication === 'Delivered' ? at : null } }] }
}
const response = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

it.each(['Pending', 'Dispatching', 'Dispatched', 'Failed', 'Unknown'] as const)('validates current %s independently of publication', status => {
  for (const publication of ['Pending', 'Delivered'] as const) {
    expect(parseManualDrawerHistory(page(status, publication), branch, { status, publication }).items[0].status).toBe(status)
    expect(parseManualDrawerHistory(page(status, publication, true), branch, { status, publication }).items).toEqual([])
  }
})

it.each(['', 'unknown', 'All', 'Delivered', null, 1])('rejects noncanonical outcome %s', status => {
  expect(() => validateManualDrawerHistoryQuery({ status } as ManualDrawerHistoryQuery)).toThrow()
})

it.each([false, true])('requires selected outcome echo and matching membership, including empty=%s', empty => {
  for (const status of [undefined, null, 'Pending']) {
    const value: Record<string, unknown> = { ...page('Unknown', 'Delivered', empty), status }
    if (status === undefined) delete value.status
    expect(() => parseManualDrawerHistory(value, branch, { status: 'Unknown', publication: 'Delivered' })).toThrow()
  }
  if (!empty) {
    const value = { ...page('Pending', 'Delivered'), status: 'Unknown' }
    expect(() => parseManualDrawerHistory(value, branch, { status: 'Unknown', publication: 'Delivered' })).toThrow()
  }
})

it('preserves legacy responses without outcome coverage for an unfiltered outcome', () => {
  const { status: _removed, ...legacy } = page(null, 'Pending')
  expect(parseManualDrawerHistory(legacy, branch, { publication: 'Pending' })).toEqual(legacy)
  expect(() => parseManualDrawerHistory(page('Unknown'), branch)).toThrow()
})

it('captures both filter values before awaiting the response and never falls back', async () => {
  let release!: (value: Response) => void
  const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(resolve => { release = resolve }))
  const client = createOrderingClient(scope, { fetch })
  const query: ManualDrawerHistoryQuery = { status: 'Unknown', publication: 'Delivered', cursor: 'saved', limit: 2 }
  const pending = client.manualDrawerHistory(query)
  query.status = 'Pending'; query.publication = 'Pending'
  release(response(page('Unknown', 'Delivered')))
  expect((await pending).kind).toBe('ok')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][0]).toContain('publication=Delivered&status=Unknown')
})

it('sends canonical combined query and rejects an older backend ignoring status', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => response(page(null, 'Delivered')))
  const client = createOrderingClient(scope, { fetch })
  expect((await client.manualDrawerHistory({ status: 'Unknown', publication: 'Delivered' })).kind).toBe('unavailable')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][0]).toBe('https://branch.example/api/v1/ordering/manual-drawer/history?limit=20&publication=Delivered&status=Unknown')
})
