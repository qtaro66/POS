# PC POS captured-cash transfer history

Implements related Transfer viewing under D01.4/D18.8 using immutable D03 records.
Captured cash detail includes original incoming/outgoing moves, actors, original
tables/sessions, reasons, quantities, fulfillment, options and notes. Explicit
refresh and bounded paging reject duplicate facts, changed payment versions,
foreign subjects and private fields. Paging errors preserve previous rows.
Abort/read-owner checks isolate late reads after refresh or subject replacement.
Recorded text is escaped. No mutation controls or additional PIN are introduced.

ReadCapturedCashSubject is the common captured-payment proof reused by existing
price history without changing its behavior. The new reader validates cash then
transfer proofs in one read-only snapshot. Only the subject session's committed
transfer version must precede PaymentPending; opposite-session versions cannot be
compared. Captured paid items anchor identity/payment but do not filter related
transfer lines: moved-away or subsequently cancelled items remain history. No
transfer totals are added to captured financials and no current catalog is read.

See [API contract](../api/branch-cash-transfer-history-v1.md). No migrations,
dependencies, new business rules or hardware. Public contracts require D21.3
approval before Antigravity merges.

HTTP tests cover both directions, independent staff reads, immutable options/names,
table reuse, scoped cursors, invalid/private queries, PC/HTTPS restrictions,
missing/foreign subjects, corrupt cash/transfer/line/audit evidence and lookahead.
Client/UI tests cover strict frozen contracts, paging, empty/error states and races.

Run the native hardware-free Edge matrix from the repository root:

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeCashTransfers.ps1 -ReportPath .handoff/<task>/edge-transfers.json
```

Cases: Outgoing, Incoming, Paging, Empty, BranchRestart, StaffIsolation, Malformed,
SourceFailure, LateRead, CancelledTarget, PagingIncoming. BrowserHost uses real
synthetic transfer/payment/cash commands. Node accesses disposable SQLite only
read-only for invariants. Reports bind HEAD/clean state and per-case assertions,
no-write and hardware-free flags. Final READY requires the full clean-commit gate
with the unchanged720-second .NET budget and relevant cash-history regressions.
