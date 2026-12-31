# Bound cash results and recovery retention

The cash HTTP adapter previously returned any parsed 200 or 409 without checking
its financial shape. Cash recovery removed its saved tuple on either status,
and the UI could display an unbound receipt or lose recovery after a malformed
response. This slice validates the existing wire DTO without changing it.

The client snapshots authenticated branch/device/employee identity and checks
the original session, expected version and tender against the response. Shift,
store, receipt, calendar date and simulation-print status must be valid. Tender,
applied and change must be nonnegative safe two-decimal amounts and balance in
integer minor units. This is protocol validation, not client-side pricing or
tax calculation. Valid 0.29 and zero bills remain supported. Inputs with invalid
IDs, UTC timestamps, versions or money fail before transport/storage writes.

RequestPayment uses the existing durable envelope validator and requires the
matching request/session, PaymentPending state and expected next version before
refresh. Cash recovery independently validates results so callers bypassing the
HTTP adapter cannot retire a request with an unbound response. Owner identity is
snapshotted at construction, not read from a mutable caller array after await.

Malformed or mismatched cash 200 and unknown 409 responses become protocol
failures. The original credential-free recovery tuple is retained and the UI
does not show success. Existing retirement semantics remain for a matching 200
or exactly schemaVersion 1/errorCode CashSaleUnavailable 409. A known rejection
is not a captured receipt. The server DTO has no request-ID echo, so validation
binds its existing session/version/device/employee/tender fields; request-ID
reuse/idempotence remains a server guarantee and recovery preserves original bytes.

Focused client tests cover malformed identities/fields, money/date validation,
unsafe versions, immutable owner, storage retention and exact recovery. Extend
the real Edge plan from ten to fourteen cases: commit real cash, corrupt the
browser response, retain the pending request, reload, then explicitly recover
the original receipt without another sale/job. Prior ten cases stay regressions.
Node database access remains read-only; response injection never writes SQLite.

No schema, backend wire contract, permission, dependencies or physical transport
changes. D21.3 requires explicit approval before merge for payment/security.

## Cash retry review on PC POS

D04.1, D04.5 and D18.2 preserve the current authenticated operator and
distinguish cash tendered from the amount applied and the change. A lost
response can mean the sale has already committed. The original tender is
shown as request evidence, never as a confirmed sale. The same form used to
allow editing the amount even though retry sent the previous amount.

The form now replaces the editable tender with the original amount, bill
session, version and request ID. Explicit replay keeps the original timestamp
and all other arguments. Reload shows the same evidence for the signed-in
owner. No automatic POST is triggered. RequestPayment keeps its existing
contract and handling.

The recovery client checks the initial write before sending, serializes cash
attempts within that client and compares the displayed command with the full
saved tuple immediately before a retry. A stale action cannot recreate a
removed request or overwrite a replacement. The existing storage key and
six fields are unchanged. Separate tabs and terminals still rely on Branch
idempotence and payment state checks.

Only a validated receipt or the exact CashSaleUnavailable rejection retires
the matching record. An uncertain response retains the request. A known
rejection clears the tender for a fresh manual submission with a new ID.
A failed table refresh does not change an observed recovery result. A retired
recovery view cannot show its result or refresh the next operator's table.

The local tests cover storage races, failed persistence, stale UI, owner
replacement and receipt retention. See the [cash cycle](../pc-pos-browser-cash-cycle.md)
for the Edge evidence. This change does not alter the Branch API, financial
calculations, authorizations or hardware integration. D21.3 Payment applies.

## D18.7 floor return and change for the single cash simulation

Both the table form and explicit cash recovery report a verified cash result
to the authenticated workspace. Revalidate the command, owner, version, amounts
and receipt before leaving payment. Clear the paid selection before awaiting
the floor reload. A late acknowledgement cannot displace a different selected
table. A failed floor read cannot erase the receipt or reopen payment.

Display the committed change, including zero, in a non-modal floor overlay.
Use the result directly. The original table is shown on direct completion.
Recovery uses the original receipt reference because the saved tuple has
no physical table label. The read-only overlay has no countdown or action,
does not take focus and ignores pointer events. The simulation DTO has no
server commit timestamp. The ten-second window starts at local verification
of the successful acknowledgement, including an explicitly recovered result.
Changing pages or receiving a print response does not restart it.

The receipt simulation controls belong to the latest receipt on the floor.
There is no automatic print request or retry. A failed or unknown result
updates a visible matching overlay and leaves a receipt-specific warning on
the floor after expiry and in System. Older late failures remain associated
with the older receipt. The warning list lives in memory for this signed-in
workspace. Replacing the client retires the timer and messages. A print
failure never changes the sale. Branch remains the durable record.

### Confirming an uncertain simulation (D04.9, D18.7, D18.10, D20.3)

If a simulation reply is lost or unusable, Tables and System offer a
receipt-specific check outside the change overlay when the client supports
receipt history. Each explicit check uses the existing read-only receipt
evidence endpoint for the original cash request. It never resends a sale,
starts a simulation, prints a copy or opens the drawer. The original sale
and its change deadline remain unchanged.

The authenticated Branch, cash request, table session, receipt number and
evidence contract must match. A recorded failure keeps the warning. A
recorded simulation success clears only that warning and identifies the
receipt in a confirmation until the next sale or successful check. Only the
latest matching sale can display its recorded text. Simulation success
does not establish physical output.

No recorded result, unavailable or mismatched evidence and a ten-second
local read timeout all preserve uncertainty. Only another explicit read is
offered. The client allows one read per issue across pages, cancels reads
on owner replacement and ignores late completions.

This covers simulated single cash payments only. Receipt-job monitoring after
a new login, live devices, non-cash and split settlement require separate
evidence. The bottom-right layout is provisional pending physical display
acceptance. See [browser evidence](../pc-pos-browser-cash-cycle.md).
