const { createNativeHistoryAcceptance } = require('./native-history-acceptance.cjs')

const definitions = [
  ['History', 'history', 'HISTORY', ['Flow', 'Filters', 'Paging', 'BranchRestart', 'StaffIsolation', 'MalformedList', 'MalformedDetail', 'TransportFailure', 'Empty']],
  ['Events', 'events', 'EVENTS', ['Flow', 'D06', 'Paging', 'BranchRestart', 'StaffIsolation', 'Malformed', 'SourceFailure', 'LateRead']],
  ['Orders', 'orders', 'ORDERS', ['Flow', 'Paging', 'Empty', 'BranchRestart', 'StaffIsolation', 'MalformedList', 'MalformedDetail', 'SourceFailure', 'DetailFailure', 'LateDetail', 'LateRead']],
  ['Print', 'print', 'PRINT', ['Queued', 'Unknown', 'AttemptsPaging', 'MissingJob', 'BranchRestart', 'StaffIsolation', 'MalformedJob', 'MalformedAttempt', 'JobFailure', 'AttemptFailure', 'LateJob', 'LateAttempt']],
  ['Transfers', 'transfers', 'TRANSFERS', ['Outgoing', 'Incoming', 'Paging', 'Empty', 'BranchRestart', 'StaffIsolation', 'Malformed', 'SourceFailure', 'LateRead']],
  ['Adjustments', 'adjustments', 'ADJUSTMENTS', ['Discount', 'Price', 'PagingDiscount', 'PagingPrice', 'Removal', 'Empty', 'BranchRestart', 'StaffIsolation', 'Malformed', 'SourceFailure', 'LateRead']],
  ['DraftPrices', 'draft-prices', 'DRAFTPRICES', ['Flow', 'Replacement', 'Paging', 'Empty', 'Unsubmitted', 'LaterPrice', 'BranchRestart', 'StaffIsolation', 'Malformed', 'SourceFailure', 'LateRead']],
]
const suites = Object.freeze(definitions.map(([name, file, prefix, cases]) => Object.freeze({
  name, runner: `browser-cancelled-${file}.cjs`, prefix: `CANCELLED_${prefix}_RESULT_JSON: `,
  invariant: `Cancelled${name}InvariantsPreserved`, cases: Object.freeze(cases),
})))
module.exports = createNativeHistoryAcceptance(suites, { name: 'CancelledBillAcceptance', manifestVersion: 2, label: 'Cancelled bill acceptance' })
if (require.main === module) {
  try { process.exitCode = module.exports.main(process.argv.slice(2)) } catch (error) { console.error(error.message); process.exitCode = 1 }
}
