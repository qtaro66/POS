// Preserve paging-only scope; original-order filters cannot be dropped on these reads.
import { isProductionSnapshotId } from './cashHistoryProductionContracts.ts'
import { isCashHistoryId } from './cashHistoryContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import { validateCancelledBillPagingQuery as validateCancelledBillOrderQuery, type CancelledBillPagingQuery as CancelledBillOrderQuery } from './cancelledBillOrderContracts.ts'
import type { CancelledBillDetail } from './cancelledBillHistoryContracts.ts'
export type CancelledBillTransferQuery = CancelledBillOrderQuery
export interface CancelledTransferOption { optionId: string; displayName: string; quantityPerItem: number }
export interface CancelledTransferLine { sourceOrderLineId: string; destinationOrderLineId: string; displayName: string; availableQuantity: number; movedQuantity: number; remainingQuantity: number; notifyQuantity: number; fulfillmentType: 'DineIn' | 'Takeaway'; comment: string | null; options: CancelledTransferOption[] }
export interface CancelledTransferItem { transferRequestId: string; direction: 'Incoming' | 'Outgoing'; employeeId: string; deviceId: string; sourceSessionId: string; destinationSessionId: string; sourceTableId: string; destinationTableId: string; sourceVersion: number; destinationVersion: number; committedAt: string; reason: string; lines: CancelledTransferLine[] }
export interface CancelledTransferPage { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly commandRequestId: string; readonly tableSessionId: string; readonly items: readonly CancelledTransferItem[]; readonly nextCursor: string | null }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function requireValue(v: unknown): asserts v { if (!v) throw new Error('Invalid cancelled bill transfer evidence.') }
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 2147483647
const version = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !Array.from(v).some(c => c.charCodeAt(0) < 32 && !['\r', '\n', '\t'].includes(c))
function freeze<T>(v: T): T { if (v && typeof v === 'object') { for (const item of Object.values(v)) freeze(item); Object.freeze(v) }; return v }
export function validateCancelledBillTransferQuery(q: CancelledBillTransferQuery) { validateCancelledBillOrderQuery(q); requireValue(q.limit === undefined || q.limit <= 20) }
export function parseCancelledBillTransfers(v: unknown, subject: CancelledBillDetail, query: CancelledBillTransferQuery): CancelledTransferPage {
  validateCancelledBillTransferQuery(query)
  requireValue(object(v) && exact(v, ['schemaVersion', 'branchId', 'asOf', 'commandRequestId', 'tableSessionId', 'items', 'nextCursor']) && v.schemaVersion === 1 && v.branchId === subject.branchId && v.commandRequestId === subject.receipt.command.commandRequestId && v.tableSessionId === subject.receipt.command.tableSessionId && isUtcTimestamp(v.asOf) && Array.isArray(v.items) && v.items.length <= (query.limit ?? 10) && (v.nextCursor === null || typeof v.nextCursor === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(v.nextCursor) && v.items.length === (query.limit ?? 10)))
  const captured = new Map(subject.lines.map(line => [line.orderLineId, line])), ids = new Set<string>()
  const items = v.items.map(raw => {
    requireValue(object(raw) && exact(raw, ['transferRequestId', 'direction', 'employeeId', 'deviceId', 'sourceSessionId', 'destinationSessionId', 'sourceTableId', 'destinationTableId', 'sourceVersion', 'destinationVersion', 'committedAt', 'reason', 'lines']) && isNoticeCopyCommandId(raw.transferRequestId) && !ids.has(raw.transferRequestId) && [raw.employeeId, raw.deviceId, raw.sourceSessionId, raw.destinationSessionId, raw.sourceTableId, raw.destinationTableId].every(isCashHistoryId) && raw.sourceSessionId !== raw.destinationSessionId && version(raw.sourceVersion) && version(raw.destinationVersion) && isUtcTimestamp(raw.committedAt) && text(raw.reason, 2000) && Array.isArray(raw.lines) && raw.lines.length > 0)
    const outgoing = raw.sourceSessionId === subject.receipt.command.tableSessionId; requireValue(raw.direction === (outgoing ? 'Outgoing' : 'Incoming') && (outgoing || raw.destinationSessionId === subject.receipt.command.tableSessionId) && (outgoing ? raw.sourceVersion : raw.destinationVersion) <= subject.receipt.command.expectedVersion); ids.add(raw.transferRequestId)
    const sources = new Set<string>(), destinations = new Set<string>()
    const lines = raw.lines.map(line => {
      requireValue(object(line) && exact(line, ['sourceOrderLineId', 'destinationOrderLineId', 'displayName', 'availableQuantity', 'movedQuantity', 'remainingQuantity', 'notifyQuantity', 'fulfillmentType', 'comment', 'options']) && isProductionSnapshotId(line.sourceOrderLineId) && isProductionSnapshotId(line.destinationOrderLineId) && !sources.has(line.sourceOrderLineId) && !destinations.has(line.destinationOrderLineId) && text(line.displayName, 512) && count(line.availableQuantity) && count(line.movedQuantity) && line.movedQuantity > 0 && count(line.remainingQuantity) && line.remainingQuantity === line.availableQuantity - line.movedQuantity && count(line.notifyQuantity) && line.notifyQuantity <= line.movedQuantity && ['DineIn', 'Takeaway'].includes(String(line.fulfillmentType)) && (line.comment === null || typeof line.comment === 'string' && line.comment.length <= 4096) && Array.isArray(line.options))
      const anchor = captured.get(outgoing ? line.sourceOrderLineId : line.destinationOrderLineId); requireValue(anchor && (outgoing ? line.availableQuantity <= anchor.originalQuantity : line.movedQuantity === anchor.originalQuantity)); sources.add(line.sourceOrderLineId); destinations.add(line.destinationOrderLineId)
      for (const option of line.options) requireValue(object(option) && exact(option, ['optionId', 'displayName', 'quantityPerItem']) && isCashHistoryId(option.optionId) && text(option.displayName, 512) && count(option.quantityPerItem) && option.quantityPerItem > 0)
      return structuredClone(line) as unknown as CancelledTransferLine
    })
    return { ...structuredClone(raw), lines } as unknown as CancelledTransferItem
  })
  return freeze({ schemaVersion: 1, branchId: subject.branchId, asOf: v.asOf, commandRequestId: subject.receipt.command.commandRequestId, tableSessionId: subject.receipt.command.tableSessionId, items, nextCursor: v.nextCursor as string | null })
}
