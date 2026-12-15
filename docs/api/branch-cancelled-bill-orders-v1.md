# Branch cancelled-bill original orders v1

GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/production-orders`
GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/production-orders/{snapshotId}`

Authenticated PC only, HTTPS/no-store, zero body. Branch derives from claims. Same-Branch
staff need no extra PIN/CancelBill permission; owner-only command recovery stays private.
The finalization is validated before its exact Branch/session snapshots are inspected.

List query keys: limit (default20,1..50), cursor (canonical base64url,1..4096),
optional exact orderBatchId/orderLineId/productionStationId (canonical, max256,
case-sensitive, nonempty/trimmed/control-free). These filters combine. Detail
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

## Original-order search criteria

When any new filter is supplied the list additionally returns criteria with exactly
orderBatchId, orderLineId, productionStationId (strings or null) and limit. Empty
filtered results include the same evidence. Unfiltered lists omit criteria, retaining
old seven-field envelopes and v1 nine-field cursor bytes. New nonnull filter fields
append to the cursor and are omitted otherwise. Changing or removing any filter
requires a fresh search; a filtered cursor cannot continue an unfiltered query.

Selection uses the original snapshot's batch/station columns and hash-validated
line membership in the immutable cancellation evidence. Every scanned line-filter
candidate is proved before membership is considered; matching selected/lookahead
records retain complete snapshot/quantity/parent proof in one read-only transaction.
No current catalog, table/session reuse, staff roster or production station state
reconstructs data. A valid absent match is200/empty; corrupt relevant/scanned proof
is503 without partial data. Detail/print-evidence/attempt and transfer query
contracts remain unchanged; order filters cannot be silently dropped there.

The client snapshots supported primitive query fields before awaiting transport,
including cursor/limit, for both cancelled and cash original-order list reads.
Unknown/malformed fields fail before transport. Filtered cancelled pages require
exact scope evidence and captured item membership; missing old-server evidence
fails closed with no broader retry. UI applies edited fields only on Search, keeps
applied scope on Refresh/More, clears to the original unfiltered subject and retires
old list/detail/continuation results when query or subject/owner changes. No extra
PIN, audit/write, cancellation/reprint/refund or hardware operation is added.
D21.3 explicit approval is required before merging optional public criteria/cursor
additions. See architecture0302 for evidence and compatibility limits.
