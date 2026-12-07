# Branch cancelled-bill event evidence v1

GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/events`
requires authenticated PcPos identity, HTTPS/no-store and no body. Branch comes from
claims. Same-Branch staff may read without an additional PIN or CancelBill permission;
Mobile is denied. The finalization is validated before source evidence is inspected.

Allowed query keys are source (Session or Cancellation; default Session), limit
(default20,1..50) and cursor (canonical base64url, at most4096 characters). Unknown,
duplicate, empty, malformed or mismatched query/cursor values fail400. The subject
command ID is a canonical lowercase UUID-D.

Page fields are exactly schemaVersion1, branchId, asOf (UTC), commandRequestId,
tableSessionId, source, events and nextCursor (null/string). Source-specific opaque
cursors bind Branch, subject/session, source, limit, schema cookie and real row anchors,
with a fixed high-water mark. They are pagination state, not authorization tokens.

An event has exactly eventId, source, requestId, occurredAt (UTC), employeeId,
deviceId, session and cancellation. Session events have a non-null deviceId/session
and null cancellation. Session fields are action, previousStatus (nullable),
currentStatus, previousTableId, currentTableId, tableVersion and reason (nullable).
The version cannot exceed the finalization version.

Cancellation events have null deviceId/session and non-null cancellation, with outcome
(Confirmed or PartiallyConfirmed) and lines. Each line has orderLineId, checked,
cancelled, requestedQuantity and notCancelledQuantity. Both count objects have exactly
notStarted, inProgress, completed and notApplicable. Checked counts sum to requested;
cancelled counts cannot exceed checked, and their sum plus notCancelled equals requested.
At least one quantity is canceled, and outcome matches whether all requested quantities
were canceled. IDs and requested quantities must belong to the captured original lines.
No current names, prices, device IDs or monetary cancellation/refund values are invented.

Errors use schema1 BranchOrderingError:401 invalid identity,403 non-PC,400
InvalidCancelledBillHistoryQuery,404 CancelledBillHistoryNotFound (absent/foreign
subject),503 CancelledBillHistoryUnavailable (invalid stored subject/source evidence).
An empty D06 source returns200 only after the finalization anchor validates.

Reads create no audit, receipt, outbox, local history, print dispatch or other mutation.
Schema50/permissions and private command recovery remain unchanged. See architecture0280
for captured-line/orphan guards, client race handling, test coverage and D21.3 approval.
