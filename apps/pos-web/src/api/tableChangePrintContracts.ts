import { parseTableChangeHistory, tableChangeReference, type TableChangeSubject, type TableChangePage, type TableChangeItem } from './tableChangeHistoryContracts.ts'
import { parseTransferNoticeInspection, type TransferNoticeInspection } from './transferNoticeContracts.ts'
import { parseTransferNoticeAttempts, validateTransferNoticeAttemptsQuery, type TransferNoticeAttemptsPage, type TransferNoticeAttemptsQuery } from './transferNoticeAttemptsContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
export type TableChangePrintQuery = TransferNoticeAttemptsQuery
export { validateTransferNoticeAttemptsQuery as validateTableChangePrintQuery }
export interface TableChangePrintEvidence extends Omit<TableChangePage, 'items' | 'nextCursor'> { readonly changeRequestId: string; readonly transferEventId: string; readonly jobs: readonly TransferNoticeInspection[] }
export interface TableChangePrintAttempts extends Omit<TableChangePrintEvidence, 'transferEventId' | 'jobs'> { readonly history: TransferNoticeAttemptsPage }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function valid(v: unknown): asserts v { if (!v) throw new Error('Invalid table change print evidence.') }
const common = ['schemaVersion', 'branchId', 'asOf', 'subjectKind', 'subjectRequestId', 'tableSessionId', 'boundaryVersion', 'paymentRequestId', 'changeRequestId']
export function validateTableChangePrintReference(subject: TableChangeSubject, change: TableChangeItem) {
  const root = tableChangeReference(subject)
  // Validate the complete selected immutable item without inventing a payment identity.
  parseTableChangeHistory({ schemaVersion: 1, branchId: root.branchId, asOf: change.committedAt, subjectKind: subject.kind, subjectRequestId: root.requestId, tableSessionId: root.session, boundaryVersion: root.version ?? change.tableVersion + 1, paymentRequestId: root.payment, items: [change], nextCursor: null }, subject)
}
function envelope(v: unknown, subject: TableChangeSubject, change: TableChangeItem, extra: string[]): asserts v is Record<string, unknown> & { asOf: string; boundaryVersion: number } {
  validateTableChangePrintReference(subject, change); const r = tableChangeReference(subject), fields = [...common, ...extra]
  valid(object(v) && Object.keys(v).length === fields.length && fields.every(k => Object.hasOwn(v, k)) && v.schemaVersion === 1 && v.branchId === r.branchId && v.subjectKind === subject.kind && v.subjectRequestId === r.requestId && v.tableSessionId === r.session && v.paymentRequestId === r.payment && v.changeRequestId === change.requestId && isUtcTimestamp(v.asOf) && typeof v.boundaryVersion === 'number' && Number.isSafeInteger(v.boundaryVersion) && v.boundaryVersion > change.tableVersion && (r.version === null || v.boundaryVersion === r.version))
}
export function parseTableChangePrint(v: unknown, subject: TableChangeSubject, change: TableChangeItem): TableChangePrintEvidence {
  envelope(v, subject, change, ['transferEventId', 'jobs']); valid(v.transferEventId === change.transferEventId && Array.isArray(v.jobs) && v.jobs.length >= 1 && v.jobs.length <= 1001)
  const root = tableChangeReference(subject), ids = new Set<string>(), stations = new Set<string | null>()
  const expected = new Set<string | null>([null, ...change.lines.filter(l => l.notifyQuantity > 0).map(l => l.productionStationId)])
  const jobs = v.jobs.map(raw => { valid(object(raw) && typeof raw.printJobId === 'string' && raw.printJobId.length <= 128); const j = parseTransferNoticeInspection(raw, change.requestId, root.session, raw.printJobId); valid(j.transferEventId === change.transferEventId && !ids.has(j.printJobId) && !stations.has(j.targetStationId) && expected.has(j.targetStationId)); ids.add(j.printJobId); stations.add(j.targetStationId); return j })
  valid(stations.size === expected.size)
  return Object.freeze({ schemaVersion: 1, branchId: root.branchId, asOf: v.asOf, subjectKind: subject.kind, subjectRequestId: root.requestId, tableSessionId: root.session, boundaryVersion: v.boundaryVersion, paymentRequestId: root.payment, changeRequestId: change.requestId, transferEventId: change.transferEventId, jobs: Object.freeze(jobs) })
}
export function parseTableChangePrintAttempts(v: unknown, subject: TableChangeSubject, change: TableChangeItem, proof: TableChangePrintEvidence, job: string, query: TableChangePrintQuery = {}): TableChangePrintAttempts {
  const parent = parseTableChangePrint(proof, subject, change), original = parent.jobs.find(j => j.printJobId === job); valid(original)
  envelope(v, subject, change, ['history']); valid(v.boundaryVersion === parent.boundaryVersion)
  const history = parseTransferNoticeAttempts(v.history, change.requestId, parent.tableSessionId, job, query)
  valid(history.transferEventId === change.transferEventId && history.targetStationId === original.targetStationId && (query.cursor === undefined || history.items.length > 0))
  return Object.freeze({ schemaVersion: 1, branchId: parent.branchId, asOf: v.asOf, subjectKind: subject.kind, subjectRequestId: parent.subjectRequestId, tableSessionId: parent.tableSessionId, boundaryVersion: parent.boundaryVersion, paymentRequestId: parent.paymentRequestId, changeRequestId: change.requestId, history })
}
