# Home cancellation queue ownership and lockable rejection

D18.4 keeps manual lock available; D18.5 exposes cancellation work on Home.
Confirmed D06 requires complete production counts before the cashier decision,
with separate inspection, recording, confirmation and rejection transitions.
Home previously retained old rows/forms when a reader or command port changed,
allowed form commands alongside another queue action, and used blocking
window.confirm for rejection, preventing application lock while it was open.

Own the complete queue view by its reader and four command ports. A change to
any port replaces the owned component, disposing old rows, uncontrolled form
quantities, messages and rejection selection. Cleanup aborts old reads and marks
old callbacks dead. A late old action cannot reload a replacement view, restore
its message or run against a new port. The onLock callback is presentation only,
so changing it does not itself reset a valid queue owner.

The client and UI boundary share a detached frozen queue projection. Validate
canonical request/session/line IDs, unique requests and line IDs within each
request, known statuses, optional reason/confirmation capability and positive
safe requested quantities. Validate checked IDs, nonnegative integer counts and
the already confirmed D06 equality with requested quantity. StatusRecorded must
have checked evidence for every line. Copy only supported fields and freeze all
levels, omitting private payload extras. Multiple requests for the same session
or line remain permitted; no global duplicate rule is invented. The server's
global canConfirm controls the client flag and cannot be overridden by a row.
Legacy absent global flag remains false. Malformed evidence makes the whole
queue unavailable, distinct from confirmed empty, never a partial action list.

A synchronous in-flight guard serializes all four actions per view. Production
forms and other queue actions/refresh are disabled while one request is pending;
lock stays available. Each callback must still reference the exact current
frozen entry. Reload immediately invalidates old targets and unmounts old forms
before reading the next snapshot. The existing field/quantity/status/permission
rules remain authoritative at Branch. No automatic retry is added; uncertain
delivery causes an explicit unknown message and a read-only queue refresh.

Replace the browser confirmation with a native rejection dialog showing the
original request/session. Cancel/Escape writes nothing; Confirm sends the same
existing rejection endpoint with no body/PIN/caller identity. The dialog exposes
the existing App lock action even during a pending rejection. Lock unmounts the
operational view and uses existing session revocation; relogin never reuses the
old confirmation or production draft. Parent-owned action results handle queue
refresh; an unmounted child form cannot revive a replacement view.

Twenty-nine new expanded tests plus the existing queue test cover immutable and
malformed proof, server capability, all five owner ports, fresh confirmation,
Cancel, global command serialization, quantity reset, failed/late reads, late
actions and locking during rejection through App. Existing standalone production
form validation and backend D06 tests remain in the full verification gate.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeCancellationIsolation.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeCancellationIsolation.ps1 `
  -ReportPath .handoff/<task>/home-cancellation-final.json
```

Fourteen native cases: Requested, Inspection, Record, Confirm, Reject, Cancel,
Lock, BusyReject, OwnerSwitch, LateRead, Malformed, SourceFailure, Refresh, Empty.
A disposable BrowserTest helper creates one original order/reservation using
Branch domain commands before accepting requests. Case-specific setup uses
existing inspection/recording commands. Only this explicit test mode enables
the existing confirmation opt-in and whitelists synthetic ITEM-1 as untracked;
production configuration and Stock policy do not change.

Native actions use real authenticated HTTP endpoints. Inspection queues exactly
one job; production records the original counts/actor; confirmation creates one
immutable event and cancels the requested original quantity; rejection preserves
the active line. BusyReject commits a real rejection, holds its reply through
lock, then proves no replay under the new employee. Other cases prove Cancel,
lock/draft isolation and whole-read failure behavior. The exact permitted writes
are one explicit action plus existing session/end where applicable. Read-only
cases preserve complete business/cancellation fingerprints. Every case preserves
paid cash/receipts, store lifecycle and registry evidence, with no additional
print attempts or device dispatch. Node SQLite access is read-only.

Reports bind clean commit, canonical cases, completed phases, positive assertions,
observed Edge, invariants and HardwareFree. Existing store-dialog/Sold Out native
suites cover integration. Mandatory full local verification is separate from
remote CI/CodeQL. The existing query limit100 and snapshot/manual-refresh model
remain unchanged; this is not a daily cancellation summary or durable command
recovery. No rejection actor audit field is invented where the current backend
does not expose one. D21.3 approval is required before Antigravity merges client
contract/security/printing UI integration. No production API/wire/schema/migration,
financial/count/permission/PIN, dependency or CI-budget policy changes. Back Office,
Stock and hardware acceptance remain separate.
