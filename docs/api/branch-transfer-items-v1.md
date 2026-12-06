# PC transfer items v1

All routes are under `/api/v1/ordering`, require the complete authenticated
active employee identity and provisioned PcPos role, and use existing HTTPS,
no-store and64KiB request boundaries. Branch/device/employee and commit time
come from the server. No fresh PIN or Mobile route is introduced.

- `POST /tables/transfer-items/preview`: calculate both bills without writing.
- `POST /tables/transfer-items`: commit the exact acknowledged preview.
- `GET /tables/transfer-items/{commandRequestId}`: recover a committed receipt
  for the exact Branch/requester/device; foreign or absent receipts return404.
- `GET /tables/transfer-items/history`: [paged personal device history](branch-transfer-items-history-v1.md)
  over accepted immutable requests/receipts, including closed sessions.

Both POSTs accept schemaVersion1, canonical lowercase UUID-D commandRequestId,
sourceSessionId/sourceVersion, destinationSessionId/destinationVersion, a
normalized nonblank reason up to500 characters, items and previewToken. Each
selected item has orderLineId, positive quantity and notifyQuantity in0..quantity.
Items must be distinct, bounded to1000 and available on the source. A line without
a production station cannot request station notification. Default PC selection
notifies the full moved quantity when a station exists; staff can reduce it to0.
The client reserves room for the64-character confirmation token within64KiB.

Preview uses a ReadOnly deferred SQLite transaction. Both sessions must exist in
the same authenticated Branch, differ, remain Ordering and match their expected
versions. Open cancellation work blocks movement to avoid transferring reserved
quantities. It retains captured item/option prices, fulfillment, notes and
production routing, independent of current menu/catalog changes. Each session
retains its frozen billing policy and bill-discount instruction.

The response binds Branch, command, both sessions/tables/versions, selected
source/new destination line identities, available/moved/remaining quantities and
line-discount allocations. It includes sourceBefore/sourceAfter and
destinationBefore/destinationAfter with itemGrossAmount, lineDiscountAmount,
billDiscountAmount, serviceChargeAmount, vatInclusiveAmount, roundingAdjustment
and amountDue. Empty source/destination calculations are zero; an emptied source
remains open. VAT is included, and each bill uses its existing global rounding.

The previewToken is a SHA256 fingerprint over the canonical request, authenticated
scope, full pre-transfer line/policy snapshots and preview. It is a stale-data
binding, not a standalone authorization credential. Send null for preview and
the returned token for commit. Commit recalculates inside an immediate writer
transaction; changed versions, financial inputs, selections, reason or scope
cannot silently use an old confirmation. The PC shows both new totals before
enabling confirmation; changing choices hides the old confirmation.

Confirmed D05 allocation: a fixed line allocation follows moved quantity in
proportion to the available quantity, rounded to2 decimal places AwayFromZero.
The residual stays on the source; moving all remaining quantity takes the entire
remaining allocation. The moved allocation is capped at the remaining requested
allocation to avoid a negative residual for legacy sub-cent requested values.
The original requested instruction and each split remain immutable in lineage
evidence; live discount_requested_value is the fragment's allocation, not a
replacement of the original instruction. Percentage rates remain unchanged.
BillCalculator recalculates/caps applied values against each fragment's eligible
base. Session-owned bill discounts never move with the items.

Commit atomically persists request/receipt/frozen fingerprint evidence, original
line snapshots and source-to-destination lineage; decreases source active
quantity/increases transferred_quantity; creates distinct live destination
fragments and copies options verbatim; advances both versions; writes both
session audits/cloud facts, a shared receipt reservation, one immutable transfer
event and cashier/station notice outbox jobs. The source rows stay in their
original batch and session. Destination fragments reference the original accepted
order batch, preserving order origin and immutable production-document identity.
No SubmitOrder, replacement production snapshot, stock movement, payment,
physical print or drawer action is created by transfer. The legacy
change_table_requests table is also the immutable movement-request identity
registry used by existing notice foreign keys; its historical name is retained.

The receipt contains schemaVersion1, the confirmed preview, incremented source
and destination versions and Branch UTC committedAt. Exact replay returns that
receipt without another movement, even after subsequent session changes.
Changed body/owner or a shared ordering-request ID collision returns409
RequestIdConflict. Historical recovery verifies the fingerprint evidence,
request/receipt/owner/time bindings, both actor/session audits and every original
snapshot/allocation row. Original transfer notices use the same validation before
source preparation; no reader repairs data or sends transport.

Invalid request data returns400 InvalidTransferItemsRequest. Noneditable/missing
sessions, version conflicts, open cancellation, invalid quantities/notification
or changed preview return409 with the corresponding error code. Corrupt or
unavailable storage/evidence returns sanitized503 TransferItemsUnavailable.
The owner-only GET returns404 TransferItemsNotFound when absent or foreign.
Failed commands roll back all writes; only accepted transfer outcomes are
persisted in the dedicated recovery ledger.

PC recovery stores the complete immutable confirmed intent in a separate
IndexedDB journal scoped to service origin/Branch/device/employee before POST.
Atomic add serializes competing tabs. Reload or404 never automatically submits
or discards pending intent. Staff may manually GET or explicitly replay the same
saved UUID/body. Valid receipt clears only its own intent. Known definitive
state/preview rejection permits clearing and requires fresh data/preview; an ID
conflict, network failure or malformed receipt remains uncertain. Storage failure
blocks new dispatch. No PIN, credential, token for authentication or receipt is
stored; previewToken is only a financial consistency fingerprint. A separate
session-scoped latest notice reference enables existing status/inspection/history/
Unknown-copy workflows after acceptance. Reads never prove paper output.

Schema46 is additive and idempotent, including migration from45 and startup
readiness. Existing current-version fixtures move to46; future-version rejection
uses47 while historical migration inputs remain historical. D21.3 explicit
approval is required before merge for schema/migration, payment, printing,
security and contracts. Actual hardware/printing remains unaccepted.
