# Cash transaction price history v1

GET `/api/v1/ordering/transaction-history/cash-sales/{requestId}/price-history`

PcPos only, same claims-derived Branch, HTTPS/no-store. No extra PIN or mutation
permission. Invalid/Mobile identities use cash-history403. Original owner recovery
remains private. Path cash request is a trimmed non-control identifier up to256
characters, not necessarily a UUID. GET accepts no body or caller Branch/actor/PIN.

Query allows only one nonempty value for source (Discount default, PriceOverride,
DraftPrice), limit (default10,1..20) and optional canonical base64url cursor (1..4096).
Unknown/private/duplicate query parameters are rejected.

The exact page fields are schemaVersion=1, branchId, asOf (UTC read time), requestId,
tableSessionId, paymentRequestId, paymentPendingVersion, source, items and nextCursor.
The cash/session/payment fields bind the original capture. The payment version is
proved against the original payment receipt and bounds every source action strictly
below it; it is not taken from a current session. nextCursor is null or continuation;
there is no total count or mixed chronology.

Each item has exactly actionRequestId, source, deviceId, requesterEmployeeId,
approverEmployeeId, tableVersion, committedAt, discount, price and draftPrice. Action
IDs are canonical UUIDs. Only the selected source body is non-null:

| Source/body | Exact body fields |
| --- | --- |
| Discount/discount | orderLineId (null for bill), before, after |
| PriceOverride/price | orderLineId, masterUnitPrice, previousUnitPrice, effectiveUnitPrice, reason, beforeLineDiscount, afterLineDiscount, beforeBillDiscount, afterBillDiscount |
| DraftPrice/draftPrice | previousActionRequestId (nullable), draftLineId, sellableItemId, masterUnitPrice, previousUnitPrice, effectiveUnitPrice, reason |

Discount states use kind, requestedValue, eligibleBase, requestedAmount and
appliedAmount as existing source evidence. Prices are nonnegative recorded base-item
unit values including0; reason is nullable, trimmed, at most500 characters without
controls. Draft/predecessor IDs are canonical UUIDs; draft references are distinct
from submitted order lines. Price actions retain recorded discount kind/requested
value while capturing their original before/after effects.

Targets are historical original-session references, including lines cancelled before
payment. They need not occur in the paid captured bill. Approvals do not prove use,
current eligibility or current price. No event values are summed into captured totals
or refunds. The response has no mutation/receipt envelope, PIN, raw evidence or
consumption status. Existing financial/authorization rules are unchanged.

One read-only snapshot validates captured cash bill/result, original payment receipt
and preview, CompletePayment actor/status/version/time/audit/cloud proof, then bounded
source receipts and immediate draft predecessors. Missing captured proof does not
produce an inferred empty page. Cursors bind source/Branch/cash/session/payment/limit,
schema cookie/high-water and real row/action anchors. They are not authorization.

Errors:400 InvalidCashHistoryIdentity or InvalidCashPriceHistoryQuery;404
CashHistoryNotFound, including foreign Branch;503 unreadable/contradictory root/source
proof (existing cash-history convention). A valid proven subject without records
returns200 with empty items. Selected/lookahead/predecessor corruption yields no
partial new page, repair, lookup audit, outbox or other write.

The UI only mounts this source for itemized captured cash details. Schema50 and old
cash/cancelled history contracts are unchanged. See architecture0287 for validation,
scope and D21.3 explicit approval before merge.
