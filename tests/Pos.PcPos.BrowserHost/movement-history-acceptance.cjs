const { createNativeHistoryAcceptance } = require('./native-history-acceptance.cjs')
const definitions = [
  {
    "name": "TableChanges",
    "runner": "browser-table-change-history.cjs",
    "wrapper": "Test-EdgeTableChangeHistory.ps1",
    "prefix": "TABLE_CHANGE_HISTORY_RESULT_JSON: ",
    "invariant": "TableChangeHistoryInvariantsPreserved",
    "cases": [
      "CashFlow",
      "CancelledFlow",
      "CashPaging",
      "CancelledPaging",
      "CashEmpty",
      "CancelledEmpty",
      "CashEmptySnapshot",
      "CancelledEmptySnapshot",
      "CashRestart",
      "CancelledRestart",
      "CashStaff",
      "CancelledStaff",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "LatePage",
      "CashReuse",
      "CancelledReuse"
    ]
  },
  {
    "name": "TableChangePrint",
    "runner": "browser-table-change-print.cjs",
    "wrapper": "Test-EdgeTableChangePrint.ps1",
    "prefix": "TABLE_CHANGE_PRINT_RESULT_JSON: ",
    "invariant": "TableChangePrintInvariantsPreserved",
    "cases": [
      "CashQueued",
      "CancelledQueued",
      "CashUnknown",
      "CancelledUnknown",
      "CashPaging",
      "CancelledPaging",
      "CashRestart",
      "CancelledRestart",
      "CashStaff",
      "CancelledStaff",
      "CashReuse",
      "CancelledReuse",
      "CashEmptySnapshot",
      "CancelledEmptySnapshot",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "LateAttempts"
    ]
  },
  {
    "name": "TableChangeCopies",
    "runner": "browser-table-change-copies.cjs",
    "wrapper": "Test-EdgeTableChangeCopies.ps1",
    "prefix": "TABLE_CHANGE_COPIES_RESULT_JSON: ",
    "invariant": "TableChangeCopiesInvariantsPreserved",
    "cases": [
      "CashQueued",
      "CancelledQueued",
      "CashUnknown",
      "CancelledUnknown",
      "CashPagingCopies",
      "CancelledPagingCopies",
      "CashPagingAttempts",
      "CancelledPagingAttempts",
      "CashEmpty",
      "CancelledEmpty",
      "CashRestart",
      "CancelledRestart",
      "CashStaff",
      "CancelledStaff",
      "CashReuse",
      "CancelledReuse",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "LatePage",
      "LateAttempts"
    ]
  },
  {
    "name": "CashTransferPrint",
    "runner": "browser-cash-transfer-print.cjs",
    "wrapper": "Test-EdgeCashTransferPrint.ps1",
    "prefix": "CASH_TRANSFER_PRINT_RESULT_JSON: ",
    "invariant": "CashTransferPrintInvariantsPreserved",
    "cases": [
      "Queued",
      "Unknown",
      "Incoming",
      "Paging",
      "Empty",
      "BranchRestart",
      "StaffIsolation",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "CancelledTarget"
    ]
  },
  {
    "name": "CashTransferCopies",
    "runner": "browser-cash-transfer-copies.cjs",
    "wrapper": "Test-EdgeCashTransferCopies.ps1",
    "prefix": "CASH_TRANSFER_COPY_RESULT_JSON: ",
    "invariant": "CashTransferCopyInvariantsPreserved",
    "cases": [
      "Queued",
      "Unknown",
      "Incoming",
      "PagingCopies",
      "PagingAttempts",
      "Empty",
      "BranchRestart",
      "StaffIsolation",
      "Malformed",
      "SourceFailure",
      "LateRead",
      "LateAttempts",
      "CancelledTarget"
    ]
  },
  {
    "name": "CancelledTransferInvestigation",
    "runner": "browser-cancelled-transfer-investigation.cjs",
    "wrapper": "Test-EdgeCancelledTransferInvestigation.ps1",
    "prefix": "CANCELLED_TRANSFER_INVESTIGATION_RESULT_JSON: ",
    "invariant": "CancelledTransferInvestigationInvariantsPreserved",
    "cases": [
      "QueuedOriginal",
      "Outgoing",
      "Unknown",
      "Incoming",
      "PagingOriginal",
      "PagingCopies",
      "PagingAttempts",
      "Empty",
      "BranchRestart",
      "StaffIsolation",
      "Malformed",
      "SourceFailure",
      "LateOriginal",
      "LateCopies",
      "LateAttempts",
      "TableReuse"
    ]
  }
]
module.exports = createNativeHistoryAcceptance(definitions, { name: 'MovementHistoryAcceptance', manifestVersion: 1, label: 'Movement history acceptance' })
if (require.main === module) {
  try { process.exitCode = module.exports.main(process.argv.slice(2)) } catch (error) { console.error(error.message); process.exitCode = 1 }
}
