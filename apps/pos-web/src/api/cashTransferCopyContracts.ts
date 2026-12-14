import { parseRecordedNoticeCopy as parseCashTransferCopyItem, recordedNoticeCopyAuditKeys, type RecordedNoticeCopy } from './recordedNoticeCopyContracts.ts'
export { parseRecordedNoticeCopy as parseCashTransferCopyItem } from './recordedNoticeCopyContracts.ts'
import { type CashHistoryDetail } from './cashHistoryContracts.ts'
import type { CashTransferItem } from './cashTransferContracts.ts'
import { parseCashTransferPrint, type CashTransferPrintEvidence } from './cashTransferPrintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import { type TransferNoticeInspection } from './transferNoticeContracts.ts'
import { parseTransferNoticeAttempts, validateTransferNoticeAttemptsQuery, type TransferNoticeAttemptsQuery, type TransferNoticeAttemptsPage } from './transferNoticeAttemptsContracts.ts'

export type CashTransferCopyQuery = TransferNoticeAttemptsQuery
export const validateCashTransferCopyQuery = validateTransferNoticeAttemptsQuery
export type CashTransferCopyItem = RecordedNoticeCopy
interface Envelope { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly requestId: string; readonly tableSessionId: string; readonly paymentRequestId: string; readonly paymentPendingVersion: number; readonly transferRequestId: string; readonly originalPrintJobId: string }
export interface CashTransferCopiesPage extends Envelope { readonly transferEventId: string; readonly noticeTableSessionId: string; readonly targetStationId: string | null; readonly totalCount: number; readonly items: readonly CashTransferCopyItem[]; readonly nextCursor: string | null }
export interface CashTransferCopyAttempts extends Envelope { readonly copy: CashTransferCopyItem; readonly history: TransferNoticeAttemptsPage }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function valid(v: unknown): asserts v { if (!v) throw new Error('Invalid captured cash copy history.') }
const exact = (v: Record<string, unknown>, names: string[]) => Object.keys(v).length === names.length && names.every(n => Object.hasOwn(v, n))
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 2147483647
const keys = ['schemaVersion', 'branchId', 'asOf', 'requestId', 'tableSessionId', 'paymentRequestId', 'paymentPendingVersion', 'transferRequestId', 'originalPrintJobId']
const auditKeys = recordedNoticeCopyAuditKeys
function root(v: unknown, subject: CashHistoryDetail, transfer: CashTransferItem, proof: CashTransferPrintEvidence, jobId: string, extras: string[]): { envelope: Envelope; original: TransferNoticeInspection } {
  const parent = parseCashTransferPrint(proof, subject, transfer), original = parent.jobs.find(j => j.printJobId === jobId); valid(original)
  valid(object(v) && exact(v, [...keys, ...extras]) && v.schemaVersion === 1 && v.branchId === parent.branchId && v.requestId === parent.requestId && v.tableSessionId === parent.tableSessionId && v.paymentRequestId === parent.paymentRequestId && v.paymentPendingVersion === parent.paymentPendingVersion && v.transferRequestId === parent.transferRequestId && v.originalPrintJobId === jobId && isUtcTimestamp(v.asOf))
  return { envelope: { schemaVersion: 1, branchId: parent.branchId, asOf: v.asOf, requestId: parent.requestId, tableSessionId: parent.tableSessionId, paymentRequestId: parent.paymentRequestId, paymentPendingVersion: parent.paymentPendingVersion, transferRequestId: parent.transferRequestId, originalPrintJobId: jobId }, original }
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
