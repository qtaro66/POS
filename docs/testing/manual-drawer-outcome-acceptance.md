# Drawer outcome/publication matrix: local Edge acceptance

Run from the repository root on Windows with .NET10, Node24+, installed repository
dependencies and Edge/Playwright. Loopback HTTPS port17443 must be free. Run the
BrowserHost suites sequentially because they use that same port. All evidence is
synthetic; no printer, drawer, Central server or production database is contacted.

## Execute on the final clean commit

List the canonical scenarios without building or starting the host:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerOutcomes.ps1 -ListCases
```

Run all six using a new ignored report filename under the exact branch directory:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerOutcomes.ps1 `
  -ReportPath .handoff/<branch-slug>--<branch-id>/edge-outcomes.json
```

Cases are Matrix, Reload, BranchRestart, SourceFailure, FilterRace and
OwnerIsolation. For iteration use an exact name, for example `-Cases SourceFailure`.
Duplicate, unknown or noncanonical case selections fail before building. The
shared report-path policy rejects an existing filename, paths outside `.handoff`,
links and unsafe names. Do not set the fixture flags globally; the runner sets
them only on its disposable host child process.

Require exit0, State=Completed, Selected=Attempted=Passed=6 and Failed=0. The exact
ordered planned/attempted case names must match, Commit must equal final HEAD,
and WorkingTreeClean must be true. Each case must have Passed/completed,
RunnerExitCode0, positive assertions, an actual Edge version,
OriginalBusinessUnchanged=true and HardwareFree=true. A dirty iteration or a
subset plan is not complete final acceptance evidence.

## Evidence boundaries

Every case runs the18 command/publication criteria combinations through actual
HTTP and UI, paging and per-request detail. The disposable host seeds70 requests
with five states and186 transitions; counts are91 acknowledged/95 pending/1
leased. Request-level groups are32 fully acknowledged and38 outstanding. These
are synthetic ACKs; no HTTP publication to Central occurs.

Pending commands have no ACKs in this fixture and their Delivered filter is
empty. Dispatching commands include both fully acknowledged and outstanding
publication evidence, demonstrating that ACKs do not complete device commands.
Unknown and Dispatched retain their uncertainty/mechanical-opening disclaimers.
No browser operation queues/retries a command or asks for another PIN.

Reload/BranchRestart must not reseed the70 records. A saved combined cursor still
returns the remaining three Unknown/Delivered requests. Faults clear stale rows,
retain selected criteria and recover only on explicit refresh. The stale-response
scenario retires delayed Dispatching evidence; owner replacement exposes no prior
owned rows/cursors/detail even though Branch aggregate counts remain available.

Run both existing suites separately to prove the new fifth opt-in leaves their
fixture behavior unchanged, then run the full final-commit gate:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerFilters.ps1 `
  -ReportPath .handoff/<branch-slug>--<branch-id>/edge-filters.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerHistory.ps1 `
  -ReportPath .handoff/<branch-slug>--<branch-id>/edge-history.json
pwsh tools/verify.ps1 -Quiet
```

Together these are17 browser scenarios, with their actual counts reported rather
than assumed. Retain any failed report and phase; after correction/commit rerun
all plans and the gate on the new clean HEAD using new filenames. These local
checks do not replace GitHub CI/CodeQL, native PostgreSQL or physical-device proof.
