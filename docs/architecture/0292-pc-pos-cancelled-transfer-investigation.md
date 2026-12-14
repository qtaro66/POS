# PC POS cancelled bill transfer notice investigation

Implements the next D01.4/D18.8 related-history slice as one bundle: original
transfer notice jobs, their attempts, recorded copies/audit, and copy attempts
within cancelled bill history. D03's immutable transfer documents and D20's
uncertain-send rules apply. There are no new financial or printing business rules.

The root is the real cancellation receipt and captured line evidence, validated
with the existing command/audit/hash reader. It is independent of captured cash
payment proof. FinalizationVersion is receipt.tableVersion; relevant transfer
versions precede it, and recorded line identities/quantities must match that
cancelled subject. Incoming cancellation and original notice source identities
remain separate. Shared neutral internal engines validate transfer documents,
copy records/audits and paged attempts in the same read-only snapshot. Cash
wrappers retain their wire contracts, real payment proof and cursor scopes.
The shared copy-item parser contains only generic immutable audit/observation
facts; it does not construct a cash subject for cancelled bills.

Four claims-scoped PcPos GETs expose only proved related evidence. The client
validates the real cancelled detail, selected transfer and parent original before
transport and validates exact immutable response contracts before rendering.
Each level loads explicitly with independent pagination and refresh. Count/ID/cursor
checks prevent mixed or repeated continuations. Owner, abort and parent keys
discard stale results on refresh, source replacement and unmount. Errors retain
existing rows but never turn missing proof into a successful empty ledger.
Recorded text is escaped. Copies may be recorded after finalization; their old
inspection/risk acceptance is historical evidence, never a current confirmation.

See [API contract](../api/branch-cancelled-transfer-investigation-v1.md).
No migration, dependency, CI timeout or720s dotnet-test budget change. Public
contracts and printing evidence need explicit D21.3 approval before merge.
Hardware validation remains separate: automated evidence cannot prove paper output.

HTTP tests exercise incoming/outgoing roots, source vs finalized identity, original
vs copy membership, no additional owner permission, empty histories, HTTPS/PcPos,
missing/foreign subjects, invalid queries, corrupted cancellation/transfer/lineage/
audit/documents, detached copy audits, cursor scope/limit/schema/anchor and
high-water appends. Cash and cancelled transfer regressions stay in place.
Client/UI tests cover strict frozen envelopes, pre-transport references, GET-only
requests, explicit reads, independent paging, duplicate continuations, errors and
late original/copy/child/owner reads.

Run the combined native Edge matrix from the repository root:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledTransferInvestigation.ps1 -ReportPath .handoff/<task>/edge-cancelled-investigation.json
```

Sixteen canonical cases cover queued originals, outgoing, Unknown, incoming,
original attempt/copy/copy attempt paging (21 rows), empty copies, Branch restart,
staff isolation, malformed/unavailable sources, late original/copy/child reads and
reused tables. The isolated Branch host is the only SQLite writer, using synthetic
commands and ledger-only outcomes. Edge reads all four levels; Node opens SQLite
read-only for whole-ledger fingerprints. No renderer, transport adapter or hardware
is invoked. The fixture creates no cash sale. Reports bind commit, clean state,
canonical cases, Edge version, assertion counts, no-write and hardware-free flags.

Shared-engine regressions are independently runnable:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashTransferPrint.ps1 -ReportPath .handoff/<task>/edge-cash-originals.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashTransferCopies.ps1 -ReportPath .handoff/<task>/edge-cash-copies.json
```

Only clean final-commit evidence plus `pwsh tools/verify.ps1 -Quiet` PASS can
support READY. Dirty iteration reports remain checkpoints, not handoff evidence.
