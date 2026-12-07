import { parseCancelBillReceipt, validateCancelBillCommand, type CancelBillReceipt } from './cancelBillContracts.ts'
import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import type { NoticeCopyScope } from '../ordering/noticeReprintJournal.ts'

export interface CancelledBillCriteria { readonly tableId: string | null; readonly tableSessionId: string | null; readonly commandRequestId: string | null; readonly limit: number }
export interface CancelledBillPage { readonly schemaVersion: 1; readonly branchId: string; readonly criteria: CancelledBillCriteria; readonly items: readonly CancelBillReceipt[]; readonly nextCursor: string | null; readonly observedAt: string }
export interface CancelledBillLine { readonly orderLineId: string; readonly sellableItemId: string; readonly displayName: string; readonly originalQuantity: number; readonly activeQuantity: 0; readonly status: 'Active' | 'Cancelled'; readonly unitPrice: number; readonly masterUnitPrice: number; readonly fulfillmentType: 'DineIn' | 'Takeaway'; readonly comment: string | null }
export interface CancelledBillDetail { readonly schemaVersion: 1; readonly branchId: string; readonly receipt: CancelBillReceipt; readonly lines: readonly CancelledBillLine[]; readonly observedAt: string }
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid cancelled bill history.') }
const exact = (value: Record<string, unknown>, fields: string[]) => Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key))
export const isCancelledBillCursor = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 2048 && /^[A-Za-z0-9_-]+$/.test(value)
export function normalizeCancelledBillCriteria(value: Partial<CancelledBillCriteria> = {}): CancelledBillCriteria {
  requireValue(object(value) && Object.keys(value).every(key => ['tableId', 'tableSessionId', 'commandRequestId', 'limit'].includes(key)))
  const tableId = value.tableId ?? null, tableSessionId = value.tableSessionId ?? null, commandRequestId = value.commandRequestId ?? null, limit = value.limit ?? 20
  requireValue((tableId === null || isTransferNoticeIdentifier(tableId)) && (tableSessionId === null || isTransferNoticeIdentifier(tableSessionId)) && (commandRequestId === null || isNoticeCopyCommandId(commandRequestId)) && Number.isSafeInteger(limit) && limit >= 1 && limit <= 50)
  return Object.freeze({ tableId, tableSessionId, commandRequestId, limit })
}
function receipt(value: unknown, scope: NoticeCopyScope) {
  requireValue(object(value) && isTransferNoticeIdentifier(value.deviceId) && isTransferNoticeIdentifier(value.requesterEmployeeId))
  return parseCancelBillReceipt(value, { ...scope, deviceId: value.deviceId, employeeId: value.requesterEmployeeId }, validateCancelBillCommand(value.command))
}
export function parseCancelledBillPage(value: unknown, scope: NoticeCopyScope, selected: CancelledBillCriteria): CancelledBillPage {
  const criteria = normalizeCancelledBillCriteria(selected)
  requireValue(object(value) && exact(value, ['schemaVersion', 'branchId', 'criteria', 'items', 'nextCursor', 'observedAt']) && value.schemaVersion === 1 && value.branchId === scope.branchId && object(value.criteria) && exact(value.criteria, ['tableId', 'tableSessionId', 'commandRequestId', 'limit']) && JSON.stringify(normalizeCancelledBillCriteria(value.criteria)) === JSON.stringify(criteria) && Array.isArray(value.items) && value.items.length <= criteria.limit && isUtcTimestamp(value.observedAt) && (value.nextCursor === null || isCancelledBillCursor(value.nextCursor)))
  const items = value.items.map(item => receipt(item, scope)), ids = new Set<string>()
  for (const item of items) { requireValue(!ids.has(item.command.commandRequestId) && (criteria.tableId === null || item.tableId === criteria.tableId) && (criteria.tableSessionId === null || item.command.tableSessionId === criteria.tableSessionId) && (criteria.commandRequestId === null || item.command.commandRequestId === criteria.commandRequestId)); ids.add(item.command.commandRequestId) }
  requireValue(value.nextCursor === null || items.length === criteria.limit)
  return Object.freeze({ schemaVersion: 1, branchId: scope.branchId, criteria, items: Object.freeze(items), nextCursor: value.nextCursor, observedAt: value.observedAt })
}
export function parseCancelledBillDetail(value: unknown, scope: NoticeCopyScope, id: string): CancelledBillDetail {
  requireValue(isNoticeCopyCommandId(id) && object(value) && exact(value, ['schemaVersion', 'branchId', 'receipt', 'lines', 'observedAt']) && value.schemaVersion === 1 && value.branchId === scope.branchId && isUtcTimestamp(value.observedAt) && Array.isArray(value.lines))
  const saved = receipt(value.receipt, scope); requireValue(saved.command.commandRequestId === id && value.lines.length === saved.historicalLineCount)
  const ids = new Set<string>(), money = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER
  const lines = value.lines.map(line => {
    requireValue(object(line) && exact(line, ['orderLineId', 'sellableItemId', 'displayName', 'originalQuantity', 'activeQuantity', 'status', 'unitPrice', 'masterUnitPrice', 'fulfillmentType', 'comment']) && isTransferNoticeIdentifier(line.orderLineId, 1024) && !ids.has(line.orderLineId) && isTransferNoticeIdentifier(line.sellableItemId) && typeof line.displayName === 'string' && line.displayName.trim().length > 0 && line.displayName.length <= 4096 && typeof line.originalQuantity === 'number' && Number.isSafeInteger(line.originalQuantity) && line.originalQuantity >= 1 && line.activeQuantity === 0 && (line.status === 'Active' || line.status === 'Cancelled') && money(line.unitPrice) && money(line.masterUnitPrice) && (line.fulfillmentType === 'DineIn' || line.fulfillmentType === 'Takeaway') && (line.comment === null || typeof line.comment === 'string' && line.comment.length <= 4096))
    ids.add(line.orderLineId)
    return Object.freeze({ orderLineId: line.orderLineId, sellableItemId: line.sellableItemId, displayName: line.displayName, originalQuantity: line.originalQuantity, activeQuantity: 0 as const, status: line.status, unitPrice: line.unitPrice, masterUnitPrice: line.masterUnitPrice, fulfillmentType: line.fulfillmentType, comment: line.comment })
  })
  return Object.freeze({ schemaVersion: 1, branchId: scope.branchId, receipt: saved, lines: Object.freeze(lines), observedAt: value.observedAt })
}
