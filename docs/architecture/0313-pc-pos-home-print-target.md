# Home print work and original-job investigation

D18.5 requires Home to expose abnormal Print Jobs and open their target.
Home now shows at most six jobs from the first existing print-attention page,
alongside the server's total count and observation time. The bounded list is not
a claim that all jobs or physical printer health have been inspected. An explicit
Home refresh reads the first page again; it hides old rows and counts until the
read completes. It never follows cursors automatically or dispatches a job.

Validate pages again at the shared print-attention coordinator boundary, project
only the existing public contract fields, detach and freeze the page/items.
Malformed data makes the complete page unavailable, not a partial actionable
list. Existing paging observation/cursor guards remain authoritative. Reader
replacement aborts old work and ignores late replies even if transport ignores
abort. No wire field or production endpoint is added.

Capture only the original printJobId, requestId, tableSessionId, snapshotId and
purpose for navigation. The row must still belong to the current page when
clicked. Open System and focus its existing print-attention heading. The System
panel performs its own fresh read; Home data is not rendered as current detail.
Show an article only when all five original references match. Status may change
between reads, so it is displayed from the fresh page, not used as identity.
A reused job ID with conflicting references never substitutes a different job.

A missing target is explicitly not found *in the page read*, not a global absence
or successful physical print result. Retain the original target for inspection,
offer the existing explicit next-page and first-page refresh controls, and never
scan pages automatically. Counts describe the source page and server total,
including while the original-target filter hides unrelated articles. The operator
can explicitly clear the target to see all jobs in the page. Generic Home print
details navigation also clears it. Target state belongs to the client owner and
is hidden immediately on replacement; locking/unmounting removes it. D18.4
continues to keep lock available and preserve committed jobs and transactions.

Use the same purpose/status labels in Home and detail. CancellationInspection
is labeled as a cancellation inspection sheet, rather than a bill preview.
Unknown remains potentially already sent, with no automatic retry. No physical
dispatch/retry/reprint controls, PIN/permission/count rule, Stock integration,
database change or test/CI budget change is introduced.

## Validation and evidence boundaries

Focused UI/coordinator tests exercise immutable projections, malformed data,
all purpose labels, six-row bounds, refresh/failure/empty states, exact target
focus/linkage, conflicting references, explicit paging, late replies, generic
clear and client/lock isolation. Retain existing print workspace tests.

`pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomePrintTarget.ps1` runs fourteen
canonical native Edge cases. The existing BrowserTest-only cancellation fixture
creates a real original inspection job using Branch commands before serving.
The explicit HOME_PRINT_TARGET fixture mode alone enables the existing status-query
endpoints and registers read-only SQLite attention/inventory queries. It requires
the isolated history/cancellation setup and registers no print worker or transport.
The Original/Generic/Lock/OwnerChange cases read the actual Branch page. Other
cases explicitly perturb read transport for pagination, missing/mismatched
links, faults, bounds, private fields and late replies; these are client evidence,
not actual spool failures or successful physical prints. All cases preserve
business, cancellation, print-job and print-attempt state. Node SQLite evidence
is read-only; only an explicit lock uses the existing session revocation command.
No hardware is contacted. Reports remain ignored under `.handoff/`.

The mandatory clean final `tools/verify.ps1 -Quiet` report and remote CI/CodeQL
are separate evidence. D21.3 requires explicit user approval before Antigravity
merges printing/security-sensitive owner-lifecycle UI integration, even when
automatic path classification misses it. Antigravity owns push/PR/approved merge.
