# Home pending payment attention

D18.5 requires actionable pending Payment Flow work on Home; D18.1 keeps payment
inside the selected table split view. Home previously offered status counts and
filter navigation without identifying the individual pending table sessions.

Reuse the existing active-table controller observation. Project all recorded
PaymentPending, PaymentInProgress and PartiallyPaid sessions, retaining original
table/session/status/version. Ordering is excluded. Counts use the same complete
snapshot as the rows and remain unaffected by search/status filters. Show all
outstanding business dates; this is an operational work list, not today's sales
or an estimate of unpaid money. No date, amount, current catalog or age is inferred.

The detached frozen projection validates identifiers, safe positive versions,
active statuses and unique table/session identities. Invalid data makes the whole
list unavailable, never a partial list or a confirmed zero. Loading/unavailable
observations hide all retained rows and show unknown counts. Confirmed empty and
no filter match are distinct. Filtering uses literal table/session substrings,
with exact status and explicit clear. Branch/employee scope changes reset card
filters; refresh retains them. The existing controller cancels stale reads on
refresh/client replacement, so the card owns no competing asynchronous data cache.

Open Target validates all four captured fields against the controller's current
ready observation. A replaced session, table, status or version cannot navigate
from a retained Home button. Successful selection clears prior floor/status/entry
filters, selects that exact original session through the existing controller and
navigates using the shell's established focus path. Detail is read again from
Branch before existing payment controls become available. Source disappearance
or a failed detail read uses existing not-found/unavailable behavior. Navigation
does not lock a table, receive cash, complete/reverse/cancel payment or ask for PIN.
Branch command/version/permission checks remain authoritative for every later act.

No production endpoint, DTO, wire contract, persistence, financial arithmetic,
permission/PIN, dependency or CI budget changes. The card copies no financial,
device or private extras. Existing payment recovery and command behavior remain
unchanged. D21.3 explicit approval is required before Antigravity merges this
payment UI integration, even though Home navigation is read-only.

Unit/UI tests cover all states, unknown versus empty, immutable exact projection,
duplicate/invalid evidence, retained-target guards, literal filters, clear,
refresh hiding, original-session navigation/focus through an existing status
filter, and late client replacement. The disposable BrowserTest helper seeds a
real PaymentPending session via existing domain OpenTable/SubmitOrder/RequestPayment
before accepting requests. It does not create any capture or hardware action.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomePaymentAttention.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomePaymentAttention.ps1 `
  -ReportPath .handoff/<task>/home-payment-final.json
```

Fourteen native cases: Current, Mixed, Empty, Refresh, Navigation, BranchRestart,
StaffIsolation, Malformed, SourceFailure, LateRead, Search, Clear, StateChange and
Privacy. Mixed and StateChange perturb response status only; they do not claim
real partial payment captures or a new Branch transition. Error/late/private
cases likewise test client boundaries. All postsetup business requests remain
GET; LateRead intentionally switches employees and permits exactly one existing
POST session/end revocation, with no business command. Whole business/receipt/registry fingerprints are unchanged. SQLite reads are
read-only, and no device is contacted. Reports bind canonical ordered cases,
clean commit, completed state, positive assertions, observed Edge and invariants.
Existing Home store/cash native suites verify integration. Final local native
evidence is separate from the mandatory clean full gate and remote CI/CodeQL.
Back Office/Stock and physical-device acceptance remain separate.
