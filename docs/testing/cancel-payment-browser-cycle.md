# Cancel-payment browser cycle

Run on Windows with the repository's installed Playwright and Microsoft Edge.
The runner uses the existing non-publishable HTTPS Branch host and an isolated
temporary database/profile per case. Do not run another host on port 17443 at
the same time. No real hardware or production data is needed.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ReportPath .handoff/cancel-payment-final.json
```

The default canonical plan is Flow, LostResponse, Unsent, BranchRestart,
StatusFailure, OwnerReplacement, SecondTerminal, ConcurrentCancel, StaleVersion,
CashWins, CashWrongOwner, CashWrongAmounts, CashMalformed200, CashMalformed409,
CloseEmpty, CloseLost, CloseUnsent and CloseRestart.
`-Cases` accepts unique exact case names.
Empty, unknown, duplicate and noncanonical selections fail before build. A report
must be a fresh JSON path below .handoff with no parent directory links. Build
failure, missing/malformed/duplicate runner evidence, nonzero exit, failed case
or provenance change cannot be reported as success. The report records the exact
commit, clean state, case plan, Edge version, assertion counts and final phases.
Dirty runs are iteration evidence only; delivery requires clean final-commit
browser evidence and the complete repository verification gate.

Failed runner phases preserve a sanitized category (assertion, timeout, database
busy or runner error) without raw exception/credential output. Read-only SQLite
connections wait up to five seconds for transient writer locks via connection-local
busy_timeout; this does not write business data or retry a payment command.

The original six cases open a test shift/table, submit one 100 item, request
payment and confirm cancellation. They check Ordering, one durable cancel binding/audit/
outbox entry, unchanged frozen preview and zero cash/receipt jobs at that point.
They then submit a second 100 item, request payment again and pay 250. The new
captured total must be 200 with change 50, exactly two previews, one cash sale,
one simulated receipt job and Completed status. No print attempts or manual
drawer events may exist; responses must use no-store and the page must have no
uncaught errors. Order HTTP commits are awaited explicitly rather than relying
on a previous visible success message.

Recovery cases inspect the actual IndexedDB journal for original bytes and
absence of credential fields. Reload sends no cancellation or status request
automatically. Committed/lost-response cases recover by GET only; unsent cases
require an explicit check, then explicit retry with another GET and byte-identical
POST. StatusFailure blocks the status GET and verifies no retry control/mutation
appears. BranchRestart preserves the isolated database and authenticates again.
OwnerReplacement signs in a different employee, verifies takeover controls are
absent, then returns to the original employee for recovery and settlement.

Node database access is read-only. Browser mutations go through the real
authenticated Branch API. The host seeds its own disposable fixture as the sole
SQLite writer. Cleanup validates the resolved temporary-directory target. This
is actual Edge/browser/API/SQLite evidence, not physical printing, bank/EDC,
Central delivery, PostgreSQL or power-loss evidence.

Two-terminal cases pair two isolated browser contexts to different PcPos devices
and active employees in the same branch:

- SecondTerminal cancels on the second device, then verifies the stale first
  device receives a durable version conflict before refreshing to Ordering.
- ConcurrentCancel holds both original requests until they have the same version,
  then releases them. Distinct request/device/employee IDs target the same session;
  exactly one accepts and one rejects, with one transition/audit/outbox event.
- StaleVersion cancels and requests payment again on the second device. The old
  version is rejected; the first device explicitly creates a fresh command at
  the new version. Two legitimate cancellation transitions and three retained
  previews lead to the updated 200 cash capture.
- CashWins settles the original 100 bill on the second device before the first
  device cancels. Cancellation rejects, its replay stays identical, and cash
  replay returns the original capture without another receipt/job. The completed
  table disappears from the first device's payment/cancel controls. There is no
  second order or reopening in this case.

Rejected cancellation results are replayed via explicit authenticated API calls
with the original request bytes. Replay forwards only the required application
headers, excluding browser HTTP/2 pseudo-headers. These are intentional test
actions, not automatic application retries. Rejected command bindings remain
durable but do not count as successful cancellation transitions.

Cash response fault cases first commit the real 200 cash sale, then alter only
the response delivered to the browser. CashWrongOwner substitutes an employee,
CashWrongAmounts breaks applied/change arithmetic, CashMalformed200 removes the
receipt binding fields, and CashMalformed409 substitutes an unknown conflict.
Each requires no success display and retains the original cash recovery tuple.
Reload must not POST automatically; explicit recovery sends byte-identical data,
receives the original matching receipt and retires the pending entry. Final
capture/receipt-job counts remain one. These four cases also run the normal
cancellation/new-order cycle first. They do not fabricate database records.

CloseEmpty, CloseLost, CloseUnsent and CloseRestart exercise explicit CloseTable
before any item submission. They require a reason/confirmation, one Closed
transition with reason/actor/session audit and one outbox/binding, and no order,
preview, cash or print creation. Lost/restart results recover globally after the
closed session has disappeared from active tables. Unsent closure requires GET,
explicit retry with another GET and original bytes. Each case then opens a new
session on the same physical table and replays the old close, proving the new
session stays Ordering with no duplicate close event. The suite now has 18 cases.
