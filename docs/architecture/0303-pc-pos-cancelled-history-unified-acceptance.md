# Complete PC POS cancelled-history native acceptance

D18.8 and D01.4 require read-only, same-Branch PC POS history. The existing
[71-case cancelled-bill suite](0285-pc-pos-cancelled-bill-acceptance-suite.md) covers
retained history and its related evidence, but predates business-date, original
actor/reason and original-order search. The new entry point certifies all ten
families in one run with one complete, commit-bound report. It reuses existing
source runners and the strict native history engine; no product rule is changed.

## Run and selection

Use the shared Windows checkout with Node 24+, PowerShell 7, the repository .NET
SDK, installed dependencies and Microsoft Edge. Start from a clean committed tree.
Run suites sequentially: fixture hosts use a fixed local test port. No physical
printer or drawer, renderer or hardware adapter is contacted.

```powershell
# Read-only discovery: no build, host, Edge or report write.
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledHistoryAcceptance.ps1 -ListCases

# Full 112-case certificate; the report filename must be new and ignored.
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledHistoryAcceptance.ps1 `
  -ReportPath .handoff/<handoff-directory>/cancelled-history-final.json

# Focused diagnosis in PowerShell; always Partial, never full acceptance.
& tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledHistoryAcceptance.ps1 `
  -Suites @('Dates', 'AuditSearch', 'OrderSearch') `
  -ReportPath .handoff/<handoff-directory>/search-focused.json
```

| Canonical suite | Cases | Original coverage retained |
| --- | ---: | --- |
| History | 9 | Parent list/detail, filters, empty, paging, restart, staff and source failures |
| Events | 8 | Captured cancellations/D06, paging and late evidence |
| Orders | 11 | Original list/detail, empty/paging, malformed/failed/late sources |
| Print | 12 | Original Queued/Unknown jobs and attempt evidence; no sending |
| Transfers | 9 | Original incoming/outgoing facts and stable paging |
| Adjustments | 11 | Captured discount/post-submit price/removal and source isolation |
| DraftPrices | 11 | Pre-submit approvals, replacement, unsubmitted and later-price distinction |
| Dates | 13 | Branch Today/exact/all dates, combined scope, Clear, paging/midnight and isolation |
| AuditSearch | 14 | Original requester/approver/literal reason, combined/all dates, empty and paging |
| OrderSearch | 14 | Original batch/line/station, combined/empty, scoped paging and caller query isolation |

Every family also retains its source's restart/staff/failure/late-read checks.
The last three families cover 41 new search cases alongside the original 71.
`Suite=CancelledHistoryAcceptance`, `ManifestVersion=1`, `SchemaVersion=1` identify
the new report. Case IDs are qualified, such as Orders.Paging and OrderSearch.Paging.
Canonical case-sensitive selection is normalized to manifest order; empty, duplicate,
unknown or padded suite names fail before any build or native work.

## Compatibility and evidence

The old 71-case manifest/version2 and every direct wrapper retain their names,
plans, commands and report formats. Cash search42 and movement97 identities remain
independent. The new manifest imports the original seven families rather than
forking their case lists; protocol tests bind all 112 cases to exact source exports
and direct wrapper definitions, source prefixes and invariant fields.

A full run builds PosFixture and BrowserHost once and invokes existing real Edge
runners sequentially. Synthetic Branch fixture writes are owned by Branch API;
Node fingerprints SQLite read-only. Each runner must supply exactly one compact
source-specific seven-field JSON record with matching case, Passed/completed state,
positive integer assertions, observed native Edge version and true invariant and
HardwareFree flags. Process failure, timeout, wrong source, duplicate fields/records,
missing proof or hidden fields cannot produce a pass. No raw stdout, credentials,
PINs, database contents or production data enter the aggregate report.

The unchanged engine checks HEAD and tracked/untracked cleanliness before and
after builds and each case. Aggregate reports bind start/end provenance, ordered
canonical work, attempted/passed/failed/unattempted counts, positive assertion sum,
completed phases and hardware-free/invariant facts. `assertReport(report, { commit,
clean: true })` is the consuming boundary; use the actual clean current HEAD.
Old reports, manually renamed identities, truncated/reordered plans and forged
flags cannot substitute for this complete certificate. A focused successful run
can exit zero but explicitly remains Selection=Partial, FullAcceptancePassed=false.
Only completed, clean, unchanged full112 evidence can claim full acceptance.

## Checkpoints and limits

Each build phase and native case atomically updates the ignored JSON checkpoint
using UTF-8 without BOM and LF. A fresh filename is mandatory; prior or externally
replaced evidence is never overwritten. Linked parents, traversal, reserved names
and paths outside .handoff are rejected. Failure stops later sources and identifies
unattempted work. Commit or cleanliness drift invalidates the run. An interrupted
Running report records completed work but is not acceptance: diagnose or focus
using a new filename, then rerun all112 on the final clean candidate. Earlier
commit/partial reports cannot be stitched together as a final certificate.

Thirty protocol/integration tests run in the normal POS Node tests through
`tools/verify.ps1`, including all ten source bindings, full/partial boundaries,
build and source failures, phase/case provenance drift, cross-manifest substitution,
forged reports, Node/PowerShell discovery, and safe checkpoint publication. These
tests fake native processes and do not launch Edge in CI. The existing native
source-policy guard also checks the new files without changing its rules.

Native evidence is additional to mandatory clean-final `pwsh tools/verify.ps1 -Quiet`
PASS and separate from remote CI/CodeQL. This suite certifies the covered synthetic
history fixtures, not all POS features, physical devices, production databases,
a global database audit or one continuous transaction across every evidence type.
No product API, payment/permission/business rule, DB schema/migration,
shared engine, existing timeout or 720s .NET budget is changed. The only test wiring
change adds these protocol tests to the normal POS test command. D21.3 approval
before merge covers the new machine-readable acceptance identity and verification
wiring. Antigravity owns push/PR/checks/approved merge; Back Office/Stock and physical
hardware acceptance remain separate.

## Vite advisory correction for PR522

The original clean local gate recorded a passing node-audit. Current npm advisory
data reports [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7).
Both CI verify platforms subsequently failed the existing node-audit step on the
locked Vite 8.3.4. Pin Vite 8.3.7, the patched 8.3 release, in POS, Mobile and
Back Office workspace devDependencies and regenerate the shared lockfile. This
keeps every frontend consumer on the same patched toolchain, including Vitest.
Vite requires the updated Rolldown 1.2 patch line and PostCSS; their generated
transitive/native optional bindings are included in the lockfile. Other direct
dependency versions and application features are unchanged.

A clean npm ci and npm audit must pass; full repository verification still runs
the unchanged npm audit --audit-level=high command. The existing check now reproduces
the CI failure with current advisory data, so no duplicate hardcoded version
check, audit suppression or threshold/budget change is added. Build all workspaces
and regenerate complete112 native evidence on the corrected clean final commit;
round1 native/full reports are retained only as prior evidence. Dependency/security
changes also require D21.3 approval before Antigravity merges.

See [transaction history read recovery](0330-pc-pos-transaction-history-read-recovery.md)
for the combined 275-case Edge run and read-only report check.
