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

The PC list keeps its first observation time and resolved search criteria across
pages. A continuation must return at least one new cancellation and must preserve
the Branch and criteria. A cursor pointing back to any consumed page invalidates
the whole response before rows are appended. The selected detail and accepted
rows remain visible. Refresh starts over with the applied filters, leaving any
unsubmitted edits separate.

The same checks for empty continuations, cycles and repeated record identities
cover original orders, print attempts, transfers, discounts, price approvals and
the shared event view. Print attempts also require distinct attempt numbers.
Each view retains its existing recovery controls. Reading a page never retries a
print job or changes the cancellation.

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

## Optional recorded audit criteria

The list additionally accepts `requesterEmployeeId`, `approverEmployeeId` (exact,
ordinal, case-sensitive original IDs, max128), and `reasonContains` (literal
ordinal/case-sensitive substring of the captured command reason, max500). Each
provided value must be nonempty, normalized without outer whitespace and free
of control characters. Unknown actors honestly return an empty list; the current
staff directory and current CancelBill permission are never consulted. A null
original reason cannot match a text filter. Thai, `%` and `_` are ordinary text,
not SQL wildcards or a regular expression. Values use bound SQL parameters.

Each new criterion combines with all existing criteria, including optional Branch
[Today/exact business date](branch-cancelled-history-business-date-v1.md), and
participates in the high-water cursor hash. Continue with the concrete effective
criteria returned on the first page; changing/removing any criterion requires a
fresh search. The optional properties are included in criteria only if supplied.
Omitted fields preserve old four-field and date-only five-field JSON bytes/hash/
cursors. The fourteen-field receipt and detail remain unchanged (schema1).

Selection uses retained requester/approver columns and literal `instr` on the
original receipt reason in the same read-only SQLite snapshot. Selected and
lookahead records must still pass the complete immutable receipt/evidence/hash/
audit/command/outbox proof, including new criterion membership. A corrupt selected
record fails the whole page503 without leaking raw data or broadening the query.
Client contracts independently reject unknown/malformed or changed criteria and
receipts outside the requested original actor/reason scope. These filters do not
change authorization, add a PIN, audit a lookup, or issue a command/print action.
The new UI fails closed against an older Branch lacking audit-search support.
Public contract additions require D21.3 approval before Antigravity merges.
