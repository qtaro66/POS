# Recover bounded System and Home read observations

Current acceptance is manifest5 Full120: the94 cases described here plus
DrawerRecovery12 and ReportRecovery14. See [report read recovery](0328-pc-pos-report-read-recovery.md).
Manifest3 Full94 remains historical evidence; use current Full120/CheckReport.

D18.10/D18.5 status panels must distinguish unreadable observations from recorded
empty data and actual network/device health. After PR541, Print Attention, Outbox,
Replay, Printer Inventory and Branch readiness could wait indefinitely when a
transport/custom port ignored abort or never completed. The first four also left
their refresh/next promises unresolved after navigation cancellation. Branch
readiness parsed a stale result before checking disposal. Eighteen regression
tests reproduced these gaps before implementation.

Apply a local10,000ms deadline to each of these five sources, matching the existing
freshness read deadline. This is an implementation wait bound, not a business
timeout, a global health threshold or a change to command delivery semantics.
The helper races the source with cancellation, aborts its signal on deadline,
settles callers even if the source ignores abort and removes the deadline/listener
on every outcome. Handle synchronous exceptions/abort, late rejection and already
cancelled entry without orphan rejections or invoking an already cancelled source.
A transport ignoring abort may remain internally pending; it cannot restore UI
evidence or keep the local read promise unresolved.

On timeout, publish existing unavailable/null evidence and let the operator
explicitly read again. No automatic retries, fallback values, network/device
verdict, zero counts or write action. A timed-out later page loses its rows/next
action; manual refresh starts page one. Print refresh also resets its cursor
history. Keep exact cursor strings, print observation precision and Outbox live
observations. Existing epoch guards prevent cancelled/superseded reads from
publishing. A deadline abort in the current epoch is unavailable; a navigation or
replacement cancellation in an obsolete epoch cannot publish failure over a new
owner. Branch readiness checks active/abort before touching stale result fields.

Home Print/Outbox reuse their controllers, and Branch readiness uses the same
helper in Home/System. Add an independent explicit Home Outbox read button,
disabled only while its read is loading. It rereads that source without refreshing
tables/other summaries or invoking employee-permission synchronization. Keep the
existing global summary refresh and labels intact.
Other readers, freshness polling/its existing deadline, command writes, action
mutexes, PIN/authorization, drawer/report queries and transport adapters are outside
this scope. Do not interpret the local deadline as permission to retry an uncertain
print/drawer/payment command or as proof that the Branch is offline.

Twenty-two new UI/controller/helper tests cover the10s boundary, no automatic
retry, explicit first-page recovery, timed-out pagination, uncooperative abort,
late replies/getters/rejections, disposal, successful timer cleanup, source
replacement and synchronous failure. Focused regression tests include retained
pending-work/page evidence and Home summary/readiness behavior. Fake clocks are
unit evidence only and do not alter production/native deadlines.

## Native recovery and current full acceptance

ReadRecovery16 exercises five source timeouts, four later-page timeouts, three
Home timeouts, Print/Outbox navigation cancellation, readiness lock and read-only
operation. Start with real authenticated no-store GETs on disposable fixture data.
Hold one client response until the real10s deadline, observe unavailable evidence
without a second request, release the old response and explicitly recover using a
new real GET. Check first-page recovery, old timestamp rejection, independent
observations, zero business/device commands and protected read-only SQLite
fingerprints. Lock alone may call the existing explicit session-end POST.

Synthetic first-page projections supply valid opaque/huge exact cursors for
later-page cases. Held client responses are controlled transport faults, not
actual backend outages or production multi-page queue certification. The browser
may discard an aborted held response; unit ports separately prove behavior when
abort is ignored and late getters/rejections still arrive. Native runs use the
unchanged10s default without fake timers or a runtime override. No physical device
or external network is contacted.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemReadRecovery.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -ReportPath .handoff/system-status-v3-final.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -CheckReport .handoff/system-status-v3-final.json
```

SystemStatusAcceptance manifest3 preserves all78 previous qualified IDs in order
and appends ReadRecovery16 for full94. Report SchemaVersion stays1; manifest3 is
a local test version, not a production contract/schema change. Full manifest1/60
and manifest2/78 are historical evidence only. Under manifest3, the original four
families60 or retained five78 are Partial; no combining/relabeling/resuming old
reports as a current full pass. Four new mandatory Node cases cover the new
family's exact proof, focused/failure accounting and legacy78 transition. Retain
the existing legacy60/foreign-report/source guards and read-only inspector.

Require native Full/Completed94, actual current-clean CheckReport and complete
tools/verify.ps1 -Quiet PASS on the same clean final commit before one handoff.
Keep atomic per-case checkpoints/first-failure stop and ignored local reports.
Native suites share a loopback port and run serially. Remote CI/CodeQL are separate.
This is not full D18.10 health/backup/device completion or physical certification.
No requirement/business rule, API/schema/migration, backend/worker, dependency,
hardware, CI or720s test-budget change. Antigravity owns push/PR/checks/merge;
D21.3 explicit approval is required before merge of this printing/security-sensitive
read lifecycle correction.
