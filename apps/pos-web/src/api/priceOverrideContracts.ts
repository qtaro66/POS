import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import { parseDiscountState, parseMonetaryTotals, type DiscountState } from './discountContracts.ts'
import type { TransferItemsTotals } from './transferItemsContracts.ts'
import type { NoticeCopyScope } from '../ordering/noticeReprintJournal.ts'

export interface PriceOverrideCommand { readonly schemaVersion: 1; readonly commandRequestId: string; readonly tableSessionId: string; readonly expectedVersion: number; readonly orderLineId: string; readonly newUnitPrice: number; readonly reason: string | null }
export interface PriceOverrideReceipt { readonly schemaVersion: 1; readonly branchId: string; readonly deviceId: string; readonly requesterEmployeeId: string; readonly initiatorEmployeeId: string; readonly approverEmployeeId: string; readonly command: PriceOverrideCommand; readonly masterUnitPrice: number; readonly previousUnitPrice: number; readonly effectiveUnitPrice: number; readonly beforeLineDiscount: DiscountState; readonly afterLineDiscount: DiscountState; readonly beforeBillDiscount: DiscountState; readonly afterBillDiscount: DiscountState; readonly beforeTotals: TransferItemsTotals; readonly afterTotals: TransferItemsTotals; readonly tableVersion: number; readonly committedAt: string }
export class PriceOverrideRejected extends Error { readonly code: string; readonly definitive: boolean; constructor(code: string, definitive = false) { super('Price request rejected: ' + code); this.code = code; this.definitive = definitive } }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function requireValue(v: unknown): asserts v { if (!v) throw new Error('Invalid price override data.') }
const exact = (v: Record<string, unknown>, names: string[]) => Object.keys(v).length === names.length && names.every(name => Object.hasOwn(v, name))
const money = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER
const near = (a: number, b: number) => Math.abs(a - b) < .000001
export function validatePriceOverrideCommand(value: unknown): PriceOverrideCommand {
  requireValue(object(value) && exact(value, ['schemaVersion', 'commandRequestId', 'tableSessionId', 'expectedVersion', 'orderLineId', 'newUnitPrice', 'reason']))
  requireValue(value.schemaVersion === 1 && isNoticeCopyCommandId(value.commandRequestId) && isTransferNoticeIdentifier(value.tableSessionId) && isTransferNoticeIdentifier(value.orderLineId, 1024) && typeof value.expectedVersion === 'number' && Number.isSafeInteger(value.expectedVersion) && value.expectedVersion >= 1 && value.expectedVersion < Number.MAX_SAFE_INTEGER && money(value.newUnitPrice))
  requireValue(value.reason === null || typeof value.reason === 'string' && value.reason === value.reason.trim() && value.reason.length <= 500 && ![...value.reason].some(c => { const code = c.charCodeAt(0); return code < 32 || code >= 127 && code <= 159 }))
  return Object.freeze({ schemaVersion: 1, commandRequestId: value.commandRequestId, tableSessionId: value.tableSessionId, expectedVersion: value.expectedVersion, orderLineId: value.orderLineId, newUnitPrice: value.newUnitPrice, reason: value.reason as string | null })
}
export function parsePriceOverrideReceipt(value: unknown, owner: NoticeCopyScope, command: PriceOverrideCommand): PriceOverrideReceipt {
  const bound = validatePriceOverrideCommand(command)
  requireValue(object(value) && exact(value, ['schemaVersion', 'branchId', 'deviceId', 'requesterEmployeeId', 'initiatorEmployeeId', 'approverEmployeeId', 'command', 'masterUnitPrice', 'previousUnitPrice', 'effectiveUnitPrice', 'beforeLineDiscount', 'afterLineDiscount', 'beforeBillDiscount', 'afterBillDiscount', 'beforeTotals', 'afterTotals', 'tableVersion', 'committedAt']))
  requireValue(value.schemaVersion === 1 && value.branchId === owner.branchId && value.deviceId === owner.deviceId && value.requesterEmployeeId === owner.employeeId && value.initiatorEmployeeId === owner.employeeId && isTransferNoticeIdentifier(value.approverEmployeeId) && value.tableVersion === bound.expectedVersion + 1 && isUtcTimestamp(value.committedAt) && JSON.stringify(validatePriceOverrideCommand(value.command)) === JSON.stringify(bound))
  requireValue(money(value.masterUnitPrice) && money(value.previousUnitPrice) && value.effectiveUnitPrice === bound.newUnitPrice)
  const beforeLineDiscount = parseDiscountState(value.beforeLineDiscount), afterLineDiscount = parseDiscountState(value.afterLineDiscount), beforeBillDiscount = parseDiscountState(value.beforeBillDiscount), afterBillDiscount = parseDiscountState(value.afterBillDiscount), beforeTotals = parseMonetaryTotals(value.beforeTotals), afterTotals = parseMonetaryTotals(value.afterTotals)
  for (const [before, after] of [[beforeLineDiscount, afterLineDiscount], [beforeBillDiscount, afterBillDiscount]] as const) {
    requireValue(before.kind === after.kind && before.requestedValue === after.requestedValue)
    if (before.kind === 'FixedAmount') requireValue(near(before.requestedAmount, after.requestedAmount))
  }
  for (const [line, bill, total] of [[beforeLineDiscount, beforeBillDiscount, beforeTotals], [afterLineDiscount, afterBillDiscount, afterTotals]] as const) requireValue(line.eligibleBase <= total.itemGrossAmount + 1e-8 && line.appliedAmount <= total.lineDiscountAmount + 1e-8 && near(bill.eligibleBase, total.itemGrossAmount - total.lineDiscountAmount) && near(bill.appliedAmount, total.billDiscountAmount))
  requireValue(near(afterTotals.itemGrossAmount - beforeTotals.itemGrossAmount, afterLineDiscount.eligibleBase - beforeLineDiscount.eligibleBase) && near(afterTotals.lineDiscountAmount - beforeTotals.lineDiscountAmount, afterLineDiscount.appliedAmount - beforeLineDiscount.appliedAmount))
  requireValue(bound.newUnitPrice > value.previousUnitPrice ? afterLineDiscount.eligibleBase >= beforeLineDiscount.eligibleBase : bound.newUnitPrice < value.previousUnitPrice ? afterLineDiscount.eligibleBase <= beforeLineDiscount.eligibleBase : near(afterLineDiscount.eligibleBase, beforeLineDiscount.eligibleBase))
  return Object.freeze({ schemaVersion: 1, branchId: owner.branchId, deviceId: owner.deviceId, requesterEmployeeId: owner.employeeId, initiatorEmployeeId: owner.employeeId, approverEmployeeId: value.approverEmployeeId, command: bound, masterUnitPrice: value.masterUnitPrice, previousUnitPrice: value.previousUnitPrice, effectiveUnitPrice: bound.newUnitPrice, beforeLineDiscount, afterLineDiscount, beforeBillDiscount, afterBillDiscount, beforeTotals, afterTotals, tableVersion: value.tableVersion as number, committedAt: value.committedAt })
}
