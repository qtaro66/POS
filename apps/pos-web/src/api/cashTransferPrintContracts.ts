import { isCashHistoryId, type CashHistoryDetail } from './cashHistoryContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import type { CashTransferItem } from './cashTransferContracts.ts'
import { parseTransferNoticeInspection, type TransferNoticeInspection } from './transferNoticeContracts.ts'
import { parseTransferNoticeAttempts, validateTransferNoticeAttemptsQuery, type TransferNoticeAttemptsPage, type TransferNoticeAttemptsQuery } from './transferNoticeAttemptsContracts.ts'

export interface CashTransferPrintEvidence { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly requestId: string; readonly tableSessionId: string; readonly paymentRequestId: string; readonly paymentPendingVersion: number; readonly transferRequestId: string; readonly transferEventId: string; readonly jobs: readonly TransferNoticeInspection[] }
export interface CashTransferPrintAttempts extends Omit<CashTransferPrintEvidence, 'transferEventId' | 'jobs'> { readonly history: TransferNoticeAttemptsPage }
export { validateTransferNoticeAttemptsQuery as validateCashTransferPrintQuery }
export type CashTransferPrintQuery = TransferNoticeAttemptsQuery
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function valid(v: unknown): asserts v { if (!v) throw new Error('Invalid cash transfer print evidence.') }
const exact = (v: Record<string, unknown>, fields: string[]) => Object.keys(v).length === fields.length && fields.every(f => Object.hasOwn(v, f))
const common = ['schemaVersion', 'branchId', 'asOf', 'requestId', 'tableSessionId', 'paymentRequestId', 'paymentPendingVersion', 'transferRequestId']
export function validateCashTransferPrintReference(subject: CashHistoryDetail, transfer: CashTransferItem) {
  valid(subject.bill && object(transfer) && isNoticeCopyCommandId(transfer.transferRequestId) && isCashHistoryId(transfer.sourceSessionId) && isCashHistoryId(transfer.destinationSessionId) && transfer.sourceSessionId !== transfer.destinationSessionId)
  valid([transfer.sourceVersion, transfer.destinationVersion].every(v => Number.isSafeInteger(v) && v > 0))
  const outgoing = transfer.sourceSessionId === subject.transaction.tableSessionId
  valid(transfer.direction === (outgoing ? 'Outgoing' : 'Incoming') && (outgoing || transfer.destinationSessionId === subject.transaction.tableSessionId))
}
function envelope(v: unknown, subject: CashHistoryDetail, transfer: CashTransferItem, fields: string[]): asserts v is Record<string, unknown> & { paymentPendingVersion: number; asOf: string } {
  validateCashTransferPrintReference(subject, transfer)
  valid(object(v) && exact(v, [...common, ...fields]) && v.schemaVersion === 1 && v.branchId === subject.branchId && v.requestId === subject.transaction.requestId && v.tableSessionId === subject.transaction.tableSessionId && v.paymentRequestId === subject.bill!.paymentRequestId && v.transferRequestId === transfer.transferRequestId && isUtcTimestamp(v.asOf) && typeof v.paymentPendingVersion === 'number' && Number.isSafeInteger(v.paymentPendingVersion) && v.paymentPendingVersion >= 2 && (transfer.direction === 'Outgoing' ? transfer.sourceVersion : transfer.destinationVersion) < v.paymentPendingVersion)
}
export function parseCashTransferPrint(v: unknown, subject: CashHistoryDetail, transfer: CashTransferItem): CashTransferPrintEvidence {
  envelope(v, subject, transfer, ['transferEventId', 'jobs'])
  valid(typeof v.transferEventId === 'string' && /^TRF-\d{6,}$/.test(v.transferEventId) && Array.isArray(v.jobs) && v.jobs.length >= 1 && v.jobs.length <= 1001)
  const ids = new Set<string>(), stations = new Set<string | null>()
  const jobs = v.jobs.map(raw => {
    valid(object(raw) && typeof raw.printJobId === 'string')
    const item = parseTransferNoticeInspection(raw, transfer.transferRequestId, transfer.sourceSessionId, raw.printJobId)
    valid(item.transferEventId === v.transferEventId && !ids.has(item.printJobId) && !stations.has(item.targetStationId)); ids.add(item.printJobId); stations.add(item.targetStationId); return item
  })
  valid(stations.has(null))
  return Object.freeze({ schemaVersion: 1, branchId: subject.branchId, asOf: v.asOf, requestId: subject.transaction.requestId, tableSessionId: subject.transaction.tableSessionId, paymentRequestId: subject.bill!.paymentRequestId, paymentPendingVersion: v.paymentPendingVersion, transferRequestId: transfer.transferRequestId, transferEventId: v.transferEventId, jobs: Object.freeze(jobs) })
}
export function parseCashTransferPrintAttempts(v: unknown, subject: CashHistoryDetail, transfer: CashTransferItem, proof: CashTransferPrintEvidence, jobId: string, query: CashTransferPrintQuery = {}): CashTransferPrintAttempts {
  const parent = parseCashTransferPrint(proof, subject, transfer), job = parent.jobs.find(j => j.printJobId === jobId); valid(job)
  envelope(v, subject, transfer, ['history']); valid(v.paymentPendingVersion === parent.paymentPendingVersion)
  const history = parseTransferNoticeAttempts(v.history, transfer.transferRequestId, transfer.sourceSessionId, jobId, query)
  valid(history.transferEventId === parent.transferEventId && history.targetStationId === job.targetStationId)
  return Object.freeze({ schemaVersion: 1, branchId: subject.branchId, asOf: v.asOf, requestId: subject.transaction.requestId, tableSessionId: subject.transaction.tableSessionId, paymentRequestId: subject.bill!.paymentRequestId, paymentPendingVersion: parent.paymentPendingVersion, transferRequestId: transfer.transferRequestId, history })
}
