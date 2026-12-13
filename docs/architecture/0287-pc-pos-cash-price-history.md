# PC POS cash transaction discount and price history

D01.4/D18.8 requires related Discount and Price Override history for paid cash
transactions as well as cancelled bills. This slice adds one read-only panel with
three independently paged sources: committed Discount, post-submit PriceOverride
and recorded pre-submit DraftPrice approval. Existing captured cash bill totals,
receipt/production evidence and cancelled-bill panels retain their behavior.

## Subject proof and authorization

The endpoint derives Branch from claims and accepts only authenticated PcPos readers.
No extra PIN or ApplyDiscount/OverrideItemPrice/ReceivePayment permission is required
to read history. Mobile/invalid identities are denied with the existing cash-history
403 convention; original owner recovery and all mutation checks remain unchanged.
The existing HTTPS-only boundary and no-store response apply.

One read-only deferred SQLite transaction first reads the same-Branch cash result
and validates its captured bill/items/totals using the existing historical snapshot
reader. The canonical saved cash result supplies its original PaymentPending version.
The original payment request receipt must match that version/session/status, and the
stored bill preview must exactly match the cash capture. CompletePayment actor/device,
PaymentInProgress-to-Completed audit, final version, Branch time and cloud outbox must
correlate with the original cash capture. This validates recorded data relationships;
it is not a signature or a global database integrity inventory.

Missing/foreign cash subjects return404 before source evidence is read. A legacy or
damaged subject without complete captured bill/payment/settlement proof returns503,
not a synthesized empty history. The normal cash-detail view remains available under
its existing contract; the new panel mounts only when captured bill detail is present.
No current table, Catalog, price, employee approval state or shift is substituted.

## Source facts and bounds

Rows are scoped by original session or correlated source-specific audit so changing
the stored session column alone cannot silently hide related evidence. Every selected
and lookahead row reuses the existing canonical receipt/command/hash/audit/shared
receipt validation for its source. Source versions must be strictly before the proven
PaymentPending version. Returned actors must have valid bounded identifiers.

Discount displays recorded line/bill target and before/after kind, requested value,
eligible base, requested/applied amounts. Post-submit price displays base-item
Master/previous/effective unit prices, optional reason and recorded line/bill discount
effects. Pre-submit approval displays original draft/sellable references, action and
predecessor IDs, actors, Branch time/version and Master/previous/approved price/reason.
Inspected draft roots start from Master; immediate predecessors must have valid own
receipts, the same owner/session/draft/item/Master, matching previous/effective prices
and advancing versions. No global ancestor/consumption scan occurs.

These are original-session action facts. A target can have been cancelled before
payment and therefore be absent from the paid bill's item list. Such actions must
not be filtered out or treated as paid items. Draft references are not submitted
OrderLine IDs. Approvals do not imply consumption/current eligibility. Zero prices,
discount removal and replaced approvals remain facts, not current payable/refund
amounts. No event amounts are summed into the captured bill totals.

The public projection excludes mutation/receipt envelopes, PIN, raw evidence,
consumption status and full-bill financial reconstruction. There are no mutation,
approval-use or print controls, lookup audit/outbox writes or local history storage.

Default10/max20 insertion-order paging validates limit+1 source rows and at most one
immediate predecessor per draft row. A canonical bounded cursor binds source, Branch,
cash request, original session/payment, limit, schema cookie, insertion high-water and
real row/action anchors. Missing anchors/schema changes require refresh; each request
authenticates independently and cursors grant no authority.

Strict detached/frozen client parsing binds cash/session/payment/source and the
recorded payment version ceiling. It validates exact fields, original actors, source
payloads and visible predecessor links. GET has no body/PIN. Source switch, refresh,
subject/owner changes and unmount abort old reads; late results cannot replace the
current source. Duplicate IDs/cursors or failed continuation keep prior rows and
require refresh. The paid captured totals remain a separate authority.

## Validation and scope

API tests cover all three sources, replacements/removal/zero prices, another
device/staff without mutation permission, table reuse, query/cursor tampering,
root/source/payment/audit/cloud corruption, lookahead/predecessor proof, valid empty
sources, legacy missing bill proof, original cancelled targets, HTTPS/PC and privacy.
Client tests cover exact binding/freezing, private/future evidence, source-specific
prices/discount rules, pre-network scope/query validation, all-source UI, refresh,
duplicate continuation and late source/owner responses.

An opt-in Branch-owned disposable fixture uses existing store/authorization/discount/
price/SubmitOrder/D06/payment/cash commands. Fourteen real Edge cases cover all sources,
replacement, three paging paths, cancelled targets, empty evidence, restart, another
employee, malformed/unavailable source and late source switching. Fingerprints,
GET-only traffic and zero new payment/render/dispatch/drawer evidence prove read-only
behavior. Existing cash history/paging and cancelled-history opening remain regression
checks. Synthetic evidence does not certify physical hardware.

Schema50, permissions, financial rules, dependencies and CI configuration remain
unchanged. No Back Office, Stock, refund, central cancellation or hardware capability
is added. READY requires full final clean-commit verification and fresh browser
evidence. D21.3 explicit user approval is required before merge for public contracts
and financial/security/privacy scope.
