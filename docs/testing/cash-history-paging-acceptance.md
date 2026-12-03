# Actual cash-list pagination: Edge acceptance

Run from the repository root on Windows with .NET10, Node24+, repository
dependencies and the Edge/Playwright runtime. Keep HTTPS loopback port17443 free;
run BrowserHost suites sequentially. Never set fixture flags globally: the new
runner supplies the paging opt-in only to its disposable child host.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashHistoryPaging.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashHistoryPaging.ps1 `
  -ReportPath .handoff/<branch-slug>--<branch-id>/edge-cash-paging.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashHistory.ps1 `
  -ReportPath .handoff/<branch-slug>--<branch-id>/edge-original-history.json
pwsh tools/verify.ps1 -Quiet
```

The new seven canonical cases are Paging, Filters, Reload, BranchRestart,
SourceFailure, StaleRead and OwnerReplacement. Use an exact name with -Cases for
iteration. Unknown/noncanonical/duplicate plans fail before execution. The shared
safe report-path policy rejects existing files, paths outside `.handoff`, links
and unsafe filenames. Use new filenames rather than overwriting evidence.

Require final clean committed HEAD, State=Completed, exact planned/attempted names,
Selected=Attempted=Passed=7 and Failed=0. Each case must have Passed/completed,
positive assertions, actual Edge version, ReadOnly=true and RunnerExitCode0. The
original seven-case plan uses its existing report protocol. Both reports and the
full gate must identify the same final commit. Dirty/subset iterations do not
replace final acceptance. Together the two plans contain14 browser cases.

## What the larger fixture establishes

The25 synthetic captures are deliberately on one past Bangkok day. The browser
first observes Branch default mode, then selects that captured day explicitly.
It does not compute business date from the browser clock. Initial20 plus the
remaining5 must match exact receipt identities/order from the disposable fixture.
The two original captures retain100/200 applied values;23 additional captures
are200 each, total4900. Original A01 filtering yields13 captures.

Default/filtered cursor requests retain all eight applied criteria. The form may
contain an edited receipt draft while the old sequence completes; no draft
criterion may enter its continuation. First observation time stays unchanged.
Reload/restart must not reseed and an earlier continuation must still return the
same remaining five using newly authenticated HTTP credentials.

For continuation faults, valid first-page rows/summary remain visible with a
next-page error. Missing criteria, wrong day, previous-page duplicates and a
repeated cursor must never append data. There is one read per explicit attempt;
after removing the fault an explicit retry completes all25 without duplicates.
A held old page must not append to a newer receipt query or after a lock/new login.
The replacement employee still sees Branch-wide history through a new observation.
Selecting the oldest second-page receipt must still show its original100 payment
and captured bill rather than current menu values.

Every case retains original business/schema fingerprints after intentional seed
creation, zero ordering commands except explicit session lock, no external
browser requests and no uncaught page errors. No physical printer/drawer or
Central server is contacted. These local synthetic checks do not replace CI/
CodeQL, native PostgreSQL or real-device validation. D21.3 approval is required
before merge. Retain failures and rerun all plans/gate after any correction on
the new final clean commit.
