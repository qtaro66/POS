# Recover a kitchen copy from PC POS history

A cashier can lose access to the browser journal, lose the reply to an
explicit reprint, or receive a confirmation while local cleanup fails.
These interruptions need different responses. The history page keeps
[original production evidence](0217-pc-pos-kitchen-reprint-workspace.md)
and [copy history](0218-pc-pos-kitchen-reprint-history.md) available while
the command panel handles a single unresolved copy.

## Operator actions

| What happened | What the cashier sees and can do |
| --- | --- |
| Opening history or rereading IndexedDB fails | History remains readable. New copies stay disabled. Reread the local request in the same view. An existing pending entry leads to a status lookup without a PIN. |
| Saving the intent or checking it before submission fails | The form clears the PIN and blocks submission. Reread local data. A competing request must be checked independently. A fresh copy always needs a new confirmation. |
| The cashier leaves the selected line before submission | Discard the prompt and stop preparation. If this visit successfully reserved a slot but never called the Branch, release only that exact reservation. |
| The POST result is missing or malformed | Keep the pending command ID and original target. Check its status or reopen history with the same identity. A timeout, 404 or mismatched receipt cannot authorize a resend or erase the request. |
| The Branch accepted or rejected the command but local cleanup fails | Keep the confirmed outcome visible. The local reread button can finish cleanup without repeating the POST or requiring another PIN. A rejected command creates no copy. |
| The latest job observation fails | Keep the confirmed receipt and any previously verified observation. Mark the information as an earlier result and offer another status check. |
| A job is `Unknown` | The printer may have produced paper. No timeout, navigation, login or refresh sends another copy. `PrintDispatched` records transmission only. |

## Ownership and evidence

Each read of the local journal and each status GET uses the existing
[ten-second read deadline](0330-pc-pos-transaction-history-read-recovery.md).
A local reread followed by a GET can therefore take longer than ten seconds.
An abandoned IndexedDB read can still finish. A late completion cannot send
the command, overwrite a newer observation or remove another request. Local
writes and the print POST retain their own lifetimes.

Before the POST, the journal must commit the reservation and return the
same command UUID and all seven original references. These are the cash
request, production snapshot, order line, original print job, table session,
order batch and production station. Cleanup compares the same fields inside
the IndexedDB read/write transaction that performs the delete. An empty
slot needs no work. An unreadable or different entry survives even if the
command UUID matches. The key still identifies the service origin, branch,
device and logged-in employee. The journal holds neither the PIN nor the
reason.

Only a live visit can know it never started a POST or that a definitive
rejection arrived. If that knowledge is lost before cleanup, any saved
entry remains subject to normal status recovery. An absent result alone
cannot release it. Once a POST has begun, locking or leaving can cancel
the browser's wait without undoing Branch acceptance. A later visit reads
the original status. An old client cannot publish its result in that visit.

D01.4, D01.4.1, D18.3, D18.4, D18.8 and D20.3 continue to apply. The Branch
checks the authorized PIN and remains the sole writer of the order, snapshot,
job and audit records. One explicit copy uses a single frozen line at its
original station. No change to the API, stored record format, permissions,
print dispatcher, payment flow or stock processing is required.

## Verification

Use the [kitchen copy checklist](../pc-pos-kitchen-reprint-acceptance.md).
Run the following commands sequentially on a clean Windows checkout. The
runners share a loopback HTTPS port. Set `$dir` to the ignored directory for
this handoff and use fresh JSON paths.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeKitchenReprint.ps1 -ReportPath "$dir/edge-reprint.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashHistory.ps1 -ReportPath "$dir/edge-cash-history.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransactionHistoryAcceptance.ps1 -ReportPath "$dir/edge-history.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransactionHistoryAcceptance.ps1 -CheckReport "$dir/edge-history.json"
pwsh tools/verify.ps1 -Quiet
~~~

The kitchen suite keeps seven existing cases and adds nineteen recovery
cases. Compare the reports with their ordered `-ListCases` plans. The
standalone cash history regression overlaps with the unified history suite.
Only one uninterrupted full run qualifies for the unified report check.

The isolated browser fixture uses synthetic data and compares Branch rows
through a read-only SQLite connection. It holds genuine authenticated
responses, simulates unavailable or inconsistent observations, and limits
storage faults to the kitchen journal in one disposable page. Each successful
copy has one linked job, snapshot and audit. The fixture has no dispatch
worker. These checks cannot establish a physical print outcome. D21.3
requires explicit user approval for printing and PIN handling before merge.
