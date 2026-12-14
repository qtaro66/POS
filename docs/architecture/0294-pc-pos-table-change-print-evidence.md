# PC POS captured table-change original notice evidence

PR511 introduced recorded ChangeTable history for both genuine captured cash and
cancelled bills. This bundle completes the original notice investigation path:
explicit original cashier/station job statuses and separately paged attempts in
both details. It follows D01.4/D18.8, D03 immutable notice plans and D20 uncertainty.
No financial, authorization or print-retry rule changes.

The shared table-change proof reader runs within the same read-only snapshot as
original job inspection and attempt pagination. Root kind is fixed by route; a
cancelled bill is never represented as cash. Verify the selected move and causal
boundary, original command/receipt/audit/cloud metadata/event and complete document
set before exposing statuses. Copies and unrelated jobs are excluded. Current
catalog, table reuse and viewer identity cannot replace original evidence.

Use existing inspection/attempt engines, retaining their wire meanings. The
neutral inspection/attempt parser accepts256-character request/session references
because ChangeTable uses that existing domain bound; endpoint-specific job bounds
remain128. No existing status/attempt validation is relaxed. Scope binds all root,
kind, boundary, payment, selected command/event/job, limit/schema/anchor fields.
Fixed high-water pages do not include later appends until refresh. Proof covers
selected rows/lookahead, not every historical row.

The common true-root client validates subject/reference/query before transport,
then exact detached frozen response contracts. Expected station targets derive
from the recorded notification selection, never current printer configuration.
UI reads explicitly, preserves rows on errors, and aborts old parent/read-owner/
refresh/continuation work. Unknown is a warning to inspect the physical device;
viewing gives no permission to send. No PIN, lookup audit, write, copy/retry or
physical operation is added.

See [API contract](../api/branch-table-change-print-v1.md). Public/printing contract
additions require explicit D21.3 approval before Antigravity merges. No migration,
dependency, CI timeout or720s test-budget change. Hardware validation stays deferred.

HTTP coverage exercises both genuine roots, original vs copy membership, actor
independence, authentication/HTTPS/PcPos/Branch boundaries, original snapshot
proof corruption, missing targets, malformed selected/lookahead attempts, stable
pagination and scope. Client/UI tests exercise exact frozen envelopes, pretransport
validation, station sets,256-character command IDs, Unknown, explicit reads,
empty/error/refresh/paging and stale owner/parent responses. Existing table-change,
transfer print and cancelled transfer print regressions remain.

Native Edge acceptance (repository root):

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTableChangePrint.ps1 -ReportPath .handoff/<task>/edge-print.json
~~~

Eighteen canonical cases cover both roots: queued, Unknown,21-attempt pagination,
Branch restart, changed viewer, table reuse/current catalog and empty original
snapshots; malformed/unavailable source and late original/attempt continuation
cases exercise fail-closed refresh isolation. The isolated Branch process creates
real synthetic commands and ledger-only Unknown observations. No renderer, transport
adapter, socket or hardware is invoked. Node opens SQLite read-only to fingerprint
business/order/audit/notice/payload/lease/attempt data before and after viewing.
Reports bind exact commit, clean state, cases, Edge version, assertions and no-write/
hardware-free invariants. Only the clean final candidate plus full verification
PASS can support READY. Antigravity retains push/PR/CI/approved merge ownership.
