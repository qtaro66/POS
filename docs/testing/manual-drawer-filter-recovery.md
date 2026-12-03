# Manual drawer filter recovery: local Edge acceptance

This is a hardware-free test of the actual PC POS UI and Branch HTTP history
contract. It does not prove a drawer opened or Central accepted a publication.
Use Windows with .NET10, Node24+, installed dependencies and Microsoft Edge with
the repository's Playwright runtime. Run from the repository root; loopback
HTTPS port17443 must be free. Do not run BrowserHost suites concurrently.

## Run and retain evidence

List the six canonical cases without building or starting a host:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerFilters.ps1 -ListCases
```

On the final committed clean task branch, choose a new ignored report filename
inside that branch's handoff directory and run the entire plan:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerFilters.ps1 `
  -ReportPath .handoff/<branch-slug>--<branch-id>/edge-drawer-filters.json
```

For iteration, select a canonical case, for example `-Cases SourceFailure`.
Unknown, noncanonical and duplicate case selections fail before execution. An
existing report cannot be overwritten. Reports outside `.handoff`, through links
or with unsafe names are rejected by the shared history report-path policy.

The runner builds a browser-fixture UI and the non-publishable test host. Each
case starts a fresh isolated database, pairs a terminal, then seeds46 synthetic
drawer requests in the host. No operational queue POST, physical transport,
publisher or additional HTTP test-control route is used. Credentials stay in
memory and reports contain only synthetic aggregate test evidence.

Require exit0, State=Completed, Selected=Attempted=Passed=6, Failed=0, all six
planned case names in order, Commit equal to HEAD and WorkingTreeClean=true.
Every case must be Passed/completed with RunnerExitCode0, positive assertions,
an actual Edge version, OriginalBusinessUnchanged=true and HardwareFree=true.
An iteration report with dirty state is not final handoff evidence.

## What the plan establishes

The six-case plan also covers the outcome extension in architecture0233. Every
case combines status=Unknown with both publication groups, pages each combination,
refreshes without losing either criterion, rejects a cursor when status is
omitted, displays an empty Pending-command/Delivered-publication combination and
explicitly clears both. SourceFailure rejects missing/wrong status echo and wrong
item membership. These checks use the same46 synthetic Unknown requests; they do
not establish that a physical device action occurred.

- Pending has23 requests, including one partially acknowledged request with a
  live lease; Delivered has23 older requests behind the pending page boundary.
- Both filtered lists page20+3; All pages20+20+6, with exact IDs/order and no
  duplicates. Unknown remains Unknown when all its audit transitions have ACKs.
- Filter echo, publication summaries, per-request detail and owner/Branch totals
  agree. Transition counts138/70/68 are distinct from request counts46/23/23.
- Local history refresh keeps its filter; global refresh/reload/new owner starts
  All. Previously issued filtered cursors survive a host restart unchanged.
- Invalid filter evidence, HTTP failures and unsupported queries clear stale
  rows and never silently request All. Explicit filtered refresh can recover.
- A delayed old filter cannot restore old rows. A different employee cannot use
  old filtered cursors or read another employee's acknowledged detail.
- No extra ordering commands, physical retries or external requests occur and
  all original business/drawer tables retain their fingerprint after seeding.

Also run the existing five cases to check the opt-in leaves the original fixture
behavior intact, using another fresh ignored report path:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerHistory.ps1 `
  -ReportPath .handoff/<branch-slug>--<branch-id>/edge-drawer-history.json
pwsh tools/verify.ps1 -Quiet
```

The full clean-commit verification gate remains mandatory. Do not substitute
browser acceptance for gate/CI/CodeQL or native PostgreSQL/physical-device proof.
If a case fails, retain its report and phase, fix the cause, commit, then rerun
the entire plan and gate on the new final commit with new report filenames.
