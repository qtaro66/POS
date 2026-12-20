# Home current-business-day cash capture summary

D18.5 requires operational daily summaries on Home; D12.9 makes Branch time and
Asia/Bangkok calendar date authoritative. Add the [cash-capture summary](../api/branch-home-cash-summary-v1.md)
as one read-only slice, clearly labeled cash and completed captures. It shows the
number of paid cash bills and applied cash total, resolved across all original
stores/shifts/operators in the current Branch day. Other payment methods, pending
valuation and cancellation counting remain separate scopes; this slice defines no
new financial/business policy for them.

The new GET reuses existing authenticated ordering runtime and PcPos history
identity. Resolve day once from the Branch clock; no caller date/Branch/permission
override or PIN. Reject all query/body input, including body-detection/chunked cases.
Existing HTTPS middleware remains; no inline user-controlled HTTPS bypass pattern.
The store opens SQLite Mode=ReadOnly and a deferred snapshot transaction, sharing
the original saved cash result/job/bill validators without changing their behavior.
Every matching capture is scanned once, including captures beyond history paging
and closed shifts. Failed required proof fails the whole observation. Original
legacy snapshot limitations remain explicit rather than inventing current data.

Amounts add the existing decimal96-bit coefficient at common scale28 using standard
BigInteger arithmetic, then emit normalized decimal strings. This avoids binary
floating point loss and aggregate decimal overflow/rounding. Per-capture and total
reconciliation remain exact. Count increment is checked; no stored money is changed.
No pricing, VAT, discount, global rounding, sale, receipt or drawer rule is changed.

The client validates exact fields, Branch/method/day scope, canonical UTC/Branch-day
agreement, safe count and canonical amount strings. BigInt scale28 reconciliation
rejects unsupported financial evidence, including nonzero totals with zero count.
Copy/freeze detaches response data. Display groups the integer part with Intl BigInt
formatting and preserves the original fractional string with at least two digits;
no parseFloat/Number money conversion or new rounding occurs in production UI.

Home displays the captured day and Branch observation timestamp in Asia/Bangkok beside the two
cash metrics. Unknown/failure is distinct from confirmed zero. Reader, Branch,
active-table observation and manual refresh generations hide old totals immediately,
abort stale reads and discard late replies. Returning to Home or refreshing active
tables reads a new summary; the dedicated refresh reads just this observation.
The displayed day/time is from Branch, without comparing the browser clock or
claiming continuous/live reservations or current cash-drawer balance.

Backend tests cover current/other Branch and day, legacy/zero captures, no writes,
full PcPos identity, rejected queries/bodies/HTTP, missing/corrupt result/job/full
bill evidence, tiny28-digit fractions, above-decimal sums and exact Bangkok midnight.
Client/UI tests cover frozen exact values, malformed/foreign/private/misdated input,
exact display/reconciliation, no-query/body/PIN GET, unknown/zero states and reader/
Branch/observation races. Existing shell/POS tests remain in the full gate.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeCashSummary.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeCashSummary.ps1 `
  -ReportPath .handoff/<task>/home-cash-final.json
```

Fourteen native cases: Current, MultiShift, Empty, Refresh, BranchRestart,
StaffIsolation, Malformed, SourceFailure, LateRead, Midnight, Precision, Scope,
NoQuery and ReadOnly. Normal fixture uses existing real CashHistory captures over
two shifts; empty mode has no cash captures. Browser transport perturbations exercise
foreign/malformed/midnight/stale/exact-large display independently of backend precision
and real clock boundary tests. They do not claim a real large sale or change Branch
business time. Node SQLite access is read-only; complete original business/receipt/
registry fingerprints remain unchanged through reads. No renderer/adapter/hardware.

Final native evidence binds exact clean commit and canonical cases, Edge, completed
phase, positive assertions and true read-only/hardware flags. It complements mandatory
clean-final `pwsh tools/verify.ps1 -Quiet`, not remote CI. Existing Home-floor and
cash-history native regressions cover integration. No schema/migration/dependency,
CI budget or Back Office/Stock change. D21.3 explicit approval before Antigravity
merges public contract/read-only financial reporting integration. Antigravity owns
push/PR/checks/approved merge; no local remote publication.
