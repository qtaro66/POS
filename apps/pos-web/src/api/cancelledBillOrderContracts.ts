import { validateCashHistoryProductionQuery, type CashHistoryProductionQuery, parseCashHistoryProductionPage, parseCashHistoryProductionDetail, isProductionSnapshotId, type CashHistoryProductionItem, type CashHistoryProductionLine } from './cashHistoryProductionContracts.ts'
import type { CancelledBillDetail } from './cancelledBillHistoryContracts.ts'
export interface CancelledBillPagingQuery { limit?: number; cursor?: string }
export interface CancelledBillOrderQuery extends CashHistoryProductionQuery {}
export function validateCancelledBillPagingQuery(q: CancelledBillPagingQuery) { requireValue(object(q) && Object.keys(q).every(key => ['limit', 'cursor'].includes(key))); validateCashHistoryProductionQuery(q) }
export interface CancelledBillOrderCriteria { readonly orderBatchId: string | null; readonly orderLineId: string | null; readonly productionStationId: string | null; readonly limit: number }
export function cancelledBillOrderCriteria(q: CancelledBillOrderQuery): CancelledBillOrderCriteria { validateCancelledBillOrderQuery(q); return Object.freeze({ orderBatchId: q.orderBatchId ?? null, orderLineId: q.orderLineId ?? null, productionStationId: q.productionStationId ?? null, limit: q.limit ?? 20 }) }
interface Subject { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly commandRequestId: string; readonly tableSessionId: string }
export interface CancelledBillOrderPage extends Subject { readonly items: readonly CashHistoryProductionItem[]; readonly nextCursor: string | null; readonly criteria?: CancelledBillOrderCriteria }
export interface CancelledBillOrderDetail extends Subject { readonly snapshot: CashHistoryProductionItem; readonly lines: readonly CashHistoryProductionLine[] }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function requireValue(v: unknown): asserts v { if (!v) throw new Error('Invalid cancelled bill order evidence.') }
const exact = (v: Record<string, unknown>, fields: string[]) => Object.keys(v).length === fields.length && fields.every(key => Object.hasOwn(v, key))
function freeze<T>(v: T): T { if (v && typeof v === 'object') { for (const item of Object.values(v)) freeze(item); Object.freeze(v) }; return v }
export function validateCancelledBillOrderQuery(q: CancelledBillOrderQuery) {
  validateCashHistoryProductionQuery(q)
}
function envelope(v: unknown, subject: CancelledBillDetail, fields: string[]) {
  requireValue(object(v) && exact(v, ['schemaVersion', 'branchId', 'asOf', 'commandRequestId', 'tableSessionId', ...fields]) && v.commandRequestId === subject.receipt.command.commandRequestId)
  const { commandRequestId, ...raw } = v
  return { ...raw, cashRequestId: commandRequestId }
}
function snapshot(v: unknown, subject: CancelledBillDetail) {
  requireValue(object(v) && exact(v, ['snapshotId', 'orderBatchId', 'submittedRequestId', 'tableSessionId', 'tableId', 'productionStationId', 'submittedAt', 'lineCount', 'orderLineIds']) && Array.isArray(v.orderLineIds))
  const captured = new Set(subject.lines.map(line => line.orderLineId)); requireValue(v.orderLineIds.every(id => typeof id === 'string' && captured.has(id)))
}
export function parseCancelledBillOrderPage(v: unknown, subject: CancelledBillDetail, query: CancelledBillOrderQuery): CancelledBillOrderPage {
  validateCancelledBillOrderQuery(query); const criteria = cancelledBillOrderCriteria(query)
  const filtered = criteria.orderBatchId !== null || criteria.orderLineId !== null || criteria.productionStationId !== null
  requireValue(object(v)); const hasCriteria = Object.hasOwn(v, 'criteria')
  if (hasCriteria) requireValue(object(v.criteria) && exact(v.criteria, ['orderBatchId', 'orderLineId', 'productionStationId', 'limit']) && Object.entries(criteria).every(([key, value]) => (v.criteria as Record<string, unknown>)[key] === value))
  else requireValue(!filtered)
  const raw = envelope(v, subject, ['items', 'nextCursor', ...(hasCriteria ? ['criteria'] : [])])
  requireValue(object(v) && Array.isArray(v.items)); for (const item of v.items) snapshot(item, subject)
  const { cashRequestId, ...page } = parseCashHistoryProductionPage(raw, subject.branchId, subject.receipt.command.commandRequestId, query, subject.receipt.command.tableSessionId)
  requireValue(page.nextCursor === null || page.items.length === (query.limit ?? 20))
  return freeze({ ...page, commandRequestId: cashRequestId, ...(hasCriteria ? { criteria } : {}) })
}
export function parseCancelledBillOrderDetail(v: unknown, subject: CancelledBillDetail, id: string): CancelledBillOrderDetail {
  requireValue(isProductionSnapshotId(id)); const raw = envelope(v, subject, ['snapshot', 'lines'])
  requireValue(object(v) && Array.isArray(v.lines)); snapshot(v.snapshot, subject)
  for (const line of v.lines) {
    requireValue(object(line) && exact(line, ['orderLineId', 'lineSequence', 'displayName', 'quantity', 'fulfillmentType', 'comment', 'options']) && Array.isArray(line.options))
    for (const option of line.options) requireValue(object(option) && exact(option, ['optionGroupId', 'displayName', 'quantityPerItem']))
  }
  const { cashRequestId, ...detail } = parseCashHistoryProductionDetail(raw, subject.branchId, subject.receipt.command.commandRequestId, id, subject.receipt.command.tableSessionId)
  const captured = new Map(subject.lines.map(line => [line.orderLineId, line])); requireValue(detail.lines.every(line => line.quantity === captured.get(line.orderLineId)?.originalQuantity))
  return freeze({ ...detail, commandRequestId: cashRequestId })
}
