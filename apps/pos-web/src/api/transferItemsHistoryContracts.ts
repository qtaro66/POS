import { parseTransferItemsReceipt, validateTransferItemsRequest, type TransferItemsReceipt, type TransferItemsRequest } from './transferItemsContracts.ts'
import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'

export type TransferHistoryQuery = Readonly<{ limit?: number; cursor?: string; tableSessionId?: string; commandRequestId?: string }>
export type TransferHistoryScope = Readonly<{ branchId: string; deviceId: string; employeeId: string }>
export type TransferHistoryEntry = Readonly<{ sequence: number; request: TransferItemsRequest; receipt: TransferItemsReceipt }>
export type TransferHistoryPage = Readonly<{ schemaVersion: 1; branchId: string; deviceId: string; employeeId: string; highWatermark: number; totalCount: number; items: readonly TransferHistoryEntry[]; nextCursor: string | null }>
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const fields = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name))
const integer = (value: unknown, minimum = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum
const cursor = (value: unknown): value is string => typeof value === 'string' && value.length <= 4096 && /^[A-Za-z0-9_-]+$/.test(value)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid transfer history data.') }
export function validateTransferHistoryQuery(value: TransferHistoryQuery = {}) {
  requireValue(object(value) && Object.keys(value).every(key => ['limit', 'cursor', 'tableSessionId', 'commandRequestId'].includes(key)))
  const limit = value.limit === undefined ? 10 : value.limit
  requireValue(integer(limit, 1) && limit <= 20 && (value.cursor === undefined || cursor(value.cursor)))
  requireValue((value.tableSessionId === undefined || isTransferNoticeIdentifier(value.tableSessionId)) && (value.commandRequestId === undefined || isNoticeCopyCommandId(value.commandRequestId)))
  return Object.freeze({ limit, ...(value.cursor === undefined ? {} : { cursor: value.cursor }), ...(value.tableSessionId === undefined ? {} : { tableSessionId: value.tableSessionId }), ...(value.commandRequestId === undefined ? {} : { commandRequestId: value.commandRequestId }) })
}
export function parseTransferHistory(value: unknown, scope: TransferHistoryScope, query: TransferHistoryQuery = {}): TransferHistoryPage {
  const selected = validateTransferHistoryQuery(query)
  requireValue(object(value) && fields(value, ['schemaVersion', 'branchId', 'deviceId', 'employeeId', 'highWatermark', 'totalCount', 'items', 'nextCursor']) && value.schemaVersion === 1 &&
    value.branchId === scope.branchId && value.deviceId === scope.deviceId && value.employeeId === scope.employeeId && integer(value.highWatermark) && integer(value.totalCount) &&
    value.totalCount <= value.highWatermark && (value.totalCount === 0) === (value.highWatermark === 0) && Array.isArray(value.items) && value.items.length <= selected.limit && value.items.length <= value.totalCount &&
    (value.nextCursor === null || cursor(value.nextCursor) && value.nextCursor !== selected.cursor))
  const highWatermark = value.highWatermark
  let previous = highWatermark + 1
  const ids = new Set<string>()
  const items = value.items.map((item: unknown): TransferHistoryEntry => {
    requireValue(object(item) && fields(item, ['sequence', 'request', 'receipt']) && integer(item.sequence, 1) && item.sequence <= highWatermark && item.sequence < previous)
    const request = validateTransferItemsRequest(item.request)
    requireValue(request.previewToken !== null && !ids.has(request.commandRequestId))
    requireValue((selected.tableSessionId === undefined || request.sourceSessionId === selected.tableSessionId || request.destinationSessionId === selected.tableSessionId) &&
      (selected.commandRequestId === undefined || request.commandRequestId === selected.commandRequestId))
    const receipt = parseTransferItemsReceipt(item.receipt, scope.branchId, request)
    previous = item.sequence; ids.add(request.commandRequestId)
    return Object.freeze({ sequence: item.sequence, request, receipt })
  })
  requireValue(value.nextCursor === null || items.length === selected.limit && value.totalCount > items.length)
  if (selected.cursor === undefined) requireValue(items.length === Math.min(selected.limit, value.totalCount) && (value.nextCursor !== null) === (value.totalCount > items.length))
  return Object.freeze({ schemaVersion: 1, branchId: scope.branchId, deviceId: scope.deviceId, employeeId: scope.employeeId, highWatermark: value.highWatermark, totalCount: value.totalCount, items: Object.freeze(items), nextCursor: value.nextCursor as string | null })
}
