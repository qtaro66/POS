# Owner-scoped immutable TransferItems investigation

After movement, the last local notice reference is insufficient to investigate
older commands or a bill after reload. The new
[history endpoint](../api/branch-transfer-items-history-v1.md) lists the same
requester/device-owned records already permitted by TransferItems recovery.
It intentionally adds no Branch-wide or cross-device disclosure rule.

Schema46 remains unchanged. Existing immutable transfer_items_commands row
positions supply descending observation order and cursor anchors. Owner
predicates precede counts and reads, and one ReadOnly transaction freezes page
membership, validates the complete canonical transfer evidence through the
existing recovery reader, and returns accepted request/receipt snapshots.
High-watermark pagination excludes later appends until refresh. Its unsigned
scope hash is a consistency binding; authenticated SQL predicates enforce access.
Schema-cookie and anchor checks reject stale/inapplicable continuations.

The client validates exact fields, owner identities, safe counters, descending
unique positions, canonical requests, receipt identity/version/financial binding,
count/continuation consistency and immutable detached values. The UI is a
separate read-only capability: its port includes history and notice GET methods,
not movement/printing commands. It uses no recovery journal or local history
cache. Explicit reads clear stale success while loading; failed pages retain the
cursor and expected snapshot for exact retry. Scope changes abort old requests
and late responses cannot expose another actor's evidence.

The global tables panel remains available when the selected session disappears
after source closure or cash settlement. Historical source/destination totals
are labeled as captured amounts, with moved/remaining and notify quantities.
Notice observation stays read-only and never invokes inspection retry/reprint
controls. Unknown and dispatch-disabled states retain their existing meaning.

Coverage includes real SQLite API tests for immutable evidence after source
closure/reinitialization, empty/foreign-owner ledgers, cursor ownership/limit/
cookie/anchor validation, fixed membership during append and corrupt evidence
without partial output or repair. Client/component tests cover strict contracts,
authenticated GET-only transport, explicit loading, pagination and exact retry,
snapshot mismatch, actor cancellation, late responses and read-only notice state.

All eight existing Edge TransferItems cases now reload, explicitly read the
complete owned history, compare displayed historical totals against the saved
receipts, observe notice status, and verify unchanged financial/audit/cloud/
production/transfer/notice fingerprints. This includes both partial bills paid,
all-moved source explicitly closed/destination paid, repeated moves, stale UI
rejection, replay/conflict, lost response, unsent404 and actual Branch restart.
Reload itself neither posts nor automatically queries history. Synthetic
fixtures retain zero print attempts, notice attempts and manual drawer events.
No physical hardware, Central delivery or stock behavior is activated.

This slice adds no destination production-history navigation or cross-employee
audit permissions. Original production jobs still retain their original source
context; movement lineage provides the immutable link. Existing owner-filtered
queries/counts use the current schema without a new index; representative-scale
performance is not benchmarked by the synthetic acceptance fixtures. Full clean
verification and same-commit Edge evidence are required before handoff. D21.3
approval is required before Antigravity merges the contract/API changes.
