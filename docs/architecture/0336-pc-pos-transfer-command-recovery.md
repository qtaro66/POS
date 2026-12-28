# Recover a PC transfer or a copy of an Unknown notice

A cashier can lose a reply after moving items between two tables or
requesting a copy of an original transfer notice. In both cases the PC
keeps the saved request until it has a verified outcome. The cashier
can check the original command, or explicitly submit the same saved
command. Neither opening the page nor signing back in submits anything.

## Operator actions

| What happened | How to continue |
| --- | --- |
| The local journal did not open or the read expired | Reread the local request. No fresh command is available while the record is unreadable. |
| Another tab won the reservation or saving failed | No command was sent by this attempt. Reread the slot. Check any competing request by its ID and reason. If empty, prepare a new preview or repeat both copy acknowledgements. |
| The reserved request could not be verified before dispatch | Reread the local record. A missing or changed reservation stops that submission. A different payload using the same UUID stays blocked in this view. Check the other tab before trying again. |
| The Branch response was lost or did not validate | Keep the saved intent. Manually check the original status or explicitly replay the saved request. A timeout or a 404 leaves that intent pending. |
| A transfer received a definitive state or preview rejection | Check the refreshed tables and prepare a new preview. A request ID conflict remains uncertain. |
| A receipt or definitive rejection arrived but local cleanup failed | Keep the result visible and disable send and replay. Reread the local request to finish cleanup. This step never posts or fetches command status. |
| A copy was queued or a status check returned `Unknown` | Check the printer and existing job evidence. Acceptance, dispatch and physical paper output are distinct observations. |

The existing [transfer rules](0264-pc-pos-transfer-items.md) and
[notice copy authorization](0261-pc-pos-transfer-notice-reprint.md) remain
in force. D03 4.3.2 requires both sessions to be editable and the cashier
to review a preview before confirming. Transferring the last active
quantity leaves the source open for an explicit close. D03 4.3.4 allows
the current authenticated PC employee to request a copy of an original
Unknown notice with a reason, printer inspection and duplicate risk
acknowledgement. This action needs no additional PIN. Kitchen order
reprint authorization is separate.

## Boundaries and storage

Both version 1 IndexedDB databases keep the existing `pending` store and
`{ version, scopeKey, intent }` record. Each key includes the service origin,
branch, device and employee. A notice key also includes the movement
request, table session and original print job. The records contain the
business reason and no login credentials.

1. The PC waits for the unique add transaction to complete. On every new
   submission and explicit replay it reads the reservation back. Validators
   rebuild fields in canonical order. For a transfer the comparison includes
   the UUID, both session IDs and versions, reason, ordered line IDs,
   quantities, notification quantities and preview token. For a notice copy
   it includes the UUID, exact reason and both declarations.
2. Only a matching reservation and a live action can start a POST. The
   [ten-second read deadline](0331-pc-pos-table-operation-read-recovery.md)
   applies separately to each local read and status GET. An expired or
   abandoned read cannot advance an action. The PC clears the previous
   warning when a check or replay starts. Both controls stay disabled
   until that action finishes. The read deadline adds no timer to
   IndexedDB writes, the preview POST or either command POST.
3. An accepted receipt or definitive transfer rejection is distinct from
   retiring its local record. The delete transaction reads and compares the
   whole validated command again. An empty slot needs no work. An invalid
   or different record survives. An explicit reread can surface a distinct
   command for separate review. No local operation reverses a Branch write.
4. Replacing the authenticated client or storage owner discards the draft,
   acknowledgements and in-flight UI actions. Changing the transfer source,
   version, state or cancellation eligibility retires its preview. A table
   refresh leaves an in-progress cleanup reread with its authenticated
   journal. Replacing that owner cancels the reread. Locking or leaving
   can end the browser wait after the Branch has accepted a POST.

The local checks do not lock other tabs across a network request. Branch
idempotency remains authoritative. If the view closes before cleanup, its
in-memory outcome can be lost. A new visit treats any remaining reservation
as pending and offers the existing owner-only status check. The
[transfer](../api/branch-transfer-items-v1.md) and
[copy](../api/branch-transfer-notice-reprints-v1.md) APIs and the D18 and
D20 lock, confirmation and print rules are unchanged.

## Verification

The [transfer suite](0265-pc-pos-transfer-items-acceptance.md) runs 39 cases
and the [copy suite](0263-pc-pos-transfer-notice-browser-acceptance.md)
runs 18. Ten new cases run in each suite. Only the transfer suite also
exercises a definitive rejection.

| Cases | Evidence |
| --- | --- |
| StorageAdd | Reject a local write before sending. Require a new confirmation after the operator rereads an empty slot. |
| ReservationTimeout, ReservationLock | Withhold a completed local read after reservation until expiry or lock. Verify zero POSTs, then recover the exact body after a manual 404 check. |
| ReplayTimeout, ReplayLock | Interrupt the local check for an explicit replay of a request that never reached the Branch. Only another deliberate replay can send it. |
| PostCleanup, LookupCleanup | Fail the local delete after an authentic accepted POST or owner GET. Preserve the outcome while blocking new sends. |
| CleanupRead | Delay a reread after failed cleanup. Retain the same command and finish with a separate local reread. |
| PostLock, LookupLock | Hold an authenticated response across lock. Recover by manual GET with the same owner and exactly one Branch record. |
| RejectedCleanup | A competing transfer changes the table version. The failed delete keeps the rejection visible. Cleanup creates no transfer and grants no preview. |

Run the suites sequentially on a clean Windows checkout. Set `$dir` to
the ignored directory for this handoff and use fresh output paths. Compare
each ordered plan with the runner's `-ListCases` output.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransferItems.ps1 -ReportPath "$dir/edge-transfers.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeNoticeCopy.ps1 -ReportPath "$dir/edge-copies.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeKitchenReprint.ps1 -ReportPath "$dir/edge-kitchen.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ReportPath "$dir/edge-table-commands.json"
pwsh tools/verify.ps1 -Quiet
~~~

The kitchen suite checks the shared browser fault helper. The table command
suite checks adjacent operations. Each browser case uses a disposable
loopback Branch and a fresh Edge context. Only the Branch writes SQLite.
The fixture observes real local reads and command responses, withholds
selected completions and can fail a local write. It never supplies a fake
command receipt or changes stored intents. Component tests separately
exercise two tabs, malformed storage, reused UUIDs and late results with
controlled clocks. The evidence covers software behavior only. No physical
printer, cash drawer or live Central service participates. D21.3 requires
explicit user approval before merge for printing and session-sensitive work.
