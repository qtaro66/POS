# Discount browser acceptance

For the current read deadlines, retry behavior and expanded browser suites,
see [order entry and pricing recovery](0332-pc-pos-order-entry-read-recovery.md).

The discount workflow is exercised by real headless Microsoft Edge against the
isolated HTTPS Branch host and its real temporary SQLite database. The fixture
uses the existing production endpoints, browser bundle, device/employee login,
discount journal and cash simulation. Only the Branch process writes business
fixtures/state; Node SQLite connections inspect them ReadOnly. No printer or
drawer worker is activated, and dispatch/print/drawer attempts must remain zero.

| Case | End-to-end evidence |
| --- | --- |
| Flow | Three captured items, line fixed/percentage/removal and bill fixed/percentage/removal, request500 capped at300, final line10% plus bill20 gives250, payment locks edits, cash300/change50, requested/applied payment snapshot and8 discount audit events in read-only cash history. |
| LostResponse | Branch accepts before its response is lost; the PIN-free intent survives reload, no automatic POST/GET occurs, explicit owner GET returns the original receipt. |
| UnsentReplay | The first POST never reaches Branch; reload does not POST, explicit404 does not retire or send, and a new PIN explicitly retries the original ID/target/version/values. |
| BranchRestart | An accepted uncertain command survives an actual Branch stop/start using the same database, then reload/login and owner GET recover its frozen receipt. |
| DeniedPin | Invalid PIN401 then active requester PIN403 (no ApplyDiscount) both leave the original intent and no writes; a different authorized employee's fresh PIN approves the same command after explicit404 checks. |
| StaleVersion | Another real Branch command wins first; stale original409 changes no data, its intent retires, the rejection remains visible after refresh, and a new explicit command uses the refreshed version. |
| OwnerIsolation | Lock/login as another employee hides the first owner's intent and returns404 for their receipt; the original employee logs in and recovers with GET and no second POST. |
| MalformedRecovery | A real owner receipt response is altered in transit; the client rejects contradictory totals, retains the original intent without writes/repair, then a valid owner GET resolves it. |

All cases bind an intent before transport, require an empty fresh password field,
inspect the saved journal for absence of PIN/credentials, distinguish requester and
approver in immutable records and check one actor audit/cloud fact/shared receipt per
committed discount. Evidence hashes and embedded receipts match. Every historical
receipt is GET-readable without mutation, even after later discounts/payment. Captured
line prices/options/quantities, production snapshots and non-discount policy fields
remain unchanged. Each case uses a distinct temporary database and Edge context.
The runner blocks external origins, uses bounded waits/watchdog, hides subprocess
windows and verifies cleanup paths before deletion. Reports contain sanitized phases,
counts and browser version; fixture PINs/tokens stay in process memory, never reports.

POS_BROWSER_DISCOUNT_FIXTURE=1 is a test-host-only mode requiring isolated notice-copy
mode without transfer-chain/history/alternate modes. The normal requester gets no
ApplyDiscount capability. Only the synthetic second employee receives it, and only in
this opt-in mode; production permissions and existing default fixtures are unchanged.
The notice-copy isolation prevents unrelated background Central delivery/physical work.

The stale case exposed a UI lifecycle defect: a definitive rejection was attached to
an inner form that unmounted when its parent refreshed detail. The final implementation
keeps that message at the existing owner boundary, clears it on another explicit attempt
or acceptance, and never carries it across owner replacement. A component regression
first reproduces the missing notice, then verifies it survives detail replacement. No
backend invariant, permission, schema47 or discount calculation rule changes.

Run the complete default matrix in PowerShell:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDiscounts.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDiscounts.ps1 -ReportPath .handoff/test-pc-pos-discount-browser-acceptance--3cd9a696/edge-discounts-final.json
```

Optional -Cases selects unique canonical case names; partial/dirty runs are iteration
evidence only. The report wrapper validates runner fields/types, exact case identity,
exit status, completed phase, positive assertions and both invariant/hardware flags.
Reports are atomically written under ignored .handoff using existing safe-path helpers.
A final handoff requires all8 cases, same final commit, clean working tree, Completed,
8/8 Passed, zero failures, explicit invariant/hardware flags and complete verify.ps1
-Quiet PASS on that same clean commit. Existing transfer13-case acceptance also runs on
the final commit to check the shared BrowserHost fixture remains compatible. These are
browser/Branch/cash simulation evidence; no physical terminal or printer certification
is implied. D21.3 explicit approval remains required before merge.
