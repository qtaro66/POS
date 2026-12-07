# Branch draft price authorizations v1

This is the server prerequisite for D01.2 unsent-basket prices. The confirmed rule
keeps an approved base-item price when the same draft line's quantity, Options,
fulfillment or comment changes. A new price requires a new command and fresh active
OverrideItemPrice PIN. This exception does not confer a reusable login permission.
The POS basket editor and durable client recovery are described in
[architecture0276](../architecture/0276-pc-pos-draft-price-workspace.md).

Authenticated HTTPS PC POS endpoints under /api/v1/ordering:

- POST /draft-price-authorizations: exact envelope containing command and pin.
- GET /draft-price-authorizations/{commandRequestId}: original owner receipt, no PIN.

The command has exactly nine fields: schemaVersion1, canonical lowercase UUID-D
commandRequestId, tableSessionId, positive expectedVersion, canonical UUID-D
draftLineId, sellableItemId, nullable previousAuthorizationId, nonnegative decimal
newUnitPrice (zero allowed), and nullable trimmed reason (max500, no controls).
PreviousAuthorizationId is null only for the root approval; replacements name the
current head. Every replacement, including same-value changes, requires a fresh PIN.
The draft line reference must remain stable while its permitted mutable data changes.
It identifies one owner/session/item slot, not an order line that already exists.

The receipt includes schemaVersion, BranchId, DeviceId, RequesterEmployeeId,
InitiatorEmployeeId, ApproverEmployeeId, original Command, MasterUnitPrice,
PreviousUnitPrice, EffectiveUnitPrice, TableVersion and CommittedAt. JSON uses the
normal camelCase transport. Master price comes from the table's frozen Catalog
snapshot. Current base-item availability must also allow the item. Approving does
not bypass mandatory Options or sellability checks at SubmitOrder.

Approval requires Ordering and the expected session version, then atomically writes
the immutable approval/receipt/hash, requester audit, cloud fact and shared accepted
receipt and advances the session version. It creates no accepted order, financial
projection, production snapshot, print job, drawer or stock operation. Audit uses
OverrideItemPrice; the full receipt contains the draft reference and separate approver.
Fresh PIN verification and latest independent Branch permission are checked before
the transaction and before commit. No PIN or credential is stored.

Exact same-owner/body retries require fresh PIN and return the frozen original
receipt, even after replacement, consumption or table closure. A conflicting body or
owner cannot reuse its request ID. Owner GET filters Branch/device/requester before
parsing, validates canonical receipt identity/hash and correlated audit/cloud/shared
receipt, and never repairs corruption or rebuilds history from current Catalog.
SHA-256 detects corruption, not a privileged rewrite of all correlated database data.

## SubmitOrder integration

BranchOrderLineRequest adds optional nullable priceAuthorizationId. Omission/null
retains existing Catalog-only behavior. There is no client unit-price field. Only
PC POS may include a non-null authorization; Mobile cannot use it. SubmitOrder still
validates the entire current selection, Options, quantity and Ordering state.

The authorization must be the latest head for the same Branch, device, requester,
table session and sellable item, with matching frozen Catalog master price. Mutable
quantity/Options/fulfillment/comment are deliberately not compared to the original
approval. Their normal validators still apply, and Option prices remain additional.
An already committed approval is consumed without another PIN merely for these edits;
new approval/replacement/replay continues to require latest PIN/permission. No new
permission is installed on the login session.

One immediate transaction resolves all approvals, writes accepted order lines with
effective base price and original master price, and consumes each grant against its
final order-line/order-request reference. Unique constraints prevent reuse for another
submitted line or reuse of an older approval in the same draft chain. Duplicate grant
IDs in a batch are invalid. A bad grant, overflow or consumption/storage failure
rolls back order, consumption, projection, production, print-queue and outbox changes.
Ordinary exact SubmitOrder recovery/replay returns its existing durable receipt and
does not consume again. Approval request IDs cannot be repurposed as order commands.

Approval errors:400 InvalidDraftPriceRequest,401 invalid/incomplete identity or PIN,
403 wrong role/missing cache/permission,409 state/version/target/head/consumed conflicts
or RequestIdConflict,503 DraftPriceUnavailable. GET additionally returns404
DraftPriceNotFound for absent/foreign owner. Invalid SubmitOrder grant returns409
InvalidDraftPriceAuthorization; unreadable evidence/storage/overflow returns503
DraftPriceUnavailable. Preserve original IDs after uncertainty; explicit owner GET
must resolve approval outcome before a client invents any replacement command.

## Latest head observation

GET `/api/v1/ordering/draft-price-authorizations/heads/{tableSessionId}/{draftLineId}`
returns exactly `schemaVersion` (1), `receipt` (the existing immutable approval),
`sessionStatus`, `tableVersion` (current session version), `consumption` (null or exactly
`orderRequestId` and `orderLineId`), and `observedAt` (UTC). This owner-scoped PC-only
read requires no PIN and grants no new permission. It rejects query parameters;
the draft UUID must be canonical and the session identifier is bounded to128 characters.
Missing/foreign slots return404 DraftPriceHeadNotFound; malformed requests400
InvalidDraftPriceRequest; corrupt/unavailable evidence503 DraftPriceUnavailable.
Existing authenticated HTTPS/no-store rules apply.

The read-only snapshot validates the complete chain and correlated provenance,
session/version and original master price, with a technical10,000-row bound. A consumed
head additionally proves its accepted order owner/session/item/master reference.
Current accepted prices may legitimately differ from the historical approval.
No record is repaired or consumed by this GET. Explicit local adoption requires a
second unchanged, unconsumed Ordering observation and a basket revision CAS; it does
not submit an order. See architecture0277 for recovery and race behavior.

Schema49 adds immutable draft_price_authorizations and draft_price_consumptions with
root/head/consumption uniqueness. Upgrade from48 is additive/idempotent and preserves
existing accepted/master prices and historical production. Ordering readiness requires
the new columns/tables; print-only initialization does not invent an ordering layout.
No down-migration is supplied. D21.3 explicit requirements/contracts/schema/security/
monetary approval is required before merge. See architecture0275 for server scope and tests.
