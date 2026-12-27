const { inspectReport } = require('./system-status-report.cjs')
const { createNativeHistoryAcceptance } = require('./native-history-acceptance.cjs')
const cash = require('./cash-history-search-acceptance.cjs')
const cancelled = require('./cancelled-history-acceptance.cjs')
const movement = require('./movement-history-acceptance.cjs')

// The original manifests keep their identities. Prefix colliding names like History and Dates here only.
const family = (prefix, suite) => suite.suites.map(source => ({ ...source, name: prefix + source.name }))
const definitions = [
  ...family('Cash', cash),
  ...family('Cancelled', cancelled),
  ...movement.suites,
  {
    name: 'ReadRecovery',
    runner: 'browser-history-read-recovery.cjs',
    prefix: 'HISTORY_READ_RECOVERY_RESULT_JSON: ',
    invariant: 'HistoryReadRecoveryInvariantsPreserved',
    cases: [
      'CashList', 'CancelledList', 'CashDetail', 'CancelledDetail',
      'CashPage', 'CancelledPage', 'CashEvidence', 'CancelledEvidence',
      'CashOrder', 'CancelledOrder', 'CashPrint', 'CancelledPrint',
      'CashAttemptsPage', 'CancelledAttemptsPage', 'CancelledOrdersPage', 'CashMovePage',
      'CancelledMovePage', 'CashReplace', 'CancelledClose', 'CashLock',
      'CancelledLock', 'CashLeave', 'CancelledLeave', 'ReadOnly',
    ],
  },
]
const acceptance = createNativeHistoryAcceptance(definitions, {
  name: 'TransactionHistoryAcceptance', manifestVersion: 1, label: 'Transaction history acceptance',
})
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
