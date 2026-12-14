import { isCashHistoryId, type CashHistoryDetail } from './cashHistoryContracts.ts'
import type { CashTransferItem } from './cashTransferContracts.ts'
import { parseCashTransferPrint, type CashTransferPrintEvidence } from './cashTransferPrintContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import { parseTransferNoticeInspection, type TransferNoticeInspection } from './transferNoticeContracts.ts'
import { parseTransferNoticeAttempts, validateTransferNoticeAttemptsQuery, type TransferNoticeAttemptsQuery, type TransferNoticeAttemptsPage } from './transferNoticeAttemptsContracts.ts'

export type CashTransferCopyQuery = TransferNoticeAttemptsQuery
export const validateCashTransferCopyQuery = validateTransferNoticeAttemptsQuery
export interface CashTransferCopyItem { readonly commandRequestId: string; readonly reprintPrintJobId: string; readonly employeeId: string; readonly deviceId: string; readonly reason: string; readonly printerInspected: true; readonly duplicateRiskAccepted: true; readonly resolution: 'DuplicateRiskAccepted'; readonly queuedAt: string; readonly status: TransferNoticeInspection['status']; readonly attemptCount: number; readonly latestAttempt: TransferNoticeInspection['latestAttempt'] }
interface Envelope { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly requestId: string; readonly tableSessionId: string; readonly paymentRequestId: string; readonly paymentPendingVersion: number; readonly transferRequestId: string; readonly originalPrintJobId: string }
export interface CashTransferCopiesPage extends Envelope { readonly transferEventId: string; readonly noticeTableSessionId: string; readonly targetStationId: string | null; readonly totalCount: number; readonly items: readonly CashTransferCopyItem[]; readonly nextCursor: string | null }
export interface CashTransferCopyAttempts extends Envelope { readonly copy: CashTransferCopyItem; readonly history: TransferNoticeAttemptsPage }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function valid(v: unknown): asserts v { if (!v) throw new Error('Invalid captured cash copy history.') }
const exact = (v: Record<string, unknown>, names: string[]) => Object.keys(v).length === names.length && names.every(n => Object.hasOwn(v, n))
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 2147483647
const keys = ['schemaVersion', 'branchId', 'asOf', 'requestId', 'tableSessionId', 'paymentRequestId', 'paymentPendingVersion', 'transferRequestId', 'originalPrintJobId']
const auditKeys = ['commandRequestId', 'reprintPrintJobId', 'employeeId', 'deviceId', 'reason', 'printerInspected', 'duplicateRiskAccepted', 'resolution', 'queuedAt'] as const
function root(v: unknown, subject: CashHistoryDetail, transfer: CashTransferItem, proof: CashTransferPrintEvidence, jobId: string, extras: string[]): { envelope: Envelope; original: TransferNoticeInspection } {
  const parent = parseCashTransferPrint(proof, subject, transfer), original = parent.jobs.find(j => j.printJobId === jobId); valid(original)
  valid(object(v) && exact(v, [...keys, ...extras]) && v.schemaVersion === 1 && v.branchId === parent.branchId && v.requestId === parent.requestId && v.tableSessionId === parent.tableSessionId && v.paymentRequestId === parent.paymentRequestId && v.paymentPendingVersion === parent.paymentPendingVersion && v.transferRequestId === parent.transferRequestId && v.originalPrintJobId === jobId && isUtcTimestamp(v.asOf))
  return { envelope: { schemaVersion: 1, branchId: parent.branchId, asOf: v.asOf, requestId: parent.requestId, tableSessionId: parent.tableSessionId, paymentRequestId: parent.paymentRequestId, paymentPendingVersion: parent.paymentPendingVersion, transferRequestId: parent.transferRequestId, originalPrintJobId: jobId }, original }
}
export function parseCashTransferCopyItem(v: unknown, original: TransferNoticeInspection): CashTransferCopyItem {
  valid(object(v) && exact(v, [...auditKeys, 'status', 'attemptCount', 'latestAttempt']) && isNoticeCopyCommandId(v.commandRequestId) && typeof v.reprintPrintJobId === 'string' && /^notice-copy:[A-F0-9]{64}$/.test(v.reprintPrintJobId) && v.reprintPrintJobId !== original.printJobId && isCashHistoryId(v.employeeId) && isCashHistoryId(v.deviceId) && typeof v.reason === 'string' && v.reason.trim().length > 0 && v.reason.length <= 4096 && !Array.from(v.reason).some(c => c.charCodeAt(0) < 32 && !['\r', '\n', '\t'].includes(c) || c.charCodeAt(0) >= 127 && c.charCodeAt(0) <= 159) && v.printerInspected === true && v.duplicateRiskAccepted === true && v.resolution === 'DuplicateRiskAccepted' && isUtcTimestamp(v.queuedAt))
  const inspection = parseTransferNoticeInspection({ schemaVersion: 1, requestId: original.requestId, transferEventId: original.transferEventId, tableSessionId: original.tableSessionId, printJobId: v.reprintPrintJobId, targetStationId: original.targetStationId, status: v.status, attemptCount: v.attemptCount, latestAttempt: v.latestAttempt }, original.requestId, original.tableSessionId, v.reprintPrintJobId)
  return Object.freeze({ commandRequestId: v.commandRequestId, reprintPrintJobId: v.reprintPrintJobId, employeeId: v.employeeId, deviceId: v.deviceId, reason: v.reason, printerInspected: true, duplicateRiskAccepted: true, resolution: 'DuplicateRiskAccepted', queuedAt: v.queuedAt, status: inspection.status, attemptCount: inspection.attemptCount, latestAttempt: inspection.latestAttempt })
}
export function parseCashTransferCopies(v: unknown, subject: CashHistoryDetail, transfer: CashTransferItem, proof: CashTransferPrintEvidence, job: string, query: CashTransferCopyQuery = {}): CashTransferCopiesPage {
  const validated = validateCashTransferCopyQuery(query), { envelope, original } = root(v, subject, transfer, proof, job, ['transferEventId', 'noticeTableSessionId', 'targetStationId', 'totalCount', 'items', 'nextCursor'])
  valid(object(v) && v.transferEventId === original.transferEventId && v.noticeTableSessionId === original.tableSessionId && v.targetStationId === original.targetStationId && count(v.totalCount) && Array.isArray(v.items) && v.items.length <= validated.limit && v.items.length <= v.totalCount && (v.nextCursor === null || typeof v.nextCursor === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(v.nextCursor) && v.nextCursor !== validated.cursor && v.items.length === validated.limit && v.totalCount > v.items.length) && (validated.cursor !== undefined || (v.totalCount === 0 || v.items.length > 0) && (v.nextCursor !== null || v.items.length === v.totalCount)))
  const items = v.items.map(raw => parseCashTransferCopyItem(raw, original)); valid(new Set(items.map(i => i.commandRequestId)).size === items.length && new Set(items.map(i => i.reprintPrintJobId)).size === items.length)
  return Object.freeze({ ...envelope, transferEventId: original.transferEventId, noticeTableSessionId: original.tableSessionId, targetStationId: original.targetStationId, totalCount: v.totalCount, items: Object.freeze(items), nextCursor: v.nextCursor as string | null })
}
export function parseCashTransferCopyAttempts(v: unknown, subject: CashHistoryDetail, transfer: CashTransferItem, proof: CashTransferPrintEvidence, job: string, selected: CashTransferCopyItem, query: CashTransferCopyQuery = {}): CashTransferCopyAttempts {
  const { envelope, original } = root(v, subject, transfer, proof, job, ['copy', 'history']), prior = parseCashTransferCopyItem(selected, original)
  valid(object(v)); const copy = parseCashTransferCopyItem(v.copy, original); valid(auditKeys.every(k => copy[k] === prior[k]))
  const history = parseTransferNoticeAttempts(v.history, original.requestId, original.tableSessionId, copy.reprintPrintJobId, query)
  valid(history.transferEventId === original.transferEventId && history.targetStationId === original.targetStationId && history.totalCount <= copy.attemptCount && (query.cursor !== undefined || history.totalCount === copy.attemptCount))
  return Object.freeze({ ...envelope, copy, history })
}
