# Cancel-payment browser cycle

Run on Windows with the repository's installed Playwright and Microsoft Edge.
The runner uses the existing non-publishable HTTPS Branch host and an isolated
temporary database/profile per case. Do not run another host on port 17443 at
the same time. No real hardware or production data is needed.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -ReportPath .handoff/cancel-payment-final.json
```

The default canonical plan is Flow, LostResponse, Unsent, BranchRestart,
StatusFailure and OwnerReplacement. `-Cases` accepts unique exact case names.
Empty, unknown, duplicate and noncanonical selections fail before build. A report
must be a fresh JSON path below .handoff with no parent directory links. Build
failure, missing/malformed/duplicate runner evidence, nonzero exit, failed case
or provenance change cannot be reported as success. The report records the exact
commit, clean state, case plan, Edge version, assertion counts and final phases.
Dirty runs are iteration evidence only; delivery requires clean final-commit
browser evidence and the complete repository verification gate.

Every case opens a test shift/table, submits one 100 item, requests payment and
confirms cancellation. It checks Ordering, one durable cancel binding/audit/
outbox entry, unchanged frozen preview and zero cash/receipt jobs at that point.
It then submits a second 100 item, requests payment again and pays 250. The new
captured total must be 200 with change 50, exactly two previews, one cash sale,
one simulated receipt job and Completed status. No print attempts or manual
drawer events may exist; responses must use no-store and the page must have no
uncaught errors. Order HTTP commits are awaited explicitly rather than relying
on a previous visible success message.

Recovery cases inspect the actual IndexedDB journal for original bytes and
absence of credential fields. Reload sends no cancellation or status request
automatically. Committed/lost-response cases recover by GET only; unsent cases
require an explicit check, then explicit retry with another GET and byte-identical
POST. StatusFailure blocks the status GET and verifies no retry control/mutation
appears. BranchRestart preserves the isolated database and authenticates again.
OwnerReplacement signs in a different employee, verifies takeover controls are
absent, then returns to the original employee for recovery and settlement.

Node database access is read-only. Browser mutations go through the real
authenticated Branch API. The host seeds its own disposable fixture as the sole
SQLite writer. Cleanup validates the resolved temporary-directory target. This
is actual Edge/browser/API/SQLite evidence, not physical printing, bank/EDC,
Central delivery, PostgreSQL, power-loss or multi-terminal race evidence.
