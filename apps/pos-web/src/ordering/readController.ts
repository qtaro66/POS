import { systemRead } from '../shell/systemReadDeadline.ts'
import type { cashRecovery } from './cashRecovery.ts'
import type { createOrderingClient } from '../api/orderingClient.ts'
import type { ActiveTables, SessionDetail } from '../api/orderingContracts.ts'

export type OrderingReadClient = { cashRecovery?: ReturnType<typeof cashRecovery> } & Pick<ReturnType<typeof createOrderingClient>, 'activeTables' | 'sessionDetail'> & Partial<Pick<ReturnType<typeof createOrderingClient>, 'employeeId' | 'homeCashSummary' | 'homeOperationalTotals' | 'floorPlan' | 'cancelledTransferPrint' | 'cancelledTransferPrintAttempts' | 'cancelledTransferCopies' | 'cancelledTransferCopyAttempts' | 'cancelledBillPrintEvidence' | 'cancelledBillPrintAttempts' | 'cancelledBillOrders' | 'cancelledBillOrderDetail' | 'tableChangeCopies' | 'tableChangeCopyAttempts' | 'tableChangePrint' | 'tableChangePrintAttempts' | 'tableChangeHistory' | 'cancelledBillTransfers' | 'cancelledBillDraftPrices' | 'cancelledBillAdjustments' | 'cancelledBillEvents' | 'cancelledBills' | 'cancelledBillDetail' | 'kitchenReprintScope' | 'kitchenReprint' | 'kitchenReprintStatus' | 'cashHistoryKitchenReprints' | 'cashHistoryKitchenReprintAttempts' | 'cashHistoryPrintEvidence' | 'cashHistoryPrintAttempts' | 'cashHistoryShiftContext' | 'cashHistoryReceiptEvidence' | 'cashHistoryReceiptPreview' | 'cashHistoryProductionOrders' | 'cashHistoryProductionOrderDetail' | 'cashTransferCopies' | 'cashTransferCopyAttempts' | 'cashTransferPrint' | 'cashTransferPrintAttempts' | 'cashTransfers' | 'cashPriceHistory' | 'cashHistoryEvents' | 'cashHistory' | 'cashHistoryDetail' | 'dataSyncStatus' | 'dataSentStatus' | 'deliveryOverview' | 'printAttention' | 'cloudOutboxStatus' | 'cloudReplayStatus' | 'printerInventory' | 'manualDrawerAuditRequestDelivery' | 'manualDrawerAuditDelivery' | 'manualDrawerAuditDeliveryScope' | 'manualDrawerHistory' | 'manualDrawerHistoryScope' | 'manualDrawerReadiness' | 'manualDrawerReadinessScope' | 'branchReadiness' | 'cashStep' | 'testCashCycle' | 'testCashShiftStatus' | 'simulateReceipt' | 'cancellationQueue' | 'queueCancellationInspection' | 'recordCancellationProduction' | 'rejectCancellation' | 'confirmCancellation' | 'soldOut' | 'adjustSoldOut' | 'refreshEmployeePermissions' | 'scope' | 'closingReports' | 'closingReportDetail' | 'closingReportDelivery' | 'closingReportQueueStatus' | 'storeLifecycleWorkspace' | 'storeShiftClosing' | 'storeLifecycleCurrent' | 'storeLifecycleCommand' | 'storeLifecycleRequestStatus' | 'retireStoreLifecycleRequest'>>
export interface OrderingReadState {
  readonly tablesPhase: 'idle' | 'loading' | 'ready' | 'unavailable'
  readonly tables: ActiveTables['sessions']
  readonly selectedSessionId: string | null
  readonly detailPhase: 'idle' | 'loading' | 'ready' | 'unavailable' | 'notFound'
  readonly detail: SessionDetail | null
}

/** Read-only coordinator. Every refresh invalidates old financial content before awaiting the server. */
export function createOrderingReadController(client: OrderingReadClient) {
  let state: OrderingReadState = { tablesPhase: 'idle', tables: [], selectedSessionId: null, detailPhase: 'idle', detail: null }
  const listeners = new Set<() => void>()
  let active = true
  let tablesEpoch = 0, detailEpoch = 0
  let tablesAbort: AbortController | undefined, detailAbort: AbortController | undefined
  function update(patch: Partial<OrderingReadState>) { state = { ...state, ...patch }; for (const listener of listeners) listener() }
  // Replacement and disposal advance the epoch. A deadline abort still belongs to this read.
  function cancelDetail() { detailEpoch++; detailAbort?.abort() }
  async function selectSession(sessionId: string) {
    if (!active || state.tablesPhase !== 'ready' || !state.tables.some(table => table.tableSessionId === sessionId)) return
    cancelDetail()
    const epoch = detailEpoch, abort = new AbortController()
    detailAbort = abort
    update({ selectedSessionId: sessionId, detailPhase: 'loading', detail: null })
    try {
      const result = await systemRead(abort, () => client.sessionDetail(sessionId, abort.signal))
      if (epoch !== detailEpoch || abort.signal.aborted) return
      if (result.kind === 'ok') update({ detailPhase: 'ready', detail: result.value })
      else update({ detailPhase: result.kind === 'notFound' ? 'notFound' : 'unavailable', detail: null })
    } catch {
      if (epoch === detailEpoch) update({ detailPhase: 'unavailable', detail: null })
    }
  }
  async function loadTables(selected: string | null) {
    if (!active) return
    tablesEpoch++; tablesAbort?.abort(); cancelDetail()
    const epoch = tablesEpoch, abort = new AbortController()
    tablesAbort = abort
    update({ tablesPhase: 'loading', tables: [], selectedSessionId: selected, detailPhase: selected ? 'loading' : 'idle', detail: null })
    try {
      const result = await systemRead(abort, () => client.activeTables(abort.signal))
      if (epoch !== tablesEpoch || abort.signal.aborted) return
      if (result.kind !== 'ok') { update({ tablesPhase: 'unavailable', detailPhase: 'unavailable', detail: null }); return }
      update({ tablesPhase: 'ready', tables: result.value.sessions })
      if (epoch !== tablesEpoch || abort.signal.aborted) return
      if (selected && result.value.sessions.some(table => table.tableSessionId === selected)) await selectSession(selected)
      else update({ selectedSessionId: null, detailPhase: selected ? 'notFound' : 'idle', detail: null })
    } catch {
      if (epoch === tablesEpoch) update({ tablesPhase: 'unavailable', detailPhase: 'unavailable', detail: null })
    }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    refresh() { active = true; return loadTables(state.selectedSessionId) },
    refreshAfterAction() { return loadTables(state.selectedSessionId) },
    returnToFloor() { return loadTables(null) },
    openSession(sessionId: string) { return loadTables(sessionId) },
    isActive: () => active, selectSession,
    cancel() { active = false; tablesEpoch++; tablesAbort?.abort(); cancelDetail() },
  }
}
