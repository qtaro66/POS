# PC POS cancelled original-order search and observed query scope

D18.8/D01.4 require original Order/Order Line history in the authenticated Branch.
Cancelled bills already expose retained original production orders, but their list
had only paging. Add exact original orderBatchId/orderLineId/productionStationId
filters, matching the existing cash original-order search. No new business rule,
permission, production meaning or current-data reconstruction is introduced.
[The API contract](../api/branch-cancelled-bill-orders-v1.md#original-order-search-criteria)
defines max256 canonical IDs, combined scope and failure behavior.

The read-only SQLite transaction proves the cancelled receipt/evidence/parent and
captured line map, then streams relevant original snapshots. Batch/station SQL
parameters bind retained columns; line filtering occurs only after full snapshot
hash/identity/quantity proof. Every scanned line candidate is validated, including
nonmatches, so corrupt scan data cannot become a false empty answer. Collect only
limit+one matches; the lookahead is also proved. Cursor retains Branch/subject/
session/limit/schema/high-water/real anchors and binds each optional filter. An
unfiltered old envelope/cursor serializes exactly as before; filtered pages add a
four-field criterion object even when empty. Detail/print/attempt data stay fixed.

The new UI shows original applied scope and offers Search/Clear/Refresh/More. Draft
fields do not affect earlier results. Query changes remount the read generation,
abort old lists/details/pages and clear selected detail. Invalid/missing/changed
scope, empty/repeated continuation or unavailable source preserves earlier valid
rows on page failure and never broadens the query. Snapshot data is escaped React
text; no extra PIN, mutation or device control is added.

A shared production-query capture helper copies and freezes supported primitive
values before await for both cash and cancelled original-order lists, including
limit/cursor. It validates both the caller and captured values, so caller mutation
or a changing getter cannot relax the exact search sent. The parsed cancelled
subject is already detached/frozen. The prior two-field paging helper was separated
from the expanded order query: print-attempt/transfer clients keep their original
limit/cursor-only contracts and reject order filters rather than silently dropping
them. Existing cash endpoint schemas and production UI behavior remain unchanged.

HTTP tests cover each exact filter, all-field conjunction, retained metadata after
current-data edits, honest empty subjects/results, invalid/private/detail/direct
store input, Branch/PcPos/permission/no-PIN scope, old envelope/cursor encoding,
changed/removed filters,23 matched records and corrupt selected/lookahead/scanned
or parent proof. Client/UI tests cover exact frozen criteria and item membership,
old compatibility, GET/no body/PIN, paging-only isolation, original cash/cancelled
query observation, unknown keys/changing getters, Apply/Clear/Refresh/empty results,
valid/changed continuations and late query responses. Full POS regressions remain
in the mandatory gate.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledOrderSearch.ps1 -ReportPath .handoff/<task>/edge-order-search.json
~~~

Fourteen native Edge cases cover Batch, Line, Station, Combined, Clear, Empty,
Paging, BranchRestart, StaffIsolation, Malformed, SourceFailure, LateRead, LatePage
and QueryIsolation. The isolated Branch host creates real submitted snapshots,
D06 cancellations and whole-bill finalization, with3 normal or23 paging orders.
Node only reads SQLite for full existing business-row fingerprints. New fixture
flags are confined to BrowserHost; old fixtures retain their counts. Existing11
cancelled-order and7 cash-history flow matrices are final regressions,32 cases in
all, run sequentially on the exact clean candidate. Reports bind commit/clean/
canonical cases/Edge/assertions/completed/no-write/hardware-free facts. No renderer,
adapter or physical printer/drawer is contacted. The source-policy guard remains
enabled and covers new native sources.

No DB migration/schema/dependency, Back Office/Stock, business/payment/permission
rule, CI timeout or720s .NET budget change. Proof covers relevant selected/lookahead
and scanned line candidates, not a global database audit. Native hardware evidence
is separate/deferred. D21.3 approval is required before Antigravity merges public
optional query/criteria/cursor additions. Antigravity owns push/PR/checks/approved
merge; local clean native/full verification PASS is required for READY and does not
claim new remote CI success.

The independent [complete cancelled-history acceptance suite](0303-pc-pos-cancelled-history-unified-acceptance.md)
now includes these 14 original-order search cases with the 71 original history
and 27 date/audit cases in one exact-clean 112-case report. Direct wrappers remain
available for focused diagnosis.
