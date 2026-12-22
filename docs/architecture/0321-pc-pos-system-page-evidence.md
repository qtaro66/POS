# Validate immutable System replay and printer pages

D18.10 keeps System read-only and distinguishes recorded configuration/queue
observations from device/network health. The Replay and Printer Inventory view
controllers trusted typed/custom-port pages even though the HTTP client already
validated wire data. A malformed timestamp could crash rendering, a mutable source
could alter displayed evidence, and a repeated page could feed the next cursor
back into the same request. Twenty-two failures reproduced these gaps.

At each controller, reuse its existing public parser with the exact requested
cursor before publishing ready. This validates the whole page, metadata, counts,
identifiers/timestamps, ordering and next cursor under existing rules. Project
supported fields, detach from input and freeze rows/array/page; also freeze Replay
summary and published state. Invalid proof clears the page to unavailable, never
zero. No next action can originate from an invalid page. Explicit refresh returns
to page one. Keep exact decimal Sequence strings and SQLite UTF8 BINARY printer
ordering rather than rounding/coercing cursors. Valid subsequent pages may carry
a later observedAt: these APIs are live paging, not one frozen cross-page snapshot.

Preserve cancellation/epoch, source replacement, navigation/lock and manual read
semantics. Discard superseded replies before parsing, including malformed old
getters. Other System sources remain independent. Do not change HTTP contracts,
backend paging, Replay/lease state, printer profiles or physical status. Existing
Print Attention and Outbox controllers are outside this implementation change.

Twenty-four new UI/controller tests cover both families across detached frozen
public projection/private extras, invalid time/count/row/cursor pages, repeated
next-page rejection, valid advancing/live pages, explicit recovery, old-read
cancellation, initial/unsupported state and safe unavailable rendering. Existing
Replay/Inventory/freshness/Home tests remain mandatory. Unit custom-port tests
prove controller validation separately from native HTTP/client behavior.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemPageEvidence.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemPageEvidence.ps1 -ReportPath .handoff/system-pages-final.json
```

Eighteen native cases cover Current/RefreshAll, per-family malformed/failure/late,
paging/loop/empty observations, private extras, OwnerChange/Lock and ReadOnly.
Start with real authenticated no-store Branch GET sources on disposable data.
Controlled transport projections exercise huge exact Sequence cursors, printer
IDs and empty/private/failure pages; they do not claim a real multi-page backend
queue, configuration change or actual service outage. Same source bytes already
pass through the HTTP adapter; mutation/detachment proof comes from unit tests.
Only existing explicit session-end POST is allowed for lock/switch. Preserve
business/receipt/print/store/registry, cancellation and Sold Out SQLite fingerprints.
No worker, printer connection, test page, profile edit, Replay or drawer action.

Require final exact-clean native18 plus existing HomeSummaryRefresh14 and mandatory
tools/verify.ps1 -Quiet PASS on the same commit. All reports remain ignored/local;
remote CI/CodeQL remain separate. D21.3 explicit approval is required before
Antigravity merges this security/printing-sensitive read-evidence integration.
Antigravity owns push/PR/check/approved merge. No requirements/business definition,
wire/API/schema/migration, permission/PIN, Stock/Back Office, hardware,
CI or720s verification-budget change.

The first final gate passed tests/build but failed its unchanged npm audit on
[GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84).
Update only the compatible transitive development lockfile: parse5 8.0.1 to
patched8.1.1 within jsdom's existing ^8.0.1 range, and its required entities
dependency8.1.0 to9.0.0. No direct manifest/range, override or audit threshold
change. Preserve that failed report as iteration evidence, install the exact new
lockfile, rerun both frontend workspaces and bind full native/final verification
to the new clean correction commit. Antigravity must review this security update
alongside the read-controller change before approved merge.
