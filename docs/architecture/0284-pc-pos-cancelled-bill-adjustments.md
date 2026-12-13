# PC POS cancelled-bill adjustment evidence

D01.4/D18.8 includes related Discount and Price Override history. This slice adds
separate read-only sources for immutable committed discount commands and post-submit
price overrides beneath validated unpaid cancelled-bill detail. Draft price authorizations
and consumptions are separate; this view does not infer their history from current prices.

## Provenance and projection

PC-only authentication derives Branch from claims. Same-Branch staff need no additional
PIN or CancelBill/ApplyDiscount/OverrideItemPrice permission. Mobile is denied and private
original-owner recovery remains unchanged. One read-only deferred SQLite snapshot validates
the finalization request/receipt/hash and correlated actor/audit/cloud/shared receipt,
then captured line IDs before reading adjustment evidence.

Related records are selected by their stored session or correlated source-specific
session audit. Each selected/lookahead record reuses the existing full discount/price
reader: canonical request/receipt, evidence hash, actors/approver, source session, version,
actor audit, shared accepted receipt and captured before/after calculation validation.
Stored calculations are validated with the existing rules; no formula or business rule
is changed. Target line IDs must belong to finalization evidence; bill discounts may
have a null line target. Committed versions cannot exceed the proven pre-closure version.

The public projection contains action ID/source, device/requester/approver, version/time
and either Discount or Price facts. Discount includes target and recorded before/after
kind, requested value, eligible base, requested amount and applied amount. Price includes
base-item Master/previous/effective unit prices, optional reason and both line/bill
discount states before/after that price action. No PIN, mutation command, raw evidence,
full bill totals, payload or approval capability is returned. Price0 and removal of a
discount remain recorded facts, not current payable or refund amounts.

## Source paging and client

The API selects one source, Discount by default, with default10/max20 and at most
limit+1 records validated. Canonical bounded base64url cursors bind Branch, finalization,
session, source, limit, SQLite schema cookie, insertion high-water and real row/action
anchors. There is no merged chronology, total count, global unrelated integrity scan,
backfill or repair. Missing anchors/schema changes require refresh. Every request
authenticates independently; cursors are paging state rather than authorization.

Exact-field client parsers detach/deep-freeze source-specific evidence. They bind Branch,
subject, source, captured target and version ceiling; reuse existing DiscountState
validation; reject invalid amounts, changed discount kind/requested value during price
override, private fields and duplicate action IDs/cursors. GET transport has no body/PIN.

The panel explicitly switches sources and refreshes, with bounded continuation. Failed
continuation retains prior evidence and requires refresh. Source/owner changes and
aborted/late reads cannot replace current evidence. Recorded eligible/requested/applied
values are displayed as stored; no current Catalog or live line value is substituted,
and no amount is summed across events. There are no mutation/reprint/PIN controls,
local history persistence, lookup audit or outbox writes.

## Validation and limits

API tests cover line/bill discounts, set/replace/remove, zero price and unchanged Master,
approvers, another staff/device without cancellation permission, current-data changes,
source paging and table reuse, cursor tampering, root/source hash and audit corruption,
lookahead validation, valid empty subjects, Branch/PC/HTTPS and private-query rejection.
Client cases cover exact parsing/freezing, discount/price invariants, sanitized GET
transport, source switching, failures/refresh, duplicate pages and late source/owner reads.

An opt-in disposable Branch fixture uses existing application/store commands to submit,
apply line/bill discounts and price overrides, confirm D06 and finalize the unpaid bill.
It supports empty evidence or one/three/11 line discounts, one bill discount and the
matching price actions for removal and paging cases.
Eleven real Edge cases include both sources, both paging paths, removal, empty, restart,
another employee, malformed/unavailable source and late source switch. Fingerprints,
GET-only requests and zero attempts/rendering demonstrate no mutation/dispatch.

Schema50, permissions, dependencies and confirmed calculation rules remain unchanged.
The source history is not current financial reconstruction, a refund capability or a
combined lifetime history of draft authorizations. No hardware certification, printing,
central cancellation, Back Office or Stock function is added. READY requires full final
clean-commit verify; D21.3 explicit approval is required before merge for contracts and
payment/security/privacy boundaries.

Architecture0285 provides one full60-case acceptance command covering this source and
the five earlier cancelled-bill history sources, with per-case checkpoints and strict
full/partial report provenance.
