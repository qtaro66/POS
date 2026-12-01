import { parseManualDrawerHistory, type ManualDrawerHistoryReceipt, type ManualDrawerHistoryStatus } from './manualDrawerHistoryContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'

export type ManualDrawerPublicationFailure = 'TransportUnavailable' | 'CentralRejected' | 'AcknowledgmentUnavailable'
export interface ManualDrawerAuditRequestDeliveryItem {
  auditId: string; eventStatus: ManualDrawerHistoryStatus; occurredAt: string
  deliveryStatus: 'Pending' | 'Leased' | 'Delivered'; publicationAttemptCount: number; availableAt: string
  lastFailure: ManualDrawerPublicationFailure | null; acknowledgedAt: string | null
}
export interface ManualDrawerAuditRequestDelivery {
  schemaVersion: 1; branchId: string; asOf: string; receipt: ManualDrawerHistoryReceipt
  eventStatus: ManualDrawerHistoryStatus; eventAttemptCount: number; items: ManualDrawerAuditRequestDeliveryItem[]
}
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
function invalid(): never { throw new Error('Invalid manual drawer request delivery.') }
export function canonicalManualDrawerAuditRequestId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(value)) invalid()
  return value.toLowerCase()
}
const instant = (value: string) => value.replace(/\+00:00$/, 'Z').replace(/(?:\.(\d{1,7}))?Z$/, (_match, fraction: string | undefined) => '.' + (fraction ?? '').padEnd(7, '0') + 'Z')
export function parseManualDrawerAuditRequestDelivery(value: unknown, branchId: string, requestId: string,
  expectedReceipt?: ManualDrawerHistoryReceipt): ManualDrawerAuditRequestDelivery {
  const canonical = canonicalManualDrawerAuditRequestId(requestId)
  if (!object(value) || !Array.isArray(value.items) || value.items.length < 1 || value.items.length > 3) invalid()
  const items = value.items.map(entry => {
    if (!object(entry) || !isUtcTimestamp(entry.occurredAt) || !isUtcTimestamp(entry.availableAt) ||
      !count(entry.publicationAttemptCount) || !['Pending', 'Leased', 'Delivered'].includes(entry.deliveryStatus as string) ||
      !(entry.lastFailure === null || ['TransportUnavailable', 'CentralRejected', 'AcknowledgmentUnavailable'].includes(entry.lastFailure as string)) ||
      !(entry.acknowledgedAt === null || isUtcTimestamp(entry.acknowledgedAt)) ||
      entry.publicationAttemptCount === 0 && entry.lastFailure !== null) invalid()
    if (entry.deliveryStatus === 'Delivered' ? entry.publicationAttemptCount === 0 || entry.lastFailure !== null || entry.acknowledgedAt === null :
      entry.acknowledgedAt !== null || entry.deliveryStatus === 'Leased' && entry.publicationAttemptCount === 0) invalid()
    return { auditId: entry.auditId, eventStatus: entry.eventStatus, occurredAt: entry.occurredAt,
      deliveryStatus: entry.deliveryStatus, publicationAttemptCount: entry.publicationAttemptCount, availableAt: entry.availableAt,
      lastFailure: entry.lastFailure, acknowledgedAt: entry.acknowledgedAt }
  })
  // Reuse the original receipt and physical-event chain checks. Publication
  // attempts and acknowledgements must never stand in for a physical outcome.
  const physical = parseManualDrawerHistory({ schemaVersion: value.schemaVersion, branchId: value.branchId, asOf: value.asOf,
    items: [{ receipt: value.receipt, status: value.eventStatus, attemptCount: value.eventAttemptCount,
      transitions: items.map(item => ({ status: item.eventStatus, attemptCount: item.eventStatus === 'Pending' || item.eventStatus === 'Failed' ? 0 : 1, occurredAt: item.occurredAt })) }], nextCursor: null }, branchId).items[0]
  if (physical.receipt.requestId !== canonical || items.some(item => item.auditId !== `${physical.receipt.drawerEventId}:${item.eventStatus}`)) invalid()
  if (expectedReceipt && (expectedReceipt.schemaVersion !== physical.receipt.schemaVersion || expectedReceipt.branchId !== physical.receipt.branchId ||
    expectedReceipt.requestId !== physical.receipt.requestId || expectedReceipt.drawerEventId !== physical.receipt.drawerEventId ||
    expectedReceipt.storeSessionId !== physical.receipt.storeSessionId || expectedReceipt.shiftId !== physical.receipt.shiftId ||
    instant(expectedReceipt.queuedAt) !== instant(physical.receipt.queuedAt))) invalid()
  return { schemaVersion: 1, branchId, asOf: value.asOf as string, receipt: physical.receipt, eventStatus: physical.status,
    eventAttemptCount: physical.attemptCount, items: items as ManualDrawerAuditRequestDeliveryItem[] }
}
