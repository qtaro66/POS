# PC POS adjustment command recovery

A cashier can lose a response after the Branch has already changed a bill.
Keep the original request until the Branch confirms its outcome. The three
actions below use the same recovery steps and separate local records.

| Action | What stays fixed | Existing boundary |
| --- | --- | --- |
| [ApplyDiscount](0271-pc-pos-discount-workspace.md) | Bill or line, discount kind and requested value, including removal | D01.1. The Branch applies the discount and returns the recorded amounts. |
| [OverrideItemPrice](0274-pc-pos-price-override-workspace.md) | Sent line, new unit price and optional reason | D01.2. An unsent [draft price](0339-pc-pos-draft-price-command-recovery.md) has its own approval workflow. |
| [CancelBill](0278-pc-pos-cancel-bill-finalization.md) | Original unpaid bill and optional reason | D01.3. Resolve active items through D06, pending inspections and effective payments first. [Cancelling a payment request](0238-pc-pos-cancel-payment-request.md) is a separate action. |

All three preserve the request ID, table session and expected version. The
logged-in employee remains the requester. Branch checks the approving
employee's current permission on every POST. General POS access grants
no approval. The existing permission, pricing, rounding, eligibility and
settlement rules remain in force.

## What the operator can do

| Situation | Next action | What the POS does |
| --- | --- | --- |
| The local record cannot be read or reserved | Reread it from the affected panel. | Discard the PIN and block dispatch. If another tab holds a request, show that request for review. An empty reread requires a new confirmation. |
| The result is uncertain, including a lost reply or denied PIN | Check the pending request with the original login. | Read the Branch result by ID without a PIN. Restoring a page or unlocking reads only local recovery state. Neither action resends a command. |
| The Branch reports the original request missing | Verify the saved details and deliberately retry with a fresh PIN. | Match the local record after the 404 and again on submission. Send only the original command. The Branch can still reject it or return the original receipt. |
| The Branch accepted or definitively rejected the request but local cleanup failed | Use **ล้างคำขอที่ทราบผลแล้วในเครื่อง**. | Keep the outcome visible. Reread the local record and remove only an exact match. Cleanup makes no command POST or status GET. A successful cleanup requests a table refresh. |
| The record now contains different details under the same ID | Stop and reconcile the original request with the Branch. | Keep the conflicting row and block reuse. A different ID belongs to another request and needs its own status check. |
| The table refresh fails | Refresh the current table. | Keep the known outcome distinct from a refresh error. A new attempt clears the previous rejection notice. |

A confirmed result belongs to the active sign-in and can survive selection
changes while that workspace stays open. A lock, replacement client or
storage provider retires the previous form and result, including a new login
by the same employee. A reload can restore only the PIN-free request.
An accepted receipt can be retrieved again. A rejection notice is transient.
A later missing response cannot reopen retry for a known acceptance in the
current view.

## Storage and response checks

* Each action keeps its existing IndexedDB database and version 1 `pending`
  store. The key includes service origin, Branch, device and requester.
  The envelope contains only `version`, `scopeKey` and `intent`. A stored
  `undefined`, invalid command, wrong owner or extra field prevents use of
  that row. The client never repairs it silently.
* The form reserves a new command with an atomic add, waits for commit and
  reads back the validated command before the first POST. A successful
  read observes a point in time. It cannot lock the database through a
  network call. Branch idempotency and state checks still apply.
* Only a v1 GET 404 with exactly `schemaVersion` and the matching string
  `errorCode` (`DiscountNotFound`, `PriceOverrideNotFound` or
  `CancelBillNotFound`) can lead to retry. A bound receipt or a recognized
  action-specific business rejection on POST 409 can authorize cleanup.
  Request ID conflicts, invalid receipts, ambiguous errors, 401 and 403
  retain the record. A 404 alone never removes it.
* Cleanup reads and compares the validated full command in the delete
  transaction. An absent row means another tab already cleared it.
  A replacement between an earlier check and this transaction survives.
  Clearing a stored request cannot reverse the Branch outcome.
* Each local read and status GET has a separate ten-second deadline. Changing
  the session, version or status retires outstanding form work. A late read
  cannot send, retry or start a delete. An already-started write may finish.
  The existing write and transport limits are unchanged. See
  [order entry recovery](0332-pc-pos-order-entry-read-recovery.md) and
  [cancellation recovery](0333-pc-pos-cancellation-read-recovery.md).
* Under D18.2–D18.4 and D20.2/D20.4, PIN entry is command-local. Submission,
  cancellation and form replacement clear the input. PINs and credentials
  stay out of the journal and reports. Locking cannot undo a committed POST.

## Verification

Run the three adjustment suites, the two regressions for the
[shared journal](0336-pc-pos-transfer-command-recovery.md) and the existing
bill finalization regressions sequentially on a clean Windows checkout.
The isolated Edge fixtures share a loopback
HTTPS port. Set `$dir` to the ignored handoff directory and use fresh report
paths. Each report must match its ordered `-ListCases` manifest and the
same clean commit as the gate.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDiscounts.ps1 -ReportPath "$dir/edge-discounts.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgePriceOverrides.ps1 -ReportPath "$dir/edge-prices.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelBills.ps1 -ReportPath "$dir/edge-bills.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransferItems.ps1 -ReportPath "$dir/edge-transfers.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeNoticeCopy.ps1 -ReportPath "$dir/edge-copies.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDraftPrices.ps1 -ReportPath "$dir/edge-draft-prices.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ReportPath "$dir/edge-cancel-payment.json"
pwsh tools/verify.ps1 -Quiet
~~~

Discounts (25), PriceOverrides (26), CancelBills (31), TransferItems (39)
and NoticeCopy (18) cover 139 cases. The current DraftPrices manifest (48) and
CancelPayment (84) cover separate approval and table workflows. These seven
suites now contain 271 cases. The draft price additions are described in
[draft price command recovery](0339-pc-pos-draft-price-command-recovery.md).
Each of the first three suites includes the following 14 checks.

| Cases | Evidence |
| --- | --- |
| StorageAdd | A failed local write sends nothing. The operator rereads the empty slot and confirms again. |
| ReservationTimeout, ReservationLock | Interrupt the committed reservation read. Preserve the exact original command without a POST. |
| AbsentReadTimeout, AbsentReadLock | Interrupt the local check after a genuine 404. Require another explicit check before PIN entry. |
| ReplayTimeout, ReplayLock | Interrupt verification after a fresh PIN. The late read cannot send. |
| PostCleanup, LookupCleanup | Fail the delete after a real accepted POST or owner GET. Keep the receipt and complete local cleanup with no second command. |
| CleanupRead, CleanupLock | Interrupt the local cleanup reread. Confirm the original row remains available. |
| PostLock, LookupLock | Hold a Branch response across lock. Reopen with the same requester and check the original receipt manually. |
| RejectedCleanup | A competing change wins. Preserve it through a failed delete and local cleanup. A competing order can block bill cancellation without advancing the table version. |

Node and component tests also cover malformed errors, same-ID replacement,
unavailable storage, duplicate clicks, late callbacks and operator changes.
Edge compares requests with read-only SQLite evidence, including receipts,
actors, audit and outbox records. These fixtures exercise software only.
No physical printer, drawer or payment device is certified.
D21.3 requires explicit user approval before merge.
