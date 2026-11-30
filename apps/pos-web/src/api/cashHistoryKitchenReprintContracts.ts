import { isCashHistoryId } from './cashHistoryContracts.ts'
import { isProductionSnapshotId, type CashHistoryProductionItem, type CashHistoryProductionLine } from './cashHistoryProductionContracts.ts'
import type { CashHistoryPrintJob, CashHistoryPrintAttempt } from './cashHistoryPrintContracts.ts'
import { isKitchenReprintCommandId, isKitchenReprintReason, parseKitchenReprintStatus, type KitchenReprintReceipt, type KitchenReprintStatus } from './kitchenReprintContracts.ts'
import { isUtcTimestamp } from './printAttentionContracts.ts'

export interface CashHistoryKitchenReprintQuery { limit?: number; cursor?: string }
export interface CashHistoryKitchenReprintItem {
  receipt: KitchenReprintReceipt; requesterEmployeeId: string; approverEmployeeId: string; deviceId: string; reason: string
  status: KitchenReprintStatus['status']; attemptCount: number
}
export interface CashHistoryKitchenReprintPage {
  schemaVersion: 1; branchId: string; asOf: string; cashRequestId: string; tableSessionId: string; snapshotId: string
  items: CashHistoryKitchenReprintItem[]; nextCursor: string | null
}
export interface CashHistoryKitchenReprintAttemptsPage extends Omit<CashHistoryKitchenReprintPage, 'items'> {
  entry: CashHistoryKitchenReprintItem; items: CashHistoryPrintAttempt[]
}
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const cursor = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,4096}$/.test(v)
function invalid(): never { throw new Error('Invalid kitchen copy history.') }
export function validateCashHistoryKitchenReprintQuery(query: CashHistoryKitchenReprintQuery) {
  if (!object(query) || Object.keys(query).some(key => !['limit', 'cursor'].includes(key)) ||
    query.limit !== undefined && (typeof query.limit !== 'number' || !Number.isInteger(query.limit) || query.limit < 1 || query.limit > 50) ||
    query.cursor !== undefined && !cursor(query.cursor)) invalid()
}
export function parseCashHistoryKitchenReprintPage(value: unknown, branchId: string, requestId: string, snapshotId: string,
  query: CashHistoryKitchenReprintQuery = {}, original?: CashHistoryProductionItem, originalJob?: CashHistoryPrintJob,
  lines?: readonly CashHistoryProductionLine[]): CashHistoryKitchenReprintPage {
  validateCashHistoryKitchenReprintQuery(query)
  if (!isCashHistoryId(branchId) || !isCashHistoryId(requestId) || !isProductionSnapshotId(snapshotId) || !object(value) ||
    value.schemaVersion !== 1 || value.branchId !== branchId || value.cashRequestId !== requestId || value.snapshotId !== snapshotId ||
    !isCashHistoryId(value.tableSessionId) || !isUtcTimestamp(value.asOf) || !Array.isArray(value.items) || value.items.length > (query.limit ?? 20) ||
    !(value.nextCursor === null || cursor(value.nextCursor)) || value.nextCursor !== null && value.items.length === 0 ||
    original && (original.snapshotId !== snapshotId || original.tableSessionId !== value.tableSessionId)) invalid()
  const items = value.items.map(raw => {
    if (!object(raw) || !object(raw.receipt) || !isKitchenReprintCommandId(raw.receipt.requestId) ||
      !isCashHistoryId(raw.requesterEmployeeId) || !isCashHistoryId(raw.approverEmployeeId) || !isCashHistoryId(raw.deviceId) || !isKitchenReprintReason(raw.reason)) invalid()
    const observed = parseKitchenReprintStatus({ schemaVersion: 1, branchId, asOf: value.asOf, receipt: raw.receipt, status: raw.status, attemptCount: raw.attemptCount }, branchId, raw.receipt.requestId)
    const receipt = observed.receipt
    if (receipt.cashRequestId !== requestId || receipt.originalSnapshotId !== snapshotId || receipt.tableSessionId !== value.tableSessionId ||
      original && (receipt.orderBatchId !== original.orderBatchId || receipt.productionStationId !== original.productionStationId || !original.orderLineIds.includes(receipt.orderLineId)) ||
      originalJob && (receipt.originalPrintJobId !== originalJob.printJobId || originalJob.snapshotId !== snapshotId || originalJob.productionStationId !== receipt.productionStationId || originalJob.isReprint || originalJob.originalPrintJobId !== null || original && originalJob.requestId !== original.submittedRequestId) ||
      lines && !lines.some(line => line.orderLineId === receipt.orderLineId)) invalid()
    return { receipt, requesterEmployeeId: raw.requesterEmployeeId, approverEmployeeId: raw.approverEmployeeId, deviceId: raw.deviceId,
      reason: raw.reason, status: observed.status, attemptCount: observed.attemptCount }
  })
  if (new Set(items.map(item => item.receipt.requestId)).size !== items.length ||
    new Set(items.map(item => item.receipt.reprintPrintJobId)).size !== items.length ||
    new Set(items.map(item => item.receipt.reprintSnapshotId)).size !== items.length) invalid()
  return { schemaVersion: 1, branchId, cashRequestId: requestId, tableSessionId: value.tableSessionId, snapshotId, asOf: value.asOf, items, nextCursor: value.nextCursor }
}

const instant = (value: string) => value.replace(/\+00:00$/, 'Z').replace(/(?:\.(\d{1,7}))?Z$/, (_match, fraction: string | undefined) => '.' + (fraction ?? '').padEnd(7, '0') + 'Z')
export function sameKitchenReprintHistoryEntry(a: CashHistoryKitchenReprintItem, b: CashHistoryKitchenReprintItem) {
  return JSON.stringify({ ...a.receipt, queuedAt: instant(a.receipt.queuedAt) }) === JSON.stringify({ ...b.receipt, queuedAt: instant(b.receipt.queuedAt) }) &&
    a.requesterEmployeeId === b.requesterEmployeeId && a.approverEmployeeId === b.approverEmployeeId && a.deviceId === b.deviceId && a.reason === b.reason
}
export function parseCashHistoryKitchenReprintAttempts(value: unknown, branchId: string, requestId: string, snapshotId: string, commandId: string,
  query: CashHistoryKitchenReprintQuery = {}, original?: CashHistoryProductionItem, originalJob?: CashHistoryPrintJob,
  lines?: readonly CashHistoryProductionLine[], expected?: CashHistoryKitchenReprintItem): CashHistoryKitchenReprintAttemptsPage {
  if (!object(value) || !isKitchenReprintCommandId(commandId)) invalid()
  const subject = parseCashHistoryKitchenReprintPage({ ...value, items: [value.entry], nextCursor: null }, branchId, requestId, snapshotId, query, original, originalJob, lines)
  const entry = subject.items[0]
  if (entry.receipt.requestId !== commandId || expected && !sameKitchenReprintHistoryEntry(entry, expected) || !Array.isArray(value.items) ||
    value.items.length > (query.limit ?? 20) || !(value.nextCursor === null || cursor(value.nextCursor)) || value.nextCursor !== null && value.items.length === 0) invalid()
  const items = value.items.map(raw => {
    if (!object(raw) || !isProductionSnapshotId(raw.printAttemptId) || !Number.isInteger(raw.attemptNumber) || (raw.attemptNumber as number) < 1 ||
      (raw.attemptNumber as number) > entry.attemptCount || !['Connecting', 'Dispatching', 'PrintDispatched', 'Failed', 'Unknown'].includes(raw.status as string) ||
      typeof raw.automaticRetryAllowed !== 'boolean' || !isUtcTimestamp(raw.startedAt) || !(raw.firstByteAt === null || isUtcTimestamp(raw.firstByteAt)) ||
      !(raw.finishedAt === null || isUtcTimestamp(raw.finishedAt))) invalid()
    const terminal = ['PrintDispatched', 'Failed', 'Unknown'].includes(raw.status as string)
    if (terminal !== (raw.finishedAt !== null) || ['Dispatching', 'PrintDispatched'].includes(raw.status as string) && raw.firstByteAt === null ||
      ['Connecting', 'Failed'].includes(raw.status as string) && raw.firstByteAt !== null || raw.automaticRetryAllowed && (raw.status !== 'Failed' || raw.firstByteAt !== null)) invalid()
    return { printAttemptId: raw.printAttemptId, attemptNumber: raw.attemptNumber as number, status: raw.status as CashHistoryPrintAttempt['status'],
      automaticRetryAllowed: raw.automaticRetryAllowed, startedAt: raw.startedAt, firstByteAt: raw.firstByteAt, finishedAt: raw.finishedAt }
  })
  if (new Set(items.map(item => item.printAttemptId)).size !== items.length || new Set(items.map(item => item.attemptNumber)).size !== items.length) invalid()
  return { ...subject, entry, items, nextCursor: value.nextCursor }
}
