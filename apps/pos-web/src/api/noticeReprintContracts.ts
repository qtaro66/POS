import { isTransferNoticeIdentifier } from './transferNoticeContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'

export interface NoticeCopyTarget { readonly requestId: string; readonly tableSessionId: string; readonly printJobId: string }
export interface NoticeCopyIntent { readonly schemaVersion: 1; readonly commandRequestId: string; readonly reason: string; readonly printerInspected: true; readonly duplicateRiskAccepted: true }
export interface NoticeCopyReceipt {
  readonly schemaVersion: 1; readonly branchId: string; readonly commandRequestId: string; readonly moveRequestId: string; readonly tableSessionId: string
  readonly originalPrintJobId: string; readonly reprintPrintJobId: string; readonly transferEventId: string; readonly targetStationId: string | null; readonly queuedAt: string
}
export interface NoticeCopyStatus { readonly receipt: NoticeCopyReceipt; readonly status: 'PrintQueued' | 'Dispatching' | 'PrintDispatched' | 'Failed' | 'Unknown' | 'Completed'; readonly attemptCount: number }
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const fields = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name))
export const isNoticeCopyCommandId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
function requireValue(value: unknown): asserts value { if (!value) throw new Error('Invalid notice copy data.') }
export function validateNoticeCopyTarget(value: NoticeCopyTarget): NoticeCopyTarget {
  requireValue(object(value) && fields(value, ['requestId', 'tableSessionId', 'printJobId']) && isTransferNoticeIdentifier(value.requestId) &&
    isTransferNoticeIdentifier(value.tableSessionId) && isTransferNoticeIdentifier(value.printJobId, 1024))
  return Object.freeze({ requestId: value.requestId, tableSessionId: value.tableSessionId, printJobId: value.printJobId })
}
export function validateNoticeCopyIntent(value: unknown): NoticeCopyIntent {
  requireValue(object(value) && fields(value, ['schemaVersion', 'commandRequestId', 'reason', 'printerInspected', 'duplicateRiskAccepted']))
  requireValue(value.schemaVersion === 1 && isNoticeCopyCommandId(value.commandRequestId) && typeof value.reason === 'string' && value.reason.trim().length > 0 && value.reason.length <= 4096 &&
    ![...value.reason].some(character => { const code = character.charCodeAt(0); return code < 32 && ![9, 10, 13].includes(code) || code >= 127 && code <= 159 }) && value.printerInspected === true && value.duplicateRiskAccepted === true)
  return Object.freeze({ schemaVersion: 1, commandRequestId: value.commandRequestId, reason: value.reason, printerInspected: true, duplicateRiskAccepted: true })
}
export function parseNoticeCopyReceipt(value: unknown, branch: string, command: string, target: NoticeCopyTarget): NoticeCopyReceipt {
  validateNoticeCopyTarget(target)
  requireValue(object(value) && fields(value, ['schemaVersion', 'branchId', 'commandRequestId', 'moveRequestId', 'tableSessionId', 'originalPrintJobId', 'reprintPrintJobId', 'transferEventId', 'targetStationId', 'queuedAt']))
  requireValue(value.schemaVersion === 1 && value.branchId === branch && isTransferNoticeIdentifier(branch) && value.commandRequestId === command && isNoticeCopyCommandId(command) &&
    value.moveRequestId === target.requestId && value.tableSessionId === target.tableSessionId && value.originalPrintJobId === target.printJobId &&
    isTransferNoticeIdentifier(value.reprintPrintJobId) && value.reprintPrintJobId !== target.printJobId && isTransferNoticeIdentifier(value.transferEventId) && /^TRF-\d{6,}$/.test(value.transferEventId) &&
    (value.targetStationId === null || isTransferNoticeIdentifier(value.targetStationId, 1024)) && isUtcTimestamp(value.queuedAt))
  return Object.freeze({ schemaVersion: 1, branchId: branch, commandRequestId: command, moveRequestId: target.requestId, tableSessionId: target.tableSessionId,
    originalPrintJobId: target.printJobId, reprintPrintJobId: value.reprintPrintJobId, transferEventId: value.transferEventId, targetStationId: value.targetStationId, queuedAt: value.queuedAt })
}
export function parseNoticeCopyStatus(value: unknown, branch: string, command: string, target: NoticeCopyTarget): NoticeCopyStatus {
  requireValue(object(value) && fields(value, ['receipt', 'status', 'attemptCount']) && ['PrintQueued', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown', 'Completed'].includes(value.status as string) &&
    typeof value.attemptCount === 'number' && Number.isSafeInteger(value.attemptCount) && value.attemptCount >= 0 && value.attemptCount <= 2147483647)
  return Object.freeze({ receipt: parseNoticeCopyReceipt(value.receipt, branch, command, target), status: value.status as NoticeCopyStatus['status'], attemptCount: value.attemptCount })
}
