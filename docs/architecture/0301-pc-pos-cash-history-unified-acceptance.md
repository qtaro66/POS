# Unified PC POS cash-history search acceptance

D18.8/D01.4 transaction search now includes Branch Today/exact/all-date scope,
original receipt/table/order and cashier/store/shift attribution. This milestone
certifies their complete retained-data read flow together, instead of handing off
separate filter or paging fragments. It changes test tooling and evidence only;
product APIs, business/financial/permission rules and all database schemas stay fixed.

The new CashHistorySearchAcceptance manifest1 binds42 canonical source cases:
Dates14 (Today/Date/All/combined/Clear/paging/midnight/restart/staff/source/late reads),
Attribution14 (original employee/store/shift/combined/clear/empty/paging/restart/
staff/source/late/legacy), Paging7 and History7 (the original captured cash flow,
filters, print-evidence pages, reload/restart/source and stale/owner handling).
Native runner exports and standalone wrapper plans/protocols must match exactly.
The existing hardened native-history-acceptance engine is reused without changes;
MovementHistoryAcceptance97 and CancelledBillAcceptance71 remain separate manifests.

From the shared repository root:

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashHistorySearchAcceptance.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashHistorySearchAcceptance.ps1 -ReportPath .handoff/<task>/cash-history-search-final.json
~~~

The full run requires a clean committed tree, builds the POS fixture and Branch
host once each, then runs all42 cases sequentially on the isolated Edge port.
Every completed case atomically checkpoints its assertion count/version/invariant/
hardware-free proof. Commit/clean provenance is rechecked before further work and
at every checkpoint, including build and case completion. A changed/dirty tree
invalidates the report; a build or native failure stops before subsequent cases
and retains the exact unattempted remainder. FullAcceptancePassed is true only
for Completed/Full with42 passing cases on one unchanged clean commit. A focused
run is useful for diagnosis but cannot certify the whole milestone:

~~~powershell
& tests/Pos.PcPos.BrowserHost/Test-EdgeCashHistorySearchAcceptance.ps1 -Suites @('Dates','Attribution') -ReportPath .handoff/<task>/cash-history-focused.json
~~~

Suite names are exact and case-sensitive; duplicates/unknown names are rejected.
Selection order is canonical, independent of argument order. Every report uses a
fresh JSON path under ignored .handoff. Traversal, sibling-prefix escapes, reserved
names, linked parents and existing/externally replaced evidence are rejected.
Writes use UTF8/LF/noBOM and atomic flushed checkpoints; raw logs, request bodies,
PINs and ephemeral credentials never enter the report. Report validation binds the
manifest identity/version, exact ordered plan, process exit, completed phase,
positive assertions, observed Edge version, invariants and hardware-free flags.
Wrong/foreign/duplicate/malformed records cannot certify a case, and another
history manifest's report cannot substitute for the cash search report.

The older History and Paging raw runners previously emitted six fields with one
ReadOnly flag. They now explicitly emit seven fields: Case, State, EdgeVersion,
Phase, Assertions, their own CashHistory[Paging]InvariantsPreserved boolean and
HardwareFree boolean. These flags are set only after their existing complete
fingerprint/no-command/isolation assertions pass. The matching standalone decoders
were updated together and require completed plus both true flags; their normalized
schema1 reports retain the existing ReadOnly field. Old six-field raw evidence is
rejected, never promoted to a stronger certificate. No fingerprints or assertions
were removed, and the shared aggregate engine was not relaxed. All current readers
are covered by unit/self-tests and native standalone smoke plus the full42 run.
External automation reading old raw fields must adopt the new explicit format.

Protocol/integration tests exercise source manifests, source-specific flags and
process failures, old/foreign/duplicate evidence, build-once checkpoints, focused
vs full, stop-on-failure, provenance drift during build/cases, cross-manifest
substitution, forged reports, CLI discovery and safe report publication. The new
tests run in normal POS Node tests through tools/verify.ps1; PowerShell decoder
self-tests are included. They never launch Edge or touch hardware in CI. Native
runs stay explicit, with Branch-owned synthetic writes and Node read-only SQLite
fingerprints. No renderer/adapter/printer/drawer or production data is used.

A local full native report is separate from the mandatory clean-final
pwsh tools/verify.ps1 -Quiet PASS and from remote CI. The .NET720s budget and CI
15m/30m timeouts remain unchanged. Antigravity owns push/PR/checks/approved merge;
D21.3 explicit approval is recorded for the native evidence contract and verification
wiring changes. Back Office/Stock and hardware acceptance remain outside this scope.

## Local guard for malformed evidence fixture construction

PR519 CodeQL reported js/incomplete-sanitization on a negative test that used
a first-only opening-brace replacement to inject a duplicate JSON root key. The
fixture now explicitly prepends that duplicate root property to serialized object
content; it keeps the same rejection test without an escaping-like operation.
No CodeQL suppression or product behavior change is involved.

Per the repository CI-gap rule, verify.ps1 now runs native-evidence-source after
Node installation. The focused TypeScript-AST guard checks every tracked/untracked
nonignored native CJS source for literal first-only structural-metacharacter
replace calls, including literal computed members and escaped string literals.
Twelve self-tests cover the original form, doubled braces, formatting/member/escape
variants, allowed replaceAll/global-regex/key/timestamp operations, comments/string
data, explicit root construction and parser failure. It reuses the installed
TypeScript workspace dependency. Ordinary known-key edits stay supported.

This focused source policy supplements [the CodeQL rule](https://codeql.github.com/codeql-query-help/javascript/js-incomplete-sanitization/);
it does not implement all CodeQL data-flow/regex/escaping checks or certify remote
CodeQL success. Antigravity must push the correction and check required CI again.
The original42-case native contract, old report compatibility,720s .NET budget
and CI timeouts remain unchanged.

See [transaction history read recovery](0330-pc-pos-transaction-history-read-recovery.md)
for the combined 275-case Edge run and read-only report check.
