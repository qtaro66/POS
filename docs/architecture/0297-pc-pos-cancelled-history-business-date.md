# PC POS cancelled history Branch business-date search

The cancelled list previously offered table/session/command filters and an all-date
API. D18.8 requires a current-business-date default; D12.9 fixes that to the Branch
calendar day in Asia/Bangkok. This bundle adds backwards-compatible opt-in Today/
exact-date search and a Today/Date/All UI. No new business rule or shift inference.

Branch normalizes Today from its own observation time and returns the concrete day
in an optional criterion, derives half-open UTC bounds, filters retained timestamps
and proves selected/lookahead receipt/evidence/hash/audit/command/outbox records in
one read-only snapshot. The day joins every existing filter and high-water cursor
key. Omitting date preserves old JSON shape/hash and legacy all-date continuations;
null dates are not emitted. Receipt/detail schemas and all mutation rules stay fixed.

Clients validate exact calendar/criteria/root identities and each captured receipt's
Bangkok day, detach/freeze the resolved criteria and never use browser time for
Today. More sends that concrete day, not the original Today sentinel. Clock crossing
midnight cannot change the continuation; explicit refresh re-resolves Today. Invalid,
empty, changed or repeated continuations preserve earlier rows and require refresh.
If the client times out or loses the connection, the cashier can explicitly
[retry the interrupted read](0330-pc-pos-transaction-history-read-recovery.md)
with the same opaque cursor and concrete date. A failed attempt does not
consume the cursor. The original observation, selected detail and unsaved
edits remain in place. HTTP errors still require refresh for pagination.
UI defaults to Today, shows the applied day/time zone, applies edited filters only
on search and clears to Today. Existing root/owner/abort/late-detail guards remain.

See [API compatibility/criteria contract](../api/branch-cancelled-history-business-date-v1.md).
Public contract additions require D21.3 approval before Antigravity merges. No DB
migration, dependency, security/financial rule, CI timeout or720s budget change;
no extra PIN/audit/write or physical operation. New UI fails closed against a Branch
without date support rather than falling back to all dates. Hardware stays deferred.

HTTP tests cover exact one-tick/day boundaries, calendar extremes/leap dates,
Today normalization, midnight/high-water pinning/appends, combined/foreign/invalid
criteria, original timestamp proof, corrupted selected evidence, no writes and old
JSON/hash/continuation compatibility. Client/UI tests cover opt-in vs legacy shape,
server-observed Today, correct day membership, pretransport validation, default/
All/Date/Clear controls, local invalid-date feedback, pinned midnight pages, changed
criteria errors and late old-date reads. Existing25 HTTP/13 UI cases stay covered.

Native Edge from repository root:

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledHistoryDate.ps1 -ReportPath .handoff/<task>/edge-date.json
~~~

The Paging case seeds 31 same-day cancellations plus one on either side of the
day boundary. It compares a normal 20 + 11 traversal with pages of ten. On
the third page a test-only browser response points back to the first cursor.
The UI must reject that entire page, keep the 20 accepted rows and selected
bill, and stop until refresh. Refresh must recover the original 31 IDs in
order over four pages without sending an edited table filter.

Thirteen canonical cases cover Today/Date/All, combined filters, clear, paging,
response-time midnight simulation, Branch restart, changed staff, malformed/
unavailable date sources and obsolete first/continuation responses after query
replacement. Native midnight changes only a continuation's observedAt to simulate
a later Branch observation. The list retains its initial observation time across
all 21 receipts. The store test independently advances supplied Branch
time across midnight. Isolated Branch fixtures create real synthetic receipts on
previous/current/next Branch calendar days. Node SQLite fingerprints are read-only;
no renderer/adapter/hardware. Reports bind commit/clean/canonical cases/assertions/
Edge/no-write/hardware-free facts. Existing cancelled-history9-case native matrix
is the compatibility regression. Only clean final native and full verification
PASS can produce READY; Antigravity owns GitHub workflow and approved merge.
