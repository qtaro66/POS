# Home acceptance manifest2 includes Sold Out

Current Home acceptance uses [manifest 3 with 168 cases](0329-pc-pos-home-read-recovery.md).
The manifest 2 counts below describe the historical 148-case suite.

PR536 closes primary Home refresh for Sold Out while preserving active/uncertain
adjustments. Certify that integration alongside the original nine Home families
in one run: append the original Sold Out runner's22 canonical cases to the exact
ordered126-case prefix, giving148 qualified IDs across ten families. Pin its
wrapper, runner, invariant and result prefix just like every other family.
Existing scenarios, assertions, fixtures, standalone wrappers and the shared
acceptance engine are unchanged.

Increment ManifestVersion to2 while keeping SchemaVersion1 and suite identity.
SchemaVersion describes report structure; ManifestVersion describes required
coverage. Existing manifest1 full126 evidence remains valid historical evidence
for its own scope/commit but is rejected by manifest2 validation. Re-labeling only
the version does not supply missing SoldOut cases. Running the original nine
families now completes a Partial selection, never full148 acceptance. A focused
SoldOut22 pass is also Partial. Do not change an old report, merge separate
reports, infer skipped cases from totals or import another commit's evidence.

Use the same existing entry point:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeOperationsAcceptance.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeOperationsAcceptance.ps1 -Suites SoldOut -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeOperationsAcceptance.ps1 -ReportPath .handoff/home-with-sold-out-final.json
```

A full run builds fixture/host once, serially executes all148 original cases and
atomically checkpoints exact ordered progress on one clean commit. A first
failure stops immediately with unattempted work visible. Require each family's
own exact completed record, positive assertions, observed Edge, invariant,
HardwareFree and successful process result. Same case names such as Current do
not let Cash evidence stand in for SoldOut. No worker/hardware operation.

Extend mandatory Node orchestration tests to every SoldOut protocol/subset/failure
boundary and the22-case PowerShell discovery. Guard version rejection, omitted
family evidence, preservation of the original ordered126 prefix and a full old
nine-family selection remaining Partial. Existing provenance, per-case checkpoint,
foreign/duplicate record, build failure, path safety and report-isolation tests
remain mandatory; focused counts derive from each pinned family's actual size.
Native148 must pass on the exact clean final commit, separately from mock tests
and the full `tools/verify.ps1 -Quiet` gate. Antigravity owns remote CI/CodeQL and
GitHub workflow; reports remain ignored and local.

This is versioned local test coverage, not a production API/schema change or full
D18.5 completion. Preserve panel-level observation/partial-payment limitations,
fixture-clock and transport-fault qualifications. Category filtering, Notify
decisions, other independent workflows and physical device acceptance remain
outside scope. No production behavior, business definition, requirements,
permission/PIN, payment, printing transport, dependency, CI timeout or720s test
budget change.
