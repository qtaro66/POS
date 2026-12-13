# Branch cancelled-bill adjustment evidence v1

GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/adjustments`

Authenticated PcPos only, HTTPS/no-store, zero body. Branch comes from claims. No extra
PIN or CancelBill/ApplyDiscount/OverrideItemPrice permission for reading; private original
command recovery stays unchanged. Validate immutable finalization and captured line IDs
before source reads in the same read-only SQLite transaction.

Query keys: source (Discount default, or PriceOverride), limit (default10,1..20), cursor
(canonical base64url,1..4096). Unknown, duplicate, empty, malformed or mismatched values
fail400. Finalization ID is canonical lowercase UUID-D. Cursor binds Branch/subject/
session/source/limit/schema cookie, insertion high-water and real row/action anchors.

Page fields exactly: schemaVersion1, branchId, asOf UTC, commandRequestId, tableSessionId,
source, items and nextCursor (null/string). Sources are separate insertion-order histories,
not a merged chronology. Empty succeeds only for a validated subject; no total is inferred.

Item fields exactly: actionRequestId, source, deviceId, requesterEmployeeId,
approverEmployeeId, tableVersion, committedAt UTC, discount and price. Version is a
committed action version and cannot exceed the proven pre-closure version. Exactly one
source body is non-null. No mutation command, PIN, raw evidence or full bill totals.

Discount body: orderLineId (null for bill), before, after. Each state has exactly kind
(null/FixedAmount/Percentage), requestedValue (nullable), eligibleBase, requestedAmount,
appliedAmount. Unset discount has null requested value and zero requested/applied amounts;
amounts are nonnegative and applied is capped by eligible base. Percent values are at
most100. Values are the validated recorded calculation at that action, not current money.

Price body: orderLineId, masterUnitPrice, previousUnitPrice, effectiveUnitPrice, reason
(nullable), beforeLineDiscount, afterLineDiscount, beforeBillDiscount, afterBillDiscount.
Prices are nonnegative base-item unit prices, including valid0. Reason is optional,
trimmed, maximum500 without control characters. Discount states use the same shape;
kind and requested value do not change merely because price changes. Target line IDs
for both sources must belong to captured finalization evidence.

Original source readers validate hashes, canonical receipts/requests, actor/approver and
audit/shared-receipt bindings and stored calculations. Corrupt selected/lookahead rows
fail503 without partial new evidence or repairs. No current Catalog/live-line substitution,
refund inference, draft-price history reconstruction, audit lookup, outbox, print or
mutation occurs. Schema50, permissions and calculation rules remain unchanged.

Errors use schema1 BranchOrderingError:401 identity,403 non-PC,400
InvalidCancelledBillHistoryQuery,404 CancelledBillHistoryNotFound (missing/foreign subject),
503 CancelledBillHistoryUnavailable. Missing cursor anchors/schema changes require fresh
read. See architecture0284 for client race handling, synthetic validation and D21.3 approval.
