import type { StoreCashSummary, StoreCashTotals, StoreOperationContext, StoreShiftEntry } from '../api/storeLifecycleContracts.ts'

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

// Compare only the selected historical entry. The workspace's live totals belong to a different observation.
export function matchesShiftClosing(row: StoreShiftEntry, detail: StoreShiftEntry) {
  const a = row.closing, b = detail.closing
  return !!a && !!b && row.storeSessionId === detail.storeSessionId && row.shiftId === detail.shiftId &&
    a.storeSessionId === row.storeSessionId && a.shiftId === row.shiftId &&
    b.storeSessionId === row.storeSessionId && b.shiftId === row.shiftId &&
    row.openingCashAmount === detail.openingCashAmount && sameContext(row.opened, detail.opened) &&
    a.closesStore === b.closesStore && sameContext(a.context, b.context) &&
    a.expectedCashAmount === b.expectedCashAmount && a.actualCashAmount === b.actualCashAmount &&
    a.cashDifference === b.cashDifference && a.reconciliationStatus === b.reconciliationStatus &&
    (row.cashSummary === undefined || (row.cashSummary === null
      ? detail.cashSummary == null : !!detail.cashSummary && sameSummary(row.cashSummary, detail.cashSummary)))
}
