# Hardware-free Edge transfer notice copy acceptance

The copy queue/recovery and paged-history slices now have a real-browser
acceptance runner in addition to API/component tests. Run from the shared POS
checkout:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeNoticeCopy.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeNoticeCopy.ps1 -ReportPath .handoff/<exact-task-directory>/edge-notice-copy.json
```

Requirements: Windows, installed Microsoft Edge, .NET10, Node24+, existing local
Playwright package and restored repository packages. The runner builds POS in
browser-fixture mode and the disposable BrowserHost. It launches headless Edge
with a fresh context, blocks service workers and off-origin requests, and uses
loopback HTTPS with a temporary certificate and synthetic paired devices/PINs.
No Playwright dependency is added to production packages and no browser task is
added to CI or the normal verification gate.

The full plan runs the eight cases below and ten shared
[command recovery cases](0336-pc-pos-transfer-command-recovery.md).
A full report covers all 18 cases in order.

| Case | Evidence |
| --- | --- |
| Flow | Pair/login, submit an order, move A01 to A02, inspect Unknown, require reason and both acknowledgements, queue without a fresh PIN, inspect the copy and empty attempt history. |
| LostResponse | Branch accepts the copy and the browser loses the response; reload/login restores pending intent and manual GET recovers it without another POST. |
| UnsentReplay | Initial POST never reaches Branch; reload/manual GET returns404 without clearing intent, then explicit replay uses the exact saved UUID/body once. |
| BranchRestart | Accepted/lost response survives a real Branch host process stop/start and browser reload; original owner recovers by GET. |
| EmployeeIsolation | Another active employee cannot see the original user's notice reference or command outcome; returning owner recovers the durable pending command. |
| TwoTerminalReplay | Parallel exact replays on the first device deduplicate; a separately paired device/employee receives409 on foreign replay and404 on owner-only status, while Branch operational history is readable. |
| HistoryPaging | Twenty-two explicitly created synthetic copies produce bounded20+2 pages; individual copy inspection and attempt reads never queue or send another copy. |
| ReadFailure | A503 history response shows unavailable state; explicit retry reads the same page successfully without another copy POST. |

The test-only `POS_BROWSER_NOTICE_COPY_FIXTURE=1` flag is confined to BrowserHost.
It rejects historical/alternate-Branch fixture combinations. A successful move
is followed by one simulated original Unknown journal, using public source,
lease, saved payload, first-byte and terminal-attempt APIs. Synthetic inert bytes
are bound to the source document ID. No transport adapter, socket, probe,
dispatcher or real rendering is constructed. The ledger declaration does not
prove an actual first byte or physical inspection; it exists to drive browser
recovery behavior safely. Copies remain queued with no attempts. Polling and
Central delivery are not enabled for this fixture, preventing background ledger
changes from contaminating read-only assertions. Other fixture modes are unchanged.

Each case fingerprints financial/table/order/original print/lifecycle/outbox
state after the move, then verifies that copy operations preserve it. Original
notice/event/attempt records remain byte-for-byte unchanged, no manual drawer
event is created and no notice lease survives. Copy inspection suppresses both
copy-of-copy and recursive-history controls. The runner checks page errors and
off-origin requests and validates its temporary-directory identity before cleanup.
Synthetic credentials remain in memory and are never emitted in evidence.

The wrapper rejects duplicate/noncanonical case selections before builds,
accepts exactly one strictly shaped result per case, validates types/browser
version/exit code/terminal phase and stops on first failure. Reports bind the
exact commit and clean/dirty state, selected cases, assertion counts and per-case
results. JSON reports are written atomically without overwriting an existing
file, only under ignored `.handoff` paths checked against links. Iteration reports
from dirty trees are diagnostic evidence, never final handoff proof. Run the
complete suite on the final clean commit and run `tools/verify.ps1 -Quiet` before
READY. Both reports must refer to that exact commit.

Limits: the browser uses the real POS UI, real HTTP/authentication, IndexedDB and
SQLite, but a simulated print ledger. This does not validate printer firmware,
paper output, actual dispatch/automatic retry, fonts/cutter/drawer or store Wi-Fi.
No production behavior, requirement, schema or hardware activation changes.
