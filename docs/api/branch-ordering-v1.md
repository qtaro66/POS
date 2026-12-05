# Branch ordering HTTP API v1

This API exposes the existing durable `OpenTable` and `SubmitOrder` services to
PC POS and Mobile clients. It does not start printer dispatch or Cloud delivery.

All routes below start with `/api/v1/ordering` and require HTTPS and the existing
`BranchPosAuthenticated` device-plus-employee policy. Use the existing device
credential header and `X-POS-Employee-Session` header. No extra PIN is requested
per command. Responses use `Cache-Control: no-store`.

| Method | Relative path | Result |
| --- | --- | --- |
| POST | `/tables/open` | Open or return the existing table session |
| POST | `/orders` | Submit the entire basket as one atomic order batch |
| POST | `/tables/cancel-payment-request` | PC POS returns an unpaid PaymentPending session to Ordering |
| POST | `/tables/close` | PC POS explicitly closes an empty, settled Ordering session |
| POST | `/tables/change` | PC POS moves an Ordering session to a registered Available table |
| GET | `/tables/change/{requestId}/notices` | PC POS reads durable move-notice jobs within its branch |
| GET | `/commands/{requestId}` | Query a durable result, including line rejection details |
| GET | `/table-sessions` | List active sessions within the authenticated branch |
| GET | `/table-sessions/{tableSessionId}/menu` | Frozen item/option prices plus current availability |
| GET | `/table-sessions/{tableSessionId}` | Accepted batches, persisted lines and authoritative bill-preview totals |

The endpoints are included in the development OpenAPI document when enabled.
They remain disabled by default. Set `BranchOrdering:Enabled=true` and
`BranchOrdering:DatabasePath` to an existing, initialized Branch database.
`BranchDeviceAuthentication` and `BranchEmployeeSessions` must both be enabled
and point at the same database; their existing readiness/lifetime validations
still apply. Ordering does not create or migrate a database at startup.

## Requests

Open a table:

```json
{
  "schemaVersion": 1,
  "context": {
    "requestId": "OPEN-EXAMPLE-01",
    "branchId": "EXAMPLE-BRANCH",
    "deviceId": "EXAMPLE-DEVICE",
    "employeeId": "EXAMPLE-EMPLOYEE",
    "tableSessionId": "EXAMPLE-SESSION",
    "clientCreatedAt": "2026-10-31T05:00:00Z"
  },
  "tableId": "A01"
}
```

The three identity fields must exactly match authenticated claims; clients
cannot select another branch, device, or employee. Timestamps must be present
and UTC. Identifiers must be normalized, nonblank, contain no control characters,
and fit within 128 characters. JSON bodies are limited to 64 KiB, including
unknown-length/chunked bodies. Unsupported schema versions and unknown JSON
properties are rejected before business writes.

For `POST /orders`, send the same context structure with a new request ID,
the session ID returned by open, and these payload fields:

```json
{
  "lines": [
    {
      "sellableItemId": "EXAMPLE-ITEM",
      "quantity": 1,
      "fulfillmentType": "DineIn",
      "comment": null,
      "options": [
        { "optionGroupId": "EXAMPLE-GROUP", "sellableItemId": "EXAMPLE-OPTION", "quantity": 1 }
      ]
    }
  ]
}
```

The server derives an immutable batch ID from authenticated branch and request
identity; clients do not send an `orderBatchId`.

`fulfillmentType` accepts exactly `DineIn` or `Takeaway`, per line. Options may
be omitted or empty where the catalog permits. Clients never send prices,
totals, VAT, or production destinations. The existing resolver validates the
whole batch and supplies authoritative frozen prices and routing. It continues
to enforce current Sold Out/activation rules and the `PaymentPending` lock.

## Durable results and retry

Session detail's accepted lines include additive `productionStationId` (string
or explicit null). This is captured order-line routing, independent of later
master-data edits. POS uses it to present ChangeTable notification choices;
stationless lines display the staff-check instruction. Older responses with the
field omitted remain readable, but new POS moves require refreshed routing
metadata. Pending legacy commands retain their original omitted choices.

POS sends explicit per-line notification quantities and invalidates confirmation
when the active-line snapshot changes, including same-version new orders.
After confirmed acceptance it retains a scoped request/session reference locally
for manual-only notice status reads. This reference confers no authority and
stores no credentials or print results. Status loading/failure never implies
printing success. See architecture 0250 for UI/recovery boundaries.

### Close an empty table

`POST /tables/close` requires schemaVersion 1, the authenticated command `context`,
positive `expectedVersion`, and a nonblank trimmed `reason` of at most 500
characters without control characters. Only a provisioned PcPos terminal with
the current active employee session is allowed. No additional PIN is required.

The Branch transaction requires the exact session version and Ordering state,
no active remaining order lines, no open cancellation request and no known
outstanding financial evidence. Noncanonical item status/quantity combinations
also fail closed. Only
Cancelled/zero rows are historical. The UI additionally blocks its current
employee/device's unsent basket or pending submission without deleting it.
In the current model charges require active
lines and cash_sales is the only confirmed-payment store. Captured cash found in
Ordering fails closed. Historical positive bill previews are retained evidence,
not current debt after all items have been cancelled. Extend the financial guard
before adding standalone balance or other confirmed-payment stores.

Accepted results use the standard durable envelope: Closed, expectedVersion+1.
The table becomes Available and can open a new, distinct session. The same
transaction persists the request binding, receipt, CloseTable audit with actor,
time, reason and table/session, and Cloud outbox event. It creates no print job,
bill preview, cash sale or receipt job and never deletes original item history.

Business rejections are durable 409 envelopes: TableSessionNotFound,
TableVersionConflict, InvalidTableSessionState, TableHasRemainingItems,
OpenCancellationRequest or TableHasOutstandingBalance. Changed reason/version/
identity/timestamp or an ID owned by another action returns the non-receipt
RequestIdConflict 409. Exact accepted/rejected replay survives restart, including
after the same physical table has opened a replacement session. Replay never
closes that replacement session.

The POS journals the original canonical bytes before sending. Recovery controls
remain outside the selected session detail, so a now-closed session can be checked
after reload. Reload lists only local entries; an explicit GET checks the result.
NoDurableResult stays unresolved. Only an explicit retry after that check can
send the original bytes, preceded by another status GET. Another employee cannot
take over that pending request through the workspace. Branch schema 40 adds
close_table_requests; initialize/migrate through the normal Branch writer before
using the endpoint. Central and wire envelope versions do not change.

### Cash simulation result validation

The existing opt-in `POST /tables/complete-cash-sale` result contains session,
device, employee, expected version, shift/store, business date, tender/applied/
change, receipt number and `QueuedForSimulation` status. The POS validates these
fields against the original request before treating HTTP 200 as a receipt or
clearing saved cash recovery. Amounts must be safe two-decimal values and balance
in integer minor units; calendar dates and identifiers must be valid. No prices
or tax are calculated by this validation.

Malformed/mismatched 200 or unknown 409 responses remain unresolved protocol
failures. Recovery retains the original tuple and explicit retry reuses its exact
request ID/body. Exactly `{ "schemaVersion": 1, "errorCode": "CashSaleUnavailable" }`
409 retains its existing rejection/retirement behavior; it is not a receipt.
Other transport/authentication failures also do not retire the pending tuple.
The existing DTO has no request-ID field: server idempotence is unchanged.

`RequestPayment` acceptance is checked against the durable envelope, request ID,
session, PaymentPending state and expected next version. These are client-side
checks of existing contracts; no wire version or Branch schema change is needed.

IDs owned by successful cash sales cannot be reused within the same branch for
OpenTable, SubmitOrder, RequestPayment, RequestCancellation or CancelPaymentRequest.
Such collisions return HTTP 409 `{ "schemaVersion": 1, "errorCode": "RequestIdConflict" }`
without a durable-result envelope or new command receipt. Earlier transactional
writes are rolled back. The original cash result remains replayable; querying
the ordering command status does not invent a receipt for that cash operation.

### Cancel payment request

`POST /tables/cancel-payment-request` uses schema version 1, the same authenticated
`context`, and a positive integer `expectedVersion`. It requires a provisioned
`PcPos` terminal and the current active employee session, without another PIN.
The server verifies branch/device/employee claims before invoking the command.
It is available with the ordering API; the cash-sale test flag is not required.

Only `PaymentPending` at exactly that table version can return to `Ordering`.
Existing received-cash evidence blocks reopening independently of the session
status. All other states, including `PaymentInProgress`, `PartiallyPaid` and
`Completed`, are rejected. This command never reverses a payment or closes a table.

The Branch transaction commits the request binding, durable receipt, versioned
state transition, employee/device audit and Cloud outbox together. It preserves
old bill-preview snapshots and queued print evidence; it creates no new print
job, receipt, cash sale or physical action. A later `RequestPayment` captures
a new preview after additional orders.

Accepted results use the standard 200 envelope (`Ordering`, `expectedVersion + 1`).
Business rejections use the standard durable 409 envelope, with
`TableSessionNotFound`, `TableVersionConflict`, `InvalidTableSessionState`, or
`PaymentAlreadyReceived`. Exact retries replay the original result after restart.
Request bindings include the original action, identities, session, UTC timestamp
and expected version. IDs already owned by a cash sale in the same branch are
excluded, including cash sales for a different table session. Checking cash ID
ownership and recording a new binding are atomic.
A reused ID with a different binding, or an ID belonging to
another action, returns 409 `{ "schemaVersion": 1, "errorCode": "RequestIdConflict" }`
without a `result` envelope. This conflict is not a new durable receipt: the old
record remains unchanged, and clients must not treat it as completed recovery.

The POS saves canonical request bytes in its existing credential-free IndexedDB
journal before POST. Reload performs no mutation. The employee explicitly checks
`GET /commands/{requestId}`; `NoDurableResult` remains unresolved. Only a subsequent
explicit retry permits a POST, preceded by another status read, reusing the same
bytes. Unavailable, malformed or mismatched results do not resolve the journal.
Another employee cannot take over the pending command through this workspace.

Branch schema 39 adds `cancel_payment_requests` for immutable request bindings;
Central schema and the wire envelope version remain unchanged. Initialize the
Branch database through the normal Branch writer before using the new route.

### Existing ordering results

- HTTP 200: `result.status = BranchAccepted`, returned after the existing
  transaction commits. This does not mean a printer has printed the order.
- HTTP 409: durable business rejection; `result.errorCode` explains it and
  `validationDetails` preserves per-line catalog errors when present.
- HTTP 400: malformed/invalid context or payload, not a durable command result.
- HTTP 401/403: missing authentication or authorization failure.
- HTTP 413: body exceeds the transport limit.
- HTTP 503 with `BranchDatabaseBusy`: transient SQLite contention; preserve the
  request ID and reconcile its durable status before retrying.
- Command query HTTP 404: `NoDurableResult`; not proof of a business rejection.

Use one globally unique request ID per immutable command. Retransmit that exact
command under the same ID after uncertainty; use a new ID for edited content.
This adapter preserves existing branch-scoped deduplication and does not add
payload fingerprinting or change the Application service's receipt semantics.

The command result wrapper contains the existing `BranchCommandStatusResponse`
under `result` and a parsed optional `validationDetails` object. The GET command
route returns HTTP 200 for any existing receipt, including a rejected receipt.

## Read model boundaries

`/table-sessions` lists `Ordering`, `PaymentPending`, `PaymentInProgress`, and
`PartiallyPaid` sessions, scoped to authenticated branch identity. It explicitly
returns `includesAvailableTables=false`. There is no master table-layout registry
yet, so this is not a complete floor plan and it does not invent empty tables.
Open still follows the existing Application rules for caller-supplied table IDs.

Menu queries return the session's frozen `masterDataVersion`, item/option
prices, group constraints, and current availability flags. Previously opened
sessions do not switch prices when a new package activates. Closed sessions and
sessions belonging to another branch return 404. Categories, table layout,
print-job HTTP views, and client UI integration are follow-up work.

### Active session detail

The session-detail route returns schema version 1, the current session view, a
UTC read-request timestamp (`asOf`), a session-level open-cancellation flag,
accepted `batches`, and nullable `billPreviewTotals`. It uses one read-only SQLite
transaction for all header, receipt, line, option and calculation reads. This
is a current snapshot, not a historical query at the supplied `asOf` time.

Batches are sorted by persisted Branch sequence, with deterministic legacy
fallback ordering. Each contains its server batch ID, request ID, optional
legacy sequence, receipt time and `acceptanceStatus=BranchAccepted`. A batch
without an accepted durable command receipt fails the read instead of being
presented as accepted. It does not expose employee/device credentials.

Lines retain original/active quantities, current persisted status, unit prices,
fulfillment type, comments and options. Cancelled lines remain visible, with
zero active amounts. Legacy options may have a null option-group ID. The
session-level cancellation flag does not claim to identify cancellation requests
per line; that richer workflow remains separate work.

`activeGrossAmount`, `activeDiscountAmount`, and `activeNetAmount` on lines come
from the existing authoritative bill calculator. Batch sums include active
items and line discounts only; they do not allocate a bill-level discount,
service charge, VAT or rounding among batches. They are current active amounts,
not a reconstruction of an original historical batch total before later changes.

`billPreviewTotals` uses the frozen billing policy and the existing calculator,
including item/line/bill discounts, service charge, VAT extraction and rounding.
It is not a receipt, payment balance, or confirmation of received money; it does
not add Card Charge, refunds, or payment-line information. No calculation rules
are changed. If there are no active order lines, it is null even when cancelled
lines remain in the batch list. Clients must show that no active bill exists,
rather than inventing a payment result.

Reading detail does not request payment, unlock a table, persist a preview,
create a print job, produce audit/outbox events, or modify sales records. Unknown,
closed, or other-branch sessions return 404 under the existing complete-identity
authorization and HTTPS/no-store guards.

During Ordering, display totals as current estimates (D10.1). Refresh this
projection after order acknowledgments and other changes; do not use the current
state-transition `tableVersion` alone as a content cache validator. Existing
SubmitOrder behavior does not advance that version on every appended batch.
This endpoint does not change version semantics or provide a replacement for
the separately required completed-session/history workflows.

## ChangeTable

`POST /tables/change` requires the authenticated PcPos device role and matching
active employee/branch/device identity, with the existing HTTPS/no-store guards.
Body: schemaVersion 1, the standard context, positive expectedVersion,
destinationTableId, and a trimmed 1–500 character reason without control characters.
No additional PIN is required for this ordinary PC POS action (D18.2).

The optional notificationSelections array contains { orderLineId, quantity }
entries. Omitted/null keeps the default: notify all active units on lines with
a captured production station. An explicit array is a complete selection;
omitted line IDs within it notify zero, and [] deselects all station notices.
Each quantity is an integer from zero through that line's current active
quantity. IDs must belong to this session's active lines; a stationless line
cannot notify a positive quantity. Duplicate IDs, missing/negative quantities,
invalid IDs and more than 1000 entries are rejected before binding. Syntactically
valid unavailable choices produce durable InvalidTransferNotificationSelection
without moving, allocating an event reference or queueing a notice.

Only Ordering may move. The destination must differ from the current table,
exist in the currently active branch table registry, and have no active session.
A missing registry fails closed; legacy OpenTable compatibility does not permit
arbitrary move destinations. The source may have disappeared from a newer
registry, so it need not still be registered to move out. Branch checks and
updates run in one serialized SQLite transaction.

Success returns the existing command response, with the same tableSessionId,
Ordering and expectedVersion + 1. It changes only the session's current table
and version, returning the source table to Available. Frozen catalog/billing,
items, options, notes, discounts, historical previews and production snapshots
are retained. Existing jobs are neither rewritten nor reprinted. Subsequent
orders use the new current table. This endpoint does not transfer items into
an occupied session or implement bill cancellation/payment reversal.

Schema 41 adds change_table_requests. Metadata, expected version, destination
and reason bind the request ID within its branch. Exact accepted or rejected
replay returns the original receipt across restart or later session transitions.
Changing bound fields or reusing a different command/cash request ID returns
non-receipt 409 RequestIdConflict. Binding, session update, immutable move audit
(source/destination, session, actor/device/time/reason), Cloud outbox and receipt
commit together; failures roll back together. Existing shared command-status
lookup supports explicit recovery with the original request ID.

Durable rejection codes include TableSessionNotFound, TableVersionConflict,
InvalidTableSessionState, DestinationTableMustDiffer, ActiveMasterDataUnavailable,
TableNotRegistered and DestinationTableMustBeAvailable. Clients refresh after
durable results. Uncertain results retain the original journal; status failure
never authorizes retry. NoDurableResult permits only explicit same-body retry
after another status read. Pending moves remain owned by the original employee.

Schema 42 persists the immutable transfer event and each cashier/station notice
in transfer_notice_events and transfer_notice_outbox, in the same serialized
transaction as the move/binding/audit/Cloud outbox/receipt. Each branch allocates
readable TRF references transactionally. Each document gets its own durable
printJobId and content hash. All active lines/options/notes and captured station
IDs are frozen before movement; current master changes do not rewrite them.
Station display text currently uses the captured station identifier. Always
queue one cashier notice, including an empty session, plus one per selected
station. Old order snapshots/jobs retain their old table and payload.

GET /tables/change/{requestId}/notices requires the same complete identity and
PcPos role, HTTPS and no-store. It has no query filters. Successful responses
contain schemaVersion 1, requestId, transferEventId, tableSessionId, original
sourceTableId/destinationTableId, createdAt, dispatchEnabled and jobs
with printJobId, nullable targetStationId (null means cashier) and status.
Queued means persisted, not physically printed. dispatchEnabled is false by
default. It reflects the startup composition of PrintSpoolPolling:Enabled and
PrintSpoolPolling:TransferNoticesEnabled (both must be true), not device health,
per-job printer eligibility, completed delivery or paper output. Configuration
changes require restart to change that composition; reads do not activate a
worker. See architecture 0256 for fail-closed opt-in runtime validation.
No operator identity or document payload is exposed.
The single joined query uses a read-only SQLite connection and never creates a
database or repairs schema. History remains available after session closure.

404 TransferNoticeNotFound covers unknown/other-branch requests, rejected moves
and pre-schema-42 accepted moves without a notice event. Old move replay returns
its original result without backfilling invented notice history. Omitted/null
selection serialization remains compatible with schema-41 request bindings;
an explicit [] is a distinct bound choice. Content/event triggers prevent
updates/deletes, while later job-state updates cannot reverse the move or let
original request replay reset a failed job. Per-job count/latest-attempt evidence
is available through the separate [transfer-notice inspection route](branch-transfer-notice-inspection-v1.md),
without changing this status response or issuing a send command.
Optional runtime dispatch is described
in architecture 0256. Reprint remains separate; D20 Unknown/retry rules still apply.

## Verification and rollout

Safe tests execute generated minimal-API request delegates, JSON binding/result
serialization, guards, and real SQLite transactions. Authentication uses synthetic
principals; tests inspect the required policy metadata but do not prove real
credential issuance, middleware, TLS, browser/mobile, or hardware operation.
No production database or device is used.

Contracts and security-related activation require D21.3 approval before merge.
