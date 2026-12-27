# Unified native Home operations acceptance

Current Home acceptance uses [manifest 3 with 168 cases](0329-pc-pos-home-read-recovery.md).
The manifest 2 counts below describe the historical 148-case suite.

After PR536, `HomeOperationsAcceptance` manifest2 retains the original nine
families126 from manifest1 and appends SoldOut22. The ten families are Floor,
Cash, Store, Payment, Cancellation, CancellationTarget, PrintTarget, Refresh,
Operational (fourteen cases each) and SoldOut (twenty-two).
The148 qualified case IDs are unique even when different families reuse `Current`
or `Refresh`. Preserve every original runner/scenario/assertion and the existing
standalone PowerShell commands. Reuse the established native acceptance engine;
do not fork its report, process or filesystem protocol.

Run from the repository root on Windows with Edge installed:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeOperationsAcceptance.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeOperationsAcceptance.ps1 -ReportPath .handoff/home-operations-final.json
```

To investigate one family, add `-Suites Cash` to the `pwsh` command. To select
multiple families from a PowerShell session, invoke the script directly so an
array is passed without conversion into one comma-delimited native argument:

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeHomeOperationsAcceptance.ps1 -Suites @('Cash', 'Operational') -ListCases
```

Replace `-ListCases` with `-ReportPath .handoff/home-cash-operational.json` to run
that focused selection. Its complete focused run is still `Selection: Partial`,
with `FullAcceptancePassed: false`. A full pass
requires all148 canonical cases in manifest order on the same clean commit.
An old manifest1 full126 report is not a manifest2 full pass. Running the original
nine families under manifest2 is valid focused evidence only. See
[the version transition](0319-pc-pos-home-sold-out-acceptance.md).
List mode reads metadata only, without builds, fixtures, browser or hardware.
The report destination must be a new JSON file inside ignored `.handoff/`.

The engine builds the POS browser fixture and Branch host once, then runs each
original runner serially with its own disposable Branch database and browser.
Do not run concurrent suites: fixtures use the same loopback port. Each success
requires that runner's exact single JSON record, positive assertion count,
observed Edge version, completed phase, matching invariant, explicit HardwareFree
and exit0. Foreign/duplicate/malformed records, missing evidence, process errors
and timeouts fail closed. No aggregate count can replace missing case proof.

An atomic UTF8/LF report is checkpointed before/after each case. It records start
and end commit/clean status, attempted/passed/failed/unattempted counts, ordered
case results, assertion totals and full/partial selection. The first failure stops
execution, preserving the exact remaining plan. Build failures and commit/dirty
drift cannot produce full acceptance. Existing reports, external replacement and
linked parent directories cannot be silently overwritten. Checkpoints describe
progress; they do not authorize promotion of partial runs, skipping failures or
resuming old evidence as a fresh final certification. Re-run to a new path after
correction. Reports remain local and must never be committed.

The mandatory POS Node suite verifies source exports and legacy wrapper manifests,
every family's protocol, partial/full accounting, first-failure checkpoints,
provenance, cross-report substitution, filesystem publication and both list CLIs.
Native execution is separate hardware-free evidence; mocked orchestration tests
do not claim a browser run. Bind final native148 and `tools/verify.ps1 -Quiet`
PASS to the same clean final commit before creating one Antigravity handoff.

Coverage retains the original limits: separate panels are separate observations,
not an atomic dashboard-wide financial snapshot. Carryover uses a fixture clock;
some midnight, precision, fault and stale-read cases perturb client transport.
Partial-payment balances without authoritative proof remain unavailable. No real
service outage, midnight rollover or physical print/drawer certification is
claimed. This manifest covers these ten families, not all D18.5 functionality:
Sold Out category filtering, Notify rules and other independent workflows retain their own
coverage and unresolved decisions. No new business definition, production code,
schema, API contract, dependency, CI budget or physical hardware operation.
