# Recover stalled PC POS table reads

D03 and D18.1 keep the Branch authoritative for opening, moving and closing
tables. D18.4 requires the lock screen to hide the previous operator's work.
These rules also apply when a transport ignores abort, the browser cannot
read its journal or a response arrives after the operator changes tables.

## Operator behavior

| Where the read stops | What stays safe | How to continue |
| --- | --- | --- |
| Open a registered table | A fresh floor replaces the old choices. An in-flight open keeps its original request, even during a floor refresh. A pending open is recoverable without a successful floor read. | Read the available tables again or recover the recorded request. A floor failure after acceptance leaves the accepted request finalized. |
| Change table or transfer items | Only the current observation supplies a destination. A new visit cannot reuse a previous destination or confirmation. A pending payment still blocks both operations. | Retry the affected list. The current draft reason and quantities survive a list retry. Select an eligible destination and confirm as usual. |
| Close an empty table | The local basket check must complete for the selected session and version before request creation. A timeout or selection change retires that check. | Check the table and confirm again. The existing balance, cancellation, basket and Branch guards still apply. |
| Pending command list or status | An unreadable journal cannot establish an empty list. A late receipt or absence cannot clear a request or trigger a replay. | Reload the journal or check the same request. Explicit retry retains the original identity, receipt validation and replay rules. |
| Transfer history and item detail | A failed page is unavailable. Its filter, cursor, high watermark, total and ordering boundary stay bound to that page. A new filter retires the old result. | Retry the same page or start a new search. Item detail and notice status can be read independently. |
| Notice and copy evidence | Each job, inspection, attempt page and copy page has a separate lifetime. A timed-out status cannot authorize a new copy or turn an unknown outcome into success. | Read the same job or page again. A pending copy keeps its original intent. Creating a new copy still requires the existing inspection, acknowledgement and reason. |

## Read and write boundaries

The ordering transport already requests cancellation after ten seconds. A
reader that does not settle on cancellation could keep a button disabled
indefinitely. The UI now shares the [transaction history deadline](0330-pc-pos-transaction-history-read-recovery.md)
and races the read against cancellation. A deadline ends the request while
its current view can still publish an error. Replacing the view, leaving it
or locking the screen retires its reads and hides their results. Returning
to the same selection creates a new observation.

Local read-only journal and basket checks use the same limit. IndexedDB can
still complete an outstanding read. Its late value cannot authorize the next
step. No timeout wraps the command as a whole. The saved command lookup,
Branch status GET and explicit POST have distinct lifetimes. Once an explicit
POST starts, the added read deadline has no control over it. Existing transport
limits, command persistence, durable receipt checks, manual retry policy and
the transfer preview POST are unchanged. The shared status lookup also serves
order submission and payment cancellation recovery.

[Table command recovery](0337-pc-pos-table-command-recovery.md) also
checks the saved row after staging and after an absent status result.
It separates confirmed table outcomes from local cleanup and applies
the same read deadline to each additional read.

## Reproduction and evidence

From a clean local commit, run these suites sequentially on the Windows
fixture host. Use a fresh report path in the ignored branch directory each
time. The runners share one loopback HTTPS port.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransferItems.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransferItems.ps1 -ReportPath .handoff/<task-directory>/edge-transfers.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeNoticeCopy.ps1 -ReportPath .handoff/<task-directory>/edge-copies.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ReportPath .handoff/<task-directory>/edge-table-commands.json
pwsh tools/verify.ps1 -Quiet
~~~

The [transfer suite](0265-pc-pos-transfer-items-acceptance.md) includes
13 earlier cases, the 15 controlled read failures below and the subsequent
[transfer command recovery cases](0336-pc-pos-transfer-command-recovery.md).
The latter also exercise the local reservation and cleanup boundaries for
notice copies.

| Cases | Evidence |
| --- | --- |
| OpenChoices, DestinationChoices | Expired availability and simultaneous move and transfer readers. Independent retries preserve drafts and clear stale choices. |
| OpenLookup, OpenAbsent, MoveLookup, CloseLookup | Lost command responses, real status reads and a held absence for an unsent open. Reload keeps the unsent request. |
| TransferLookup, CopyLookup | An accepted command is recovered by the original ID with no duplicate submission or copy. |
| TransferHistory, TransferDetails, TransferFilter | Search, simultaneous detail and notice reads, and a replaced filter. |
| NoticeStatus, NoticeInspection, NoticePages, NoticeLock | Original job state, dispatch evidence, independent attempt and copy pages, and screen lock during a read. |

The fixture holds authenticated responses from a disposable Branch and
releases them after timeout, replacement or lock. Branch writes the fixture.
Read-only SQLite fingerprints compare business data, audits, receipts, jobs,
attempts, copy requests and outbox rows. The [copy suite](0263-pc-pos-transfer-notice-browser-acceptance.md)
covers duplicate protection and employee isolation. The [command suite](../testing/cancel-payment-browser-cycle.md)
covers close, move, payment and concurrent-terminal boundaries. Component
tests use controlled clocks at 9,999 and 10,000 milliseconds and readers
that ignore abort. They also exercise synchronous errors and late completions.

The fixture simulates an unknown notice outcome. It does not use printer
hardware, a drawer, a payment provider or live Central delivery. Local
reports cannot establish store network behavior or paper output. D21.3
requires user approval before merge for the payment, printing and
security-sensitive recovery paths. Remote checks remain separate.
