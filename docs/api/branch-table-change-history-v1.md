# Recorded table change history v1

GET `/api/v1/ordering/transaction-history/cash-sales/{requestId}/table-changes`

GET `/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/table-changes`

Read-only D01.4/D18.8 history of D03 `ChangeTable`, which keeps the same session.
`TransferItems` remains a separate related-history view. Clients send bodyless GETs
over HTTPS with their existing authenticated PcPos identity. Branch is claims-derived;
same-Branch staff may inspect other employees' recorded actions without another PIN
or mutation permission. Every response is `no-store`; viewing creates no audit.

Cash request IDs are normalized non-control strings up to256 characters. Cancelled
bill IDs are canonical lowercase D UUIDs. Encode every path component. Only `limit`
(default10,1..20) and canonical base64url `cursor` (1..4096 characters) are allowed,
each once and nonempty. Unknown/private parameters, invalid IDs/limits/cursors400;
missing identity403 for cash or401 for cancelled, non-PcPos403; missing/foreign
captured subject404; contradictory, missing or oversize related proof503 with a
sanitized schemaVersion/errorCode envelope and no partial rows or diagnostics.
HTTPS400 remains enforced by the existing ordering middleware.

The same page shape describes two genuine captured roots; no cash subject is
synthesized for a cancelled bill:

| Field | Meaning |
| --- | --- |
| schemaVersion | 1 |
| branchId, asOf | Current claims-derived Branch and UTC read time |
| subjectKind | `CashSale` or `CancelledBill`, fixed by the route |
| subjectRequestId | Captured cash request ID or bill cancellation request ID |
| tableSessionId | Original captured/finalized session |
| boundaryVersion | Cash PaymentPending version, or cancellation receipt tableVersion |
| paymentRequestId | Proved captured payment ID for cash; null for cancelled bills |
| items, nextCursor | Original changes, newest ledger entry first; nullable cursor |

Cash uses the existing full captured cash/payment/bill/receipt proof. Cancellation
uses its actual immutable receipt, evidence hash, audit and captured line proof.
Every change belongs to that session and its committed tableVersion must be
strictly before boundaryVersion. This is a causal version boundary, not a wall-clock
cutoff. Branch clock adjustments do not reorder the ledger. The client binds the
known cancellation version exactly and pins the server-proved cash boundary across
continuation pages, because legacy cash detail does not itself expose that version.

Each item has exactly requestId (original ChangeTable command), transferEventId,
sourceTableId, destinationTableId, tableVersion, employeeId, deviceId, committedAt
(UTC Branch receipt time), reason and lines. Table IDs differ; reason is normalized,
non-control and at most500 characters. Actor/request/table IDs are normalized and
bounded to256. Generic request IDs are not required to be UUIDs.

Each line has exactly orderLineId (up to1024), displayName (nonblank up to256),
quantity (positive Int32 active quantity captured at the move), notifyQuantity
(0..quantity), productionStationId/productionStationName (both null or both present),
comment (nullable, up to1000, recorded newlines allowed), and options. Options have
only displayName (nonblank up to256) and quantityPerItem (positive Int32). Each event
has at most1000 unique lines and each line at most100 options. An empty line array is
valid when the table moved before any order existed. Stationless lines notify zero;
notified lines for one station retain a consistent station name.

The event is the authoritative snapshot of active quantities, names, notes, options
and notification selections at the move. Later orders, cancellations, transfers,
catalog changes or reuse of the physical table cannot replace those facts. Earlier
items may no longer appear in the captured bill; the session relation proves the
history. No current order/catalog/registry lookup fills missing values, and no price,
fulfillment type or option identifier absent from that event is invented. Quantities
and options are not added to captured financials. Selection quantities record the
old notification intent; they do not confirm sending or paper output.

Within one read-only SQLite transaction the reader validates the canonical original
command and metadata/notification selection, accepted receipt, exact ChangeTable
audit, retained cloud outbox metadata, immutable event context and the complete
original cashier/station document plan/content/hash/time. Copy jobs are not original
documents. Print status and current printer profiles do not gate these historical
facts. Missing legacy proof is unavailable, not reconstructed. Commands rejected
before commit and TransferItems placeholder records are excluded; detached related
audit/event records fail closed.

Pages freeze their high-water row. Canonical cursors bind kind, Branch, captured
request/session/version/payment, limit, schema cookie and real high-water/anchor
identities. They cannot cross cash/cancelled roots. Each selected row and lookahead
is proved before any result returns. Table versions descend, and the older change's
destination matches the newer source, including the cursor boundary. A continuation
cannot be empty after a cursor promised a validated lookahead. Missing anchors,
stale schema or forged cursor fields400; corrupt stored proof503. This is bounded
related-history validation, not a global database audit or an import facility.

Strict detached/frozen client contracts reject wrong roots, duplicate IDs/events,
private fields, invalid quantities/stations/options, discontinuous pages and changed
capture boundaries. Failed continuations retain existing rows; explicit refresh,
abort/owner guards and root keys isolate late replies. Original text is escaped.
No refund, cancellation, edit, copy, retry, operator confirmation, print or drawer
operation is exposed. Contracts/printing evidence require D21.3 approval before merge.
