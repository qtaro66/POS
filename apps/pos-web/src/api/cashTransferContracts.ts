// Preserve paging-only scope; original-order filters cannot be dropped on these reads.
import { isProductionSnapshotId } from './cashHistoryProductionContracts.ts'
import { isCashHistoryId } from './cashHistoryContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import { validateCancelledBillPagingQuery as validateCancelledBillOrderQuery, type CancelledBillPagingQuery as CancelledBillOrderQuery } from './cancelledBillOrderContracts.ts'
import type { CashHistoryDetail } from './cashHistoryContracts.ts'
export type CashTransferQuery = CancelledBillOrderQuery
export interface CashTransferOption { optionId: string; displayName: string; quantityPerItem: number }
export interface CashTransferLine { sourceOrderLineId: string; destinationOrderLineId: string; displayName: string; availableQuantity: number; movedQuantity: number; remainingQuantity: number; notifyQuantity: number; fulfillmentType: 'DineIn' | 'Takeaway'; comment: string | null; options: CashTransferOption[] }
export interface CashTransferItem { transferRequestId: string; direction: 'Incoming' | 'Outgoing'; employeeId: string; deviceId: string; sourceSessionId: string; destinationSessionId: string; sourceTableId: string; destinationTableId: string; sourceVersion: number; destinationVersion: number; committedAt: string; reason: string; lines: CashTransferLine[] }
export interface CashTransferPage { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly requestId: string; readonly tableSessionId: string; readonly paymentRequestId: string; readonly paymentPendingVersion: number; readonly items: readonly CashTransferItem[]; readonly nextCursor: string | null }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function requireValue(v: unknown): asserts v { if (!v) throw new Error('Invalid cash transfer evidence.') }
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 2147483647
const version = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !Array.from(v).some(c => c.charCodeAt(0) < 32 && !['\r', '\n', '\t'].includes(c))
function freeze<T>(v: T): T { if (v && typeof v === 'object') { for (const item of Object.values(v)) freeze(item); Object.freeze(v) }; return v }
export function validateCashTransferQuery(q: CashTransferQuery) { validateCancelledBillOrderQuery(q); requireValue(q.limit === undefined || q.limit <= 20) }
export function parseCashTransfers(v: unknown, subject: CashHistoryDetail, query: CashTransferQuery): CashTransferPage {
  validateCashTransferQuery(query)
  requireValue(subject.bill && object(v) && exact(v, ['schemaVersion', 'branchId', 'asOf', 'requestId', 'tableSessionId', 'paymentRequestId', 'paymentPendingVersion', 'items', 'nextCursor']) && v.schemaVersion === 1 && v.branchId === subject.branchId && v.requestId === subject.transaction.requestId && v.tableSessionId === subject.transaction.tableSessionId && v.paymentRequestId === subject.bill.paymentRequestId && version(v.paymentPendingVersion) && v.paymentPendingVersion >= 2 && isUtcTimestamp(v.asOf) && Array.isArray(v.items) && v.items.length <= (query.limit ?? 10) && (v.nextCursor === null || typeof v.nextCursor === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(v.nextCursor) && v.items.length === (query.limit ?? 10)))
  const ids = new Set<string>(), ceiling = v.paymentPendingVersion
  const items = v.items.map(raw => {
    requireValue(object(raw) && exact(raw, ['transferRequestId', 'direction', 'employeeId', 'deviceId', 'sourceSessionId', 'destinationSessionId', 'sourceTableId', 'destinationTableId', 'sourceVersion', 'destinationVersion', 'committedAt', 'reason', 'lines']) && isNoticeCopyCommandId(raw.transferRequestId) && !ids.has(raw.transferRequestId) && [raw.employeeId, raw.deviceId, raw.sourceSessionId, raw.destinationSessionId, raw.sourceTableId, raw.destinationTableId].every(id => isCashHistoryId(id)) && raw.sourceSessionId !== raw.destinationSessionId && version(raw.sourceVersion) && version(raw.destinationVersion) && isUtcTimestamp(raw.committedAt) && text(raw.reason, 2000) && Array.isArray(raw.lines) && raw.lines.length > 0)
    const outgoing = raw.sourceSessionId === subject.transaction.tableSessionId; requireValue(raw.direction === (outgoing ? 'Outgoing' : 'Incoming') && (outgoing || raw.destinationSessionId === subject.transaction.tableSessionId) && (outgoing ? raw.sourceVersion : raw.destinationVersion) < ceiling); ids.add(raw.transferRequestId)
    const sources = new Set<string>(), destinations = new Set<string>()
    const lines = raw.lines.map(line => {
      requireValue(object(line) && exact(line, ['sourceOrderLineId', 'destinationOrderLineId', 'displayName', 'availableQuantity', 'movedQuantity', 'remainingQuantity', 'notifyQuantity', 'fulfillmentType', 'comment', 'options']) && isProductionSnapshotId(line.sourceOrderLineId) && isProductionSnapshotId(line.destinationOrderLineId) && !sources.has(line.sourceOrderLineId) && !destinations.has(line.destinationOrderLineId) && text(line.displayName, 512) && count(line.availableQuantity) && count(line.movedQuantity) && line.movedQuantity > 0 && count(line.remainingQuantity) && line.remainingQuantity === line.availableQuantity - line.movedQuantity && count(line.notifyQuantity) && line.notifyQuantity <= line.movedQuantity && ['DineIn', 'Takeaway'].includes(String(line.fulfillmentType)) && (line.comment === null || typeof line.comment === 'string' && line.comment.length <= 4096) && Array.isArray(line.options))
      sources.add(line.sourceOrderLineId); destinations.add(line.destinationOrderLineId)
      for (const option of line.options) requireValue(object(option) && exact(option, ['optionId', 'displayName', 'quantityPerItem']) && isCashHistoryId(option.optionId) && text(option.displayName, 512) && count(option.quantityPerItem) && option.quantityPerItem > 0)
      return structuredClone(line) as unknown as CashTransferLine
    })
    return { ...structuredClone(raw), lines } as unknown as CashTransferItem
  })
  return freeze({ schemaVersion: 1, branchId: subject.branchId, asOf: v.asOf, requestId: subject.transaction.requestId, tableSessionId: subject.transaction.tableSessionId, paymentRequestId: subject.bill.paymentRequestId, paymentPendingVersion: v.paymentPendingVersion, items, nextCursor: v.nextCursor as string | null })
}
