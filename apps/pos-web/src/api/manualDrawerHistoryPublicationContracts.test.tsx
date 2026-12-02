import { describe, expect, it } from 'vitest'
import { parseManualDrawerHistory, type ManualDrawerHistoryItem, type ManualDrawerHistoryPublication, type ManualDrawerHistoryStatus } from './manualDrawerHistoryContracts.ts'

const branch = 'BRANCH-01'
const at = '2026-12-02T06:00:00.1234567Z'
const request = '00000000-0000-4000-8000-000000000001'
function item(status: ManualDrawerHistoryStatus = 'Unknown'): ManualDrawerHistoryItem {
  const chain: ManualDrawerHistoryStatus[] = status === 'Pending' ? ['Pending'] : status === 'Failed' ? ['Pending', 'Failed'] :
    status === 'Dispatching' ? ['Pending', 'Dispatching'] : ['Pending', 'Dispatching', status]
  return { receipt: { schemaVersion: 1, branchId: branch, requestId: request, drawerEventId: `${branch}:${request}:drawer-event:1`,
    storeSessionId: 'STORE', shiftId: 'SHIFT', queuedAt: at }, status, attemptCount: status === 'Pending' || status === 'Failed' ? 0 : 1,
    transitions: chain.map(status => ({ status, attemptCount: status === 'Pending' || status === 'Failed' ? 0 : 1, occurredAt: at })) }
}
function page(value: unknown = item()) { return { schemaVersion: 1, branchId: branch, asOf: at, items: [value], nextCursor: null } }
function summary(pending = 3, delivered = 0, leased = 0): ManualDrawerHistoryPublication {
  return { totalCount: pending + delivered, pendingCount: pending, deliveredCount: delivered, leasedCount: leased,
    lastAcknowledgedAt: delivered ? '2026-12-02T05:59:59.9999999+00:00' : null }
}

describe('manual drawer history publication projection', () => {
  it('preserves legacy omission rather than fabricating an empty or confirmed publication', () => {
    const parsed = parseManualDrawerHistory(page(), branch).items[0]
    expect(parsed).toEqual(item())
    expect(Object.prototype.hasOwnProperty.call(parsed, 'auditDelivery')).toBe(false)
  })

  it.each([[3, 0, 0], [3, 0, 2], [2, 1, 1], [0, 3, 0]])('accepts independent pending/delivered/leased counts %i/%i/%i for physical Unknown', (pending, delivered, leased) => {
    const value = { ...item(), auditDelivery: summary(pending, delivered, leased) }
    expect(parseManualDrawerHistory(page(value), branch).items[0]).toEqual(value)
  })

  it('accepts a single pending physical transition whose audit is already acknowledged', () => {
    const value = { ...item('Pending'), auditDelivery: summary(0, 1) }
    expect(parseManualDrawerHistory(page(value), branch).items[0]).toEqual(value)
  })

  it('accepts two physical Failed transitions with mixed publication outcomes and clock changes', () => {
    const value = { ...item('Failed'), auditDelivery: { ...summary(1, 1), lastAcknowledgedAt: '2026-12-02T07:00:00.0000001Z' } }
    expect(parseManualDrawerHistory(page(value), branch).items[0]).toEqual(value)
  })

  it('projects public summary fields only', () => {
    const value = { ...item(), auditDelivery: { ...summary(1, 2, 1), pin: 'synthetic-private', leaseOwner: 'fixture-worker', payload: 'private' } }
    expect(parseManualDrawerHistory(page(value), branch).items[0].auditDelivery).toEqual(summary(1, 2, 1))
  })

  it.each([null, undefined, [], 'invalid', {},
    { ...summary(), totalCount: 0 }, { ...summary(), totalCount: 2 }, { ...summary(), totalCount: 4 },
    { ...summary(), pendingCount: -1 }, { ...summary(), pendingCount: 1.5 }, { ...summary(), pendingCount: '3' },
    { ...summary(), pendingCount: Number.MAX_SAFE_INTEGER + 1 }, { ...summary(), deliveredCount: 1 },
    { ...summary(), leasedCount: 4 }, { ...summary(1, 2), leasedCount: 2 },
    { ...summary(), lastAcknowledgedAt: at }, { ...summary(0, 3), lastAcknowledgedAt: null },
    { ...summary(1, 2), lastAcknowledgedAt: 'not-time' },
    { ...summary(1, 2), lastAcknowledgedAt: '2026-12-02T08:00:00+02:00' },
    { ...summary(1, 2), lastAcknowledgedAt: '2026-12-02T06:00:00.12345678Z' },
    { totalCount: 3, pendingCount: 3, deliveredCount: 0, leasedCount: 0 }])('rejects malformed present publication %j', auditDelivery => {
    expect(() => parseManualDrawerHistory(page({ ...item(), auditDelivery }), branch)).toThrow('Invalid manual drawer history.')
  })

  it('does not let a valid publication summary relax Branch attribution', () => {
    expect(() => parseManualDrawerHistory(page({ ...item(), receipt: { ...item().receipt, branchId: 'OTHER' }, auditDelivery: summary() }), branch)).toThrow()
  })
})
