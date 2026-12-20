# Home observed store/shift overview

D18.5 requires store/shift status on Home. D18.9 defines original opening attribution,
Branch business date and observed shift duration; D04.11.5 keeps lifecycle commands
behind their existing PIN rules. Home previously offered table/cash summaries and
queues but required navigation to inspect the store/shift. Add a read-only overview
and explicit navigation to the existing Store/Shift page.

The feature consumes the existing authenticated same-Branch PcPos workspace GET.
No server route, wire shape, permission, PIN, command, cash or persistence contract
is changed. The workspace already reads current lifecycle and today's timeline in
one Branch transaction. A detached Home projection reuses its parser, then binds
canonical Branch/date/UTC scope, current store/active shift and timeline facts.
The current-day store must agree with the current state; its unique active shift
must exist and be unclosed. A closed/no-active state cannot have an open current
shift. Opening context matches the first shift's OpenStore context. Current closing
proof must refer to a recorded closed shift, with the same store-close meaning.
Malformed/incomplete/contradictory source becomes unavailable, never inferred closed.

Home distinguishes NotOpened, Closed, OpenWithoutShift and ShiftOpen. NotOpened
requires a confirmed null current state and empty timeline. Count includes all
recorded shifts in the workspace's Branch day, across stores, without deriving
openers from the logged-in viewer. Original IDs, opening employee/time, Branch date
and observation are shown. UTC timestamps render in Asia/Bangkok. Duration uses
only the observed Branch asOf and recorded shift opening; no browser clock/timer.
If observation precedes opening, duration remains unknown while authoritative
status remains intact. No clock-drift threshold or time-based lifecycle ordering
is invented; Branch sequence/state remain authoritative.

The latest current state may belong to another day while today's timeline lacks
that store. Retain its known status/IDs and original store day, explicitly display
the day difference, and mark missing opening attribution/duration unknown. Do not
turn an earlier active shift into no shift or borrow today's/last closing actor.
An original prior-day closed store remains Closed, distinct from never opened.

Only required scalar/attribution fields are copied/frozen. Opening cash, expected/
actual/difference, device identifiers and private extra payload fields are not
projected into this operational card. Existing wire data/Store page remain unchanged;
this is presentation scope, not a new authorization or Blind Count policy.
Reader, Branch, active-table observation and manual refresh generations bind reads,
hide old data immediately, abort old requests and discard late results. Source
failure is distinct from confirmed empty state. Refresh reads only the workspace.

The Home card exposes Refresh and Open Store/Shift Page, without command forms or
PIN. Navigation follows the existing shell focus path and existing protected page;
it does not synthesize a lifecycle command or alter pending-command recovery.
Other callbacks and capability-absent preview clients remain compatible.

Tests cover four legitimate states, old-day observations, original frozen
attribution, context/current/timeline contradictions, exact Branch/day/UTC proof,
no monetary/private projection, clock reversal, failed refresh, ownership races
and Home-to-Store focus without a command. Existing shell/timeline/command/PIN
regressions remain in the full POS suite.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeStoreOverview.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeStoreOverview.ps1 `
  -ReportPath .handoff/<task>/home-store-final.json
```

Fourteen native cases: Active, NoShift, Closed, NotOpened, Refresh, Navigation,
BranchRestart, StaffIsolation, Malformed, SourceFailure, LateRead, PreviousDay,
Duration and Privacy. Existing real history fixtures seed stores/shifts; a narrow
BrowserTest helper closes the current shift/store through existing Branch domain
commands before read-only checks. NotOpened uses an unseeded lifecycle. Transport
perturbations independently exercise old-day/missing attribution, asOf-before-open,
private extra fields and stale/malformed responses; they do not claim a Branch
business-day change or a new clock policy. Complete business/registry fingerprints
remain unchanged after setup, and all subsequent ordering requests are GET. Node
SQLite access is read-only; no renderer/adapter/physical device is contacted.

Final native reports bind exact clean commit/canonical cases/completed/Edge/positive
assertions/invariants/hardware-free facts. They complement mandatory clean-final
`pwsh tools/verify.ps1 -Quiet` and are separate from remote CI. Home cash/floor native
regressions cover integration of the three Home widgets. No production backend,
wire API/schema/migration/dependency/financial or permission rule/CI budget change.
Back Office/Stock and hardware acceptance remain separate. Antigravity owns the
push/PR/check/merge workflow under existing repository policy.
