# PC POS unpaid cancelled-bill history

D01.3 retains cancelled sessions and evidence; D01.4 permits authenticated PC POS
staff to view their own branch's closed transaction history without another PIN.
This slice adds unpaid CancelBill finalizations to the transaction-history workspace,
alongside the existing cash-sale history. It does not grant a cancellation permission.
Architecture0280 adds read-only Session and D06 confirmation evidence to this detail,
with subject/source-bound paging and captured-line validation.

## Open the recorded cancellation from Tables

After a confirmed cancellation or a successful lookup of the original command,
choose ดูประวัติบิลที่ยกเลิก in the recorded result. The link requires the
authenticated history workspace and both cancellation reads. The usual table
exit guard runs before navigation. Pending or rejected requests have no link.

The cancellation panel appears first. Its initial search uses the recorded
table, session, command ID and the Asia/Bangkok business date of the original
commit. The PIN, reason and employee names or IDs stay out of the query.
History checks the returned criteria and the complete recorded receipt before
opening a single unambiguous match. It checks the branch and receipt again
on the detail response. Missing or conflicting evidence leaves the affected
view closed or unavailable. Use อ่านประวัติบิลยกเลิกใหม่ to retry the same search.

Closing the detail returns focus to the matching row. A valid manual search
ends automatic selection. Clearing filters or reopening from the sidebar starts
on the current Branch day. A replacement client drops the previous selection.
Opening history neither repeats the cancellation nor resolves pending commands.

The Flow and Filters cases in `Test-EdgeCancelledBillHistory.ps1` follow the
link against the local Branch fixture. They verify exact query fields, a
changed approver followed by explicit refresh, return focus and unchanged
business records. Run both cases from PowerShell with the following command.

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledBillHistory.ps1 -Cases Flow,Filters
```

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
