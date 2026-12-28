# Recover store and shift reads on PC POS

The [store workspace](0194-pc-pos-store-shift-workspace.md) needs two
answers. Which operations are valid **now**? What happened to **this saved
request**? A completed request can describe an older shift. It cannot tell
the cashier which shift is currently active.

## What the cashier can do

| Interrupted step | What remains visible | Safe next action |
| --- | --- | --- |
| Initial or manual store read | A store status error. The screen offers no new opening or closing action. | Check store status again. A manual refresh can also supersede a slow first read. Only a current, valid response enables operations. |
| Check a saved request | The saved request remains available. A timeout or malformed reply leaves its outcome unresolved. | Check the original request again. A response of `NotFound` preserves it. Explicit retry and retirement still require a fresh PIN. |
| Refresh after a completed or retired request | The confirmed outcome and any recovered closing totals remain separate from the current-state error. | Refresh store status. Repeating an accepted operation is unnecessary. |
| Read, save or clear the local request | A local warning blocks new operations and hides the PIN form. | Reread the local request. That action also refreshes current state after a successful local read. A different request requires its own check. |

A valid first-visit `404` from `/store-lifecycle/current` allows opening
the store. A failed current read cannot establish that the store is closed.
A request-status GET checks the original request ID, store session, shift,
operation and cash amount. Omitted cash and an explicit zero remain distinct.
For example, a mid-day close with no count remains unreconciled.

## Read lifetime and ownership

Each GET uses the existing ten-second local read deadline. The current-state
read and request lookup run independently. Multiple sequential checks may
take longer. The status GET forwards its abort signal to the existing
authenticated transport. A timeout never starts a POST. Lifecycle execution
and retirement retain their own transport limits and PIN rules.

The latest current-state read owns the action buttons. Navigation, screen
lock, a replacement lifecycle client or a new storage scope retires the
affected view. A stale completion cannot show a PIN prompt, clear recovery
data, publish closing totals or replace a newer observation. A successful
replay, status recovery or retirement triggers a new current-state read.
Only a completed operation triggers the accepted-operation notification.
[Shift timeline and report reads](0328-pc-pos-report-read-recovery.md)
continue to use their own deadlines.

The terminal retains its existing five-field local request without a PIN.
Before lookup, retry, retirement, creation or cleanup, PC POS checks the
current slot against the displayed request or expected empty slot. A
detected change blocks the action. If cleanup fails after a confirmed
result, the explicit reread can finish local cleanup only for that same
request. A replacement survives even when its request ID is reused.
These comparisons cannot provide an atomic cross-tab lock. The Branch
remains authoritative for execution, [retirement and replay](0195-store-shift-request-recovery.md).

D18.3, D18.4, D18.9 and D04.11.1, D04.11.2 and D04.11.5 still govern command
availability, count requirements, lock and authorization. No wire format,
persistent schema, payment rule, actor permission, automatic retry or
hardware behavior changes.

## Verification

Run the suites one at a time from the same clean Windows checkout. They
share a loopback HTTPS port. Use an ignored handoff directory for `$dir`
and a fresh report filename for each run.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeStoreDialogLock.ps1 -ReportPath "$dir/edge-store-shift.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeReportReadRecovery.ps1 -ReportPath "$dir/edge-reports.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeStoreOverview.ps1 -ReportPath "$dir/edge-home-store.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeReadRecovery.ps1 -ReportPath "$dir/edge-home-reads.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashRecovery.ps1 -Modes StoreLifecycle -ReportPath "$dir/edge-store-cycle.json"
pwsh tools/verify.ps1 -Quiet
~~~

The [store dialog suite](0310-pc-pos-store-dialog-lock.md) retains 14
lock and PIN cases and adds 19 cases for current-state reads, saved request
checks, follow-up reads and local recovery. Its Edge fixture delays real
authenticated GET responses, loses responses to explicit commands, and
interrupts access to the lifecycle key in a disposable page. It checks
unchanged local input while unresolved, the sequence of reads and writes,
and read-only SQLite evidence for commands, retirements, closing snapshots
and immutable report payloads. A deliberate lock can end the employee
session. The fixture never writes the Branch database directly.

Compare each complete report with its ordered `-ListCases` manifest. The
report, Home store and Home read suites cover independent callers and
navigation. The separate [two-shift cash scenario](../pc-pos-browser-cash-cycle.md)
covers restart, a lost close response, a later shift, retirement and simulated
Central reconnection. Component tests cover a transport that ignores abort,
the 9,999/10,000 ms boundary, replaced local records and slow writes.

These checks use synthetic data. They do not certify physical drawers,
printers, payment providers or a live branch network. D21.3 requires explicit
user approval for financial lifecycle and session authorization paths
before merge.
