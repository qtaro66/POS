import { parseCashHistoryDetail, isCashHistoryId, type CashHistoryDetail } from './cashHistoryContracts.ts'
import type { CancelledBillDetail } from './cancelledBillHistoryContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import { validateCancelledBillOrderQuery, type CancelledBillOrderQuery } from './cancelledBillOrderContracts.ts'

export type TableChangeSubject = { readonly kind: 'CashSale'; readonly detail: CashHistoryDetail } | { readonly kind: 'CancelledBill'; readonly detail: CancelledBillDetail }
export type TableChangeQuery = CancelledBillOrderQuery
export interface TableChangeLine { readonly orderLineId: string; readonly displayName: string; readonly quantity: number; readonly notifyQuantity: number; readonly productionStationId: string | null; readonly productionStationName: string | null; readonly comment: string | null; readonly options: readonly { readonly displayName: string; readonly quantityPerItem: number }[] }
export interface TableChangeItem { readonly requestId: string; readonly transferEventId: string; readonly sourceTableId: string; readonly destinationTableId: string; readonly tableVersion: number; readonly employeeId: string; readonly deviceId: string; readonly committedAt: string; readonly reason: string; readonly lines: readonly TableChangeLine[] }
export interface TableChangePage { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly subjectKind: TableChangeSubject['kind']; readonly subjectRequestId: string; readonly tableSessionId: string; readonly boundaryVersion: number; readonly paymentRequestId: string | null; readonly items: readonly TableChangeItem[]; readonly nextCursor: string | null }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function valid(v: unknown): asserts v { if (!v) throw new Error('Invalid recorded table change history.') }
const exact = (v: Record<string, unknown>, fields: string[]) => Object.keys(v).length === fields.length && fields.every(k => Object.hasOwn(v, k))
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const text = (v: unknown, max: number, multiline = false): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !Array.from(v).some(c => c.charCodeAt(0) < 32 && !(multiline && c === '\n') || c.charCodeAt(0) >= 127 && c.charCodeAt(0) <= 159)
const id = (v: unknown, max = 256): v is string => text(v, max) && v === v.trim()
function freeze<T>(v: T): T { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v) }; return v }
export function validateTableChangeQuery(q: TableChangeQuery) { validateCancelledBillOrderQuery(q); valid(q.limit === undefined || q.limit <= 20) }
export function tableChangeReference(subject: TableChangeSubject) {
  valid(object(subject) && (subject.kind === 'CashSale' || subject.kind === 'CancelledBill'))
  if (subject.kind === 'CashSale') {
    const s = parseCashHistoryDetail(subject.detail, subject.detail.branchId, subject.detail.transaction.requestId); valid(s.bill)
    return { branchId: s.branchId, requestId: s.transaction.requestId, session: s.transaction.tableSessionId, payment: s.bill.paymentRequestId, version: null }
  }
  const s = subject.detail, r = s.receipt
  valid(s.schemaVersion === 1 && isCashHistoryId(s.branchId) && r.schemaVersion === 1 && r.branchId === s.branchId && r.status === 'Cancelled' && r.command.schemaVersion === 1 && isNoticeCopyCommandId(r.command.commandRequestId) && isCashHistoryId(r.command.tableSessionId) && integer(r.tableVersion) && r.tableVersion >= 2 && r.tableVersion === r.command.expectedVersion + 1)
  return { branchId: s.branchId, requestId: r.command.commandRequestId, session: r.command.tableSessionId, payment: null, version: r.tableVersion }
}
export function parseTableChangeHistory(v: unknown, subject: TableChangeSubject, q: TableChangeQuery = {}): TableChangePage {
  validateTableChangeQuery(q); const root = tableChangeReference(subject)
  valid(object(v) && exact(v, ['schemaVersion', 'branchId', 'asOf', 'subjectKind', 'subjectRequestId', 'tableSessionId', 'boundaryVersion', 'paymentRequestId', 'items', 'nextCursor']) && v.schemaVersion === 1 && v.branchId === root.branchId && v.subjectKind === subject.kind && v.subjectRequestId === root.requestId && v.tableSessionId === root.session && v.paymentRequestId === root.payment && integer(v.boundaryVersion) && v.boundaryVersion >= 2 && (root.version === null || v.boundaryVersion === root.version) && isUtcTimestamp(v.asOf) && Array.isArray(v.items) && v.items.length <= (q.limit ?? 10) && (v.nextCursor === null || typeof v.nextCursor === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(v.nextCursor) && v.nextCursor !== q.cursor && v.items.length === (q.limit ?? 10)))
  valid(q.cursor === undefined || v.items.length > 0)
  const requests = new Set<string>(), events = new Set<string>(); let previous = v.boundaryVersion, newerSource: string | null = null
  const items = v.items.map(raw => {
    valid(object(raw) && exact(raw, ['requestId', 'transferEventId', 'sourceTableId', 'destinationTableId', 'tableVersion', 'employeeId', 'deviceId', 'committedAt', 'reason', 'lines']) && [raw.requestId, raw.sourceTableId, raw.destinationTableId, raw.employeeId, raw.deviceId].every(v => id(v)) && raw.sourceTableId !== raw.destinationTableId && typeof raw.transferEventId === 'string' && /^TRF-\d{6,}$/.test(raw.transferEventId) && integer(raw.tableVersion) && raw.tableVersion >= 2 && raw.tableVersion < previous && isUtcTimestamp(raw.committedAt) && id(raw.reason, 500) && Array.isArray(raw.lines) && raw.lines.length <= 1000)
    valid(!requests.has(raw.requestId as string) && !events.has(raw.transferEventId) && (newerSource === null || raw.destinationTableId === newerSource)); requests.add(raw.requestId as string); events.add(raw.transferEventId); previous = raw.tableVersion; newerSource = raw.sourceTableId as string
    const ids = new Set<string>(), stations = new Map<string, string>()
    const lines = raw.lines.map(l => {
      valid(object(l) && exact(l, ['orderLineId', 'displayName', 'quantity', 'notifyQuantity', 'productionStationId', 'productionStationName', 'comment', 'options']) && id(l.orderLineId, 1024) && !ids.has(l.orderLineId) && text(l.displayName, 256) && integer(l.quantity) && l.quantity > 0 && l.quantity <= 2147483647 && integer(l.notifyQuantity) && l.notifyQuantity <= l.quantity && (l.productionStationId === null ? l.productionStationName === null && l.notifyQuantity === 0 : id(l.productionStationId, 1024) && text(l.productionStationName, 256)) && (l.comment === null || text(l.comment, 1000, true)) && Array.isArray(l.options) && l.options.length <= 100)
      ids.add(l.orderLineId)
      if (l.notifyQuantity > 0) { const station = l.productionStationId as string, name = l.productionStationName as string; valid(!stations.has(station) || stations.get(station) === name); stations.set(station, name) }
      const options = l.options.map(o => { valid(object(o) && exact(o, ['displayName', 'quantityPerItem']) && text(o.displayName, 256) && integer(o.quantityPerItem) && o.quantityPerItem > 0 && o.quantityPerItem <= 2147483647); return { displayName: o.displayName, quantityPerItem: o.quantityPerItem } })
      return { orderLineId: l.orderLineId, displayName: l.displayName, quantity: l.quantity, notifyQuantity: l.notifyQuantity, productionStationId: l.productionStationId as string | null, productionStationName: l.productionStationName as string | null, comment: l.comment, options }
    })
    return { requestId: raw.requestId as string, transferEventId: raw.transferEventId, sourceTableId: raw.sourceTableId as string, destinationTableId: raw.destinationTableId as string, tableVersion: raw.tableVersion, employeeId: raw.employeeId as string, deviceId: raw.deviceId as string, committedAt: raw.committedAt, reason: raw.reason as string, lines }
  })
  return freeze({ schemaVersion: 1, branchId: root.branchId, asOf: v.asOf, subjectKind: subject.kind, subjectRequestId: root.requestId, tableSessionId: root.session, boundaryVersion: v.boundaryVersion, paymentRequestId: root.payment, items, nextCursor: v.nextCursor as string | null })
}
