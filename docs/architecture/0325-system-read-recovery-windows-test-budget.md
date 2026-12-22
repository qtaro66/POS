# PR542 Windows test-budget correction

Both Windows Verify attempts passed all .NET tests but exceeded the unchanged720s
dotnet-test budget. On source605e2b9 the API2256 cases took13m14s and Persistence996
took12m13s, overlapping. The empty commit only triggered CodeQL and changed no
files. This correction changes disposable test orchestration/bootstrap, not the
System/Home read implementation from dfc5456 or production persistence behavior.

A local full4354-case TRX baseline exposed a serialized API class with970 cases
and276s span, nearly its project's279s. The main Persistence class had256 cases
and171s span. Rebalance only73 methods in eight existing partial files:36 cash
price/transfer read methods join the existing CashReadCases collection,25 table
change read methods join TableChangeReadCases, and12 notice retry methods join
NoticeRetryCases. Normal xUnit per-class scheduling supplies concurrency; no
worker limit, runner configuration, filter, trait or test data is changed.
Helpers stay on their containing types and every fixture still owns its database,
services, cache and connections. Existing parallel/private fixture regressions
remain mandatory. No production retry/send operation is parallelized by this edit.

Grouping alone reduced local API duration to228s but Persistence increased to192s;
that was insufficient evidence of an overall improvement. Also eliminate repeated
cold-schema construction from ten read-model fixture helpers. Build immutable empty
schema bytes once through real SqliteTableSessionCommandStore.InitializeAsync and
SQLite BackupDatabase, then create each new private file with CreateNew. Backup
captures committed WAL pages; never copy only a live main database file. Do not
expose cached bytes, share a writable file/connection, overwrite an existing file,
hold a new lifetime connection, change seed/command execution or relax durability.

Existing-file helpers still invoke real production initialization. Dedicated cold,
migration, reinitialization, recovery/restart and fault-injection calls remain real.
Only the ten explicitly named fixture bootstrap call sites change; all original
test method bodies/attributes/data remain intact. Three new regressions compare
cold/copied schema, empty rows and WAL/FULL/autocheckpoint pragmas; check parallel
same-name schema/data isolation and disposal; and prove a future-version existing
database is rejected without replacement or loss of its sentinel data.

Use SDK Roslyn syntax under ignored local tooling to compare all original1628
test-method token sequences across both projects, including attributes/theory
data/assertions. Uniformly dedent whole methods before parsing to preserve raw
string relative indentation when a containing class is added. Keep all other
original method token sequences except the ten reviewed fixture bootstrap edits.
Compare complete executed case multisets, normalizing only the three documented
collection names, including existing duplicate display-name multiplicities.
Require all4354 original cases plus the three added fixture regressions to pass.
No assertion or case-count reduction substitutes for a timing improvement.

Keep baseline/grouped/combined TRX and token/case ledgers under ignored .handoff.
Review the complete correction diff and ensure application/backend/API/schema,
requirements, dependencies, original native scenarios, CI and tools/verify.ps1
are unchanged from605e2b9. The existing720s check already caught the reported CI
failure; its behavior and hardware exclusion remain unchanged. No new skip,
AllowDirty, timeout increase, weakened audit or publication workflow is introduced.

Before round2 READY, require final clean commit verification, unchanged native94
with current-clean CheckReport and full tools/verify.ps1 -Quiet PASS bound to that
same SHA. Preserve round1 artifacts before replacing the author-owned READY file;
leave Antigravity's NEEDS_CHANGES result and append-only log history intact.
Local timings demonstrate local cost only; Antigravity must push/update PR542 and
recheck required Windows/Linux/CodeQL checks on the actual new head. D21.3 approval
for the original printing/security-sensitive change remains required before merge.

The combined local iteration passed4357 .NET cases: API2256 in3m20s versus4m39s
baseline, Persistence999 in2m31s versus996 in2m54s baseline. The original4354
executed case multiset remains identical after collection-name normalization;
three fixture regressions account for the increase. Grouping-only and combined
profiles are distinct evidence. Also profile the candidate under a child-only
four-logical-processor affinity/count limit to assess CPU headroom without changing
runner/CI configuration. This controlled local constraint is not a hosted Windows
runner equivalence claim or a replacement for required remote verification.
