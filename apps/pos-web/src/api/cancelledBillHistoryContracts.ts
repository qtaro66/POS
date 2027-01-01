import { isClosingReportDate } from './closingReportWorkspaceContracts.ts'
import { parseCancelBillReceipt, validateCancelBillCommand, type CancelBillReceipt } from './cancelBillContracts.ts'
import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import type { NoticeCopyScope } from '../ordering/noticeReprintJournal.ts'

// Only transport interruptions allow an in-place continuation retry.
// HTTP failures and unverifiable pages still require a new search.
export class CancelledHistoryReadInterrupted extends Error {}

export interface CancelledBillCriteria { readonly tableId: string | null; readonly tableSessionId: string | null; readonly commandRequestId: string | null; readonly limit: number; readonly businessDate?: string; readonly requesterEmployeeId?: string; readonly approverEmployeeId?: string; readonly reasonContains?: string }
export interface CancelledBillPage { readonly schemaVersion: 1; readonly branchId: string; readonly criteria: CancelledBillCriteria; readonly items: readonly CancelBillReceipt[]; readonly nextCursor: string | null; readonly observedAt: string }
export interface CancelledBillLine { readonly orderLineId: string; readonly sellableItemId: string; readonly displayName: string; readonly originalQuantity: number; readonly activeQuantity: 0; readonly status: 'Active' | 'Cancelled'; readonly unitPrice: number; readonly masterUnitPrice: number; readonly fulfillmentType: 'DineIn' | 'Takeaway'; readonly comment: string | null }
export interface CancelledBillDetail { readonly schemaVersion: 1; readonly branchId: string; readonly receipt: CancelBillReceipt; readonly lines: readonly CancelledBillLine[]; readonly observedAt: string }
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid cancelled bill history.') }
const optionalCriteriaFields = (v: Record<string, unknown>) => ['businessDate', 'requesterEmployeeId', 'approverEmployeeId', 'reasonContains'].filter(key => Object.hasOwn(v, key))
const exact = (value: Record<string, unknown>, fields: string[]) => Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key))
export const isCancelledBillCursor = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 2048 && /^[A-Za-z0-9_-]+$/.test(value)
export function normalizeCancelledBillCriteria(value: Partial<CancelledBillCriteria> = {}): CancelledBillCriteria {
  requireValue(object(value) && Object.keys(value).every(key => ['tableId', 'tableSessionId', 'commandRequestId', 'limit', 'businessDate', 'requesterEmployeeId', 'approverEmployeeId', 'reasonContains'].includes(key)))
  const tableId = value.tableId ?? null, tableSessionId = value.tableSessionId ?? null, commandRequestId = value.commandRequestId ?? null, limit = value.limit ?? 20
  requireValue((tableId === null || isTransferNoticeIdentifier(tableId)) && (tableSessionId === null || isTransferNoticeIdentifier(tableSessionId)) && (commandRequestId === null || isNoticeCopyCommandId(commandRequestId)) && Number.isSafeInteger(limit) && limit >= 1 && limit <= 50)
  requireValue(value.businessDate === undefined || value.businessDate === 'Today' || isClosingReportDate(value.businessDate))
  requireValue((value.requesterEmployeeId === undefined || isTransferNoticeIdentifier(value.requesterEmployeeId)) && (value.approverEmployeeId === undefined || isTransferNoticeIdentifier(value.approverEmployeeId)) && (value.reasonContains === undefined || isTransferNoticeIdentifier(value.reasonContains, 500)))
  return Object.freeze({ tableId, tableSessionId, commandRequestId, limit, ...(value.businessDate === undefined ? {} : { businessDate: value.businessDate }), ...(value.requesterEmployeeId === undefined ? {} : { requesterEmployeeId: value.requesterEmployeeId }), ...(value.approverEmployeeId === undefined ? {} : { approverEmployeeId: value.approverEmployeeId }), ...(value.reasonContains === undefined ? {} : { reasonContains: value.reasonContains }) })
}
function receipt(value: unknown, scope: NoticeCopyScope) {
  requireValue(object(value) && isTransferNoticeIdentifier(value.deviceId) && isTransferNoticeIdentifier(value.requesterEmployeeId))
  return parseCancelBillReceipt(value, { ...scope, deviceId: value.deviceId, employeeId: value.requesterEmployeeId }, validateCancelBillCommand(value.command))
}
const cancelledDateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' })
export function cancelledBillBusinessDate(value: string): string {
  requireValue(isUtcTimestamp(value))
  const parts = cancelledDateFormatter.formatToParts(new Date(value))
  const part = (name: string) => parts.find(p => p.type === name)!.value
  return part('year').padStart(4, '0') + '-' + part('month') + '-' + part('day')
}
export function parseCancelledBillPage(value: unknown, scope: NoticeCopyScope, selected: CancelledBillCriteria): CancelledBillPage {
  const criteria = normalizeCancelledBillCriteria(selected)
  requireValue(object(value) && exact(value, ['schemaVersion', 'branchId', 'criteria', 'items', 'nextCursor', 'observedAt']) && value.schemaVersion === 1 && value.branchId === scope.branchId && object(value.criteria) && exact(value.criteria, ['tableId', 'tableSessionId', 'commandRequestId', 'limit', ...optionalCriteriaFields(value.criteria)]) && JSON.stringify(normalizeCancelledBillCriteria(value.criteria)) === JSON.stringify(criteria.businessDate === 'Today' && typeof value.observedAt === 'string' ? { ...criteria, businessDate: cancelledBillBusinessDate(value.observedAt) } : criteria) && Array.isArray(value.items) && value.items.length <= criteria.limit && isUtcTimestamp(value.observedAt) && (value.nextCursor === null || isCancelledBillCursor(value.nextCursor)))
  const resolved = normalizeCancelledBillCriteria(value.criteria)
  const items = value.items.map(item => receipt(item, scope)), ids = new Set<string>()
  for (const item of items) { requireValue((resolved.requesterEmployeeId === undefined || item.requesterEmployeeId === resolved.requesterEmployeeId) && (resolved.approverEmployeeId === undefined || item.approverEmployeeId === resolved.approverEmployeeId) && (resolved.reasonContains === undefined || item.command.reason !== null && item.command.reason.includes(resolved.reasonContains)) && (resolved.businessDate === undefined || cancelledBillBusinessDate(item.committedAt) === resolved.businessDate) && !ids.has(item.command.commandRequestId) && (criteria.tableId === null || item.tableId === criteria.tableId) && (criteria.tableSessionId === null || item.command.tableSessionId === criteria.tableSessionId) && (criteria.commandRequestId === null || item.command.commandRequestId === criteria.commandRequestId)); ids.add(item.command.commandRequestId) }
  requireValue(value.nextCursor === null || items.length === criteria.limit)
  return Object.freeze({ schemaVersion: 1, branchId: scope.branchId, criteria: resolved, items: Object.freeze(items), nextCursor: value.nextCursor, observedAt: value.observedAt })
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
