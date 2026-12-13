# Cancelled-bill draft price history v1

GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/draft-prices`

Authenticated PcPos only, HTTPS/no-store. Claims determine Branch. No extra PIN or
OverrideItemPrice/CancelBill permission. Mobile403, missing identity401. Original-owner
draft authorization recovery remains a separate private endpoint.

Query accepts only a single nonempty `limit` (default10,1..20) and `cursor` (canonical
base64url,1..4096 characters). Unknown/private/duplicate parameters are rejected.
The path is the canonical finalization command UUID. No body, client Branch/actor,
source selector or PIN is accepted.

The exact response fields are:

| Field | Meaning |
| --- | --- |
| schemaVersion | 1 |
| branchId | Authenticated Branch |
| asOf | UTC Branch read time |
| commandRequestId | Selected cancelled-bill finalization |
| tableSessionId | Proven original cancelled session |
| items | At most limit sanitized authorization facts, descending insertion order |
| nextCursor | Null or source-bound continuation; no total count |

Each item has exactly13 fields: actionRequestId, previousActionRequestId (nullable),
draftLineId, sellableItemId, deviceId, requesterEmployeeId, approverEmployeeId,
tableVersion, committedAt, masterUnitPrice, previousUnitPrice, effectiveUnitPrice and
reason (nullable). Action/predecessor/draft IDs are canonical UUIDs. Prices are
nonnegative recorded base-item unit values including0; reason is at most500 trimmed
characters without controls. Actors and target are the stored historical references.
tableVersion is bounded by the finalization's pre-closure version.

The item is an authorization event, not the mutation command or its receipt envelope.
No PIN, raw evidence, consumption, current head/eligibility or full-bill amount is
exposed. A predecessor link records replacement and does not prove eventual use.
Draft references must not be treated as captured submitted OrderLine references.
The endpoint does not infer whether an approval was consumed, a current price or refund.

One read-only snapshot validates root finalization plus selected/lookahead source
receipts and immediate predecessor receipts/correlations/price links. Root approvals
must start from recorded Master. No live Catalog/current-price lookup or global chain
inventory is performed. Cursor version/Branch/root/session/limit/schema cookie/high-water
and real row/action anchors are checked. Cursor values grant no authorization.

Errors use schemaVersion1 plus code:400 InvalidCancelledBillHistoryQuery,404
CancelledBillHistoryNotFound (including foreign Branch),503 CancelledBillHistoryUnavailable
(contradictory/unreadable evidence). Valid subjects without approvals return an empty
200 page. Selected/lookahead/predecessor corruption yields no partial new page and no
repair/write. Failed continuation does not invalidate already displayed historical rows;
the UI requires refresh before continuing.

See architecture0286 for privacy, proof bounds, tests and D21.3 merge approval.
