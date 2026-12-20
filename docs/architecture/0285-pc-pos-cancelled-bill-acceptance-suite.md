# PC POS cancelled-bill history acceptance suite

The read-only cancelled-bill history implemented through architecture 0286 can now
be checked in one hardware-free acceptance run. The runner builds the POS fixture
and Branch browser host once, then sequentially runs the existing real Edge cases.
It preserves each source's own synthetic fixture and assertions; it does not turn
the separate histories into a combined chronology or introduce production behavior.

## Coverage and use

Run from the repository root on Windows with Node 24+, PowerShell 7, the repository's
.NET SDK, restored dependencies and installed Microsoft Edge. Use the same isolated
checkout as the handoff. Do not run browser suites concurrently: existing fixture
hosts share a fixed test port. No physical printer or drawer is involved.

```powershell
# Discovery has no build, report, browser or host side effects.
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledBillAcceptance.ps1 -ListCases

# Full run: choose a NEW filename inside this checkout's ignored .handoff directory.
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledBillAcceptance.ps1 `
  -ReportPath .handoff/<handoff-directory>/cancelled-acceptance-final.json

# Focused run in an existing PowerShell session; always labeled Partial.
& tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledBillAcceptance.ps1 `
  -Suites Orders,Adjustments -ReportPath .handoff/<handoff-directory>/focused.json
```

Canonical suite names are case-sensitive, unique and normalized to manifest order.
Qualified case IDs prevent collisions such as History.Paging and Orders.Paging.
Unknown, duplicate or empty suite selections fail before building. The full plan
contains all 71 cases; protocol tests compare its cases to every existing wrapper,
so a source addition cannot silently disappear from the aggregate run.

| Suite | Cases | Coverage carried by the existing fixture |
| --- | ---: | --- |
| History | 9 | Filters, bounded paging, empty history, restart, another employee, malformed list/detail and transport failure |
| Events | 8 | Cancellation/D06 facts, paging, restart, staff isolation, malformed/unavailable and late evidence |
| Orders | 11 | Original order list/detail, paging/empty, restart, staff isolation, source/detail failure and late reads |
| Print | 12 | Queued/Unknown original job evidence, bounded attempts, missing jobs, restart, staff isolation, malformed/failed/late job and attempt reads |
| Transfers | 9 | Incoming/outgoing captured facts, paging/empty, restart, staff isolation, malformed/unavailable and late reads |
| Adjustments | 11 | Discount/committed post-submit price, both paging sources, removal/empty, restart, staff isolation, malformed/unavailable and late source switching |
| DraftPrices | 11 | Recorded pre-submit approvals, replacement/paging/empty, unsubmitted/later price, restart/staff isolation, malformed/unavailable and late refresh |

These are fixture acceptance cases for D01.4/D18.8, with provenance and no-write/
no-dispatch assertions in the existing source runners. They do not certify physical
hardware, production databases, all POS features, current financial reconstruction,
draft-price consumption/eligibility history or a continuous all-source transaction scenario.
No financial, permission, schema, API or confirmed business rule changes here.

## Evidence and recovery

Only a clean committed checkout can execute the suite. Before and after each case,
the runner checks HEAD and tracked/untracked worktree state. A changed commit or
dirty worktree stops with ProvenanceChanged; already passed cases do not turn that
report into acceptance. Ignore-only build and report artifacts do not dirty Git.

Each native result must have exactly one source-specific JSON record, exact fields,
canonical JSON without duplicate keys, matching case, Passed/completed state, positive
integer assertion count, native Edge version, true source invariants/HardwareFree,
and successful process exit without signal/timeout. A claimed pass with a failed
process, missing evidence, wrong source or unsafe flags becomes a failed case.
No native stdout, request bodies, PINs or raw database evidence are copied into the
aggregate report. Build failures identify PosFixture or BrowserHost; reproduce the
same build command for detailed diagnostics. Case duration is informational.

The JSON report is UTF-8 without BOM and uses LF. It is initially published without
overwriting an existing filename, then atomically replaced after each phase/case.
Writes flush and close a temporary file in the same directory. Ancestor links/files,
path traversal, reserved filenames, paths outside .handoff and external replacement
of this run's report are rejected. Reports remain ignored and are not Git artifacts.

The report records manifest/version, ordered plan, start/end commit and clean state,
UTC timestamps, exact attempted/passed/failed/unattempted totals, passing assertion
sum and sanitized case evidence. A build failure has zero attempted cases. A case
failure stops further cases and records the remainder as Unattempted. A terminated
run may leave a Running checkpoint: it is not acceptance and must be rerun to a new
filename. The runner does not infer completion from old reports or resume partial
evidence across commits/runs. No automatic retry or hardware dispatch is introduced.

Completed means the selected plan passed. A successful filtered run exits 0 but has
Selection=Partial and FullAcceptancePassed=false. FullAcceptancePassed=true requires
the exact full 71-case manifest, Completed, every case passed, stable commit and clean
provenance. Consumers must validate using assertReport with the current commit/clean
state and require that flag; exit 0 alone cannot certify the full suite. An older
report cannot certify a different commit. Build/case/provenance failures exit 1.
There is no ContinueOnFailure or Skip mode.

```powershell
node -e 'const fs=require("node:fs"),cp=require("node:child_process"),a=require("./tests/Pos.PcPos.BrowserHost/cancelled-bill-acceptance.cjs");const git=(...args)=>cp.execFileSync("git",args,{encoding:"utf8"}).trim();const r=a.assertReport(JSON.parse(fs.readFileSync(process.argv[1],"utf8")),{commit:git("rev-parse","HEAD"),clean:git("status","--porcelain","--untracked-files=all")===""});if(!r.FullAcceptancePassed)process.exit(1)' .handoff/<handoff-directory>/cancelled-acceptance-final.json
```

Protocol tests execute under the normal POS Node test command and therefore the full
repository verification gate, without launching Edge or hardware. They cover source
manifest parity, canonical selection, all source result protocols, forged/duplicate/
missing evidence, process failures, partial/incomplete reports, fail-stop behavior,
commit/worktree drift, totals, timestamps, atomic checkpoints, overwrite protection
and path/link isolation. Fake native output in those tests is protocol evidence only;
real Edge acceptance remains a separate opt-in command and report.

READY still requires tools/verify.ps1 -Quiet on the final clean commit and a fresh full
Edge report for that same commit. This suite does not replace verification, CI checks,
Antigravity's GitHub responsibilities or any approval required by D21.3.

Architecture0286 extends the original six-source manifest1 (60 cases) with DraftPrices.
Current manifest2 has seven sources and71 cases; an older report does not certify it.

The protocol/provenance/atomic-report engine is now shared through
`native-history-acceptance.cjs` with the movement-history suite (architecture0296).
This suite keeps its71-case manifest, CancelledBillAcceptance identity, version2,
CLI and evidence meanings. Source-specific prefixes remain mandatory; any second
native result record, including another family, invalidates that case.

## Complete search coverage

The original 71-case identity remains unchanged. For one certificate including
business-date, captured audit and original-order search, use the independent
[112-case complete cancelled-history suite](0303-pc-pos-cancelled-history-unified-acceptance.md).
A successful old71 or focused run is not full112 acceptance.
