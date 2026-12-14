# PC POS captured table-change copy investigation

PR512 exposed original ChangeTable notice jobs and attempts for genuine captured
cash and cancelled bills. This bundle completes the related read-only path with
recorded copy lists, original actor/device/reason/risk/audit facts and each copy's
paged attempts in both views. D01.4/D18.8, D03 immutable copy evidence and D20
Unknown semantics are unchanged. No new business decision or operational control.

Four claims-scoped GETs use the existing neutral original/copy/attempt proof engines
inside the same read-only SQLite snapshot. Root kind remains explicit; cancelled
bills never become cash subjects. Reprove real captured root/version boundary and
complete immutable original document set, then copy command/receipt/key/content/
audit and current observation. Reject copies as original parents, originals as
copies, foreign membership, corrupt selected/lookahead data and detached audits.
Current printer/catalog/table data cannot backfill retained proof. Copies may be
recorded after finalization without modifying captured totals or old attempts.

The shared true-root client validates references/query before GET and binds exact
frozen envelopes to the proved original. Copy audit fields must match selected
history even when status advances. Independent bounded high-water pages are scoped
to every root/parent/copy identity and schema/limit/real anchors. Empty promised
continuations and truncated final UI pages fail closed. UI loads explicitly and
preserves rows on errors; parent/read-owner/refresh/abort guards discard late lists,
pages and attempts. All recorded text is escaped. Historical inspection/risk flags
are explanatory facts, never permission for another print.

See [API contract](../api/branch-table-change-copies-v1.md). No schema, dependency,
CI timeout or720-second test-budget change. Public/printing contracts require
D21.3 approval before Antigravity merges. Physical validation stays deferred.

HTTP coverage runs both genuine roots through same-Branch/active staff/HTTPS/PcPos,
original/copy separation, empty/unavailable proof, immutable command/audit/documents,
selected/lookahead corruption, detached audits, query/cursor scopes and stable
high-water appends. Client/UI tests cover strict frozen facts, PIN-free GETs,
pretransport rejection, both roots, status advances with fixed audit, lazy reads,
empty/error/paging, duplicate/truncated continuations and late owner/parent/child
responses. Existing original and TransferItems copy histories remain covered.

Native Edge matrix (from repository root):

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTableChangeCopies.ps1 -ReportPath .handoff/<task>/edge-copies.json
~~~

Twenty-one canonical cases cover both roots: queued/Unknown copies,21-copy and
21-attempt pagination, genuinely empty copy ledgers, Branch restart, changed
viewer, table reuse/current catalog, malformed/unavailable source and late first/
copy-page/attempt-page refresh isolation. Synthetic Branch-only fixtures use real
commands/copy records and ledger-only send observations. No renderer/adapter/
socket/hardware is invoked. Node opens SQLite read-only to fingerprint business,
order/receipt/audit, notice/copy/attempt, payload/lease and printing records before
and after viewing. Reports bind exact commit, clean tree, canonical cases, Edge
version, assertions and no-write/hardware-free results. Dirty evidence is only a
checkpoint; final clean full verify PASS is mandatory for READY. Antigravity owns
push, PR checks and approved merge.
