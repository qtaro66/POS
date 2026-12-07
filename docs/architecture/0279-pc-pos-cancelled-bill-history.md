# PC POS unpaid cancelled-bill history

D01.3 retains cancelled sessions and evidence; D01.4 permits authenticated PC POS
staff to view their own branch's closed transaction history without another PIN.
This slice adds unpaid CancelBill finalizations to the transaction-history workspace,
alongside the existing cash-sale history. It does not grant a cancellation permission.
Architecture0280 adds read-only Session and D06 confirmation evidence to this detail,
with subject/source-bound paging and captured-line validation.

## Evidence and access

The two GET endpoints require authenticated PcPos identity and derive Branch from its
claims. Staff/devices in that Branch may read another employee's recorded cancellation.
Mobile is denied. The original owner-scoped command recovery GET remains private and
unchanged. History offers no POST, refund, cancellation, correction or reprint action.

Both queries use read-only SQLite connections and one deferred snapshot. They reuse
schema50 immutable request/receipt/hash verification and actor/audit/cloud/shared-receipt
correlation. Branch filtering occurs before private evidence parsing. Selected corrupt
records or lookahead rows fail closed; no repair, lookup audit, outbox event, IDB write
or schema change occurs.

Detail reads the captured before-line evidence, not current Catalog or live order rows.
It validates identities, unique line IDs, original quantity, zero effective quantity,
recorded status, nonnegative base/master prices and fulfillment. Only fields captured
by finalization are exposed: display name, SKU/line IDs, original/effective quantity,
status, base/master price, fulfillment and comment. Option details were not captured
in schema50 evidence and are not invented. Historical zero-quantity transferred rows
may retain their recorded Active status. Receipt actors, optional reason, prior zero
payable amount, terminal status and historical session remain visible after table reuse.

## Bounded stable search

Exact table ID, table session ID and canonical command UUID filters are optional.
Limit defaults20 and is bounded1..50. Query keys, duplicates, empty values, identifiers
and cursor size are validated. There is no date/business-date inference for unpaid bills.

Pages order immutable insertion rowid descending. The first read captures a Branch
high-water row; later pages exclude newer insertions, even when a clock moves backward.
Opaque canonical base64url cursors bind Branch, normalized filters including limit,
high-water row and last row/request anchor. Both anchors must still exist in that
Branch. They are validated pagination state, not a signed authorization token; the
authenticated Branch boundary is enforced independently for every query.

Each page validates at most limit+1 receipts. Filter changes require a fresh search;
refresh starts a new snapshot. No total count or global full-table integrity scan is
claimed. Missing details return404; invalid query/cursor400; corrupt storage503.

## Client and verification

Exact contract parsers bind Branch, criteria, command, receipt fields and detail count,
reject duplicate/private/foreign fields and detach/freeze results. Detail must equal
the selected immutable list receipt. Pagination rejects duplicate rows or repeated
cursors. Errors retain only proven results for the same applied criteria. Draft filter
edits are separate until search; applying/clearing/refreshing discards old detail/pages.
Abort signals, request generations and transport/employee keys ignore late callbacks.
There is no browser persistence or additional PIN prompt.

Branch API tests cover search, stable paging after insertion, cursor tampering, Branch
and role isolation, same-Branch cross-staff history versus private recovery, corruption,
captured lines after live changes and no writes. Client tests cover strict contracts,
read-only transport, explicit filters, paging, errors, escaped text and late responses.
Real Edge cases cover normal/empty history, filters, stable pagination, restart,
cross-staff read, malformed list/detail and transport errors. Browser fixtures seed
cancellations through Branch HTTP and inspect SQLite read-only; no hardware is used.

Final READY requires the complete new Edge matrix, existing bill-cancellation and
cash-history/paging regressions plus full clean-commit `tools/verify.ps1 -Quiet` PASS.
No schema or permission migration, new business rule, D06 orchestration, payment
reversal, central cancellation, Back Office or Stock scope is introduced. D21.3 explicit
approval is required before merge for public history contracts/security boundaries.
