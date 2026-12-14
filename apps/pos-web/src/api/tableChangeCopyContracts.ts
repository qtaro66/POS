import { parseRecordedNoticeCopy as parseTableChangeCopyItem, recordedNoticeCopyAuditKeys, type RecordedNoticeCopy } from './recordedNoticeCopyContracts.ts'
export { parseRecordedNoticeCopy as parseTableChangeCopyItem } from './recordedNoticeCopyContracts.ts'
import type { TableChangeSubject, TableChangeItem } from './tableChangeHistoryContracts.ts'
import { parseTableChangePrint, type TableChangePrintEvidence } from './tableChangePrintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'
import { type TransferNoticeInspection } from './transferNoticeContracts.ts'
import { parseTransferNoticeAttempts, validateTransferNoticeAttemptsQuery, type TransferNoticeAttemptsQuery, type TransferNoticeAttemptsPage } from './transferNoticeAttemptsContracts.ts'

export type TableChangeCopyQuery = TransferNoticeAttemptsQuery
export const validateTableChangeCopyQuery = validateTransferNoticeAttemptsQuery
export type TableChangeCopyItem = RecordedNoticeCopy
interface Envelope { readonly schemaVersion: 1; readonly branchId: string; readonly asOf: string; readonly subjectKind: TableChangeSubject['kind']; readonly subjectRequestId: string; readonly tableSessionId: string; readonly boundaryVersion: number; readonly paymentRequestId: string | null; readonly changeRequestId: string; readonly originalPrintJobId: string }
export interface TableChangeCopiesPage extends Envelope { readonly transferEventId: string; readonly targetStationId: string | null; readonly totalCount: number; readonly items: readonly TableChangeCopyItem[]; readonly nextCursor: string | null }
export interface TableChangeCopyAttempts extends Envelope { readonly copy: TableChangeCopyItem; readonly history: TransferNoticeAttemptsPage }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
function valid(v: unknown): asserts v { if (!v) throw new Error('Invalid table change copy history.') }
const exact = (v: Record<string, unknown>, names: string[]) => Object.keys(v).length === names.length && names.every(n => Object.hasOwn(v, n))
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 2147483647
const keys = ['schemaVersion', 'branchId', 'asOf', 'subjectKind', 'subjectRequestId', 'tableSessionId', 'boundaryVersion', 'paymentRequestId', 'changeRequestId', 'originalPrintJobId']
const auditKeys = recordedNoticeCopyAuditKeys
function root(v: unknown, subject: TableChangeSubject, transfer: TableChangeItem, proof: TableChangePrintEvidence, jobId: string, extras: string[]): { envelope: Envelope; original: TransferNoticeInspection } {
  const parent = parseTableChangePrint(proof, subject, transfer), original = parent.jobs.find(j => j.printJobId === jobId); valid(original)
  valid(object(v) && exact(v, [...keys, ...extras]) && v.schemaVersion === 1 && v.branchId === parent.branchId && v.subjectKind === parent.subjectKind && v.subjectRequestId === parent.subjectRequestId && v.paymentRequestId === parent.paymentRequestId && v.tableSessionId === parent.tableSessionId && v.boundaryVersion === parent.boundaryVersion && v.changeRequestId === parent.changeRequestId && v.originalPrintJobId === jobId && isUtcTimestamp(v.asOf))
  return { envelope: { schemaVersion: 1, branchId: parent.branchId, asOf: v.asOf, subjectKind: parent.subjectKind, subjectRequestId: parent.subjectRequestId, tableSessionId: parent.tableSessionId, boundaryVersion: parent.boundaryVersion, paymentRequestId: parent.paymentRequestId, changeRequestId: parent.changeRequestId, originalPrintJobId: jobId }, original }
}
export function parseTableChangeCopies(v: unknown, subject: TableChangeSubject, transfer: TableChangeItem, proof: TableChangePrintEvidence, job: string, query: TableChangeCopyQuery = {}): TableChangeCopiesPage {
  const validated = validateTableChangeCopyQuery(query), { envelope, original } = root(v, subject, transfer, proof, job, ['transferEventId', 'targetStationId', 'totalCount', 'items', 'nextCursor'])
  valid(object(v) && v.transferEventId === original.transferEventId && v.targetStationId === original.targetStationId && count(v.totalCount) && Array.isArray(v.items) && v.items.length <= validated.limit && v.items.length <= v.totalCount && (v.nextCursor === null || typeof v.nextCursor === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(v.nextCursor) && v.nextCursor !== validated.cursor && v.items.length === validated.limit && v.totalCount > v.items.length) && (validated.cursor !== undefined || (v.totalCount === 0 || v.items.length > 0) && (v.nextCursor !== null || v.items.length === v.totalCount)))
  valid(validated.cursor === undefined || v.items.length > 0)
  const items = v.items.map(raw => parseTableChangeCopyItem(raw, original)); valid(new Set(items.map(i => i.commandRequestId)).size === items.length && new Set(items.map(i => i.reprintPrintJobId)).size === items.length)
  return Object.freeze({ ...envelope, transferEventId: original.transferEventId, targetStationId: original.targetStationId, totalCount: v.totalCount, items: Object.freeze(items), nextCursor: v.nextCursor as string | null })
}
export function parseTableChangeCopyAttempts(v: unknown, subject: TableChangeSubject, transfer: TableChangeItem, proof: TableChangePrintEvidence, job: string, selected: TableChangeCopyItem, query: TableChangeCopyQuery = {}): TableChangeCopyAttempts {
  const { envelope, original } = root(v, subject, transfer, proof, job, ['copy', 'history']), prior = parseTableChangeCopyItem(selected, original)
  valid(object(v)); const copy = parseTableChangeCopyItem(v.copy, original); valid(auditKeys.every(k => copy[k] === prior[k]))
  const history = parseTransferNoticeAttempts(v.history, original.requestId, original.tableSessionId, copy.reprintPrintJobId, query)
  valid(history.transferEventId === original.transferEventId && history.targetStationId === original.targetStationId && history.totalCount <= copy.attemptCount && (query.cursor !== undefined || history.totalCount === copy.attemptCount))
  valid(query.cursor === undefined || history.items.length > 0)
  return Object.freeze({ ...envelope, copy, history })
}
