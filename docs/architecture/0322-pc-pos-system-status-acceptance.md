# One System status acceptance run and read-only report check

Current: manifest5 retains all106 manifest4 cases and appends ReportRecovery14,
requiring Full120 and its current-clean CheckReport before handoff. See
[report read recovery](0328-pc-pos-report-read-recovery.md). Counts and commands
below describe the historical manifests; their reports cannot replace Full120.

After PR539, combine four retained native families into SystemStatusAcceptance
manifest1: Freshness14, SystemPages18, HomeRefresh14 and PrintTarget14, total60.
After PR540, manifest2 retains all60 and appends PendingWork18, total78. See
[pending-work evidence](0323-pc-pos-pending-work-evidence.md) for the correction,
new coverage and explicit report-version transition.
After PR541, manifest3 retains all78 and appends ReadRecovery16, total94. See
[bounded read recovery](0324-pc-pos-system-read-recovery.md). Historical full60/78
reports cannot substitute for current full94.
The original families cover shared sync/sent observations, replay/printer pages, Home summary
refresh and navigation from Home to the original print target. Pin each original
runner/wrapper, result prefix, invariant and ordered case export. Reuse the
established native acceptance engine without changing any scenario/assertion,
fixture, protocol or production behavior. HomeOperationsAcceptance148 remains a
separate manifest; neither report can substitute for the other.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -ReportPath .handoff/system-status-final.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -CheckReport .handoff/system-status-final.json
```

Execution builds fixture/host once and serially runs every retained case on an
isolated disposable Branch/browser, checkpointing before/after cases. Preserve
the exact per-family completed/hardware-free/process evidence, same clean start/
end commit and first-failure remaining plan. Focused -Suites selections remain
Partial; a passing subset is not full System acceptance. To pass an array from
PowerShell, invoke the script directly, for example `& ./tests/Pos.PcPos.BrowserHost/Test-EdgeSystemStatusAcceptance.ps1 -Suites @('Freshness','SystemPages') -ListCases`.

CheckReport reads an existing canonical UTF8/LF JSON report under ignored
.handoff, validates it using this manifest and the actual current clean Git HEAD,
then prints a compact per-family pass/assertion summary. It does not build, run,
resume, merge, repair or rewrite reports, and does not contact GitHub or hardware.
Reject partial/running/failed/foreign/version-mismatched or contradictory evidence,
wrong/dirty/drifting repository provenance, malformed/duplicate-key/noncanonical
JSON, invalid paths, linked parents, non-files and reports over4MiB. Do not echo
raw malformed content. CheckReport cannot be mixed with execution/list options.

The helper's injected repository/provenance options exist for isolated unit tests;
the CLI exposes no provenance override, history bypass, skip or dirty allowance.
After switching to a squash-merged main, the old source report intentionally no
longer passes this current-HEAD check. Historical merge verification still uses
the existing handoff content-comparison protocol, not relabeling a source report.
The check validates internal evidence/provenance consistency; it is not a signed
attestation or proof against deliberate fabrication by a trusted local writer.

Mandatory Node tests cover original manifests, each protocol/subset/failure,
build/drift/foreign-report guards, both list CLIs and the read-only inspector's
success, provenance, canonical file and containment boundaries. Native60 is a
separate complete run on the exact clean final commit. Require its CheckReport
PASS and tools/verify.ps1 -Quiet PASS before one Antigravity handoff. For the
current manifest3, require all94 including PendingWork and ReadRecovery;
native60/78 remain historical manifest1/2 evidence, not a current full pass. Keep reports
ignored/local and separate from required remote CI/CodeQL.

This certifies these four software families, not all D18.10 health/backup/device
requirements. Preserve the original fixture-clock and transport-projection limits,
separate panel snapshots, unknown physical state and read-only SQLite evidence.
Existing fixture actions such as one inspection or explicit session end retain
their original bounded audit checks; no physical device is contacted. No new
business/requirements/API/schema, permission/PIN, production code, dependency,
worker, CI timeout or720s test-budget change. Antigravity owns push/PR/merge under
the existing approval rules.
