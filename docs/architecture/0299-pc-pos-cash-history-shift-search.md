# PC POS captured cashier, store and shift history search

D18.8/D01.4 require Branch-local read-only transaction and related shift history;
D12.9 supplies the Branch calendar day. Extend the existing cash-history search
with optional exact employeeId, storeSessionId and shiftId over the captured
payment result. These are original IDs, case-sensitive, with no live directory,
current store/shift substitution or new permission/business rule. Unknown IDs
honestly produce an empty result. All existing date/receipt/table/session/order/
payment/status filters combine. UI drafts apply only on Search; applied evidence
shows all references; Refresh/More retain them and Clear returns to Branch day.

SQL uses bound parameters. Every selected/lookahead row still validates saved
result, receipt-job identity, monetary invariants and available captured bill,
then checks original attribution membership in the same transaction. This does
not add cryptographic provenance or reconstruct historical staff/lifecycle state.
The cursor binds all supplied new fields, the initial effective day, Branch/schema
and high-water traversal; appends do not enter an existing traversal, including
across midnight. Removing or changing any reference invalidates the cursor. New
optional cursor/criteria fields are omitted when absent, retaining legacy v2
fourteen-field cursors, eight-field criteria and schema1 list/detail/item shapes.
No DB schema/migration/dependency or720s CI budget/timeout changes.

The client snapshots primitive query values before awaiting transport, checks
exact criteria evidence plus each returned item's attribution, and rejects
malformed/missing/changed evidence without broadening a query. Existing abort,
query/owner/detail and retained-page error handling remain. Inputs/results use
escaped React text. Existing HTTPS/claims/PcPos/Branch/no-store/no-body boundaries
and pin-free history policy stay unchanged. API details are in
[the contract](../api/branch-cash-history-v1.md#optional-captured-cashierstoreshift-criteria).

New HTTP cases cover each original ID, case mismatch, unknown actors, foreign/
unauthenticated/Mobile viewers, combined old/new filters, invalid/private/direct
store input, all cursor bindings, high-water appends and midnight, selected/
lookahead monetary corruption and omitted-field compatibility. Client/UI tests
cover captured membership, missing/changed criteria, validation before transport,
Apply/Refresh/Clear, no-match/invalid IDs, successful/preserved failed pages, stale
actor responses and caller mutation during a pending read. Existing search and
paging suites stay in the full gate.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashShiftSearch.ps1 -ReportPath .handoff/<task>/edge-shift.json
~~~

Fourteen native Edge cases cover Employee, Store, Shift, Combined, Clear, Empty,
Paging, BranchRestart, StaffIsolation, Malformed, SourceFailure, LateRead, LatePage
and Legacy. The isolated Branch fixture creates real cash captures for two stores,
three shifts and two original employees absent from the current viewer roster.
A21-record scoped dataset exercises pagination. Node opens SQLite read-only to
fingerprint saved business/audit/receipt/print rows. This mode explicitly omits the
unrelated test-host Central outbox worker, so no background delivery status update
is confused with a search write. No simulation/renderer/adapter/printer/drawer
operation is invoked. Existing cash paging7 and cash history7 regressions run
sequentially; reports bind exact commit/clean/canonical cases/completed/Edge/
assertions/no-write/hardware-free facts. Dirty/failed iterations are checkpoints,
never READY evidence. Only the clean final full verify PASS can produce READY.

Searching validates selected/lookahead saved data, not a global database audit.
Hardware acceptance remains deferred. Back Office/Stock remain outside this scope.
Antigravity owns push/PR/checks and explicit D21.3 approval before merging public
contract additions. Local Windows PASS does not imply new remote CI results.

The complete42-case search milestone is available through the
[unified cash-history acceptance](0301-pc-pos-cash-history-unified-acceptance.md).
