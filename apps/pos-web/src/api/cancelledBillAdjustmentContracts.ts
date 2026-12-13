import { parseDiscountState, type DiscountState } from './discountContracts.ts'
import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import { validateCancelledBillTransferQuery } from './cancelledBillTransferContracts.ts'
import type { CancelledBillDetail } from './cancelledBillHistoryContracts.ts'
export type AdjustmentSource = 'Discount' | 'PriceOverride'
export interface AdjustmentQuery { source?: AdjustmentSource; limit?: number; cursor?: string }
export interface CancelledDiscountChange { orderLineId: string | null; before: DiscountState; after: DiscountState }
export interface CancelledPriceChange { orderLineId: string; masterUnitPrice: number; previousUnitPrice: number; effectiveUnitPrice: number; reason: string | null; beforeLineDiscount: DiscountState; afterLineDiscount: DiscountState; beforeBillDiscount: DiscountState; afterBillDiscount: DiscountState }
export interface CancelledAdjustmentItem { actionRequestId: string; source: AdjustmentSource; deviceId: string; requesterEmployeeId: string; approverEmployeeId: string; tableVersion: number; committedAt: string; discount: CancelledDiscountChange | null; price: CancelledPriceChange | null }
export interface CancelledAdjustmentPage { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly commandRequestId: string; readonly tableSessionId: string; readonly source: AdjustmentSource; readonly items: readonly CancelledAdjustmentItem[]; readonly nextCursor: string | null }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function requireValue(v: unknown): asserts v { if (!v) throw new Error('Invalid cancelled adjustment evidence.') }
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const money = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER
function freeze<T>(v: T): T { if (v && typeof v === 'object') { for (const item of Object.values(v)) freeze(item); Object.freeze(v) }; return v }
export function validateAdjustmentQuery(q: AdjustmentQuery) { requireValue(object(q) && Object.keys(q).every(k => ['source', 'limit', 'cursor'].includes(k)) && (q.source === undefined || q.source === 'Discount' || q.source === 'PriceOverride')); const { source: _s, ...rest } = q; void _s; validateCancelledBillTransferQuery(rest) }
export function parseCancelledBillAdjustments(v: unknown, subject: CancelledBillDetail, query: AdjustmentQuery): CancelledAdjustmentPage {
  validateAdjustmentQuery(query); const source = query.source ?? 'Discount'
  requireValue(object(v) && exact(v, ['schemaVersion', 'branchId', 'asOf', 'commandRequestId', 'tableSessionId', 'source', 'items', 'nextCursor']) && v.schemaVersion === 1 && v.branchId === subject.branchId && v.commandRequestId === subject.receipt.command.commandRequestId && v.tableSessionId === subject.receipt.command.tableSessionId && v.source === source && isUtcTimestamp(v.asOf) && Array.isArray(v.items) && v.items.length <= (query.limit ?? 10) && (v.nextCursor === null || typeof v.nextCursor === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(v.nextCursor) && v.items.length === (query.limit ?? 10)))
  const lines = new Set(subject.lines.map(line => line.orderLineId)), ids = new Set<string>()
  const items = v.items.map(raw => {
    requireValue(object(raw) && exact(raw, ['actionRequestId', 'source', 'deviceId', 'requesterEmployeeId', 'approverEmployeeId', 'tableVersion', 'committedAt', 'discount', 'price']) && isNoticeCopyCommandId(raw.actionRequestId) && !ids.has(raw.actionRequestId) && raw.source === source && [raw.deviceId, raw.requesterEmployeeId, raw.approverEmployeeId].every(id => isTransferNoticeIdentifier(id)) && typeof raw.tableVersion === 'number' && Number.isSafeInteger(raw.tableVersion) && raw.tableVersion >= 2 && raw.tableVersion <= subject.receipt.command.expectedVersion && isUtcTimestamp(raw.committedAt)); ids.add(raw.actionRequestId)
    let discount: CancelledDiscountChange | null = null, price: CancelledPriceChange | null = null
    if (source === 'Discount') {
      requireValue(raw.price === null && object(raw.discount) && exact(raw.discount, ['orderLineId', 'before', 'after']) && (raw.discount.orderLineId === null || typeof raw.discount.orderLineId === 'string' && lines.has(raw.discount.orderLineId)))
      discount = { orderLineId: raw.discount.orderLineId as string | null, before: parseDiscountState(raw.discount.before), after: parseDiscountState(raw.discount.after) }
    } else {
      requireValue(raw.discount === null && object(raw.price) && exact(raw.price, ['orderLineId', 'masterUnitPrice', 'previousUnitPrice', 'effectiveUnitPrice', 'reason', 'beforeLineDiscount', 'afterLineDiscount', 'beforeBillDiscount', 'afterBillDiscount']) && typeof raw.price.orderLineId === 'string' && lines.has(raw.price.orderLineId) && money(raw.price.masterUnitPrice) && money(raw.price.previousUnitPrice) && money(raw.price.effectiveUnitPrice) && (raw.price.reason === null || typeof raw.price.reason === 'string' && raw.price.reason.length <= 500 && raw.price.reason === raw.price.reason.trim() && !Array.from(raw.price.reason).some(c => { const n = c.charCodeAt(0); return n < 32 || n >= 127 && n <= 159 })))
      const beforeLineDiscount = parseDiscountState(raw.price.beforeLineDiscount), afterLineDiscount = parseDiscountState(raw.price.afterLineDiscount), beforeBillDiscount = parseDiscountState(raw.price.beforeBillDiscount), afterBillDiscount = parseDiscountState(raw.price.afterBillDiscount)
      for (const [before, after] of [[beforeLineDiscount, afterLineDiscount], [beforeBillDiscount, afterBillDiscount]]) requireValue(before.kind === after.kind && before.requestedValue === after.requestedValue)
      price = { orderLineId: raw.price.orderLineId, masterUnitPrice: raw.price.masterUnitPrice, previousUnitPrice: raw.price.previousUnitPrice, effectiveUnitPrice: raw.price.effectiveUnitPrice, reason: raw.price.reason as string | null, beforeLineDiscount, afterLineDiscount, beforeBillDiscount, afterBillDiscount }
    }
    return { actionRequestId: raw.actionRequestId, source, deviceId: raw.deviceId, requesterEmployeeId: raw.requesterEmployeeId, approverEmployeeId: raw.approverEmployeeId, tableVersion: raw.tableVersion, committedAt: raw.committedAt, discount, price } as CancelledAdjustmentItem
  })
  return freeze({ schemaVersion: 1, branchId: subject.branchId, asOf: v.asOf, commandRequestId: subject.receipt.command.commandRequestId, tableSessionId: subject.receipt.command.tableSessionId, source, items, nextCursor: v.nextCursor as string | null })
}
