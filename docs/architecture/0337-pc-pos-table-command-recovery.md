# Recover a saved PC table command

A cashier can leave a screen while the PC is saving a command. Another
tab can change the local record before the cashier retries. A Branch
receipt can also arrive before a local write fails. The PC treats these
as separate events. Neither opening a screen nor unlocking it authorizes
a submission.

## Operator actions

| Situation | What the cashier can do |
| --- | --- |
| Storage or the first local verification fails | Read the saved commands again. If there is no entry, prepare a new request and confirm as usual. A pending entry needs explicit recovery. |
| The saved body changed under the displayed ID | Check the other tab. The previous view cannot use or clear that replacement. Rereading while the conflict remains keeps the form blocked. |
| Open table has a pending command | Confirm the displayed table and request ID, then use the recovery button. It checks Branch first. Only that explicit action, a verified absence and a second local match can replay the original open. The returned ID may belong to a session that was already open. |
| Move table, close empty table or cancel payment has a pending command | Check its status. Only a verified absence on a pending entry offers a separate retry. Confirming retry repeats the status check and the local comparison. A timeout grants no retry permission. |
| A confirmed opening, move or closure could not be recorded or cleared locally | The accepted or rejected result stays visible with the original request ID. Use the local cleanup button. This reads the saved command and completes the remaining local writes. It sends neither a command POST nor a status GET. |
| The payment cancellation result is known but local cleanup failed | Check the original result again. This keeps the [payment cancellation status check](0333-pc-pos-cancellation-read-recovery.md). Cash remains unavailable and a missing result cannot authorize another submission of the settled request. |
| The table view fails to refresh after cleanup | Refresh the floor. The local failure cannot reverse a Branch decision. |
| The screen locked or the employee changed | Sign in as the original employee to check a pending command. A confirmed move can be recovered from the floor with no selected table. Select the destination to inspect its detail. |

A cashier must still select a registered available destination, enter the
reason and review notification quantities for a [move](0246-pc-pos-change-table.md).
An [empty table](0244-pc-pos-close-empty-table.md) requires explicit closure,
an eligible session, no debt, the saved basket check and a reason. The
payment action returns an eligible table to Ordering before money is taken.
These are the existing D03, D04.1, D18.3, D18.4 and D20.2 rules. The
Branch continues to enforce authorization, versions and availability.
[Moving individual items and copying a notice](0336-pc-pos-transfer-command-recovery.md)
use separate stores and confirmation rules.

## Data and lifetime

1. The [command journal](0172-pc-pos-ordering-command-journal.md) still uses
   the commands store in version 2 of the ordering database. An entry has
   exactly a validated command and a pending or resolved marker. The scope
   is service origin, branch and device. The snapshot includes the original
   employee, action, request ID, session and exact serialized body. This
   binds the timestamp, version, identifiers, reasons and ordered station
   selections where applicable. No credentials or receipts are added.
2. A unique add must commit before the PC reads the row back. The first
   POST needs that exact pending row and a live initiating view. A change
   of login or storage discards the old controls. A move or close that
   loses its selection during staging cannot start its POST. A saved
   reservation remains recoverable independently of selection.
3. An operator checks the snapshot that was displayed. The read-only
   pending commands panel also checks that snapshot. An absence requires
   the same pending row before it can authorize a retry. Each local read
   and status GET has an independent [ten-second deadline](0331-pc-pos-table-operation-read-recovery.md).
   The added deadline covers neither writes nor a POST already in flight.
4. Both resolving a command and deleting its resolved row compare the
   full snapshot inside the write transaction. A basket reference still
   prevents deletion. A local cleanup retry can finish an interrupted
   resolution, remove a matching resolved row or recognize that another
   tab already removed it. A different record survives. Success removes
   only the matching command from the view. A move keeps its reference
   to the original transfer notice even when cleanup stalls.

Local storage is evictable. There is no cross-tab lock across a network
call. A lock or reload can discard the in-memory receipt before local
cleanup. A remaining entry requires recovery under the existing Branch
idempotency and receipt checks (D20.4). A local resolved marker is never
treated as fresh Branch evidence. These changes leave schemas, wire
contracts, transfer routing and payment and print policy unchanged.

## Reproduce the acceptance checks

The [table and payment runner](../testing/cancel-payment-browser-cycle.md)
retains 51 prior cases and adds 33. Combine each prefix in the first column
with each applicable suffix. The runner lists the exact canonical order.

| Prefixes | Suffix | What is checked |
| --- | --- | --- |
| Open, Move, Close, Payment | StorageAdd | Abort a reservation write. No POST, no phantom pending row and a fresh operator action after rereading. |
| Open, Move, Close, Payment | ReservationTimeout, ReservationLock | Hold the first real read until expiry or lock. Recover the saved request and submit its exact bytes once, only after checking for absence. |
| Open, Move, Close, Payment | PostRecord, LookupCleanup | Fail local resolution after an accepted POST or deletion after a recovered receipt. Preserve the result and verify the appropriate cleanup path. |
| Open, Move, Close, Payment | PostLock | Hold a genuine acceptance across lock. The owner recovers the same request by GET. |
| Open, Move, Close | ReplayRead | Withhold the last local read after an absent status. A late result cannot start the POST. |
| Open, Move, Close | CleanupRead | Interrupt the local reread after failed deletion. Keep the outcome and retry only cleanup. |
| Open, Move, Close | LookupLock | Lose the original response, then withhold the verified GET across lock. Recover manually with no additional POST. |

Use a clean Windows commit, the loopback HTTPS fixture and fresh report
paths in the ignored handoff directory. Run sequentially on port 17443.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ReportPath "$dir/edge-table-commands.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransferItems.ps1 -ReportPath "$dir/edge-transfers.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeNoticeCopy.ps1 -ReportPath "$dir/edge-copies.json"
pwsh tools/verify.ps1 -Quiet
~~~

The new cases use a fresh profile and a disposable Branch. The browser
fixture aborts a local transaction, holds a real read completion or
delays a real HTTP response. It never supplies a fabricated receipt.
The observer checks the original body, operator, one receipt, one audit,
one outbox event, table/session versions and unchanged order and preview
data. Move cases also check the queued cashier and station notices.
The other two suites cover interactions with the floor, destination
choices and notice recovery. Component and Node tests exercise same-ID
substitutions, duplicate clicks, authorization lifetimes and late reads.

This is software evidence only. No live store, Central delivery, payment
provider, paper output or physical drawer is exercised. D21.3 requires
explicit approval before merge for payment, printing and session ownership.
