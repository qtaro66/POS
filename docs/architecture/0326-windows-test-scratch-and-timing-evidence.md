# PR542 round3: disk-backed test scratch and CI timing evidence

Round2 still passed all4357 .NET cases but Windows took about915s, over the same
720s test budget. Its runner image/version matches the last passing PR541 job:
windows-2025-vs2026/20261213.340.1. Passing PR541 took API8m6/Persistence7m11;
failing round2 took15m8/15m5. Local4-processor208s was not a hosted-runner proof.
Do not claim that the Windows timeout has been resolved before new required CI.

The setup logs installed SDK10.0.401, but that image also lists10.0.405. With
global.json/latestPatch, installation alone does not establish which SDK ran.
Keep global.json/dependencies unchanged and record the actual selected SDK in a
mandatory dotnet-sdk gate step. No SDK mismatch or SDK performance root cause is
asserted. The image notes also announce D: moving to ReFS; do not infer the actual
test temp filesystem from the workspace drive. See the pinned
[runner image](https://github.com/actions/runner-images/blob/win25-vs2026/20261213.340/images/windows/Windows2025-VS2026-Readme.md)
and [filesystem announcement](https://github.com/actions/runner-images/issues/15315).

Use a unique per-invocation disk-backed scratch directory for the .NET test child.
On Windows select the user's LocalApplicationData/Temp volume and require NTFS,
rejecting linked ancestry. This removes reliance on ambient TMP/TEMP or a ReFS
workspace for SQLite fixtures. On other systems preserve the native temp volume.
Log original/selected filesystem types, without machine names or user paths.
Redirect TMP/TEMP/TMPDIR only around the test process, then restore all values on
success/failure/exception. Delete only the newly created GUID directory after
checking its exact name, full parent and non-reparse status. No persistent user or
runner environment change, RAM disk, antivirus exclusion, new lifetime connection,
pooling change, altered WAL/FULL/fsync/checkpoint, skipped hardware trait or weaker
durability. ReFS deployment/performance is not certified by this NTFS test lane.
An unavailable NTFS scratch root fails visibly rather than weakening
the test. Fixture/application commands remain unchanged.

The same single solution-wide dotnet test executes all existing projects with
Release/--no-build/Category!=Hardware and the unchanged720s wall-time guard. Include
scratch creation/cleanup in that measured step. Preserve native nonzero exit codes
through the wrapper; cleanup errors also fail. No test splitting, threshold or CI
workflow/required-check-name change. Six mandatory environment self-tests cover
NTFS selection/ReFS rejection, native non-Windows selection, native exit0 and
exit7/child temp inheritance/cleanup, and restoration after exceptions.

Generate fresh TRX output in ignored .handoff/dotnet-profiles/GUID on each invocation
so an old report cannot substitute. A mandatory read-only profile step validates
XML definitions/results/counters and emits class/case-duration totals and slowest
method names. Reject inconsistent/truncated/negative-duration/missing/DTD input.
Seven mandatory parser self-tests cover valid and invalid evidence. Class sums
overlap and are labeled as such, not project wall time. Output excludes argument
values, raw result/error/stack data and machine identifiers. The profile-host
runtime label describes PowerShell, not the testhost runtime. No artifact upload
or publication from ignored .handoff is added. CI stdout retains diagnostics even
when the test budget fails; the original failed step stays failed.

Require local exact-clean full verification and native94/current-clean report
inspection on the final round3 commit. Original6815 tests, fixtures, assertions,
case data and native protocols remain unchanged. Keep round1/2 author evidence and
Antigravity-owned NEEDS_CHANGES/history intact. This is an environment mitigation
and observation correction, not proof that ReFS caused the failure or that hosted
Windows will pass. Antigravity must update PR542 and run every required check on
the actual new head. If it remains slow, use the new default/selected filesystem,
selected SDK and class/method timings for the next diagnosis; do not repeat blind
empty commits, increase720s or reduce tests. D21.3 explicit approval remains
required before merge for printing/security and verification/CI tooling changes.
