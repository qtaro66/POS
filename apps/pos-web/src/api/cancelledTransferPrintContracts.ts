import type { CancelledBillDetail } from './cancelledBillHistoryContracts.ts'
import { isCashHistoryId } from './cashHistoryContracts.ts'
import { parseCancelledBillTransfers } from './cancelledBillTransferContracts.ts'
import { isNoticeCopyCommandId } from './noticeReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import type { CancelledTransferItem } from './cancelledBillTransferContracts.ts'
import { parseTransferNoticeInspection, type TransferNoticeInspection } from './transferNoticeContracts.ts'
import { parseTransferNoticeAttempts, validateTransferNoticeAttemptsQuery, type TransferNoticeAttemptsPage, type TransferNoticeAttemptsQuery } from './transferNoticeAttemptsContracts.ts'

export interface CancelledTransferPrintEvidence { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly commandRequestId: string; readonly tableSessionId: string; readonly finalizationVersion: number; readonly transferRequestId: string; readonly transferEventId: string; readonly jobs: readonly TransferNoticeInspection[] }
export interface CancelledTransferPrintAttempts extends Omit<CancelledTransferPrintEvidence, 'transferEventId' | 'jobs'> { readonly history: TransferNoticeAttemptsPage }
export { validateTransferNoticeAttemptsQuery as validateCancelledTransferPrintQuery }
export type CancelledTransferPrintQuery = TransferNoticeAttemptsQuery
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function valid(v: unknown): asserts v { if (!v) throw new Error('Invalid cancelled transfer print evidence.') }
const exact = (v: Record<string, unknown>, fields: string[]) => Object.keys(v).length === fields.length && fields.every(f => Object.hasOwn(v, f))
const common = ['schemaVersion', 'branchId', 'asOf', 'commandRequestId', 'tableSessionId', 'finalizationVersion', 'transferRequestId']
export function validateCancelledTransferPrintReference(subject: CancelledBillDetail, transfer: CancelledTransferItem) {
  parseCancelledBillTransfers({ schemaVersion: 1, branchId: subject.branchId, asOf: subject.observedAt, commandRequestId: subject.receipt.command.commandRequestId, tableSessionId: subject.receipt.command.tableSessionId, items: [transfer], nextCursor: null }, subject, { limit: 1 })
  valid(object(transfer) && isNoticeCopyCommandId(transfer.transferRequestId) && isCashHistoryId(transfer.sourceSessionId) && isCashHistoryId(transfer.destinationSessionId) && transfer.sourceSessionId !== transfer.destinationSessionId)
  valid([transfer.sourceVersion, transfer.destinationVersion].every(v => Number.isSafeInteger(v) && v > 0))
  const outgoing = transfer.sourceSessionId === subject.receipt.command.tableSessionId
  valid(transfer.direction === (outgoing ? 'Outgoing' : 'Incoming') && (outgoing || transfer.destinationSessionId === subject.receipt.command.tableSessionId))
}
function envelope(v: unknown, subject: CancelledBillDetail, transfer: CancelledTransferItem, fields: string[]): asserts v is Record<string, unknown> & { finalizationVersion: number; asOf: string } {
  validateCancelledTransferPrintReference(subject, transfer)
  valid(object(v) && exact(v, [...common, ...fields]) && v.schemaVersion === 1 && v.branchId === subject.branchId && v.commandRequestId === subject.receipt.command.commandRequestId && v.tableSessionId === subject.receipt.command.tableSessionId && v.transferRequestId === transfer.transferRequestId && isUtcTimestamp(v.asOf) && typeof v.finalizationVersion === 'number' && Number.isSafeInteger(v.finalizationVersion) && v.finalizationVersion === subject.receipt.tableVersion && (transfer.direction === 'Outgoing' ? transfer.sourceVersion : transfer.destinationVersion) < v.finalizationVersion)
}
export function parseCancelledTransferPrint(v: unknown, subject: CancelledBillDetail, transfer: CancelledTransferItem): CancelledTransferPrintEvidence {
  envelope(v, subject, transfer, ['transferEventId', 'jobs'])
  valid(typeof v.transferEventId === 'string' && /^TRF-\d{6,}$/.test(v.transferEventId) && Array.isArray(v.jobs) && v.jobs.length >= 1 && v.jobs.length <= 1001)
  const ids = new Set<string>(), stations = new Set<string | null>()
  const jobs = v.jobs.map(raw => {
    valid(object(raw) && typeof raw.printJobId === 'string')
    const item = parseTransferNoticeInspection(raw, transfer.transferRequestId, transfer.sourceSessionId, raw.printJobId)
    valid(item.transferEventId === v.transferEventId && !ids.has(item.printJobId) && !stations.has(item.targetStationId)); ids.add(item.printJobId); stations.add(item.targetStationId); return item
  })
  valid(stations.has(null))
  return Object.freeze({ schemaVersion: 1, branchId: subject.branchId, asOf: v.asOf, commandRequestId: subject.receipt.command.commandRequestId, tableSessionId: subject.receipt.command.tableSessionId, finalizationVersion: v.finalizationVersion, transferRequestId: transfer.transferRequestId, transferEventId: v.transferEventId, jobs: Object.freeze(jobs) })
}
export function parseCancelledTransferPrintAttempts(v: unknown, subject: CancelledBillDetail, transfer: CancelledTransferItem, proof: CancelledTransferPrintEvidence, jobId: string, query: CancelledTransferPrintQuery = {}): CancelledTransferPrintAttempts {
  const parent = parseCancelledTransferPrint(proof, subject, transfer), job = parent.jobs.find(j => j.printJobId === jobId); valid(job)
  envelope(v, subject, transfer, ['history']); valid(v.finalizationVersion === parent.finalizationVersion)
  const history = parseTransferNoticeAttempts(v.history, transfer.transferRequestId, transfer.sourceSessionId, jobId, query)
  valid(history.transferEventId === parent.transferEventId && history.targetStationId === job.targetStationId)
  return Object.freeze({ schemaVersion: 1, branchId: subject.branchId, asOf: v.asOf, commandRequestId: subject.receipt.command.commandRequestId, tableSessionId: subject.receipt.command.tableSessionId, finalizationVersion: parent.finalizationVersion, transferRequestId: transfer.transferRequestId, history })
}
