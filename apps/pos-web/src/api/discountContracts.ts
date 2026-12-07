import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import type { NoticeCopyScope } from '../ordering/noticeReprintJournal.ts'
import type { TransferItemsTotals } from './transferItemsContracts.ts'

export interface DiscountCommand { readonly schemaVersion: 1; readonly commandRequestId: string; readonly tableSessionId: string; readonly expectedVersion: number; readonly orderLineId: string | null; readonly discountKind: 'FixedAmount' | 'Percentage' | null; readonly requestedValue: number | null }
export interface DiscountState { readonly kind: DiscountCommand['discountKind']; readonly requestedValue: number | null; readonly eligibleBase: number; readonly requestedAmount: number; readonly appliedAmount: number }
export interface DiscountReceipt { readonly schemaVersion: 1; readonly branchId: string; readonly deviceId: string; readonly requesterEmployeeId: string; readonly initiatorEmployeeId: string; readonly approverEmployeeId: string; readonly command: DiscountCommand; readonly before: DiscountState; readonly after: DiscountState; readonly beforeTotals: TransferItemsTotals; readonly afterTotals: TransferItemsTotals; readonly tableVersion: number; readonly committedAt: string }
export class DiscountRejected extends Error { readonly code: string; readonly definitive: boolean; constructor(code: string, definitive = false) { super('Discount request rejected: ' + code); this.code = code; this.definitive = definitive } }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid discount data.') }
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const money = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER
const near = (a: number, b: number) => Math.abs(a - b) < .000001
export function validateDiscountCommand(value: unknown): DiscountCommand {
  requireValue(object(value) && exact(value, ['schemaVersion', 'commandRequestId', 'tableSessionId', 'expectedVersion', 'orderLineId', 'discountKind', 'requestedValue']))
  requireValue(value.schemaVersion === 1 && isNoticeCopyCommandId(value.commandRequestId) && isTransferNoticeIdentifier(value.tableSessionId) && typeof value.expectedVersion === 'number' && Number.isSafeInteger(value.expectedVersion) && value.expectedVersion >= 1 && value.expectedVersion < Number.MAX_SAFE_INTEGER && (value.orderLineId === null || isTransferNoticeIdentifier(value.orderLineId, 1024)))
  requireValue(value.discountKind === null ? value.requestedValue === null : (value.discountKind === 'FixedAmount' || value.discountKind === 'Percentage') && money(value.requestedValue) && (value.discountKind !== 'Percentage' || value.requestedValue <= 100))
  return Object.freeze({ schemaVersion: 1, commandRequestId: value.commandRequestId, tableSessionId: value.tableSessionId, expectedVersion: value.expectedVersion, orderLineId: value.orderLineId, discountKind: value.discountKind as DiscountCommand['discountKind'], requestedValue: value.requestedValue as number | null })
}
function state(v: unknown): DiscountState {
  requireValue(object(v) && exact(v, ['kind', 'requestedValue', 'eligibleBase', 'requestedAmount', 'appliedAmount']) && money(v.eligibleBase) && money(v.requestedAmount) && money(v.appliedAmount))
  requireValue(v.kind === null ? v.requestedValue === null && v.requestedAmount === 0 && v.appliedAmount === 0 : (v.kind === 'FixedAmount' || v.kind === 'Percentage') && money(v.requestedValue) && (v.kind !== 'Percentage' || v.requestedValue <= 100))
  requireValue(near(v.appliedAmount, Math.min(v.requestedAmount, v.eligibleBase)))
  // Currency scale is not part of this receipt; permit the server's documented rounding up to one unit.
  if (v.kind !== null) requireValue(Math.abs(v.requestedAmount - (v.kind === 'Percentage' ? v.eligibleBase * (v.requestedValue as number) / 100 : v.requestedValue as number)) < 1.000001)
  return Object.freeze({ kind: v.kind as DiscountState['kind'], requestedValue: v.requestedValue as number | null, eligibleBase: v.eligibleBase, requestedAmount: v.requestedAmount, appliedAmount: v.appliedAmount })
}
function totals(v: unknown): TransferItemsTotals {
  const fields = ['itemGrossAmount', 'lineDiscountAmount', 'billDiscountAmount', 'serviceChargeAmount', 'vatInclusiveAmount', 'roundingAdjustment', 'amountDue']
  requireValue(object(v) && exact(v, fields) && fields.every(k => k === 'roundingAdjustment' ? typeof v[k] === 'number' && Number.isFinite(v[k]) && v[k] <= 0 && v[k] > -1 : money(v[k])))
  const t = v as unknown as TransferItemsTotals
  requireValue(t.lineDiscountAmount <= t.itemGrossAmount + 1e-8 && t.billDiscountAmount <= t.itemGrossAmount - t.lineDiscountAmount + 1e-8 && Number.isSafeInteger(t.amountDue) && near(t.amountDue, t.itemGrossAmount - t.lineDiscountAmount - t.billDiscountAmount + t.serviceChargeAmount + t.roundingAdjustment))
  return Object.freeze({ ...t })
}
export function parseDiscountReceipt(value: unknown, owner: NoticeCopyScope, command: DiscountCommand): DiscountReceipt {
  const bound = validateDiscountCommand(command)
  requireValue(object(value) && exact(value, ['schemaVersion', 'branchId', 'deviceId', 'requesterEmployeeId', 'initiatorEmployeeId', 'approverEmployeeId', 'command', 'before', 'after', 'beforeTotals', 'afterTotals', 'tableVersion', 'committedAt']))
  requireValue(value.schemaVersion === 1 && value.branchId === owner.branchId && value.deviceId === owner.deviceId && value.requesterEmployeeId === owner.employeeId && value.initiatorEmployeeId === owner.employeeId && isTransferNoticeIdentifier(value.approverEmployeeId) && value.tableVersion === bound.expectedVersion + 1 && isUtcTimestamp(value.committedAt) && JSON.stringify(validateDiscountCommand(value.command)) === JSON.stringify(bound))
  const before = state(value.before), after = state(value.after), beforeTotals = totals(value.beforeTotals), afterTotals = totals(value.afterTotals)
  requireValue(after.kind === bound.discountKind && after.requestedValue === bound.requestedValue)
  requireValue(bound.orderLineId === null ? near(after.appliedAmount, afterTotals.billDiscountAmount) && near(before.appliedAmount, beforeTotals.billDiscountAmount) && near(after.eligibleBase, afterTotals.itemGrossAmount - afterTotals.lineDiscountAmount) && near(before.eligibleBase, beforeTotals.itemGrossAmount - beforeTotals.lineDiscountAmount) : after.appliedAmount <= afterTotals.lineDiscountAmount && before.appliedAmount <= beforeTotals.lineDiscountAmount)
  requireValue(near(beforeTotals.itemGrossAmount, afterTotals.itemGrossAmount))
  requireValue(bound.orderLineId === null ? near(beforeTotals.lineDiscountAmount, afterTotals.lineDiscountAmount) : near(before.eligibleBase, after.eligibleBase) && near(afterTotals.lineDiscountAmount - beforeTotals.lineDiscountAmount, after.appliedAmount - before.appliedAmount))
  return Object.freeze({ schemaVersion: 1, branchId: owner.branchId, deviceId: owner.deviceId, requesterEmployeeId: owner.employeeId, initiatorEmployeeId: owner.employeeId, approverEmployeeId: value.approverEmployeeId, command: bound, before, after, beforeTotals, afterTotals, tableVersion: value.tableVersion as number, committedAt: value.committedAt })
}

export { state as parseDiscountState, totals as parseMonetaryTotals }
