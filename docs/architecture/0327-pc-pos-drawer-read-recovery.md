# Bounded read recovery for drawer observations

Current acceptance is manifest5 Full120: all106 cases described here plus
ReportRecovery14. See [report read recovery](0328-pc-pos-report-read-recovery.md).
Manifest4 Full106 is historical; use current Full120/current-clean CheckReport.

After PR542, four drawer GET readers could remain loading indefinitely if a
transport ignored abort: configuration readiness, operator/terminal history,
operator audit-delivery summary and request-specific audit-delivery detail.
History pagination also kept its busy latch until the transport completed.
Three readers parsed cancelled results before checking their owner generation.
Thirteen failing regression cases reproduced these gaps before implementation.

Under D18.10 and D04.8, apply the existing systemRead10,000ms local wait bound to
these four observations. This is an implementation deadline, not an equipment,
network or command-delivery timeout. Preserve the shared helper and its existing
five consumers. On timeout publish the existing unavailable evidence and release
the history busy latch. No automatic read retry, zero counts or inferred physical
state. Manual refresh starts history at page one with the same selected filters.
A later-page timeout discards the accumulated rows and next cursor. Preserve
opaque cursors and existing duplicate-page checks.

Unmount, port/owner replacement, receipt change, filter change and a superseding
manual refresh cancel the old read. Check active/history epoch before parsing its
result. A cancelled result cannot invoke stale getters or restore another owner's
evidence. Successful, timed-out and cancelled reads remove their timers. An
uncooperative transport may remain pending internally; the local UI read settles.
No change to PIN/permission checks, disabled drawer commands, Unknown handling,
hardware retry, workers, backend contracts, databases, dependencies or CI.

## Verification

DrawerReadRecovery unit tests cover all four sources with fake-clock boundary
checks, successful timer cleanup, ignored abort, late getters/rejections, owner
replacement/unmount and explicit recovery. Additional cases cover receipt identity,
refresh replacement, exact pagination and retained status/publication filters.
Fake clocks are unit evidence only; native deadlines stay10s.

DrawerRecovery12 uses the existing disposable BrowserTest publication fixture,
whose46 synthetic requests have durable Unknown/audit transitions but no physical
device I/O. Use real authenticated no-store GET responses; hold one response at
the client, wait for the real10s unavailable transition, release it and perform
one explicit new GET. Exercise four initial timeouts, later-page timeout, filter
replacement, readiness/summary refresh, history/detail navigation, lock and
read-only rendering. Pagination uses the fixture's real cursor and rows. Protected
business, drawer, print, publication and audit ledgers stay unchanged. Only an
explicit screen lock may end the employee session. A held response is a transport
fault injection, not proof of a real backend outage; unit tests cover transports
that ignore abort even after cancellation.

SystemStatusAcceptance manifest4 preserves the original94 qualified IDs in order
and appends DrawerRecovery12 for Full106. SchemaVersion remains1; this is a local
test manifest, not a production API/schema. Historical Full60/78/94 reports cannot
replace a current Full106. Keep focused selections Partial, per-case checkpoints,
first-failure stop, source/protocol/clean-provenance checks and read-only report
inspection. No relabeling, merging or resuming old reports as current evidence.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerReadRecovery.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -ReportPath .handoff/system-status-v4-final.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -CheckReport .handoff/system-status-v4-final.json
```

Require current-clean native Full106, actual current-clean CheckReport and
tools/verify.ps1 -Quiet PASS on the same final commit before one handoff. Serialize
native suites on their shared loopback port. Keep reports local/ignored; remote
CI and CodeQL are separate. This does not complete every health/backup/device
requirement or certify hardware. No production data, external service, printer,
drawer pulse or automatic command is involved. Antigravity owns push/PR/checks;
D21.3 explicit printing/security approval is required before merge.
