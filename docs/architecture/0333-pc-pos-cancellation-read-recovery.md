# PC POS cancellation read recovery

A cashier who loses a response needs to check the original request before
taking payment or submitting another cancellation. This extends the
[table read deadline](0331-pc-pos-table-operation-read-recovery.md) and
[order entry recovery](0332-pc-pos-order-entry-read-recovery.md)
to two separate operations.

- [Cancel a payment request](0238-pc-pos-cancel-payment-request.md) returns
  an eligible PaymentPending session to Ordering under D04.1. The cashier
  confirms the action. It neither collects nor reverses money.
- [Cancel a bill](0278-pc-pos-cancel-bill-finalization.md) closes an eligible
  unpaid Ordering session under D01.3. The Branch still checks a fresh
  authorized PIN, table version, D06 completion and absence of effective
  payments. The original bill history survives.

## Operator actions

| Interruption | Next action | Safeguard |
| --- | --- | --- |
| The local journal cannot be read | Reread it with the button in the affected form. | New cancellations in that form stay disabled. The cash form stays hidden until the payment cancellation journal is readable and the selected session has no unresolved cancellation. |
| The Branch lookup stalls or returns invalid evidence | Check the original request again. | The request stays saved. A timeout provides no evidence of absence and never authorizes a retry. |
| The Branch confirms no payment cancellation was recorded | Explicitly confirm retry. | A second status GET and a fresh journal read must still show the same pending request before the original payload can be sent. |
| The Branch confirms no bill cancellation was recorded | Supply a new authorized PIN for the original intent. | The saved request ID, session, table version and reason must still match. If verification fails, the form discards the PIN and requires a local reread. |
| The Branch recorded a result but local cleanup failed | Finish cleanup locally for a known bill result. | The result stays visible with a local warning. A later missing result cannot enable a duplicate submission in this view. |
| The table refresh fails after cleanup | Refresh the table view. | The confirmed cancellation stays separate from the refresh error. |

## Ownership and storage

Each local read and status GET has its own ten-second deadline. A sequence
of reads may take longer. An IndexedDB operation can finish late. Its result
cannot change the retired form. The form discards its confirmation,
lookup and retry state when the screen locks or the client, selected
session, table version or status changes (D18.3 and D18.4).
A replacement employee cannot check or resend another employee's saved
payment cancellation. The bill journal is scoped to the Branch service,
branch, device and employee. PIN input never enters the journal.

The read deadline does not apply to writes. After staging a payment
cancellation, the view must still be current for the POST to start. The
preflight lookup can be cancelled independently of a POST already in flight.
Finalization compares the full saved command inside the delete transaction.
A replaced record survives even if the request ID matches. Any further saved
payment cancellation for the selected session requires its own check.
Branch receipts, permissions, API contracts, database schemas, cash handling
and print behavior are unchanged.

## Verification

Run the five complete Edge suites sequentially on Windows. They share a
loopback HTTPS port. Set `$dir` to the ignored handoff directory and use fresh
report paths. Compare each ordered report with that runner's `-ListCases`
output and verify the same clean commit throughout.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelBills.ps1 -ReportPath "$dir/edge-cancel-bills.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ReportPath "$dir/edge-cancel-payment.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDraftPrices.ps1 -ReportPath "$dir/edge-draft-prices.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgePriceOverrides.ps1 -ReportPath "$dir/edge-prices.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDiscounts.ps1 -ReportPath "$dir/edge-discounts.json"
pwsh tools/verify.ps1 -Quiet
~~~

| Suite | Cases | Coverage |
| --- | ---: | --- |
| CancelBills | 31 | Includes BillLookup, BillAbsent, BillLock, BillAbsentLock, BillRetryPrompt, BillJournal, BillRetryJournal and 14 [command recovery cases](0338-pc-pos-adjustment-command-recovery.md). |
| [CancelPayment](0241-pc-pos-cancel-payment-browser-cycle.md) | 84 | Includes PaymentLookup, PaymentAbsent, PaymentLock, PaymentAbsentLock, PaymentRetry, PaymentRetryLock, PaymentJournal and PaymentRetryJournal. The later [table command recovery cases](0337-pc-pos-table-command-recovery.md) add 33 checks of staging, cleanup and lock behavior. |
| [DraftPrices](0339-pc-pos-draft-price-command-recovery.md) | 56 | Shared ordering storage, approval recovery and [basket submission recovery](0340-pc-pos-basket-submission-recovery.md). |
| PriceOverrides | 26 | Shared adjustment journal and sent item prices. |
| Discounts | 25 | Shared adjustment journal and discount approvals. |

The new cases delay genuine authenticated Branch replies or withhold one
read-only IndexedDB completion event in a disposable page. They check the
saved request, request sequence and read-only SQLite evidence before the
cashier resumes. Payment checks compare the business rows and all immutable
outbox event fields, including the branch sequence. Background delivery
can independently update retry, status and lease metadata. Existing
acceptance checks still verify the final cancellation and settlement effects.

Component and Node tests also cover ignored aborts, duplicate clicks,
same-ID replacement, competing tabs, slow writes and failed local cleanup.
These fixtures establish software behavior without contacting a physical
printer, drawer or payment device. D21.3 requires explicit user approval
before merge for payment and PIN authorization paths.
