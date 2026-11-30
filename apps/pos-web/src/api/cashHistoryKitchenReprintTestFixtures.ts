import type { CashHistoryProductionItem, CashHistoryProductionLine } from './cashHistoryProductionContracts.ts'
import type { CashHistoryPrintJob } from './cashHistoryPrintContracts.ts'
import type { CashHistoryKitchenReprintItem, CashHistoryKitchenReprintPage, CashHistoryKitchenReprintAttemptsPage } from './cashHistoryKitchenReprintContracts.ts'
export const copyTime = '2026-11-28T01:00:00Z'
export const copySnapshot: CashHistoryProductionItem = { snapshotId: 'source/+1', orderBatchId: 'batch', submittedRequestId: 'submit', tableSessionId: 'session', tableId: 'ORIGINAL', productionStationId: 'station', submittedAt: copyTime, lineCount: 1, orderLineIds: ['line'] }
export const copyLine: CashHistoryProductionLine = { orderLineId: 'line', lineSequence: 1, displayName: 'Original line', quantity: 2, fulfillmentType: 'DineIn', comment: null, options: [] }
export const copyOriginalJob: CashHistoryPrintJob = { printJobId: 'original/+1', requestId: 'submit', snapshotId: copySnapshot.snapshotId, productionStationId: 'station', status: 'Unknown', attemptCount: 1, createdAt: copyTime, isReprint: false, originalPrintJobId: null }
export function copyEntry(number = 1): CashHistoryKitchenReprintItem {
  const id = '00000000-0000-0000-0000-' + String(number).padStart(12, '0')
  return { receipt: { schemaVersion: 1, branchId: 'branch', requestId: id, cashRequestId: 'cash/+1', tableSessionId: 'session', orderBatchId: 'batch', orderLineId: 'line', originalSnapshotId: copySnapshot.snapshotId, originalPrintJobId: copyOriginalJob.printJobId, reprintSnapshotId: `branch:${id}:kitchen-reprint-snapshot:1`, reprintPrintJobId: `branch:${id}:kitchen-reprint-print:1`, productionStationId: 'station', queuedAt: copyTime }, requesterEmployeeId: 'requester', approverEmployeeId: 'approver', deviceId: 'device', reason: '<b>Recorded reason</b>\noriginal', status: 'Unknown', attemptCount: 3 }
}
export function copyPage(items = [copyEntry()], nextCursor: string | null = null): CashHistoryKitchenReprintPage { return { schemaVersion: 1, branchId: 'branch', asOf: copyTime, cashRequestId: 'cash/+1', tableSessionId: 'session', snapshotId: copySnapshot.snapshotId, items, nextCursor } }
export function copyAttempts(entry = copyEntry(), nextCursor: string | null = null): CashHistoryKitchenReprintAttemptsPage { return { ...copyPage([], nextCursor), entry, items: [{ printAttemptId: 'attempt3', attemptNumber: 3, status: 'Unknown', automaticRetryAllowed: false, startedAt: copyTime, firstByteAt: copyTime, finishedAt: copyTime }] } }
