# Cancel-payment browser cycle

Run on Windows with the repository's installed Playwright and Microsoft Edge.
The runner uses the existing non-publishable HTTPS Branch host and an isolated
temporary database/profile per case. Do not run another host on port 17443 at
the same time. No real hardware or production data is needed.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ReportPath .handoff/cancel-payment-final.json
```

The default plan contains 84 cases. The first 43 are Flow, LostResponse, Unsent, BranchRestart,
StatusFailure, OwnerReplacement, SecondTerminal, ConcurrentCancel, StaleVersion,
CashWins, CashWrongOwner, CashWrongAmounts, CashMalformed200, CashMalformed409,
CloseEmpty, CloseLost, CloseUnsent, CloseRestart, CloseStatusFailure,
CloseOwnerReplacement, CloseDraft, CloseSecondTerminal, CloseConcurrent,
CloseOrderWins, CloseWinsOrder, CloseRequestConflict, CloseWrongReceipt,
CloseUnsentRestart, MoveFlow, MoveLost, MoveUnsent, MoveRestart, MoveOccupied,
MoveStatusFailure, MoveOwnerReplacement, MoveWrongReceipt, MoveUnsentRestart,
MoveRequestConflict, MoveConcurrent, MovePaymentWins, MoveDraft, MoveDeselect
and MoveSubset.

The next eight cover payment cancellation reads. They are PaymentLookup,
PaymentAbsent, PaymentLock, PaymentAbsentLock, PaymentRetry, PaymentRetryLock,
PaymentJournal and PaymentRetryJournal. See the [cancellation checks](../architecture/0333-pc-pos-cancellation-read-recovery.md).
The last 33 cover [table command recovery](../architecture/0337-pc-pos-table-command-recovery.md).
Open, Move and Close each exercise nine scenarios. Payment exercises six.
Use `-ListCases` for the ordered manifest. Each new case checks one command
receipt, one matching audit, one outbox event and no hardware dispatch.
A cashier recovering a move after unlock starts on the floor and can select
the destination to inspect the same session.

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

The payment review checks A01, one active line and the 100.00 net total.
Flow backs out once and verifies the original preview and absence of a
cancellation binding. At settlement a transport barrier holds the cash POST
while Edge verifies the disabled submit button and absence of cancellation.
The receipt keeps the simulation action available. Uncertain cash responses
must not expose cancellation. In the separate cash recovery runner, ReloadUnsent
and EmployeeIsolationUnsent select the pending table after the original employee
returns. The saved cash request blocks fresh tender and cancellation while the
original recovery action remains available. No automatic cash POST is allowed.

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
session stays Ordering with no duplicate close event.

The following ten extended closure cases and fifteen ChangeTable cases
belong to the first group of 43.

| Case | Fault or boundary | Required outcome |
| --- | --- | --- |
| CloseStatusFailure | Closure commits, acknowledgement is lost, then status GET fails | Keep the original journal; no retry control or automatic POST; a later explicit GET recovers Closed. |
| CloseOwnerReplacement | Unsent closure survives reload under another employee | Hide check/retry controls from the replacement employee; preserve bytes until the original employee returns, checks, and explicitly retries. |
| CloseDraft | A local unsent basket exists on the empty server session | Block close before creating a request, preserve the basket through reload, then submit that same basket once. |
| CloseSecondTerminal | Another terminal closes before the stale first terminal confirms | Reject the stale version durably; replay remains identical after the physical table is reopened. |
| CloseConcurrent | Two original close requests are held until both target version 1 | Exactly one succeeds and one receives a version conflict; one close audit/outbox event, distinct employees/devices/request IDs. |
| CloseOrderWins | Hold close transport until another terminal's order commits | Reject close for remaining items; preserve the order and hide close controls after refresh. |
| CloseWinsOrder | Hold order transport until close commits | Reject order for terminal session state, create no order batch/line/print job, and preserve the new session when the old close is replayed. |
| CloseRequestConflict | Change the reason on a committed request ID | Return a non-receipt RequestIdConflict without replacing the binding; explicit original status recovery still succeeds. |
| CloseWrongReceipt | Commit real closure, then deliver a receipt for a different session | Show no confirmed success, retain original bytes, and finalize only after an explicit GET returns the correctly bound result. |
| CloseUnsentRestart | Abort before Branch receives close, restart Branch, reload and add a draft after the first missing result | Retry checks again and preserves the draft and request without sending. Remove the draft manually, recheck and explicitly retry the identical body once. |

Both race directions use transport barriers and await real HTTP commit responses;
they do not depend on sleeps or a guessed winning terminal. The order-wins case
also verifies remaining-item protection when SubmitOrder has not advanced the
table version. The concurrent-close case permits either employee to win and
checks the actual winner in the durable audit. Rejected responses are replayed
with their original identity/body and must remain byte-equivalent JSON results.

All extended cases read actual SQLite state, check no payment/preview/simulated
receipt/manual drawer/physical print attempt, and finish without uncaught page
errors or cacheable ordering responses. Successful closes reopen the physical
table into a distinct session and replay the original close safely. Cases that
submit a legitimate order may create its normal queued print job; none contacts
hardware. IndexedDB inspection uses readonly transactions. No browser or Node
code writes fixture SQLite. These cases provide controlled transport/restart
evidence, not process-kill-during-commit, power-loss or hardware evidence.

The original five ChangeTable cases start with a 100 order on A01. MoveFlow confirms a
move to A02 with a reason; MoveLost commits and loses the acknowledgement;
MoveUnsent aborts before Branch receives it; MoveRestart commits, loses the
response and restarts Branch. Global recovery never POSTs automatically; exact
unsent retry requires explicit status lookup, confirmation and another lookup.
The session ID, first immutable production snapshot and frozen billing policy
must remain unchanged. A01 becomes Available; A02 holds the same Ordering
session at version 2 with one reason/actor/source/destination audit and outbox.
A second 100 order is submitted at A02, then the preserved 200 bill accepts
250 cash with 50 change and one simulated receipt. Old move replay after cash
completion returns its original version-2 result without changing Completed.

MoveOccupied pairs another PcPos terminal/employee and opens A02 after the
first terminal selected it. Branch rejects the stale availability hint durably;
replay is identical, no successful move audit/outbox exists, and A01's original
100 order remains payable (150 cash, 50 change). No order or frozen production
history is discarded. These cases share the existing read-only SQLite and
no-hardware constraints, final-commit provenance and sanitized runner protocol.

Eight additional ChangeTable cases consolidate recovery and terminal boundaries:

| Case | Boundary | Required evidence |
| --- | --- | --- |
| MoveStatusFailure | Real move commits, acknowledgement is lost, status GET fails | Keep the original journal and hide retry; a later explicit GET recovers without another POST. |
| MoveOwnerReplacement | Unsent move is reloaded under a different employee | Preserve original journal/bytes and hide takeover controls; the original employee returns, checks and explicitly retries. |
| MoveWrongReceipt | Real move commits but the delivered receipt names another session | Keep the original command pending; finalize only after an explicit GET returns the matching receipt. |
| MoveUnsentRestart | Transport aborts before Branch receives the move, then Branch restarts | Retain source A01 until explicit check/retry; second status read and POST reuse original bytes. |
| MoveRequestConflict | Reuse a committed ID with a changed destination/reason | Return non-receipt RequestIdConflict and leave the original binding unchanged; original GET recovery still succeeds. |
| MoveConcurrent | Distinct devices/employees submit same-session moves at version 1 | Transport barrier releases both; one accepts and one rejects with TableVersionConflict, one move audit/outbox event, actual winner recorded. |
| MovePaymentWins | Hold move transport until another terminal commits RequestPayment | Reject the stale move, retain A01's PaymentPending session/items/preview, then settle the original bill without a move event. |
| MoveDraft | Save an unsent local basket, move its empty server session, then submit | Preserve the complete IndexedDB basket across the move and submit it once at A02, with one order/bill/cash capture. |

Recovery cases read the actual pending IndexedDB command, verify its original
body and absence of credential fields, and verify retirement only after a
matching durable result. Existing lost/unsent/restart cases share these stronger
journal checks. Reload sends neither a move POST nor a command-status GET.
Five new recovery cases finish the original 200 sale with 250 cash/50 change.
Concurrent, payment-boundary and draft cases finish one 100 sale with 150 cash/
50 change. Captures and simulated receipt jobs remain exactly one per case.

The terminal race permits either employee to win; assertions follow the actual
response identity. PaymentWins waits for a real accepted payment-lock response
before releasing the held move. No timing sleeps or guessed ordering establish
the winner. Accepted/rejected replay after cash completion must return the old
receipt without changing Completed or duplicating the move audit. Retained
production snapshots, session policy and payment preview remain unchanged.
These cases retain all read-only evidence, no-store, page-error and no-hardware
checks of the shared runner.

With schema 42's atomic notice outbox, all thirteen existing move cases also
exercise the authenticated read-only /tables/change/{requestId}/notices path.
Accepted moves must expose the same session/source/destination, distinct queued
job IDs, dispatchEnabled=false and one durable event. Normal ordered sessions
produce a cashier plus station document; MoveDraft's empty server session
produces only its cashier notice. Rejected occupied/payment-locked moves have
no notice event and return 404 for notice status. These are additional assertions
within the existing cases, not new UI or physical printing workflows.

Two POS notice-workspace cases extend that matrix:

| Case | Selection/status boundary | Required evidence |
| --- | --- | --- |
| MoveDeselect | Uncheck the initially selected station line | Explicit zero in the actual POST, cashier-only outbox with notifyQuantity zero; manual UI status shows queued and disabled dispatch. Reload under another employee hides the reference; the original employee restores it without an automatic GET or duplicate move. Finish the 200 sale with 250 cash/50 change. |
| MoveSubset | Move three units but notify only one | Actual POST and immutable cashier document retain notified quantity 1 versus moved quantity 3, with cashier plus station jobs. Reload restores the manual status link without automatic GET. Submit one more unit and settle 400 with 450 cash/50 change. |

Both cases await the accepted order UI before leaving the order workspace,
exercise the authenticated status panel twice across reload, and retain the
same no-store, read-only SQLite, exact move replay and no-hardware assertions.
Queued notices are not paper evidence; the dispatcher remains disabled.
