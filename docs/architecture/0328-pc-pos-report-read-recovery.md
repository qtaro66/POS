# Bounded report and shift observation recovery

After PR543, six report/shift GET readers could remain pending indefinitely when a
transport ignored abort: closing queue, sender configuration, closing report list,
immutable report detail, store/shift timeline and recorded shift closing. Report
continuation could also leave its loading button latched. Fourteen baseline UI
regressions failed before implementation; six cancellation tests already passed.

Apply the existing System10,000ms local read bound under D18.10/D04.11.7. Keep
the helper and earlier consumers unchanged. Separate active effect/continuation
identity from the abort signal: deadline abort must publish unavailable evidence,
whereas disposal/replacement must publish nothing. Check identity before touching
result fields. Successful/cancelled/timed-out reads remove timers. A transport
ignoring abort can remain internally pending without keeping the UI read pending.
Handle synchronous throws/rejections through the same unavailable state.

Retain exact filters, opaque cursors, branch checks, duplicate checks and first-page
observation. A continuation timeout keeps the already labelled first-page evidence,
shows the existing later-page error and releases its busy action. Explicit next
page retry uses the exact same read-only cursor; full manual refresh starts page
one with the current filters. This preserves existing continuation failure behavior
and is not permission to retry commands. Old continuation completions cannot alter
a replacement query/reader or its busy/error state.

Add explicit GET refresh buttons for sender configuration, saved report detail and
recorded shift closing, allowing recovery without leaving the view. Keep existing
list/queue/timeline refresh controls. Refresh hides previous observation/detail
while loading. Truthful aria-busy/loading feedback distinguishes pending from
unavailable configuration evidence. Preserve immutable report/closing amounts,
NotReconciled/null/NotFound distinctions, list/detail selection, document preview,
PIN/permissions, opening/closing/payment/printing commands and sender behavior.

## Evidence boundaries

Twenty new UI tests exercise all six reads: the9999/10000ms boundary, no automatic
retry, manual recovery, late getters/rejections, reader replacement/unmount,
successful timer cleanup and refresh failure. Additional tests cover exact cursor
continuation retry and filter replacement/recovery. Related report/navigation/
lifecycle/queue/timeline tests retain their assertions. Fake clocks are unit
evidence only; native runs use the unchanged real10s bound.

ReportRecovery14 covers the four sources exposed by the current native client:
list, detail, timeline and recorded closing. The legacy queue/configuration
panels are capability-gated behind the modern deliveryOverview client; their
timeout/owner/recovery evidence is unit coverage, not claimed native coverage.
Do not add a production capability override or runtime deadline switch to test them.

A dedicated disposable BrowserTest fixture opens a synthetic GUID-identified
store, closes23 shifts through the existing Branch store commands, and leaves a
new shift open. This produces real immutable report/closing snapshots,20+3 native
pages and existing nullable reconciliation evidence before accepting requests.
Reject a nonempty Branch, history/alternate fixture or non-disposable invocation.
The fixture constructs no sender/device transport, and excludes the BrowserHost's
default synthetic table-event delivery worker. It changes only test-host setup,
not production initialization, database schemas, durability or workers.

Native tests hold one real authenticated no-store GET response, wait for the real
deadline, release it and issue one explicit recovery GET. Cover initial reads,
continuation/filter replacement, refresh, navigation, closing-dialog lock and
read-only rendering. Continuation uses the real cursor. Fingerprints protect
business, immutable report, lifecycle, print, outbox, drawer/audit/publication and
operational override ledgers. Only explicit lock may end an employee session after
login. A held response is client fault injection, not proof of a production outage;
unit ports separately prove behavior when abort is ignored and getters still arrive.

SystemStatusAcceptance manifest5 retains all106 prior qualified IDs in order and
appends ReportRecovery14 for Full120. SchemaVersion stays1 (local test manifest,
not a production schema/API). Historical Full60/78/94/106 cannot replace current
Full120. Preserve focused Partial selections, first-failure/per-case checkpoints,
exact protocol/hardware-free/source/clean provenance and read-only report checks.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeReportReadRecovery.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -ReportPath .handoff/system-status-v5-final.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -CheckReport .handoff/system-status-v5-final.json
```

Require exact-clean native Full120/current-clean CheckReport and full
tools/verify.ps1 -Quiet PASS on the same final commit before one handoff. Serialize
native suites/builds on the shared loopback port. Retain ignored iteration/checkpoint
reports without relabeling old or dirty evidence as current final proof. Keep all
existing checks and720s .NET budget unchanged. No business/requirements/production
backend/API/schema/migration/dependency/CI change or hardware contact. This does
not complete all D18.10 health/backup or device certification. Antigravity owns
push/PR/required CI/approved merge; D21.3 explicit payment/security approval is
required before merging these financial-observation lifecycle changes.

The [store and shift workspace](0334-pc-pos-store-shift-read-recovery.md)
also bounds current state and pending request reads independently of this
report and timeline evidence.
