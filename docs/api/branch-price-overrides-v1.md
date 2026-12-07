# Branch accepted-line price override v1

POST /api/v1/ordering/tables/price-overrides and owner GET
/api/v1/ordering/tables/price-overrides/{commandRequestId} use the existing complete
Branch device/employee identity, provisioned PcPos role, HTTPS and no-store guards.
Mobile can read current effective line prices through existing session detail but
cannot use these price mutation/recovery endpoints.

POST accepts exactly this camel-case envelope (all command keys, including nullable
reason, are present; duplicate/unknown fields and query parameters are rejected):

```json
{"command":{"schemaVersion":1,"commandRequestId":"11111111-2222-4333-8444-555555555555","tableSessionId":"SESSION-1","expectedVersion":1,"orderLineId":"LINE-1","newUnitPrice":50,"reason":null},"pin":"<fresh command-local PIN>"}
```

Request ID is canonical lowercase UUID-D, expectedVersion is positive below Int64.MaxValue,
session/line IDs are normalized bounded identifiers, newUnitPrice is a nonnegative decimal
(including 0), and optional reason is null or a trimmed string up to 500 characters without
control characters. Empty reason is accepted as absent for generic audit, while its exact
command representation remains bound for replay. The body limit is 64 KiB. Every POST,
including exact replay, verifies a fresh active employee PIN then the latest independent
Active + OverrideItemPrice capability. POS access, ApplyDiscount and other capabilities
grant nothing. Requester/initiator are the logged-in actor; approver comes from verified
PIN. No reusable grant or durable PIN is created. The capability is checked inside the
transaction and again before new writes commit. Existing local-cache/offline revocation
limitations remain unchanged.

Only an already accepted line with positive active quantity in an Ordering session can
change. The new base-item unit price replaces the prior price for its entire active line,
never a partial quantity or another line. Options retain their captured prices and remain
additional charges under the existing calculator; setting the base price0 does not make
paid Options free. Line/bill discount Requested values persist, while Applied, eligibility,
VAT/service and final floor rounding recalculate through the frozen BillCalculator policy.
PaymentPending and all later/noneditable states reject new changes. The API does not
split/merge lines, submit orders, reprice Master Data or edit previous snapshots.

The 200 receipt contains schema 1, Branch/device, requester/initiator/approver, PIN-free
command, MasterUnitPrice, PreviousUnitPrice, EffectiveUnitPrice, before/after totals,
incremented table version and UTC commit time. BeforeLineDiscount/AfterLineDiscount and
BeforeBillDiscount/AfterBillDiscount each carry Kind, RequestedValue, EligibleBase,
RequestedAmount and AppliedAmount explicitly. MasterUnitPrice is the originally captured
catalog base-item price, including across transferred fragments; it is not today's catalog
lookup. Immutable private evidence additionally captures policy and complete before/after
active-line snapshots, full BeforeCalculation/AfterCalculation (including separately
stored requested/applied discounts), optional reason, receipt and SHA-256. Requested/applied discounts
remain visible in those calculations and subsequent payment snapshots.

One immediate SQLite transaction changes only the selected line's effective unit_price,
increments the session version and writes immutable command/evidence, requester audit,
cloud fact and shared accepted receipt. Exceptions, competing/stale commands and lost
authorization roll all writes back. Existing production/bill/cash snapshots are not
rewritten; price change creates no print/notice job or stock/drawer action. Subsequent
payment capture and receipt use the latest accepted effective price before payment lock.

Exact same-owner/body retry returns the original frozen receipt/approver after fresh PIN
authorization. Shared request IDs cannot be reassigned. Owner GET needs no PIN or price
capability, filters Branch/device/requester before parsing and reads persisted historical
results after later prices, transfers, cash closure or a new store instance. It validates
canonical request/receipt identity, frozen snapshot calculations/hash, actor/reason audit
and shared accepted receipt; it never repairs or derives history from current projections.
SHA-256 detects corruption rather than authenticating a privileged database rewrite.

Errors:400 InvalidPriceOverrideRequest;401 incomplete identity/invalid PIN;403 wrong role,
missing cache or missing/inactive/revoked capability;409 TableSessionNotFound,
InvalidTableSessionState, TableVersionConflict, InvalidPriceOverrideTarget or RequestIdConflict;
404 PriceOverrideNotFound for absent/foreign owner GET;503 PriceOverrideUnavailable for
unreadable/corrupt evidence, missing master-price provenance or calculation/storage failure.
A conflicting stored request rejects POST before parsing; owner GET reports corrupted
stored evidence as 503. Preserve the original ID after an ambiguous POST and resolve it by
owner GET. Errors contain no PIN or raw exception details.

Schema 48 adds immutable price_override_commands and captured order_lines.master_unit_price.
The migration backfills pre-override schema 47 recorded prices; new accepted root lines
capture their authoritative catalog unit_price on insert. A trigger prevents changing a
non-null captured master price. Item transfers explicitly copy it from source, and refuse
missing/invalid provenance rather than reconstructing it from a later effective price.
Legacy print-only databases initialize without inventing ordering tables and remain
ordering-unready. Readiness requires the new table/columns. The optional Central/Branch
OverrideItemPrice permission defaults false in snapshot schema1; revision must advance
for grants/revocations. Deploy shared OverrideItemPrice action readers compatibly before
new cloud/audit facts are emitted. No down-migration is supplied.

The accepted-line POS editor/PIN-entry/recovery UX is described in
[0274](../architecture/0274-pc-pos-price-override-workspace.md). Authorization for
unsent basket prices remains a separate follow-up. SubmitOrder still
resolves unsubmitted prices authoritatively from Catalog; no client override field or
unauthorized draft-price acceptance is added. Future draft support must preserve the
original catalog price separately from any authorized effective price. D21.3 explicit
contract/security/monetary/schema approval is required before merge.
