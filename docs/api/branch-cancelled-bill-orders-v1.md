# Branch cancelled-bill original orders v1

GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/production-orders`
GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/production-orders/{snapshotId}`

Authenticated PC only, HTTPS/no-store, zero body. Branch derives from claims. Same-Branch
staff need no extra PIN/CancelBill permission; owner-only command recovery stays private.
The finalization is validated before its exact Branch/session snapshots are inspected.

List query keys: limit (default20,1..50), cursor (canonical base64url,1..4096). Detail
accepts no query keys. Unknown, duplicate, empty, malformed or mismatching criteria
fail400. The finalization ID is canonical lowercase UUID-D. Snapshot IDs are trimmed,
nonempty, maximum1024 and contain no control characters; encode them in the path.

Both envelopes have exactly schemaVersion1, branchId, asOf UTC, commandRequestId and
tableSessionId. List adds items and nextCursor (null/string); detail adds snapshot and
lines. Cursors bind Branch/subject/session/limit/schema cookie and real row/ID anchors
with an insertion high-water mark. Missing anchors require refresh.

Each item has exactly snapshotId, orderBatchId, submittedRequestId, tableSessionId,
tableId, productionStationId, submittedAt UTC, lineCount and unique ordered orderLineIds.
Each detail line has exactly orderLineId, lineSequence, displayName, quantity,
fulfillmentType (DineIn/Takeaway), comment (nullable) and options. Each option has exactly
optionGroupId (nullable), displayName and quantityPerItem. Quantities are positive
integers, sequences strictly increase, and line IDs match the snapshot list order.
Snapshot line IDs and original quantities must match immutable finalization evidence.

Original names/options/notes come from hash-validated submission snapshots, not current
Catalog or live lines. Original table ID can differ from the table at finalization.
No prices, cancellation/refund amounts, print status or production success are inferred.
An empty list is successful only for a valid subject; it is not proof of no submitted
orders. Snapshots belonging to other sessions are not fetched even after transfers.

Errors use schema1 BranchOrderingError:401 invalid identity,403 non-PC,400
InvalidCancelledBillHistoryQuery,404 CancelledBillHistoryNotFound (missing/foreign
subject or snapshot),503 CancelledBillHistoryUnavailable (corrupt stored evidence).
Selected/lookahead corruption fails closed; reads do not repair or write lookup audit,
receipts, outbox or print jobs. Schema50 and permissions remain unchanged.

See architecture0281 for client race guards, synthetic hardware-free coverage and
D21.3 explicit approval before merge.
