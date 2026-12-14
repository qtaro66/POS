import { isTransferNoticeIdentifier, parseTransferNoticeAttempt, type TransferNoticeAttempt } from './transferNoticeContracts.ts'

export interface TransferNoticeAttemptsQuery { readonly limit?: number; readonly cursor?: string }
export interface TransferNoticeAttemptsPage {
  readonly schemaVersion: 1; readonly requestId: string; readonly transferEventId: string; readonly tableSessionId: string
  readonly printJobId: string; readonly targetStationId: string | null; readonly totalCount: number
  readonly items: readonly TransferNoticeAttempt[]; readonly nextCursor: string | null
}
const cursor = (value: unknown): value is string => typeof value === 'string' && value.length <= 4096 && /^[A-Za-z0-9_-]+$/.test(value)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid transfer notice history data.') }
export function validateTransferNoticeAttemptsQuery(query: TransferNoticeAttemptsQuery = {}) {
  const limit = query.limit ?? 20
  requireValue(Object.keys(query).every(key => key === 'limit' || key === 'cursor') && Number.isInteger(limit) && limit >= 1 && limit <= 50 &&
    (query.cursor === undefined || cursor(query.cursor)))
  return Object.freeze({ limit, cursor: query.cursor })
}
export function parseTransferNoticeAttempts(body: unknown, requestId: string, sessionId: string, printJobId: string, query: TransferNoticeAttemptsQuery = {}): TransferNoticeAttemptsPage {
  const validated = validateTransferNoticeAttemptsQuery(query)
  requireValue(isTransferNoticeIdentifier(requestId, 256) && isTransferNoticeIdentifier(sessionId, 256) && isTransferNoticeIdentifier(printJobId, 1024))
  requireValue(body !== null && typeof body === 'object' && !Array.isArray(body)); const value = body as Record<string, unknown>
  const fields = ['schemaVersion', 'requestId', 'transferEventId', 'tableSessionId', 'printJobId', 'targetStationId', 'totalCount', 'items', 'nextCursor']
  requireValue(Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field)))
  requireValue(value.schemaVersion === 1 && value.requestId === requestId && value.tableSessionId === sessionId && value.printJobId === printJobId &&
    isTransferNoticeIdentifier(value.transferEventId) && /^TRF-\d{6,}$/.test(value.transferEventId) && (value.targetStationId === null || isTransferNoticeIdentifier(value.targetStationId, 1024)))
  requireValue(typeof value.totalCount === 'number' && Number.isSafeInteger(value.totalCount) && value.totalCount >= 0 && value.totalCount <= 2147483647)
  requireValue(Array.isArray(value.items) && value.items.length <= validated.limit && value.items.length <= value.totalCount)
  requireValue(value.nextCursor === null || cursor(value.nextCursor) && value.nextCursor !== validated.cursor && value.items.length === validated.limit && value.totalCount > value.items.length)
  requireValue(validated.cursor !== undefined || value.totalCount === 0 || value.items.length > 0)
  requireValue(validated.cursor !== undefined || value.nextCursor !== null || value.items.length === value.totalCount)
  const items = value.items.map(parseTransferNoticeAttempt)
  requireValue(new Set(items.map(item => item.printAttemptId)).size === items.length)
  return Object.freeze({ schemaVersion: 1, requestId, transferEventId: value.transferEventId, tableSessionId: sessionId, printJobId,
    targetStationId: value.targetStationId, totalCount: value.totalCount, items: Object.freeze(items), nextCursor: value.nextCursor })
}
