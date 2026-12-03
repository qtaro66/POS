import { isCashHistoryId } from './cashHistoryContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'

export type ManualDrawerHistoryStatus = 'Pending' | 'Dispatching' | 'Dispatched' | 'Failed' | 'Unknown'
export type ManualDrawerPublicationFilter = 'Pending' | 'Delivered'
export interface ManualDrawerHistoryQuery { limit?: number; cursor?: string; publication?: ManualDrawerPublicationFilter; status?: ManualDrawerHistoryStatus }
export interface ManualDrawerHistoryReceipt {
  schemaVersion: 1; branchId: string; requestId: string; drawerEventId: string
  storeSessionId: string; shiftId: string; queuedAt: string
}
export interface ManualDrawerHistoryTransition { status: ManualDrawerHistoryStatus; attemptCount: number; occurredAt: string }
export interface ManualDrawerHistoryPublication {
  totalCount: number; pendingCount: number; deliveredCount: number; leasedCount: number; lastAcknowledgedAt: string | null
}
export interface ManualDrawerHistoryItem {
  receipt: ManualDrawerHistoryReceipt; status: ManualDrawerHistoryStatus; attemptCount: number; transitions: ManualDrawerHistoryTransition[]
  auditDelivery?: ManualDrawerHistoryPublication
}
export interface ManualDrawerHistoryPage {
  schemaVersion: 1; branchId: string; asOf: string; items: ManualDrawerHistoryItem[]; nextCursor: string | null
  publication?: ManualDrawerPublicationFilter | null
  status?: ManualDrawerHistoryStatus | null
}
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)
const cursor = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,2048}$/.test(v)
const instant = (v: string) => v.replace(/\+00:00$/, 'Z').replace(/(?:\.(\d{1,7}))?Z$/, (_match, fraction: string | undefined) => '.' + (fraction ?? '').padEnd(7, '0') + 'Z')
function invalid(): never { throw new Error('Invalid manual drawer history.') }
export function validateManualDrawerHistoryQuery(query: ManualDrawerHistoryQuery) {
  if (!object(query) || Object.keys(query).some(key => !['limit', 'cursor', 'publication', 'status'].includes(key)) ||
    query.limit !== undefined && (typeof query.limit !== 'number' || !Number.isInteger(query.limit) || query.limit < 1 || query.limit > 50) ||
    query.cursor !== undefined && !cursor(query.cursor) ||
    query.publication !== undefined && query.publication !== 'Pending' && query.publication !== 'Delivered' ||
    query.status !== undefined && (typeof query.status !== 'string' || !['Pending', 'Dispatching', 'Dispatched', 'Failed', 'Unknown'].includes(query.status))) invalid()
}
function status(value: unknown, count: unknown): value is ManualDrawerHistoryStatus {
  return ['Pending', 'Dispatching', 'Dispatched', 'Failed', 'Unknown'].includes(value as string) &&
    count === (value === 'Pending' || value === 'Failed' ? 0 : 1)
}
function publication(value: unknown, transitions: number): ManualDrawerHistoryPublication {
  if (!object(value) || ![value.totalCount, value.pendingCount, value.deliveredCount, value.leasedCount]
    .every(count => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 && count <= 3) ||
    value.totalCount !== transitions || value.totalCount < 1 ||
    (value.pendingCount as number) + (value.deliveredCount as number) !== value.totalCount ||
    (value.leasedCount as number) > (value.pendingCount as number) ||
    !(value.lastAcknowledgedAt === null || isUtcTimestamp(value.lastAcknowledgedAt)) ||
    ((value.deliveredCount === 0) !== (value.lastAcknowledgedAt === null))) invalid()
  return { totalCount: value.totalCount, pendingCount: value.pendingCount as number,
    deliveredCount: value.deliveredCount as number, leasedCount: value.leasedCount as number,
    lastAcknowledgedAt: value.lastAcknowledgedAt }
}
export function parseManualDrawerHistory(value: unknown, branchId: string, query: ManualDrawerHistoryQuery = {}): ManualDrawerHistoryPage {
  validateManualDrawerHistoryQuery(query)
  if (!isCashHistoryId(branchId) || !object(value) || value.schemaVersion !== 1 || value.branchId !== branchId ||
    !isUtcTimestamp(value.asOf) || !Array.isArray(value.items) || value.items.length > (query.limit ?? 20) ||
    !(value.nextCursor === null || cursor(value.nextCursor)) || value.nextCursor !== null && value.items.length === 0) invalid()
  const hasPublication = Object.prototype.hasOwnProperty.call(value, 'publication')
  const selected = query.publication ?? null
  if (hasPublication ? value.publication !== selected : selected !== null) invalid()
  const hasStatus = Object.prototype.hasOwnProperty.call(value, 'status')
  const selectedStatus = query.status ?? null
  if (hasStatus ? value.status !== selectedStatus : selectedStatus !== null) invalid()
  const items = value.items.map(raw => {
    if (!object(raw) || !object(raw.receipt) || !status(raw.status, raw.attemptCount) ||
      !Array.isArray(raw.transitions) || raw.transitions.length < 1 || raw.transitions.length > 3) invalid()
    const saved = raw.receipt
    if (saved.schemaVersion !== 1 || saved.branchId !== branchId || !uuid(saved.requestId) ||
      saved.drawerEventId !== `${branchId}:${saved.requestId}:drawer-event:1` || !isCashHistoryId(saved.storeSessionId) ||
      !isCashHistoryId(saved.shiftId) || !isUtcTimestamp(saved.queuedAt)) invalid()
    const transitions = raw.transitions.map(entry => {
      if (!object(entry) || !status(entry.status, entry.attemptCount) || !isUtcTimestamp(entry.occurredAt)) invalid()
      return { status: entry.status, attemptCount: entry.attemptCount as number, occurredAt: entry.occurredAt }
    })
    const expected: ManualDrawerHistoryStatus[] = raw.status === 'Pending' ? ['Pending'] : raw.status === 'Failed' ? ['Pending', 'Failed'] :
      raw.status === 'Dispatching' ? ['Pending', 'Dispatching'] : ['Pending', 'Dispatching', raw.status]
    if (transitions.length !== expected.length || transitions.some((entry, index) => entry.status !== expected[index]) ||
      instant(transitions[0].occurredAt) !== instant(saved.queuedAt)) invalid()
    return { receipt: { schemaVersion: 1 as const, branchId, requestId: saved.requestId, drawerEventId: saved.drawerEventId,
      storeSessionId: saved.storeSessionId, shiftId: saved.shiftId, queuedAt: saved.queuedAt }, status: raw.status,
      attemptCount: raw.attemptCount as number, transitions,
      ...(Object.prototype.hasOwnProperty.call(raw, 'auditDelivery') ? { auditDelivery: publication(raw.auditDelivery, transitions.length) } : {}) }
  })
  if (new Set(items.map(item => item.receipt.requestId)).size !== items.length ||
    new Set(items.map(item => item.receipt.drawerEventId)).size !== items.length) invalid()
  if (selected !== null && items.some(item => !item.auditDelivery ||
    (selected === 'Pending' ? item.auditDelivery.pendingCount === 0 : item.auditDelivery.pendingCount !== 0))) invalid()
  if (selectedStatus !== null && items.some(item => item.status !== selectedStatus)) invalid()
  return { schemaVersion: 1, branchId, asOf: value.asOf, items, nextCursor: value.nextCursor,
    ...(hasPublication ? { publication: selected } : {}), ...(hasStatus ? { status: selectedStatus } : {}) }
}
