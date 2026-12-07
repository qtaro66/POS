# Branch unpaid cancelled-bill history v1

Authenticated PC POS GET only, HTTPS/no-store and zero-body boundary:

- `/api/v1/ordering/transaction-history/cancelled-bills`
- `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}`

Branch comes only from authenticated claims. Any authenticated PC staff/device in
that Branch can read the recorded evidence without an additional PIN or CancelBill
permission. Mobile is forbidden. The separate owner command-recovery route is unchanged.

List query keys: optional exact `tableId`, `tableSessionId`, `commandRequestId`, `limit`
(default20,1..50) and opaque `cursor` (at most2048 base64url characters). Identifiers
are trimmed, control-free and at most128 characters; command UUIDs are canonical
lowercase D format. Unknown, duplicate, empty or malformed values fail400. Changing
filters or limit requires a fresh search without a cursor. Detail accepts no query.

Page has exactly schemaVersion1, branchId, criteria, items, nextCursor (null or string)
and observedAt (UTC). Criteria always has tableId, tableSessionId, commandRequestId
(nullable strings) and limit. Items are the immutable fourteen-field CancelBill receipts
documented in branch-cancel-bill-v1.md. The insertion-order high-water/anchor cursor
keeps newer cancellations outside an existing traversal. Refresh starts a new traversal.

Detail has exactly schemaVersion1, branchId, receipt, lines and observedAt. A line has
orderLineId, sellableItemId, displayName, originalQuantity, activeQuantity (0), status
(recorded Active or Cancelled), unitPrice, masterUnitPrice, fulfillmentType (DineIn or
Takeaway), and comment (nullable). These are captured fields from the immutable
finalization snapshot. Option/current-Catalog data is not synthesized. Line count
equals receipt.historicalLineCount. This is unpaid finalization history, not a paid
receipt or a refund view; previousAmountDue is the recorded zero amount at finalization.

Errors use schema1 BranchOrderingError:401 invalid identity,403 non-PC,400
InvalidCancelledBillHistoryQuery,404 CancelledBillHistoryNotFound (detail absent or
foreign Branch),503 CancelledBillHistoryUnavailable (unreadable/corrupt provenance).
Reads never create an audit, outbox event, command receipt or other mutation.

Schema50 stays unchanged. Only finalizations with validated immutable CancelBill
evidence are listed; legacy states without such evidence are not backfilled. See0279
for stable search, client race handling, evidence limits and D21.3 merge approval.
