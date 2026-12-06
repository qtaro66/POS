import { parseTransferHistory, type TransferHistoryEntry, type TransferHistoryScope } from './transferItemsHistoryContracts.ts'
import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import type { TransferItemsLine } from './transferItemsContracts.ts'

export type TransferItemOption = Readonly<{ optionId: string; displayName: string; quantityPerItem: number; unitPrice: number }>
export type TransferItemDetail = Readonly<{ allocation: TransferItemsLine; sellableItemId: string; unitPrice: number; fulfillmentType: 'DineIn' | 'Takeaway'; comment: string | null; options: readonly TransferItemOption[]; discountKind: 'FixedAmount' | 'Percentage' | null }>
export type TransferItemDetails = Readonly<{ schemaVersion: 1; branchId: string; deviceId: string; employeeId: string; commandRequestId: string; sourceSessionId: string; destinationSessionId: string; committedAt: string; lines: readonly TransferItemDetail[] }>
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const fields = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name))
const money = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const text = (value: unknown): value is string => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 65536
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid transfer item evidence.') }
export function validateTransferDetailsEntry(value: unknown, scope: TransferHistoryScope): TransferHistoryEntry {
  requireValue(object(value) && typeof value.sequence === 'number')
  return parseTransferHistory({ schemaVersion: 1, branchId: scope.branchId, deviceId: scope.deviceId, employeeId: scope.employeeId, highWatermark: value.sequence, totalCount: 1, items: [value], nextCursor: null }, scope).items[0]!
}
export function parseTransferItemDetails(value: unknown, scope: TransferHistoryScope, parent: TransferHistoryEntry): TransferItemDetails {
  const entry = validateTransferDetailsEntry(parent, scope)
  requireValue(object(value) && fields(value, ['schemaVersion', 'branchId', 'deviceId', 'employeeId', 'commandRequestId', 'sourceSessionId', 'destinationSessionId', 'committedAt', 'lines']) && value.schemaVersion === 1 &&
    value.branchId === scope.branchId && value.deviceId === scope.deviceId && value.employeeId === scope.employeeId && value.commandRequestId === entry.request.commandRequestId &&
    value.sourceSessionId === entry.request.sourceSessionId && value.destinationSessionId === entry.request.destinationSessionId && value.committedAt === entry.receipt.committedAt && Array.isArray(value.lines) && value.lines.length === entry.receipt.preview.lines.length)
  const lines = value.lines.map((line: unknown, index): TransferItemDetail => {
    const allocation = entry.receipt.preview.lines[index]!
    requireValue(object(line) && fields(line, ['allocation', 'sellableItemId', 'unitPrice', 'fulfillmentType', 'comment', 'options', 'discountKind']) && object(line.allocation) && fields(line.allocation, Object.keys(allocation)) &&
      Object.entries(allocation).every(([key, expected]) => (line.allocation as Record<string, unknown>)[key] === expected) && isTransferNoticeIdentifier(line.sellableItemId, 1024) && money(line.unitPrice) &&
      (line.fulfillmentType === 'DineIn' || line.fulfillmentType === 'Takeaway') && (line.comment === null || text(line.comment)) && Array.isArray(line.options) && line.options.length <= 4096 &&
      (line.discountKind === null || line.discountKind === 'FixedAmount' || line.discountKind === 'Percentage'))
    const original = allocation.originalDiscountRequested, remaining = allocation.remainingDiscountAllocation, moved = allocation.movedDiscountAllocation
    if (line.discountKind === null) requireValue(original === null && remaining === null && moved === null)
    else {
      requireValue(original !== null && moved !== null && (allocation.remainingQuantity === 0 ? remaining === null : remaining !== null))
      if (line.discountKind === 'Percentage') requireValue(original <= 100 && moved === original && (remaining === null || remaining === original))
      else requireValue(Math.abs(original - moved - (remaining ?? 0)) < 1e-8)
    }
    const options = line.options.map((option: unknown): TransferItemOption => {
      requireValue(object(option) && fields(option, ['optionId', 'displayName', 'quantityPerItem', 'unitPrice']) && isTransferNoticeIdentifier(option.optionId, 1024) && text(option.displayName) &&
        typeof option.quantityPerItem === 'number' && Number.isSafeInteger(option.quantityPerItem) && option.quantityPerItem >= 1 && option.quantityPerItem <= 2147483647 && money(option.unitPrice))
      return Object.freeze({ optionId: option.optionId, displayName: option.displayName, quantityPerItem: option.quantityPerItem, unitPrice: option.unitPrice })
    })
    return Object.freeze({ allocation, sellableItemId: line.sellableItemId, unitPrice: line.unitPrice, fulfillmentType: line.fulfillmentType, comment: line.comment, options: Object.freeze(options), discountKind: line.discountKind })
  })
  return Object.freeze({ schemaVersion: 1, branchId: scope.branchId, deviceId: scope.deviceId, employeeId: scope.employeeId, commandRequestId: entry.request.commandRequestId, sourceSessionId: entry.request.sourceSessionId, destinationSessionId: entry.request.destinationSessionId, committedAt: entry.receipt.committedAt, lines: Object.freeze(lines) })
}
