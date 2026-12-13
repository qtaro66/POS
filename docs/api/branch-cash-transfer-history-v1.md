# Cash transaction transfer history v1

GET `/api/v1/ordering/transaction-history/cash-sales/{requestId}/transfers`

PcPos only, HTTPS, claims-derived Branch, no-store. Same-Branch staff may read
without mutation permission or additional PIN. Mobile/invalid identity returns403;
foreign/missing cash returns404 before related evidence. Invalid query returns400.
Missing/corrupt captured bill or related evidence returns503 without partial rows,
tokens or diagnostics. No GET body or caller Branch/actor/PIN override. Cash IDs
are trimmed non-control strings up to256 characters, not necessarily UUIDs;
clients URI-encode them.

Only optional limit (default10,1..20) and canonical base64url cursor (1..4096)
are accepted, once each and nonempty. Cursor binds Branch, cash request, original
session, payment request, limit, schema cookie, row high-water mark and real record
anchor. Rows descend by committed insertion, not a mixed event chronology.
Lookahead evidence is fully validated. Deleted anchors/schema drift invalidate
continuation; refresh starts a new read.

Exact page fields: schemaVersion=1, branchId, asOf (UTC read time), requestId,
tableSessionId, paymentRequestId, paymentPendingVersion, items, nextCursor (nullable).
Each item: transferRequestId (UUID), direction (Incoming/Outgoing), employeeId,
deviceId, sourceSessionId, destinationSessionId, sourceTableId, destinationTableId,
sourceVersion, destinationVersion, committedAt (UTC), reason, lines.
Each line: sourceOrderLineId, destinationOrderLineId, displayName, availableQuantity,
movedQuantity, remainingQuantity, notifyQuantity, fulfillmentType (DineIn/Takeaway),
comment (nullable), options. Each option: optionId, displayName, quantityPerItem.
Counts are recorded integers: moved>0, remaining=available-moved, 0<=notify<=moved.

Direction is relative to the original cash session. Only that side's committed
version must be strictly below the proved PaymentPending version; opposite-session
versions are independent. Original snapshots carry options, fulfillment and notes.
Actors/table IDs/reasons survive catalog changes, later edits and table reuse.
Related lines may be absent from the paid bill (moved away or cancelled); these
facts do not imply paid-item membership, current remaining quantity or refund value.
No prices, allocation money, preview/authorization tokens or commands are returned.

Reads use a read-only SQLite connection and one deferred transaction. Captured
cash/result/payment receipt/bill/audit/outbox proof precedes transfer proof.
Transfer request/receipt/evidence hash, actor audits and line lineage must agree.
Reads never reconstruct current bills/prices, write lookup audits, reprint, render,
dispatch, open drawers, cancel, refund or expand owner recovery permissions.
