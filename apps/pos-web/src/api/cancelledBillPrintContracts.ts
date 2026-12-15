// Preserve paging-only scope; original-order filters cannot be dropped on these reads.
import { parseCashHistoryPrintEvidence, parseCashHistoryPrintAttempts, samePrintJobIdentity, type CashHistoryPrintEvidence, type CashHistoryPrintAttemptsPage, type CashHistoryPrintJob } from './cashHistoryPrintContracts.ts'
import { validateCancelledBillPagingQuery as validateCancelledBillOrderQuery, parseCancelledBillOrderDetail, type CancelledBillPagingQuery as CancelledBillOrderQuery, type CancelledBillOrderDetail } from './cancelledBillOrderContracts.ts'
import type { CancelledBillDetail } from './cancelledBillHistoryContracts.ts'
export type CancelledBillPrintEvidence = Readonly<Omit<CashHistoryPrintEvidence, 'cashRequestId'>> & { readonly commandRequestId: string }
export type CancelledBillPrintAttempts = Readonly<Omit<CashHistoryPrintAttemptsPage, 'cashRequestId'>> & { readonly commandRequestId: string }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function requireValue(v: unknown): asserts v { if (!v) throw new Error('Invalid cancelled bill print evidence.') }
const exact = (v: Record<string, unknown>, fields: string[]) => Object.keys(v).length === fields.length && fields.every(key => Object.hasOwn(v, key))
function freeze<T>(v: T): T { if (v && typeof v === 'object') { for (const item of Object.values(v)) freeze(item); Object.freeze(v) }; return v }
function envelope(v: unknown, subject: CancelledBillDetail, fields: string[]) {
  requireValue(object(v) && exact(v, ['schemaVersion', 'branchId', 'asOf', 'commandRequestId', 'tableSessionId', 'snapshotId', 'job', ...fields]) && v.commandRequestId === subject.receipt.command.commandRequestId)
  if (v.job !== null) requireValue(object(v.job) && exact(v.job, ['printJobId', 'requestId', 'snapshotId', 'productionStationId', 'status', 'attemptCount', 'createdAt', 'isReprint', 'originalPrintJobId']))
  const { commandRequestId, ...raw } = v; return { ...raw, cashRequestId: commandRequestId }
}
export function parseCancelledBillPrintEvidence(v: unknown, subject: CancelledBillDetail, original: CancelledBillOrderDetail): CancelledBillPrintEvidence {
  const order = parseCancelledBillOrderDetail(original, subject, original.snapshot.snapshotId)
  const raw = envelope(v, subject, []), { cashRequestId, ...value } = parseCashHistoryPrintEvidence(raw, subject.branchId, subject.receipt.command.commandRequestId, order.snapshot.snapshotId, order.snapshot)
  return freeze({ ...value, commandRequestId: cashRequestId })
}
export function parseCancelledBillPrintAttempts(v: unknown, subject: CancelledBillDetail, original: CancelledBillOrderDetail, job: CashHistoryPrintJob, query: CancelledBillOrderQuery): CancelledBillPrintAttempts {
  const order = parseCancelledBillOrderDetail(original, subject, original.snapshot.snapshotId)
  validateCancelledBillOrderQuery(query); const raw = envelope(v, subject, ['items', 'nextCursor'])
  requireValue(object(v) && Array.isArray(v.items)); for (const item of v.items) requireValue(object(item) && exact(item, ['printAttemptId', 'attemptNumber', 'status', 'automaticRetryAllowed', 'startedAt', 'firstByteAt', 'finishedAt']))
  const { cashRequestId, ...value } = parseCashHistoryPrintAttempts(raw, subject.branchId, subject.receipt.command.commandRequestId, order.snapshot.snapshotId, job.printJobId, query, order.snapshot)
  requireValue(samePrintJobIdentity(job, value.job) && (value.nextCursor === null || value.items.length === (query.limit ?? 20)))
  return freeze({ ...value, commandRequestId: cashRequestId })
}
