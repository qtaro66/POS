# PC transfer items history v1

`GET /api/v1/ordering/tables/transfer-items/history` reads accepted immutable
movement records for the authenticated Branch, employee and provisioned PC
device. It has the same complete active-identity, PcPos, HTTPS and no-store
boundaries as [receipt recovery](branch-transfer-items-v1.md). The scope comes
only from server identity; callers cannot choose another employee/device/Branch.
There is no new PIN, permission grant, mutation or Mobile capability.

Query parameters are optional `limit` (default10, canonical decimal integer1..20),
`cursor` (opaque canonical base64url, at most4096 characters), `tableSessionId`
and `commandRequestId`. Session IDs are exact nonblank normalized identifiers
up to128 characters without controls; command IDs are canonical lowercase UUID-D.
A session matches either captured source or destination, independent of current
table/session status. A command ID matches exactly. Both criteria intersect;
they never widen the authenticated owner/device scope. Unknown keys,
duplicate values, empty/invalid cursors and noncanonical limits return400
`InvalidTransferHistoryRequest`. Scope/cookie/limit/anchor-mismatched cursors also
return400. An empty owner's ledger returns200 with zero counts, empty items and
null nextCursor; it is not a missing receipt404.

The response has exactly:

```text
schemaVersion: 1
branchId, deviceId, employeeId: authenticated owner
highWatermark: recording-position upper bound (0 for empty history)
totalCount: membership count at that upper bound
items: [{ sequence, request, receipt }]
nextCursor: opaque continuation or null
```

`request` and `receipt` use the existing TransferItems contracts. The request is
the original accepted intent, including reason, selected/notify quantities and
previewToken; it contains no authentication credential. The token is the
financial consistency fingerprint and never substitutes for authorization.
Receipt preview totals, captured table IDs and incremented session versions are
historical evidence. They do not claim the sessions' current amounts or status.

Entries sort by immutable recording position descending, rather than client time
or current table ID. A continuation freezes membership at its original upper
bound; later accepted movements appear only on a new first-page read. The cursor
binds owner scope, page limit, schema cookie, high watermark and preceding anchor.
Filtered cursors additionally bind both exact criteria, including the difference
between no filter and a session filter with identical membership. Unfiltered
cursor scope and response fields remain compatible with existing v1 clients.
It is an observation cursor, not an authentication token. Scope predicates apply
before any foreign-owner data is parsed or counted. The sequence/cursor should
not be persisted as a cross-migration identifier; commandRequestId is the durable
movement identity. Exact replay does not add another history entry.

One ReadOnly SQLite transaction selects membership and validates every returned
record using the same canonical request/receipt, frozen evidence hash, actor
audits, original snapshot and allocation-lineage validator as receipt recovery.
No partial page is returned if a selected record is corrupt. Such failures and
unavailable storage return sanitized503 `TransferHistoryUnavailable`, with no
repair. Foreign-owner corruption does not leak through an empty scoped ledger.
Old sessions can be closed/completed; the history query does not depend on the
active-table listing or current menu prices. No new schema or index is created.

The POS exposes an explicit-read global panel, **ประวัติย้ายรายการของฉันบนเครื่องนี้**,
within the tables workspace, including when no active table is selected. It can
therefore be opened after reload or settlement without a saved local receipt
reference. It shows source/destination, original reason/time, moved/remaining/
notify quantities, both historical financial summaries and session identities.
Filter edits immediately hide the previous page and abort its pending read;
there is no automatic request. The selected-table shortcut fills its durable
session ID, while clearing criteria resets to an unfiltered first-page read.
The command filter and session filter can be combined. Invalid criteria disable
reading until corrected, and replacing the actor clears draft criteria.
Pagination replaces the current page; refresh starts a new observation. Failed
continuations retain their original cursor and expected snapshot for retry.

Notice observation calls the existing read-only notice-status endpoint using the
history entry's command ID and source session. It displays queued/failed/Unknown
states and the dispatch-disabled notice. It exposes no retry/reprint/commit
control, never writes the recovery journal and never automatically reads/posts
on reload. Unknown remains uncertain; status is not proof of paper output.
Changing actor/client scope aborts in-flight reads and hides prior evidence.

Each article also offers [captured item details](branch-transfer-item-details-v1.md)
for immutable prices/options, note, fulfillment and parent-fragment discount
allocations. These are explicit owner-scoped reads with no replay or print action.

This is personal device-scoped investigation, not Branch-wide audit search or
cross-terminal history. Payment, printing, stock, policy and recovery behavior
remain unchanged. D21.3 approval is required before merge for the new contract
and authenticated API surface; remote workflow remains Antigravity's responsibility.
