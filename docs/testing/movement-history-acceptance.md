# Movement history acceptance

D01.4/D18.8 read-only captured history and D03/D20 immutable notices span
ChangeTable and TransferItems, original jobs, copy audits and independent attempts.
This suite runs the six existing real Edge sources sequentially, preserving every
source's own synthetic fixture and assertions. It builds POS fixture/Branch host
once, qualifies colliding case names, and emits one provenance-bound checkpointed
report. No continuous multi-source transaction or production device is simulated.

Run from the repository root in a clean committed checkout on Windows, with the
repository SDK, PowerShell7, Node24+, restored packages and installed Edge. Do not
run native suites concurrently: fixture hosts share a fixed port. No printer or
drawer hardware is contacted.

~~~powershell
# Discovery only; no build, host, browser or report mutation.
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeMovementHistoryAcceptance.ps1 -ListCases

# A NEW report filename under this checkout's ignored .handoff directory.
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeMovementHistoryAcceptance.ps1 -ReportPath .handoff/<task>/movement-final.json

# Focused selection, always Partial; invoke inside PowerShell for array arguments.
& tests/Pos.PcPos.BrowserHost/Test-EdgeMovementHistoryAcceptance.ps1 -Suites TableChangePrint,TableChangeCopies -ReportPath .handoff/<task>/movement-focused.json
~~~

| Suite | Cases | Existing fixture coverage |
| --- | ---: | --- |
| TableChanges |18| Both genuine roots, recorded lines/options/notification selections, paging, empty move snapshots vs empty history, restart, staff, reuse, malformed/unavailable and late reads |
| TableChangePrint |18| Both roots, original cashier/station jobs, queued/Unknown,21-attempt pages, empty snapshots, restart/staff/reuse, failed/late original and continuation reads |
| TableChangeCopies |21| Both roots, recorded copy audit/risk facts, queued/Unknown,21-copy/21-attempt pages, empty copies, restart/staff/reuse, malformed/failed and late parent/copy/attempt reads |
| CashTransferPrint |11| Incoming/outgoing original source identity, jobs/attempts, paging/empty, restart/staff, source failure and late reads, cancelled target |
| CashTransferCopies |13| Original/copy distinction, audit and attempt facts, copy/attempt pages, empty copies, restart/staff, malformed/failed/late reads and cancelled target |
| CancelledTransferInvestigation |16| Original/copy/attempt evidence for genuine cancelled roots, incoming/outgoing, both pagination sources, empty/restart/staff/reuse and failed/late reads |

The full v1 manifest has97 cases. Selection names are case-sensitive, unique and
normalized to manifest order. Qualified IDs separate equal case names across
sources. Unit tests reconcile every manifest list/prefix/invariant with the
existing PowerShell wrapper and exported native case list. Invalid or duplicate
selection fails before build; there is no retry/skip/continue-on-failure option.

The common acceptance engine is shared with the unchanged71-case cancelled-bill
suite (ManifestVersion2). MovementHistoryAcceptance/ManifestVersion1 and that
suite's distinct identity are not interchangeable. Exact source-specific JSON
prefix, invariant flag, completed state, native Edge version, positive assertion
count and zero process exit/signal/timeout are required. Duplicate native records,
including another family, invalidate evidence. Raw stdout/PINs/requests/databases
are not copied into reports; only sanitized case facts are recorded.

HEAD and tracked/untracked cleanliness are checked before/after build and each
case. Any drift stops with ProvenanceChanged. Failures stop remaining cases and
record Unattempted; they cannot become success from earlier passes. Files are
UTF-8/no BOM/LF, initially published to a fresh path and atomically replaced after
each phase/case with flush/close. Paths outside .handoff, traversal, links/files,
reserved filenames, existing reports and external replacement fail closed.
Running checkpoints after interruption are not acceptance and cannot resume across
runs or commits: use a new filename for a complete rerun.

Completed means the selected plan passed. Only the full ordered97-case manifest,
all cases passed, stable clean provenance and FullAcceptancePassed=true constitute
full movement acceptance. A successful focused run exits0 but remains Partial/
FullAcceptancePassed=false. Consumers must call assertReport with the current
commit and clean state and require that flag; old/forged/partial reports are invalid.

~~~powershell
node -e 'const fs=require("node:fs"),cp=require("node:child_process"),a=require("./tests/Pos.PcPos.BrowserHost/movement-history-acceptance.cjs");const git=(...x)=>cp.execFileSync("git",x,{encoding:"utf8"}).trim();const r=a.assertReport(JSON.parse(fs.readFileSync(process.argv[1],"utf8")),{commit:git("rev-parse","HEAD"),clean:git("status","--porcelain","--untracked-files=all")===""});if(!r.FullAcceptancePassed)process.exit(1)' .handoff/<task>/movement-final.json
~~~

Safe protocol tests are included in the existing POS Node test command; no native
browser or hardware starts during unit/CI tests. Full native acceptance is separate
from the mandatory clean final tools/verify.ps1 -Quiet gate. This suite certifies
its fixture cases, not the entire POS, physical paper output or production data.
Antigravity owns push, remote CI and D21.3-approved merge.
