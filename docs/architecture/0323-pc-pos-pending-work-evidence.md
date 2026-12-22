# Immutable pending-work observations and print cursor history

After PR540, finish the related D18.10 read-evidence boundary for Print Attention
and Cloud Outbox. Both already parse the complete custom-port page, project public
fields, detach/freeze rows and containers, discard cancelled responses before
parsing and hide unavailable evidence. Preserve those behaviors. Their remaining
published state object was mutable at runtime: a consumer could replace its page
or phase without a notification and influence a subsequent read. Freeze initial
and every published state, including loading, ready, unavailable and unsupported.
Do not freeze or mutate the caller's original page. This matches Replay/Inventory.

Print Attention already rejects an immediate cursor repeat and pins observation
time, including seven-digit UTC fractions. It nevertheless accepted A -> B -> A.
Track previously published opaque next cursors within that controller's current
refresh chain and reject any repeated token before publishing ready. A bad page
clears the prior rows/next action; only explicit refresh starts at page one and
clears history. Cancelled/superseded replies cannot contribute cursor history.
The set grows with visited pages and is released on refresh/controller replacement;
no automatic reads, page cap, retry or decoding of server cursors is introduced.

Keep the different existing live-page semantics. Print pages retain the exact
observation, but rows/counts can change; do not require an immutable database-wide
snapshot. Outbox uses exact decimal sequence strings with strictly increasing
keyset pages and may have a later observedAt or changed counts on subsequent
reads. Do not impose Print observation pinning, opaque cursor history, combined
counts or worker/device health on Outbox.

Twenty-two focused UI/controller regression tests cover state substitution,
detached/frozen public evidence/private extras, complete malformed page rejection,
stale getters, failure/recovery, unsupported/unavailable rendering, a multi-page
print cycle with explicit recovery and precise advancing/live Outbox pages.
Existing Print Attention, Cloud Outbox, System page, Home refresh and print-target
tests remain mandatory. These unit tests prove custom-port/runtime mutation
boundaries; HTTP/native tests exercise a different boundary.

## Native integration and report transition

Add PendingWork18: Current, RefreshAll, PrintMalformed, OutboxMalformed,
PrintFailure, OutboxFailure, PrintLate, OutboxLate, PrintPaging, OutboxPaging,
PrintCycle, PrintObservationChange, PrintEmpty, OutboxEmpty, PrivateFields,
OwnerChange, Lock and ReadOnly. Begin with real authenticated no-store Branch GETs
against disposable fixture data. Controlled response projections exercise synthetic
opaque cursors, multi-page cycles, a changed print observation, huge exact Outbox
sequences, empty/malformed/private/failure and late pages. These are transport fault
projections, not actual service outages, actual multi-page backend queues or physical
print evidence. Explicit print refresh clears rejected chains and rereads page one.
The existing original print target and Unknown/no-automatic-resend rules remain.

Retain isolated Edge, read-only SQLite inspection, protected business/printing/
outbox/registry/cancellation/Sold Out fingerprints and the only allowed explicit
session-end POST for lock/switch. No dispatch, Retry, Replay, profile edit, worker,
printer connection or drawer action. The source guard and full gate include the
new runner/scenario. The existing host and shared native acceptance engine are
unchanged; the wrapper retains its original bounded process/evidence checks.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgePendingWorkEvidence.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -ReportPath .handoff/system-status-v2-final.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -CheckReport .handoff/system-status-v2-final.json
```

SystemStatusAcceptance manifest2 preserves all original60 ordered IDs and appends
PendingWork18 for full78. Report SchemaVersion remains1; this local test manifest
version is not a production wire/schema change. The previous full manifest1/60
report cannot pass manifest2 assertion/CheckReport. Selecting only the original
four families under manifest2 is valid Partial60 evidence with
FullAcceptancePassed=false. Mandatory Node tests cover this historical transition,
the new family's exact process proof, focused/failure accounting and updated
full78 discovery/report summaries. Do not relabel or combine old reports.

Before one handoff require native Full/Completed78, current-clean CheckReport and
tools/verify.ps1 -Quiet PASS on the same clean final commit. Retain per-case atomic
checkpoints and first-failure stop; no port sharing/concurrent native suites. Keep
all generated reports ignored/local and separate from required remote CI/CodeQL.
The read-only inspector is unchanged and remains a consistency check rather than
a signed attestation against deliberate fabrication by a trusted local writer.

No confirmed business rule, requirements, API contract, database schema/migration,
permission/PIN, worker, dependency, physical device operation, CI or720s budget
change. This does not complete all D18.10 health/backup/device requirements.
D21.3 explicit approval is required before Antigravity merges this
printing/security-sensitive read-evidence correction. Antigravity owns push, PR,
required checks and approved merge.
