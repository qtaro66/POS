const { createNativeHistoryAcceptance } = require('./native-history-acceptance.cjs')
const { inspectReport } = require('./system-status-report.cjs')
const definitions = [
  {
    "name": "Freshness",
    "runner": "browser-freshness-evidence.cjs",
    "wrapper": "Test-EdgeFreshnessEvidence.ps1",
    "prefix": "FRESHNESS_EVIDENCE_RESULT_JSON: ",
    "invariant": "FreshnessEvidenceInvariantsPreserved",
    "cases": [
      "Current",
      "Refresh",
      "SyncFailure",
      "OverviewFailure",
      "MalformedSync",
      "MalformedOverview",
      "LegacyOverview",
      "NoHistory",
      "LateSync",
      "LateOverview",
      "PrivateFields",
      "OwnerChange",
      "Lock",
      "ReadOnly"
    ]
  },
  {
    "name": "SystemPages",
    "runner": "browser-system-page-evidence.cjs",
    "wrapper": "Test-EdgeSystemPageEvidence.ps1",
    "prefix": "SYSTEM_PAGE_EVIDENCE_RESULT_JSON: ",
    "invariant": "SystemPageEvidenceInvariantsPreserved",
    "cases": [
      "Current",
      "RefreshAll",
      "ReplayMalformed",
      "InventoryMalformed",
      "ReplayFailure",
      "InventoryFailure",
      "ReplayLate",
      "InventoryLate",
      "ReplayPaging",
      "InventoryPaging",
      "ReplayLoop",
      "InventoryLoop",
      "ReplayEmpty",
      "InventoryEmpty",
      "PrivateFields",
      "OwnerChange",
      "Lock",
      "ReadOnly"
    ]
  },
  {
    "name": "HomeRefresh",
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
    "name": "PendingWork",
    "runner": "browser-pending-work-evidence.cjs",
    "wrapper": "Test-EdgePendingWorkEvidence.ps1",
    "prefix": "PENDING_WORK_EVIDENCE_RESULT_JSON: ",
    "invariant": "PendingWorkEvidenceInvariantsPreserved",
    "cases": [
      "Current",
      "RefreshAll",
      "PrintMalformed",
      "OutboxMalformed",
      "PrintFailure",
      "OutboxFailure",
      "PrintLate",
      "OutboxLate",
      "PrintPaging",
      "OutboxPaging",
      "PrintCycle",
      "PrintObservationChange",
      "PrintEmpty",
      "OutboxEmpty",
      "PrivateFields",
      "OwnerChange",
      "Lock",
      "ReadOnly"
    ]
  },
  {
    "name": "ReadRecovery",
    "runner": "browser-system-read-recovery.cjs",
    "wrapper": "Test-EdgeSystemReadRecovery.ps1",
    "prefix": "SYSTEM_READ_RECOVERY_RESULT_JSON: ",
    "invariant": "SystemReadRecoveryInvariantsPreserved",
    "cases": [
      "PrintTimeout",
      "OutboxTimeout",
      "ReplayTimeout",
      "InventoryTimeout",
      "ReadinessTimeout",
      "PrintPageTimeout",
      "OutboxPageTimeout",
      "ReplayPageTimeout",
      "InventoryPageTimeout",
      "HomePrintTimeout",
      "HomeOutboxTimeout",
      "HomeReadinessTimeout",
      "PrintLeave",
      "OutboxLeave",
      "ReadinessLock",
      "ReadOnly"
    ]
  },
  {
    "name": "DrawerRecovery",
    "runner": "browser-drawer-read-recovery.cjs",
    "wrapper": "Test-EdgeDrawerReadRecovery.ps1",
    "prefix": "DRAWER_READ_RECOVERY_RESULT_JSON: ",
    "invariant": "DrawerReadRecoveryInvariantsPreserved",
    "cases": [
      "ReadinessTimeout",
      "HistoryTimeout",
      "DeliveryTimeout",
      "RequestTimeout",
      "HistoryPageTimeout",
      "HistoryFilter",
      "ReadinessRefresh",
      "DeliveryRefresh",
      "HistoryLeave",
      "RequestLeave",
      "ReadinessLock",
      "ReadOnly"
    ]
  },
  {
    "name": "ReportRecovery",
    "runner": "browser-report-read-recovery.cjs",
    "wrapper": "Test-EdgeReportReadRecovery.ps1",
    "prefix": "REPORT_READ_RECOVERY_RESULT_JSON: ",
    "invariant": "ReportReadRecoveryInvariantsPreserved",
    "cases": [
      "ListTimeout",
      "DetailTimeout",
      "TimelineTimeout",
      "ClosingTimeout",
      "ListPageTimeout",
      "ListFilter",
      "DetailRefresh",
      "ClosingRefresh",
      "TimelineRefresh",
      "ListLeave",
      "DetailLeave",
      "TimelineLeave",
      "ClosingLock",
      "ReadOnly"
    ]
  }
]
const acceptance = createNativeHistoryAcceptance(definitions, { name: 'SystemStatusAcceptance', manifestVersion: 5, label: 'System status acceptance' })
module.exports = acceptance
if (require.main === module) {
  try {
    const args = process.argv.slice(2)
    if (args[0] === '--check-report') {
      if (args.length !== 2) throw new Error('Use --check-report <existing .handoff JSON report>.')
      console.log(JSON.stringify(inspectReport(acceptance, args[1])))
    } else process.exitCode = acceptance.main(args)
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
