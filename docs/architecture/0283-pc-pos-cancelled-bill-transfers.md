# PC POS cancelled-bill transfer evidence

D01.4/D18.8 requires related Transfer history. D03 defines immutable transfer events
between separate sessions, preserving original lines/options/notes. This slice adds
incoming and outgoing movement facts under validated unpaid cancelled-bill detail.
It grants no transfer/preview/reprint capability or original-owner recovery access.

Architecture0284 adds separate committed Discount and post-submit PriceOverride evidence.

## Read-only provenance

Authenticated PC only, Branch from claims, no extra PIN/CancelBill permission. Mobile
is denied. One read-only deferred SQLite transaction validates the finalization request,
receipt/hash and correlated actor/audit/cloud/shared receipt, then captured line evidence.
Missing/foreign subjects return404 before their private evidence is parsed.

Related transfer commands are selected by recorded request source/destination session
or their correlated TransferItems session audit, always within the authenticated Branch.
The audit selector prevents a damaged request session field alone from hiding a related
record. Selected/lookahead records reuse full immutable transfer verification: canonical
request/receipt, preview-evidence hash, actors, both audits, allocations and original
lineage. Missing or contradictory evidence fails503 without repairs.

Outgoing rows bind source line IDs to captured original quantities; available quantity
at that move cannot exceed the captured original quantity. Incoming rows bind destination
line IDs and moved quantity exactly to captured original quantities. The subject-side
post-transfer version cannot exceed the proven pre-finalization version. Historical
counterparty sessions/tables stay as recorded after table reuse or later cancellation.

The public projection contains direction, actors/device, original sessions/tables,
versions, time/reason and line IDs/counts/fulfillment/options/notes. Preview tokens,
mutation requests/receipts and financial allocations/prices are never returned. These
are movement facts, not current remaining quantities, refund amounts or print outcomes.
Original command recovery and active transfer/history workflows remain owner scoped.

## Paging and client

Default10/max20, insertion high-water and canonical bounded base64url cursor bound to
Branch/finalization/session/limit/schema cookie and real row/request anchors. At most
limit+1 commands are selected and all are validated before response; there is no total
count, global unrelated integrity scan, backfill or repair. Empty evidence describes
available validated records, not a certification that no historical movement existed.
Every request authenticates independently; cursors are paging state, not authorization.
Missing anchors/schema changes require refresh.

Strict exact-field client contracts detach/deep-freeze evidence and bind subject,
direction, captured IDs/quantities, versions, count conservation and option fields.
Duplicate transfer IDs, private/capability fields and malformed/foreign data fail closed.
GET transport has no body/PIN. The panel supports refresh, bounded continuation and
local expansion of recorded lines. A failed continuation retains prior rows and requires
refresh. Aborted/late owner and traversal reads cannot replace current evidence. No
lookup audit, outbox, local history storage or mutation is added.

## Validation and limits

API tests cover both directions, another staff/device without CancelBill permission,
original options/notes despite Catalog/live changes, table reuse, bounded pages, cursor
tampering, corrupt root/request/lineage/audits/lookahead, PC/Branch/HTTPS and valid empty
subjects. Client cases cover exact parsing/freezing, direction/quantity anchors,
sanitized transport, escaped original text/options, failures/refresh, duplicate paging
and late owner/traversal responses.

An opt-in Branch-owned fixture opens two sessions, submits items, commits zero/one/11
real preview-validated transfers, confirms D06 for the remaining subject items and then
finalizes either source or destination. Nine real Edge cases cover both directions,
paging, empty, restart, another employee, malformed/unavailable sources and late refresh.
Fingerprints, no mutation requests and zero attempts/rendering are asserted. No adapter,
socket or physical printer/drawer action is invoked.

Schema50, permissions, dependencies and confirmed business rules stay unchanged. No
transfer notice inspection/reprint, monetary reconstruction, paid refund, central
cancellation, Back Office or Stock function is introduced. READY requires full final
clean-commit verify; D21.3 explicit approval remains required before merge for contracts
and security/privacy boundaries.
