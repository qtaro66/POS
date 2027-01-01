import type { ClosingReportDetail, ClosingReportItem, ClosingReportPage } from '../api/closingReportWorkspaceContracts.ts'
import type { StoreCashSummary, StoreCashTotals, StoreOperationContext, StoreShiftEntry, StoreWorkspace } from '../api/storeLifecycleContracts.ts'

// Both contexts use validated UTC timestamps with up to seven fractional digits.
const instant = (value: string) => value.replace(/\+00:00$/, 'Z').replace(/(?:\.(\d{1,7}))?Z$/,
  (_, fraction: string | undefined) => '.' + (fraction ?? '').padEnd(7, '0') + 'Z')

export function sameRecordedTime(left: string, right: string) {
  return instant(left) === instant(right)
}

function sameContext(a: StoreOperationContext, b: StoreOperationContext) {
  return a.employeeId === b.employeeId && a.deviceId === b.deviceId && a.branchLocalDate === b.branchLocalDate &&
    sameRecordedTime(a.occurredAt, b.occurredAt)
}

function sameTotals(a: StoreCashTotals | null, b: StoreCashTotals | null) {
  if (!a || !b) return a === b
  if (a.receiptCount !== b.receiptCount || a.appliedCashAmount !== b.appliedCashAmount) return false
  const left = a.financials, right = b.financials
  if (!left || !right) return !left && !right
  return left.itemGrossAmount === right.itemGrossAmount && left.lineDiscountAmount === right.lineDiscountAmount &&
    left.billDiscountAmount === right.billDiscountAmount && left.serviceChargeAmount === right.serviceChargeAmount &&
    left.totalBeforeRounding === right.totalBeforeRounding && left.roundingAdjustment === right.roundingAdjustment &&
    left.amountDue === right.amountDue && left.vatInclusiveAmount === right.vatInclusiveAmount &&
    left.amountBeforeVat === right.amountBeforeVat
}

function sameSummary(a: StoreCashSummary, b: StoreCashSummary) {
  return a.source === b.source && sameTotals(a.shift, b.shift) && sameTotals(a.store, b.store) &&
    a.tables?.openTableCount === b.tables?.openTableCount &&
    a.tables?.awaitingPaymentTableCount === b.tables?.awaitingPaymentTableCount &&
    a.tables?.partiallyPaidTableCount === b.tables?.partiallyPaidTableCount
}

function sameClosing(row: StoreShiftEntry, b: StoreShiftEntry['closing']) {
  const a = row.closing
  return !!a && !!b && a.storeSessionId === row.storeSessionId && a.shiftId === row.shiftId &&
    b.storeSessionId === row.storeSessionId && b.shiftId === row.shiftId &&
    a.closesStore === b.closesStore && sameContext(a.context, b.context) &&
    a.expectedCashAmount === b.expectedCashAmount && a.actualCashAmount === b.actualCashAmount &&
    a.cashDifference === b.cashDifference && a.reconciliationStatus === b.reconciliationStatus
}

function matchesCapturedCash(row: StoreShiftEntry, cash: StoreShiftEntry['cashSummary']) {
  if (row.cashSummary === undefined) return true
  return row.cashSummary === null ? cash == null : !!cash && sameSummary(row.cashSummary, cash)
}

// Compare only the selected historical entry. The workspace's live totals belong to a different observation.
export function matchesShiftClosing(row: StoreShiftEntry, detail: StoreShiftEntry) {
  return row.storeSessionId === detail.storeSessionId && row.shiftId === detail.shiftId &&
    row.openingCashAmount === detail.openingCashAmount && sameContext(row.opened, detail.opened) &&
    sameClosing(row, detail.closing) && matchesCapturedCash(row, detail.cashSummary)
}

export interface TimelineReportSource {
  branchId: string
  store: StoreWorkspace['stores'][number]
  shift: StoreShiftEntry
}

function matchesTimelineItem(item: ClosingReportItem, { store, shift }: TimelineReportSource) {
  return !!shift.closing && item.storeSessionId === store.storeSessionId && item.businessDate === store.businessDate &&
    item.shiftId === shift.shiftId && item.operation === (shift.closing.closesStore ? 'CloseStore' : 'CloseShift')
}

export function matchesTimelinePage(page: ClosingReportPage, source: TimelineReportSource) {
  return page.branchId === source.branchId && page.items.every(item => matchesTimelineItem(item, source))
}

export function matchesTimelineReport(detail: ClosingReportDetail, source: TimelineReportSource) {
  const { store, shift, branchId } = source
  const { snapshot, lifecycle } = detail
  if (detail.branchId !== branchId || !matchesTimelineItem(detail.report, source) ||
      !sameClosing(shift, snapshot.closing) || !matchesCapturedCash(shift, snapshot.cashSummary)) return false
  if (!lifecycle) return true

  // A saved lifecycle ends at this close. Later shifts and current delivery status may have changed.
  const index = store.shifts.findIndex(entry => entry.shiftId === shift.shiftId)
  return index >= 0 && lifecycle.shifts.length === index + 1 && lifecycle.branchId === branchId &&
    lifecycle.storeSessionId === store.storeSessionId && lifecycle.businessDate === store.businessDate &&
    lifecycle.closingShiftId === shift.shiftId && lifecycle.requestId === snapshot.requestId &&
    lifecycle.closesStore === shift.closing?.closesStore && lifecycle.openingCashAmount === store.openingCashAmount &&
    sameContext(lifecycle.opened, store.opened) && lifecycle.shifts.every((saved, position) => {
      const entry = store.shifts[position]
      return saved.shiftId === entry.shiftId && saved.openingCashAmount === entry.openingCashAmount &&
        sameContext(saved.opened, entry.opened) && sameClosing(entry, saved.closing)
    })
}
