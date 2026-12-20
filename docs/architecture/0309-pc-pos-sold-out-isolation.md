# Sold Out observation and confirmation ownership

D18.5 and D08.2 make Sold Out a Branch operational override, independent of Stock.
PC POS uses its logged-in employee without another PIN and confirms a clear.
The existing view reset read results on reader change but retained drafts,
expanded/search state and clear confirmation from its previous owner. The public
client parser also retained mutable response rows and accepted missing actor IDs.

Own the complete Sold Out view by the reader/adjustment-function pair. A change
to either synchronously replaces the owned component. Its drafts, search/page,
expanded state, dialog, pending command and result cannot migrate to the new
owner. Cleanup aborts old reads/commands and closes the old dialog; a late result
cannot restore old data or retry against the replacement port. Removing a reader
or adjustment capability has the same boundary. This is UI ownership isolation,
not a new authorization rule. Actual Branch identity/permissions remain decisive.

For the same owner retain existing manual retry of an uncertain adjustment with
the exact operation ID/body. No automatic retry is added. Confirmation still
precedes every clear; Cancel writes nothing. Existing expected-state conflicts
remain authoritative rather than being retried with a new target or identity.
Lock/relogin removes the old view; it never silently resubmits a memory-only old
pending command. Persistence of unknown adjustments is not introduced here.

Native employee switching also exposed that a modal clear confirmation blocks
the outside top-bar lock button. Under D18.4, expose the existing App lock action
inside this Sold Out dialog. It closes the operational view through the existing
session flow without clearing Sold Out or requesting another PIN. No new lock,
revocation or takeover policy is added; other dialogs are outside this correction.

Validate page offset, whole-page counts/pagination/unique IDs, canonical item/
actor/station identifiers and UTC timestamps. Copy/freeze only the supported
fields, including each row and the array. Extra private payload fields are not
retained. Null catalog name/station and valid beyond-end pages remain supported;
no stock amount or directory attribution is inferred. Validate again at the UI
boundary; malformed/unavailable data is distinct from confirmed zero.

New tests first reproduced seven failures, including read/adjust-owner reset,
mutable rows and malformed item/actor/station identity and UI observation. Nineteen
expanded regressions plus the original three tests cover detached snapshots,
invalid whole pages/offsets, missing catalog metadata, both ownership changes,
late reads/command outcomes, a fresh confirmation, same-owner manual retry and
locking through the existing App action from an open confirmation.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSoldOutIsolation.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSoldOutIsolation.ps1 `
  -ReportPath .handoff/<task>/sold-out-final.json
```

Fourteen native cases: Current, Set, Clear, Cancel, Conflict, UnknownRetry, Lock,
OtherEmployee, Search, Refresh, BranchRestart, Malformed, SourceFailure and LateRead.
Existing disposable real fixtures supply the catalog and accepted pending order.
Sold Out setup/commands go through the authenticated Branch API, never Node writes.
UnknownRetry commits a real first request, hides its reply with a transport503,
then manually replays the identical request and proves one audit row. Clear and
employee switch use real confirmation/session flow and verify the authenticated
audit actor. Malformed/failure/late cases perturb read responses only.

Assert the exact Sold Out audit delta, final override, request body without PIN
or caller identity, and permitted command count; keep all other business/receipt/
registry fingerprints unchanged. Explicit lock/switch permits one existing
session/end POST. No renderer, printer, drawer or Stock operation is contacted.
Native reports bind exact clean commit, canonical cases, completed phases,
positive assertions, observed Edge, invariants and HardwareFree. Existing current
operator and Home payment native suites cover integration. Full local verification
and remote CI/CodeQL remain separate evidence.

No production endpoint/wire/schema/migration, domain/permission/PIN, catalog/Stock,
financial, dependency or CI-budget change. Category filtering is a separate
existing requirement; this correction does not claim to complete all D18.5 work.
Tightening public Sold Out client-contract validation requires explicit D21.3
approval before Antigravity merges. Antigravity owns push/PR/check/approved merge.
