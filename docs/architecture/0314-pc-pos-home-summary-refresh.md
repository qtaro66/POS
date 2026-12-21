# Home summary observations follow table refresh and cancellation settlement

D18.5 makes Home an operational dashboard. Table refresh already refreshed floor,
cash and store/shift observations, but print attention, Outbox counts and Branch
readiness could keep values from the first Home mount. In particular, queueing a
cancellation inspection could create a real Print Job while Home retained its
old print count. Read-only summaries now follow the active-table observation.

The primary Home button is labeled as a summary refresh. Existing table/floor,
cash, store/shift and payment-attention behavior remains; print, Outbox and
readiness also invalidate old observations immediately and read again. Existing
cancellation settlement already refreshes table observations, so the same path
updates these summaries after accepted or uncertain command replies. Each panel
keeps its own observed time and error state; this is not an atomic cross-service
snapshot or a health guarantee. A table failure does not prevent independent
summary reads. Loading and ready table arrays are distinct observations, so a
refresh may issue two reads per summary; epoch/abort guards discard superseded
replies. There is no polling loop or automatic business command.

Print/Outbox controllers belong to the port and observation, rather than only the
port. Readiness records its source, observation and local attempt, hiding old
values during refresh and ignoring late results. Validate readiness fields at
the view boundary before formatting dates, and project/freeze supported fields.
Validate/project/detach/freeze complete Outbox pages, including summary/items, at
the shared read coordinator boundary. Invalid proof becomes unavailable, not
zero or a partial actionable page. Existing wire formats and count rules remain.

Refresh only the read controllers. Do not key/remount the Home cancellation or
Sold Out workflow, reset quantity/search drafts, clear an in-flight queue mutex,
or abort/replay employee permission refresh merely because an Outbox observation
changed. Those controls retain their existing explicit refresh/action ownership.
System-page manual read controls remain independent; optional observation props
preserve existing callers. Lock/client replacement still cancels old readers and
hides operational data under D18.4. No quantity/PIN/permission rule changes.

## Validation

UI/controller tests cover all three summaries across new/unchanged observations,
immediate invalidation, late reads, unsupported/failure states, malformed
readiness and Outbox proof, detached frozen projections, primary Home refresh,
independent reads after table failure, retained cancellation drafts/mutex,
permission-refresh ownership, inspection settlement and no reread merely from
table detail selection. Existing print-target tests explicitly wait for the
initial active-table read when asserting one fresh detail navigation read.

`pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeSummaryRefresh.ps1` supplies fourteen
canonical Edge cases on disposable Branch data. Existing read-only print query
fixture mode additionally accepts the existing Requested cancellation setup,
allowing a real one-click inspection to add one queued job and update the Home
count. A committed-but-held inspection reply proves that manual summary refresh
preserves the existing action mutex and never replays it. No worker/transport is
registered. Other cases check real GETs, draft/lock/owner isolation and explicit
transport perturbations for failures, late replies and private extras. Transport
faults are client evidence, not claims of real server failure. Read-only SQLite
evidence verifies preserved business/cancellation state, except for the one
expected inspection transition/job; paid cash, receipts, store/shift, registry and
physical print-attempt state always remain unchanged.

Reports remain ignored under `.handoff/`. Complete exact-clean native regressions
and the mandatory final `tools/verify.ps1 -Quiet` report are separate from remote
CI/CodeQL. D21.3 requires explicit approval before Antigravity merges this
printing/security-sensitive UI integration. Antigravity owns push/PR/approved
merge. No production API/schema/migration, Back Office/Stock, dependency,
hardware dispatch, CI or verification-budget change is introduced.
