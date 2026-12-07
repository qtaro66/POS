# Branch cancelled-bill original print evidence v1

GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/production-orders/{snapshotId}/print-evidence`
GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/production-orders/{snapshotId}/print-evidence/{printJobId}/attempts`

Authenticated PcPos only, HTTPS/no-store, zero body. Branch comes from claims. There is
no extra PIN/CancelBill permission. Validate immutable finalization and captured original
production snapshot before inspecting its original KitchenOrder job in one read-only
SQLite transaction. Snapshot/job IDs are trimmed, nonempty, maximum1024, no control
characters and path-encoded. Finalization command ID is canonical lowercase UUID-D.

Job read accepts no query. Attempts allow only limit (default20,1..50) and cursor
(canonical base64url,1..4096). Unknown, duplicate, empty or malformed criteria fail400.
Cursors bind Branch/finalization/session/snapshot/job/limit/schema cookie and real row/ID
anchors with an insertion high-water. Job status/count is observed anew on each page.

Envelopes have exactly schemaVersion1, branchId, asOf UTC, commandRequestId, tableSessionId,
snapshotId and job. Job evidence allows job:null; attempts require a matching job and add
items/nextCursor (null/string). Missing original job is not proof of no order/print/success.

Job has exactly printJobId, requestId, snapshotId, productionStationId, status, attemptCount,
createdAt UTC, isReprint:false and originalPrintJobId:null. Request/station/snapshot must
match original production metadata. Status is PrintQueued, Dispatching, PrintDispatched,
Failed, Unknown or Completed. Count is a nonnegative integer. Job identity remains stable
across pages while observed status/count may change.

Attempt has exactly printAttemptId, attemptNumber, status, automaticRetryAllowed,
startedAt UTC, firstByteAt (nullable UTC) and finishedAt (nullable UTC). Number is positive
and does not exceed observed job count. Status is Connecting, Dispatching, PrintDispatched,
Failed or Unknown. Terminal states require finishedAt; nonterminal states omit it.
Dispatching/PrintDispatched require firstByteAt; Connecting/Failed omit it. Retry may be
true only for Failed before first byte. It is evidence, not an instruction to retry.

No printer address/ID, worker, error detail, lease, credential, payload or hash is exposed.
Reads do not render, dispatch, retry, reprint, repair, audit lookup or write outbox. Recorded
states do not certify paper output. Unknown remains uncertain. Schema50/permissions stay
unchanged; private original-owner command recovery remains separate.

Errors use schema1 BranchOrderingError:401 identity,403 non-PC,400
InvalidCancelledBillHistoryQuery,404 CancelledBillHistoryNotFound (subject/snapshot/job
missing or foreign),503 CancelledBillHistoryUnavailable (invalid stored evidence).
Corrupt selected/lookahead rows fail503 without partial new results. See architecture0282
for limitations, synthetic validation and D21.3 approval before merge.
