import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import { validateTransferNoticeAttemptsQuery, type TransferNoticeAttemptsQuery } from './transferNoticeAttemptsContracts.ts'
import type { NoticeCopyTarget } from './noticeReprintContracts.ts'
import { validateNoticeCopyTarget } from './noticeReprintContracts.ts'

export type NoticeCopiesQuery = TransferNoticeAttemptsQuery
export const validateNoticeCopiesQuery = validateTransferNoticeAttemptsQuery
export interface NoticeCopyObservation { readonly printJobId: string; readonly queuedAt: string; readonly status: 'PrintQueued' | 'Dispatching' | 'PrintDispatched' | 'Failed' | 'Unknown' | 'Completed'; readonly attemptCount: number }
export interface NoticeCopiesPage {
  readonly schemaVersion: 1; readonly requestId: string; readonly transferEventId: string; readonly tableSessionId: string
  readonly originalPrintJobId: string; readonly targetStationId: string | null; readonly totalCount: number
  readonly items: readonly NoticeCopyObservation[]; readonly nextCursor: string | null
}
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid notice copies data.') }
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const fields = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name))
const cursor = (value: unknown): value is string => typeof value === 'string' && value.length <= 4096 && /^[A-Za-z0-9_-]+$/.test(value)
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647
export function parseNoticeCopies(body: unknown, target: NoticeCopyTarget, query: NoticeCopiesQuery = {}): NoticeCopiesPage {
  validateNoticeCopyTarget(target); const validated = validateNoticeCopiesQuery(query)
  requireValue(object(body) && fields(body, ['schemaVersion', 'requestId', 'transferEventId', 'tableSessionId', 'originalPrintJobId', 'targetStationId', 'totalCount', 'items', 'nextCursor']))
  requireValue(body.schemaVersion === 1 && body.requestId === target.requestId && body.tableSessionId === target.tableSessionId && body.originalPrintJobId === target.printJobId &&
    isTransferNoticeIdentifier(body.transferEventId) && /^TRF-\d{6,}$/.test(body.transferEventId) && (body.targetStationId === null || isTransferNoticeIdentifier(body.targetStationId, 1024)))
  requireValue(count(body.totalCount) && Array.isArray(body.items) && body.items.length <= validated.limit && body.items.length <= body.totalCount)
  requireValue(body.nextCursor === null || cursor(body.nextCursor) && body.nextCursor !== validated.cursor && body.items.length === validated.limit && body.totalCount > body.items.length)
  requireValue(validated.cursor !== undefined || body.totalCount === 0 || body.items.length > 0)
  requireValue(validated.cursor !== undefined || body.nextCursor !== null || body.items.length === body.totalCount)
  const items = body.items.map((item: unknown): NoticeCopyObservation => {
    requireValue(object(item) && fields(item, ['printJobId', 'queuedAt', 'status', 'attemptCount']) && isTransferNoticeIdentifier(item.printJobId, 1024) && item.printJobId !== target.printJobId &&
      isUtcTimestamp(item.queuedAt) && ['PrintQueued', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown', 'Completed'].includes(item.status as string) && count(item.attemptCount))
    return Object.freeze({ printJobId: item.printJobId, queuedAt: item.queuedAt, status: item.status as NoticeCopyObservation['status'], attemptCount: item.attemptCount })
  })
  requireValue(new Set(items.map(item => item.printJobId)).size === items.length)
  return Object.freeze({ schemaVersion: 1, requestId: target.requestId, transferEventId: body.transferEventId, tableSessionId: target.tableSessionId, originalPrintJobId: target.printJobId,
    targetStationId: body.targetStationId, totalCount: body.totalCount, items: Object.freeze(items), nextCursor: body.nextCursor })
}
