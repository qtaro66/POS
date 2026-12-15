const { createNativeHistoryAcceptance } = require('./native-history-acceptance.cjs')
const definitions = [
  {
    "name": "Dates",
    "runner": "browser-cash-date-scope.cjs",
    "wrapper": "Test-EdgeCashDateScope.ps1",
    "prefix": "CASH_DATE_SCOPE_RESULT_JSON: ",
    "invariant": "CashDateScopeInvariantsPreserved",
    "cases": [
      "Today",
      "ExactDate",
      "AllDates",
      "Combined",
      "Clear",
      "Paging",
      "Midnight",
      "BranchRestart",
      "StaffIsolation",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "LatePage",
      "Legacy"
    ]
  },
  {
    "name": "Attribution",
    "runner": "browser-cash-shift-search.cjs",
    "wrapper": "Test-EdgeCashShiftSearch.ps1",
    "prefix": "CASH_SHIFT_SEARCH_RESULT_JSON: ",
    "invariant": "CashShiftSearchInvariantsPreserved",
    "cases": [
      "Employee",
      "Store",
      "Shift",
      "Combined",
      "Clear",
      "Empty",
      "Paging",
      "BranchRestart",
      "StaffIsolation",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "LatePage",
      "Legacy"
    ]
  },
  {
    "name": "Paging",
    "runner": "browser-cash-history-paging.cjs",
    "wrapper": "Test-EdgeCashHistoryPaging.ps1",
    "prefix": "CASH_PAGING_RESULT_JSON: ",
    "invariant": "CashHistoryPagingInvariantsPreserved",
    "cases": [
      "Paging",
      "Filters",
      "Reload",
      "BranchRestart",
      "SourceFailure",
      "StaleRead",
      "OwnerReplacement"
    ]
  },
  {
    "name": "History",
    "runner": "browser-history.cjs",
    "wrapper": "Test-EdgeCashHistory.ps1",
    "prefix": "HISTORY_RESULT_JSON: ",
    "invariant": "CashHistoryInvariantsPreserved",
    "cases": [
      "Flow",
      "Filters",
      "PrintPaging",
      "Reload",
      "BranchRestart",
      "SourceFailure",
      "StaleRead"
    ]
  }
]
module.exports = createNativeHistoryAcceptance(definitions, { name: 'CashHistorySearchAcceptance', manifestVersion: 1, label: 'Cash history search acceptance' })
if (require.main === module) {
  try { process.exitCode = module.exports.main(process.argv.slice(2)) } catch (error) { console.error(error.message); process.exitCode = 1 }
}
