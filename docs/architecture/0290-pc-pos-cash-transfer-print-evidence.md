# PC POS cash transfer notice evidence

D01.4/D18.8 require related Transfer history; D03 defines immutable notice events,
cashier/station documents and independent print outcomes. This slice completes the
read-only cash-transfer view with original notice job statuses and bounded attempt
history. It does not add copy or retry controls. D20's Unknown and PrintDispatched
meanings stay unchanged: sending is not proof of paper output.

Explicit per-transfer reads validate the original cash/payment subject and related
transfer in one read-only SQLite snapshot, then correlate the immutable notice's
source/destination tables/sessions, actor/device/reason/time, quantities/options/notes,
canonical document plan, content/hash and complete original target set. Copy jobs are
excluded. Missing mandatory jobs fail closed. Reusing tables, changing current catalog
or cancelling a target before capture never substitutes current facts or filters out
original related transfers. No amount is added to captured totals.

Incoming cash belongs to the destination session, while its notice jobs/attempts belong
to the original source session. Exact contracts preserve both identities and compare
only the cash session's committed transfer version to its PaymentPending ceiling.
All pages authenticate independently; cursor grants no permission. Attempt cursors bind
cash/transfer/job/payment scope and high-water; append-after-page waits for refresh.
Selected/lookahead validation does not claim an audit of every historical row.

The existing notice inspection reader now has a same-connection/optional-transaction
helper. Existing private operational endpoints and ownership checks retain their behavior.
The history client uses separate public read ports with no PIN/reprint interface.
UI displays queued/Unknown/sending facts, original IDs/counts/times and historical retry
facts. It rejects malformed/private data, preserves rows on continuation failure and
isolates aborted/late reads across subject, owner and refresh changes.

See [API contract](../api/branch-cash-transfer-print-v1.md). No migration, dependency,
CI-budget or confirmed business-rule changes. Public contracts/printing require D21.3
approval before Antigravity merges. Hardware checks remain separate and deferred.

HTTP coverage includes both directions/staff/table reuse/current-data independence,
root/event/document/hash/lineage corruption, private/invalid queries, missing/foreign
subjects/jobs, HTTPS/PC restrictions, cursor scope/anchors, append stability and corrupt
lookahead. Runtime cases inject safe test adapters. Client/UI cover strict frozen
contracts, lazy reads, Unknown, failure/paging, owner changes and late parent/child reads.

Native Edge command (repository root):

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeCashTransferPrint.ps1 -ReportPath .handoff/<task>/edge-print.json
```

Cases: Queued, Unknown, Incoming, Paging, Empty, BranchRestart, StaffIsolation,
Malformed, SourceFailure, LateRead, CancelledTarget. Synthetic Branch fixtures create
real transfers/cash payments and durable ledger-only Unknown observations without
adapters, rendering or hardware. Node uses read-only SQLite fingerprints including
notice payloads/leases/copies to prove history never writes or dispatches. Reports bind
commit/clean state and record assertions/no-write/hardware-free flags. Final handoff
requires this matrix, related cash/transfer regressions and the full clean-commit gate
with the unchanged720-second .NET test budget.
