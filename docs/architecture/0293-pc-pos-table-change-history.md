# PC POS recorded table changes in captured transaction details

Cash and cancelled bill details previously showed TransferItems but omitted
ChangeTable. D03 keeps the session when a table changes; D01.4/D18.8 require its
related original history. This bundle adds both captured-root APIs and a common
read-only client/view with original tables, actors, reasons, time and item/option/
notification snapshots, independent of the current table or catalog.

The shared reader accepts a route-fixed captured subject kind. Cash is proved by
the existing captured payment/bill/receipt reader; cancellation by the actual
receipt/evidence/hash/audit and historical lines. A discriminated wire envelope
binds those genuine roots without fabricating payment identity for cancelled bills.
Changes must precede the captured payment/finalization version. Recorded event
lines describe the move, including earlier items that later left the bill; they do
not filter against final paid/cancelled lines or reconstruct financial totals.

Canonical command reconstruction checks the original metadata and notification
choices. Accepted receipt, exact audit, cloud outbox metadata, event context and
complete original cashier/station documents must agree in the same read-only
snapshot. Document hashes are replanned only from the stored event. Status/profile
changes do not rewrite old facts. Empty snapshots remain valid; missing/corrupt
proof is unavailable. Unknown/private query fields, cross-kind cursors and detached
evidence fail closed. Rejected commands and TransferItems placeholders are separate.
Stored invalid constructor arguments are classified as unavailable proof, not bad
caller input. Only validated request/query/cursor errors are bad requests.

Bounded high-water pages prove selected rows and lookahead, schema and real anchors.
Versions and table chains remain continuous at page boundaries. Client contracts
freeze detached facts, bind root/kind/payment/finalization and reject duplicate or
discontinuous rows. Cash detail lacks a payment version field, so continuation
also pins the first server-proved boundary. Stable subject memoization avoids
reloads for a new wrapper around the same detail. Explicit refresh and per-owner
abort/root guards discard obsolete first pages and continuations; errors preserve
earlier rows. Text is escaped. Recorded notification selection never confirms paper
output or grants another operation.

See [API contract](../api/branch-table-change-history-v1.md). No schema, dependency,
financial/security rule, mutation authorization, physical dispatch, CI timeout or
720s test-budget change. Public/printing contract additions require explicit D21.3
approval before merge. Physical printer validation remains separate/deferred.

HTTP tests cover both genuine roots, staff/HTTPS/PcPos boundaries, independent
actors, original options/notes, partial and default notification choices, empty
history vs empty move snapshots, rejected commands/TransferItems exclusion,
table reuse, stable pages, scoped cursors, corrupt roots/commands/receipts/audits/
outboxes/events/documents, missing targets/orphans, boundary and selection
contradictions, malformed stored metadata and selected/lookahead failure. Client/UI
tests cover strict roots/frozen snapshots, encoded GETs without PIN/body, invalid
inputs, escaped text, stable wrappers, empty/error/paging behavior, pinned cash
boundaries and late parent/continuation/reader/root replacement. Existing ordering
and transfer-history tests remain.

Run the combined native Edge matrix from the repository root:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTableChangeHistory.ps1 -ReportPath .handoff/<task>/edge-table-changes.json
```

Eighteen canonical cases cover both roots,11-record paging, empty histories,
empty move snapshots followed by later orders, Branch restarts, changed viewers,
malformed/unavailable sources, late first/continuation replies and table reuse with
changed current catalog/line names. The isolated Branch process seeds real commands,
immutable notices and captured cash or the existing D06/cancelled bill lifecycle.
No renderer/transport/hardware is invoked. Node opens SQLite read-only to fingerprint
business, receipt, order, audit, notice/outbox/payload/lease and print records before
and after viewing. Reports bind exact commit/clean state, selected canonical cases,
Edge version, assertion counts and no-write/hardware-free invariants. Invalid
selection/protocol/output-path/process-cleanup results fail closed.

Dirty iteration evidence is a checkpoint only. A final clean local commit must
pass native acceptance and `pwsh tools/verify.ps1 -Quiet` before READY. Antigravity
owns push, PR checks and approved merge; local Windows results do not replace CI.
