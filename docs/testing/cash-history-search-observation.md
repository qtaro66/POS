# Cash history applied-search acceptance

Use the existing Windows Edge history runner from the repository root. It needs
.NET10, Node24+, repository dependencies and the configured Edge/Playwright runtime.
Keep loopback HTTPS port17443 free and run BrowserHost suites sequentially. The
isolated fixture is synthetic and no physical printer or cash drawer is contacted.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashHistory.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashHistory.ps1 `
  -ReportPath .handoff/<branch-slug>--<branch-id>/edge-search-observation.json
pwsh tools/verify.ps1 -Quiet
```

Run all seven canonical cases: Flow, Filters, PrintPaging, Reload, BranchRestart,
SourceFailure and StaleRead. Retain a new ignored report filename for each run;
do not overwrite failed evidence. Require final committed clean HEAD, Completed,
Selected=Attempted=Passed=7, Failed=0, exact planned/attempted names, positive
assertions, actual Edge version and read-only success for every case. The full
verification gate remains mandatory on that exact final clean commit.

The Filters case checks that:

- Initial applied date comes from Branch and the current view is not marked as
  having edited criteria.
- Editing the original table filter shows an unapplied message while the old
  summary/list remains unchanged.
- Search shows the submitted table/receipt criteria with matching rows.
- Refresh during an edited receipt draft sends the previously applied receipt,
  retains its summary and keeps the unapplied message.
- Submitting that draft yields a correctly labeled empty result and clears the
  old detail; explicit Clear resets to the returned Branch-default day.

StaleRead holds an older receipt search, submits a newer search, then releases
the retired response. The newer summary/list must remain. Existing detail,
print-attempt continuation and lock races remain covered. Clear/recovery guards
respect the fixture's captured Business Date if the host crosses midnight.

UI tests separately exercise cash-list pagination while controls are edited,
first-page observation time, failed refreshed searches, canonical whitespace and
owner replacement. Client tests hold transport and mutate/relax original queries;
wire encoding and response checks must retain the original observation. These
checks originally did not require server filter echo. The additive evidence
extension in architecture0236 now validates the declaration described below;
neither layer claims transport/device proof.

## Applied-criteria extension

For actual cash transaction pagination beyond the original two-capture fixture,
also use [the dedicated paging plan](cash-history-paging-acceptance.md). The
original seven cases below retain their separate detail/print/lock regressions.

Every browser case now requires the initial successful list to show Branch
confirmation. SourceFailure submits an empty receipt search, checks all eight
criteria properties and then injects missing, wrong, null and ignored-receipt
declarations. Each must remove the applied summary, show unavailable rather than
successful empty results, issue exactly one read and recover only on explicit
refresh. The ignored-filter case fetches a real unfiltered response from Branch
before returning it, rather than inventing the dropped criterion's contents.

Client/UI tests additionally use a legacy service response. All searches remain
readable without fabricated confirmation; filtered empty responses are unavailable
and explicit Clear recovers All. Present malformed evidence is never accepted as
legacy. Persistence/API tests cover the requested/effective date distinction and
complete echo across continuation, midnight and restart without modifying data.

The browser plan retains unchanged original business/schema fingerprints, zero
ordering mutations except the explicit session lock, no extra command PIN request,
no external browser requests and no uncaught page errors. D21.3 user approval and
GitHub CI/CodeQL remain required before merge.
