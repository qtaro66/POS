const { createNativeHistoryAcceptance } = require('./native-history-acceptance.cjs')
const legacy = require('./cancelled-bill-acceptance.cjs')

// Keep the existing 71-case identity intact and certify the newer search families too.
const search = [
  {
    "name": "Dates",
    "runner": "browser-cancelled-history-date.cjs",
    "wrapper": "Test-EdgeCancelledHistoryDate.ps1",
    "prefix": "CANCELLED_HISTORY_DATE_RESULT_JSON: ",
    "invariant": "CancelledHistoryDateInvariantsPreserved",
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
      "MalformedDate",
      "SourceFailure",
      "LateRead",
      "LatePage"
    ]
  },
  {
    "name": "AuditSearch",
    "runner": "browser-cancelled-audit-search.cjs",
    "wrapper": "Test-EdgeCancelledAuditSearch.ps1",
    "prefix": "CANCELLED_AUDIT_SEARCH_RESULT_JSON: ",
    "invariant": "CancelledAuditSearchInvariantsPreserved",
    "cases": [
      "Requester",
      "Approver",
      "Literal",
      "Combined",
      "AllDates",
      "Clear",
      "Empty",
      "Paging",
      "BranchRestart",
      "StaffIsolation",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "LatePage"
    ]
  },
  {
    "name": "OrderSearch",
    "runner": "browser-cancelled-order-search.cjs",
    "wrapper": "Test-EdgeCancelledOrderSearch.ps1",
    "prefix": "CANCELLED_ORDER_SEARCH_RESULT_JSON: ",
    "invariant": "CancelledOrderSearchInvariantsPreserved",
    "cases": [
      "Batch",
      "Line",
      "Station",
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
      "QueryIsolation"
    ]
  }
]
const definitions = [...legacy.suites.map(s => ({ ...s, wrapper: `Test-EdgeCancelledBill${s.name}.ps1` })), ...search]
module.exports = createNativeHistoryAcceptance(definitions, { name: 'CancelledHistoryAcceptance', manifestVersion: 1, label: 'Complete cancelled history acceptance' })
if (require.main === module) {
  try { process.exitCode = module.exports.main(process.argv.slice(2)) } catch (error) { console.error(error.message); process.exitCode = 1 }
}
