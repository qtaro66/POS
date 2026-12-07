# Branch cancelled-bill transfer evidence v1

GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/transfers`

Authenticated PC only, HTTPS/no-store, zero body. Branch from claims. Same-Branch staff
need no additional PIN/CancelBill permission; original-owner recovery remains private.
Validate immutable finalization and captured lines before reading related transfers.

Allowed query: limit (default10,1..20), cursor (canonical base64url,1..4096). Unknown,
duplicate, empty, malformed or mismatched criteria fail400. Finalization ID is canonical
lowercase UUID-D. Cursor binds Branch/subject/session/limit/schema cookie, insertion
high-water and real row/request anchors. Missing anchors require refresh.

Page fields exactly: schemaVersion1, branchId, asOf UTC, commandRequestId, tableSessionId,
items, nextCursor (null/string). There is no total count or command capability token.

Item fields exactly: transferRequestId, direction (Outgoing/Incoming), employeeId,
deviceId, sourceSessionId, destinationSessionId, sourceTableId, destinationTableId,
sourceVersion, destinationVersion, committedAt UTC, reason and lines. Direction matches
the subject session. Its post-transfer version cannot exceed the proven pre-closure
version. Source and destination remain different sessions.

Line fields exactly: sourceOrderLineId, destinationOrderLineId, displayName,
availableQuantity, movedQuantity, remainingQuantity, notifyQuantity, fulfillmentType
(DineIn/Takeaway), comment (nullable), options. Moved is positive; remaining equals
available minus moved; notify is nonnegative and no greater than moved. Outgoing source
IDs bind to captured originals with available no greater than original quantity;
incoming destination IDs bind to captured originals with moved equal to original.
Each option has exactly optionId, displayName and positive quantityPerItem.

Actors, tables, names/options/notes and counts come from fully validated immutable
transfer evidence/lineage, not current Catalog or live line values. Preview tokens,
original mutation request/receipt, unit prices and discount/financial allocations are
omitted. Counts are not current quantities or monetary refunds, and the page does not
certify transfer-notice printing. Reads do not audit lookup, write outbox, repair, move
items, reprint or dispatch. Schema50 and permissions stay unchanged.

Errors use schema1 BranchOrderingError:401 identity,403 non-PC,400
InvalidCancelledBillHistoryQuery,404 CancelledBillHistoryNotFound (missing/foreign
subject),503 CancelledBillHistoryUnavailable (corrupt stored subject/selected/lookahead
transfer evidence). Empty data succeeds only after subject validation; it is not an
integrity inventory. See architecture0283 for verification and D21.3 merge approval.
