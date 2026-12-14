# PC POS cash transfer copy history

Extends D01.4/D18.8 related Transfer history with D03/D20's recorded notice-copy audit
and sending evidence. Each original job now offers an explicit read-only copy list;
each copy offers its own attempt history. It exposes no create-copy, retry, operator
confirmation or PIN control. Existing operational reprint workflow is unchanged.

The cash/payment/original-transfer proof remains the anchor, including incoming cash
whose source notice belongs to another session. Copies may be ordered after payment;
that does not change captured financials or paid-item membership. The original job
must be a proved cashier/station document; copy jobs cannot become original parents.
The new record reader reuses existing immutable command/receipt/key/audit/content
validation through an overload accepting the active read connection/transaction.
The existing original-job attempt pager is extracted unchanged and reused with a
separate copy scope, so all proofs and observations use one read-only snapshot.
Legacy private callers keep their signatures and authorization/ownership behavior.

Returned copy facts include original creator/device/reason/time, the recorded
printer inspection/risk acceptance/resolution, job ID/status/count/latest attempt.
These flags explain the old audit and never authorize another print. Current printer
profiles/catalog/table state are not read to replace recorded facts. Canonical copy
records, original content equality and correlated immutable audit are required;
corrupt selected/lookahead rows and detached audits fail closed. A valid zero-copy
ledger remains distinguishable from unavailable evidence.

Independent bounded copy and attempt pagination uses scoped high-water cursors.
Immutable client contracts bind cash/source/payment/transfer/original/copy identities,
audit facts and timestamps. Copy status can advance between reads; immutable audit
facts cannot. Duplicate IDs/cursors, changed counts, foreign/private fields and invalid
state evidence are rejected. Continuation failures preserve earlier rows. Explicit
parent/child refresh and owner/abort guards isolate late reads after source changes.
Read time and source/cash sessions are displayed; original text is escaped.

See [API contract](../api/branch-cash-transfer-copies-v1.md). This also aligns the
original cash notice attempt handler with its already documented default20; explicit
limits and existing clients are unchanged. No schema, dependency, financial rule,
physical dispatch, CI timeout or720s backend-budget change is introduced. D21.3
approval is required before merging the public/printing contract additions.

HTTP tests cover both directions, same-Branch staff/owner boundaries, table reuse,
immutable copy audit/documents, empty/unavailable data, unknown/private queries,
HTTPS/PC restrictions, cursor identity/anchor/schema, append stability, original vs
copy distinction, corrupt lookahead and detached audits. Existing operational copy
and original-job inspection/attempt tests are retained. Client/UI tests exercise
strict frozen contracts, encoded GETs, lazy reads, audit facts, empty/error/paging,
current status vs immutable audit and late source/child/owner replacement.

Native Edge command from the repository root:

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeCashTransferCopies.ps1 -ReportPath .handoff/<task>/edge-copies.json
```

Cases: Queued, Unknown, Incoming, PagingCopies, PagingAttempts, Empty, BranchRestart,
StaffIsolation, Malformed, SourceFailure, LateRead, LateAttempts, CancelledTarget.
Disposable Branch fixtures create real synthetic transfer/cash/copy records and
ledger-only Unknown observations using persisted state APIs, with no adapter,
renderer or hardware. Node opens SQLite read-only to fingerprint business, copy,
audit/payload/lease state. Reports bind the commit/clean state and per-case assertion,
no-write/hardware-free evidence. Full final clean verification and relevant old
cash/notice/copy regressions remain mandatory for READY. Real device evidence is
separate and remains deferred.
