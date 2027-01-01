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

## Returning to a row on page two

The Paging case in CashHistoryPaging and the corresponding case in
CancelledBillHistory share a keyboard and layout check. Run the cancelled
bill suite sequentially with the cash suites on the same clean commit.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledBillHistory.ps1 `
  -ReportPath .handoff/<branch-slug>--<branch-id>/edge-cancelled-history.json
```

After loading page two, select the last row in the scrolled list. Expect
side-by-side panels, a pressed row and focus on the visible detail heading.
Press Enter on the return or close button. Focus must land on the same visible
row, now unpressed. At 620 by 800 pixels, reopen with Enter and repeat. Check
that the detail follows the list and the list fits horizontally. Neither trip
may reload the list or write business data. All 25 receipts or 12 cancellations
must remain available. The subsequent explicit cancellation refresh can then
show the newer record excluded from the original pages.

## Moving between sections

Both Paging cases exercise the section index on the wide and narrow layouts.
Check that the workspace fits its panels before using the keyboard. From the
last shortcut, press Enter to move to the return button above the destination
section, then press Enter again. Verify visible focus in both directions, the
unchanged page URL, the pressed source row and the original list scroll
position. Closing the detail must still return to the correct row on page two.
Wait for the pending evidence and layout changes before checking the destination.
The browser checks that the actual control is under its on-screen midpoint,
so a clipped or covered target cannot pass solely by receiving focus.

## Invalid edits and filter recovery

In each Paging case, reopen the selected page-two record and change the date
mode to all days. Submit an overlong table session ID for cash or an incomplete
command ID and a changed page size for cancellations. Require the local error
and use Enter to restore the applied filters. Check focus on the date selector,
the cleared invalid ID and the still-selected detail. The cash search retains
its explicit date and observation time. The cancelled search returns to the
Branch day and ten rows per page. Neither action should fetch the list again.
The cancellation refresh that follows is a separate, explicit read.

## What the larger fixture establishes

The25 synthetic captures are deliberately on one past Bangkok day. The browser
first observes Branch default mode, then selects that captured day explicitly.
It does not compute business date from the browser clock. Initial20 plus the
remaining5 must match exact receipt identities/order from the disposable fixture.
The two original captures retain100/200 applied values;23 additional captures
are200 each, total4900. Original A01 filtering yields13 captures.

The default request retains eight base criteria. With receipt simulation
outcome selected, the Branch echoes that ninth value on both pages and on
each returned row. The 24 failed simulations must yield 20 then 4 receipts.
The oldest receipt is the only success and there are no unrecorded receipts.
An edited outcome draft must leave the applied filter and first observation
time unchanged until submitted.

Reload and Branch restart clear the draft. With fresh credentials the original
cursor must still return five sales, and the failed simulation cursor must
return four. Using that cursor with a different outcome must return HTTP 400.
The database must retain all 25 original captures without reseeding.

SourceFailure injects HTTP errors, missing or contradictory criteria, wrong
business days, repeated requests or receipts, a repeated cursor, an empty
continuation and conflicting row outcomes. Keep the first 20 failures and
applied summary visible. Require one read per explicit attempt. Each retry
after fault removal must recover exactly the remaining four failures.

A held page must never append after a replacement search, lock or new login.
The replacement employee starts a fresh unfiltered Branch observation.
Selecting the oldest second-page receipt still shows the original 100 payment
and captured bill. The UI tests also cover longer cursor cycles, first-page
confirmation continuity, retained selection and fresh cursor reuse on refresh.

Every case retains original business/schema fingerprints after intentional seed
creation, zero ordering commands except explicit session lock, no external
browser requests and no uncaught page errors. No physical printer/drawer or
Central server is contacted. These local synthetic checks do not replace CI/
CodeQL, native PostgreSQL or real-device validation. D21.3 approval is required
before merge. Retain failures and rerun all plans/gate after any correction on
the new final clean commit.
