# Store/shift dialog lock and client ownership

D18.4 keeps manual lock available at all times; D18.9/D04.11.5 retain existing
confirmation/PIN rules for store and shift commands. A native modal makes the
outside top-bar lock button inert. Sold Out already exposes the existing App
lock action; the remaining three HTML dialogs belong to store/shift operations,
request retirement and recorded closing details.

Pass the existing App onLock callback through StoreShiftWorkspace and its
timeline. Each modal exposes a type=button lock control. It stays enabled while
a command/retirement is busy or a recorded lookup is loading. It cannot submit
the form, approve an operation, retire a request or bypass PIN. Lock uses the
existing App/Terminal session revocation and expiry behavior; no new policy,
timeout, shortcut authorization or automatic payment takeover is introduced.

The App previously keyed StoreShiftWorkspace only by Branch/device scope. A
replacement authenticated client can have the same scope value, keeping the old
component and its PIN/dialog/in-flight callback alive. Key the view with the
existing client revision and scope, as other owned workspaces do. Old cleanup
marks that instance dead, so a late accepted result cannot alter a replacement
view or clear its pending recovery. The persisted storage key stays unchanged.

Pending lifecycle envelopes remain the existing request/store/shift/operation/
cash fields, without PIN or caller identity. Lock does not delete them. A command
may already have committed before its response is cancelled; committed Branch
records and the original PIN confirmer remain authoritative. Relogin shows a
fresh view and leaves the envelope until the existing explicit status GET/retry/
retirement flow resolves it. No automatic status recovery, retry, retirement,
new request ID or original-actor replacement is added.

Twelve new expanded UI tests cover all four operation confirmations, pending
retry/retirement, both busy command paths, ready/loading recorded lookups,
same-scope client replacement and a late old-client accepted result. They prove
lock calls the existing App action, hides sensitive controls, does not submit
another operation and retains the exact durable envelope after late responses.
Existing lifecycle/timeline/recovery/PIN tests remain in the full POS suite.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeStoreDialogLock.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeStoreDialogLock.ps1 `
  -ReportPath .handoff/<task>/store-dialog-lock-final.json
```

Fourteen native cases: OpenStore, OpenShift, CloseShift, CloseStore, PendingRetry,
Retire, BusyCommand, BusyRetire, Recorded, RecordedLoading, SameEmployee,
OtherEmployee, BranchRestart and Privacy. Existing disposable fixtures supply
the baseline. Setup closes the synthetic store, then uses real UI commands to
create GUID store/shift IDs where required. Recorded cases close that real GUID
shift and select its specific timeline entry; legacy fixture IDs are deliberately
not passed to the existing UUID-only recorded endpoint. Restart avoids repeating
the one-time synthetic close. No production fixture/domain rule is changed.

Pending cases abort a real UI request before delivery. BusyCommand/BusyRetire
instead let the real Branch command commit, hold the response, capture the
committed baseline and lock while busy. Explicit GET after relogin resolves the
same stored request as Completed/Retired. RecordedLoading holds a real successful
GET. All late replies are released only after lock. Storage is read only from
the application's lifecycle prefix; credentials and unrelated storage are not
inspected or published. SQLite access from Node remains read-only.

Assert exact envelope preservation, no stored PIN/identity, hidden/blank PIN
controls, fresh operator, no automatic dialog/detail/status replay, immutable
committed state/original actor and full business/receipt/registry fingerprints.
After the captured baseline the only permitted write is one existing session/end
POST. Purposeful setup/commit-before-lock commands occur before that baseline;
the claim is lock preservation, not that those explicit commands write nothing.
No printer/drawer/Stock operation is contacted.

Reports bind clean commit, canonical ordered cases, completed phases, positive
assertions, observed Edge, invariants and HardwareFree. Existing Sold Out/current
operator native suites cover integration. Mandatory clean full verification is
separate from remote CI/CodeQL. D21.3 approval is required before Antigravity merges
lifecycle/security UI integration. No API/wire/schema/migration, financial/PIN/
permission/recovery policy, dependency, CI budget or auto-lock default changes.
Back Office/Stock, browser-native confirm replacement and hardware are separate.

The [expanded store and shift suite](0334-pc-pos-store-shift-read-recovery.md)
retains these 14 cases and adds 19 cases for interrupted reads and recovery.
