import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'

export interface TransferItemSelection { readonly orderLineId: string; readonly quantity: number; readonly notifyQuantity: number }
export interface TransferItemsRequest {
  readonly schemaVersion: 1; readonly commandRequestId: string; readonly sourceSessionId: string; readonly sourceVersion: number
  readonly destinationSessionId: string; readonly destinationVersion: number; readonly reason: string; readonly items: readonly TransferItemSelection[]; readonly previewToken: string | null
}
export interface TransferItemsTotals { readonly itemGrossAmount: number; readonly lineDiscountAmount: number; readonly billDiscountAmount: number; readonly serviceChargeAmount: number; readonly vatInclusiveAmount: number; readonly roundingAdjustment: number; readonly amountDue: number }
export interface TransferItemsLine { readonly sourceOrderLineId: string; readonly destinationOrderLineId: string; readonly displayName: string; readonly availableQuantity: number; readonly movedQuantity: number; readonly remainingQuantity: number; readonly originalDiscountRequested: number | null; readonly remainingDiscountAllocation: number | null; readonly movedDiscountAllocation: number | null }
export interface TransferItemsPreview {
  readonly schemaVersion: 1; readonly branchId: string; readonly commandRequestId: string; readonly sourceSessionId: string; readonly destinationSessionId: string
  readonly sourceTableId: string; readonly destinationTableId: string; readonly sourceVersion: number; readonly destinationVersion: number
  readonly sourceBefore: TransferItemsTotals; readonly sourceAfter: TransferItemsTotals; readonly destinationBefore: TransferItemsTotals; readonly destinationAfter: TransferItemsTotals
  readonly lines: readonly TransferItemsLine[]; readonly previewToken: string
}
export interface TransferItemsReceipt { readonly schemaVersion: 1; readonly preview: TransferItemsPreview; readonly sourceVersion: number; readonly destinationVersion: number; readonly committedAt: string }
export class TransferItemsRejected extends Error {
  readonly code: string
  constructor(code: string) { super('Branch rejected transfer: ' + code); this.code = code }
}
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const fields = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name))
const integer = (value: unknown, minimum = 1): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum
const money = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const hash = (value: unknown): value is string => typeof value === 'string' && /^[0-9A-F]{64}$/.test(value)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid transfer items data.') }
export function validateTransferItemsRequest(value: unknown): TransferItemsRequest {
  requireValue(object(value) && fields(value, ['schemaVersion', 'commandRequestId', 'sourceSessionId', 'sourceVersion', 'destinationSessionId', 'destinationVersion', 'reason', 'items', 'previewToken']))
  requireValue(value.schemaVersion === 1 && isNoticeCopyCommandId(value.commandRequestId) && isTransferNoticeIdentifier(value.sourceSessionId) && isTransferNoticeIdentifier(value.destinationSessionId) && value.sourceSessionId !== value.destinationSessionId &&
    integer(value.sourceVersion) && integer(value.destinationVersion) && value.sourceVersion < Number.MAX_SAFE_INTEGER && value.destinationVersion < Number.MAX_SAFE_INTEGER && typeof value.reason === 'string' && value.reason.trim() === value.reason && value.reason.length > 0 && value.reason.length <= 500 &&
    ![...value.reason].some(character => { const c = character.charCodeAt(0); return c < 32 || c >= 127 && c <= 159 }) && Array.isArray(value.items) && value.items.length > 0 && value.items.length <= 1000 && (value.previewToken === null || hash(value.previewToken)))
  const items = value.items.map((item: unknown) => {
    requireValue(object(item) && fields(item, ['orderLineId', 'quantity', 'notifyQuantity']) && isTransferNoticeIdentifier(item.orderLineId, 1024) && integer(item.quantity) && item.quantity <= 2147483647 && integer(item.notifyQuantity, 0) && item.notifyQuantity <= item.quantity)
    return Object.freeze({ orderLineId: item.orderLineId, quantity: item.quantity, notifyQuantity: item.notifyQuantity })
  })
  requireValue(new Set(items.map(item => item.orderLineId)).size === items.length)
  const result = Object.freeze({ schemaVersion: 1 as const, commandRequestId: value.commandRequestId, sourceSessionId: value.sourceSessionId, sourceVersion: value.sourceVersion, destinationSessionId: value.destinationSessionId, destinationVersion: value.destinationVersion, reason: value.reason, items: Object.freeze(items), previewToken: value.previewToken })
  requireValue(new TextEncoder().encode(JSON.stringify({ ...result, previewToken: result.previewToken ?? 'A'.repeat(64) })).byteLength <= 64 * 1024)
  return result
}
function totals(value: unknown): TransferItemsTotals {
  requireValue(object(value) && fields(value, ['itemGrossAmount', 'lineDiscountAmount', 'billDiscountAmount', 'serviceChargeAmount', 'vatInclusiveAmount', 'roundingAdjustment', 'amountDue']))
  requireValue(money(value.itemGrossAmount) && money(value.lineDiscountAmount) && money(value.billDiscountAmount) && money(value.serviceChargeAmount) && money(value.vatInclusiveAmount) && money(value.amountDue) && typeof value.roundingAdjustment === 'number' && Number.isFinite(value.roundingAdjustment) && value.roundingAdjustment <= 0 && value.roundingAdjustment > -1 &&
    value.lineDiscountAmount <= value.itemGrossAmount && value.billDiscountAmount <= value.itemGrossAmount - value.lineDiscountAmount + 1e-8 && Math.abs(value.itemGrossAmount - value.lineDiscountAmount - value.billDiscountAmount + value.serviceChargeAmount + value.roundingAdjustment - value.amountDue) < 1e-6)
  return Object.freeze({ itemGrossAmount: value.itemGrossAmount, lineDiscountAmount: value.lineDiscountAmount, billDiscountAmount: value.billDiscountAmount, serviceChargeAmount: value.serviceChargeAmount, vatInclusiveAmount: value.vatInclusiveAmount, roundingAdjustment: value.roundingAdjustment, amountDue: value.amountDue })
}
export function parseTransferItemsPreview(value: unknown, branch: string, request: TransferItemsRequest): TransferItemsPreview {
  const bound = validateTransferItemsRequest(request)
  requireValue(object(value) && fields(value, ['schemaVersion', 'branchId', 'commandRequestId', 'sourceSessionId', 'destinationSessionId', 'sourceTableId', 'destinationTableId', 'sourceVersion', 'destinationVersion', 'sourceBefore', 'sourceAfter', 'destinationBefore', 'destinationAfter', 'lines', 'previewToken']))
  requireValue(value.schemaVersion === 1 && value.branchId === branch && value.commandRequestId === bound.commandRequestId && value.sourceSessionId === bound.sourceSessionId && value.destinationSessionId === bound.destinationSessionId && value.sourceVersion === bound.sourceVersion && value.destinationVersion === bound.destinationVersion &&
    isTransferNoticeIdentifier(value.sourceTableId) && isTransferNoticeIdentifier(value.destinationTableId) && value.sourceTableId !== value.destinationTableId && hash(value.previewToken) && (bound.previewToken === null || value.previewToken === bound.previewToken) && Array.isArray(value.lines) && value.lines.length === bound.items.length)
  const lines = value.lines.map((line: unknown, index): TransferItemsLine => {
    const selected = bound.items[index]!
    requireValue(object(line) && fields(line, ['sourceOrderLineId', 'destinationOrderLineId', 'displayName', 'availableQuantity', 'movedQuantity', 'remainingQuantity', 'originalDiscountRequested', 'remainingDiscountAllocation', 'movedDiscountAllocation']) &&
      line.sourceOrderLineId === selected.orderLineId && isTransferNoticeIdentifier(line.destinationOrderLineId) && line.destinationOrderLineId !== line.sourceOrderLineId && typeof line.displayName === 'string' && line.displayName.trim().length > 0 &&
      integer(line.availableQuantity) && line.movedQuantity === selected.quantity && integer(line.remainingQuantity, 0) && line.availableQuantity - selected.quantity === line.remainingQuantity &&
      [line.originalDiscountRequested, line.remainingDiscountAllocation, line.movedDiscountAllocation].every(amount => amount === null || money(amount)))
    return Object.freeze({ sourceOrderLineId: selected.orderLineId, destinationOrderLineId: line.destinationOrderLineId, displayName: line.displayName, availableQuantity: line.availableQuantity, movedQuantity: selected.quantity, remainingQuantity: line.remainingQuantity,
      originalDiscountRequested: line.originalDiscountRequested as number | null, remainingDiscountAllocation: line.remainingDiscountAllocation as number | null, movedDiscountAllocation: line.movedDiscountAllocation as number | null })
  })
  requireValue(new Set(lines.map(line => line.destinationOrderLineId)).size === lines.length)
  return Object.freeze({ schemaVersion: 1, branchId: branch, commandRequestId: bound.commandRequestId, sourceSessionId: bound.sourceSessionId, destinationSessionId: bound.destinationSessionId, sourceTableId: value.sourceTableId, destinationTableId: value.destinationTableId,
    sourceVersion: bound.sourceVersion, destinationVersion: bound.destinationVersion, sourceBefore: totals(value.sourceBefore), sourceAfter: totals(value.sourceAfter), destinationBefore: totals(value.destinationBefore), destinationAfter: totals(value.destinationAfter), lines: Object.freeze(lines), previewToken: value.previewToken })
}
export function parseTransferItemsReceipt(value: unknown, branch: string, request: TransferItemsRequest): TransferItemsReceipt {
  requireValue(request.previewToken !== null && object(value) && fields(value, ['schemaVersion', 'preview', 'sourceVersion', 'destinationVersion', 'committedAt']) && value.schemaVersion === 1 && value.sourceVersion === request.sourceVersion + 1 && value.destinationVersion === request.destinationVersion + 1 && isUtcTimestamp(value.committedAt))
  return Object.freeze({ schemaVersion: 1, preview: parseTransferItemsPreview(value.preview, branch, request), sourceVersion: value.sourceVersion as number, destinationVersion: value.destinationVersion as number, committedAt: value.committedAt })
}
