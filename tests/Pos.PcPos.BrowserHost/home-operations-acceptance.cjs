const { createNativeHistoryAcceptance } = require('./native-history-acceptance.cjs')
const definitions = [
  {
    "name": "Floor",
    "runner": "browser-home-floor.cjs",
    "wrapper": "Test-EdgeHomeFloorPlan.ps1",
    "prefix": "HOME_FLOOR_RESULT_JSON: ",
    "invariant": "HomeFloorPlanInvariantsPreserved",
    "cases": [
      "HomeCounts",
      "Available",
      "Ordering",
      "Zone",
      "Search",
      "Clear",
      "Empty",
      "Refresh",
      "BranchRestart",
      "StaffIsolation",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "Selection"
    ]
  },
  {
    "name": "Cash",
    "runner": "browser-home-cash-summary.cjs",
    "wrapper": "Test-EdgeHomeCashSummary.ps1",
    "prefix": "HOME_CASH_SUMMARY_RESULT_JSON: ",
    "invariant": "HomeCashSummaryInvariantsPreserved",
    "cases": [
      "Current",
      "MultiShift",
      "Empty",
      "Refresh",
      "BranchRestart",
      "StaffIsolation",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "Midnight",
      "Precision",
      "Scope",
      "NoQuery",
      "ReadOnly"
    ]
  },
  {
    "name": "Store",
    "runner": "browser-home-store-overview.cjs",
    "wrapper": "Test-EdgeHomeStoreOverview.ps1",
    "prefix": "HOME_STORE_OVERVIEW_RESULT_JSON: ",
    "invariant": "HomeStoreOverviewInvariantsPreserved",
    "cases": [
      "Active",
      "NoShift",
      "Closed",
      "NotOpened",
      "Refresh",
      "Navigation",
      "BranchRestart",
      "StaffIsolation",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "PreviousDay",
      "Duration",
      "Privacy"
    ]
  },
  {
    "name": "Payment",
    "runner": "browser-home-payment-attention.cjs",
    "wrapper": "Test-EdgeHomePaymentAttention.ps1",
    "prefix": "HOME_PAYMENT_ATTENTION_RESULT_JSON: ",
    "invariant": "HomePaymentAttentionInvariantsPreserved",
    "cases": [
      "Current",
      "Mixed",
      "Empty",
      "Refresh",
      "Navigation",
      "BranchRestart",
      "StaffIsolation",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "Search",
      "Clear",
      "StateChange",
      "Privacy"
    ]
  },
  {
    "name": "Cancellation",
    "runner": "browser-home-cancellation-isolation.cjs",
    "wrapper": "Test-EdgeHomeCancellationIsolation.ps1",
    "prefix": "HOME_CANCELLATION_ISOLATION_RESULT_JSON: ",
    "invariant": "HomeCancellationIsolationInvariantsPreserved",
    "cases": [
      "Requested",
      "Inspection",
      "Record",
      "Confirm",
      "Reject",
      "Cancel",
      "Lock",
      "BusyReject",
      "OwnerSwitch",
      "LateRead",
      "Malformed",
      "SourceFailure",
      "Refresh",
      "Empty"
    ]
  },
  {
    "name": "CancellationTarget",
    "runner": "browser-home-cancellation-target.cjs",
    "wrapper": "Test-EdgeHomeCancellationTarget.ps1",
    "prefix": "HOME_CANCELLATION_TARGET_RESULT_JSON: ",
    "invariant": "HomeCancellationTargetInvariantsPreserved",
    "cases": [
      "Target",
      "StatusFilter",
      "SelectedDetail",
      "Reject",
      "Confirm",
      "UnknownReject",
      "Missing",
      "Reused",
      "ListFailure",
      "DetailFailure",
      "OwnerChange",
      "LateList",
      "LateDetail",
      "Privacy"
    ]
  },
  {
    "name": "PrintTarget",
    "runner": "browser-home-print-target.cjs",
    "wrapper": "Test-EdgeHomePrintTarget.ps1",
    "prefix": "HOME_PRINT_TARGET_RESULT_JSON: ",
    "invariant": "HomePrintTargetInvariantsPreserved",
    "cases": [
      "Original",
      "Generic",
      "Refresh",
      "Failure",
      "Malformed",
      "Missing",
      "LinkMismatch",
      "NextPage",
      "LateHome",
      "LateSystem",
      "OwnerChange",
      "Lock",
      "CountCap",
      "Privacy"
    ]
  },
  {
    "name": "Refresh",
    "runner": "browser-home-summary-refresh.cjs",
    "wrapper": "Test-EdgeHomeSummaryRefresh.ps1",
    "prefix": "HOME_SUMMARY_REFRESH_RESULT_JSON: ",
    "invariant": "HomeSummaryRefreshInvariantsPreserved",
    "cases": [
      "Refresh",
      "PrintFailure",
      "CloudFailure",
      "ReadinessFailure",
      "TableFailure",
      "LatePrint",
      "LateCloud",
      "LateReadiness",
      "Inspection",
      "BusyInspection",
      "OwnerChange",
      "Lock",
      "Draft",
      "Privacy"
    ]
  },
  {
    "name": "Operational",
    "runner": "browser-home-operational-totals.cjs",
    "wrapper": "Test-EdgeHomeOperationalTotals.ps1",
    "prefix": "HOME_OPERATIONAL_TOTALS_RESULT_JSON: ",
    "invariant": "HomeOperationalTotalsInvariantsPreserved",
    "cases": [
      "Current",
      "Empty",
      "Confirmed",
      "Pending",
      "Rejected",
      "Carryover",
      "Midnight",
      "Precision",
      "Scope",
      "Failure",
      "Malformed",
      "LateRead",
      "OwnerChange",
      "ReadOnly"
    ]
  }
]
module.exports = createNativeHistoryAcceptance(definitions, { name: 'HomeOperationsAcceptance', manifestVersion: 1, label: 'Home operations acceptance' })
if (require.main === module) {
  try { process.exitCode = module.exports.main(process.argv.slice(2)) } catch (error) { console.error(error.message); process.exitCode = 1 }
}
