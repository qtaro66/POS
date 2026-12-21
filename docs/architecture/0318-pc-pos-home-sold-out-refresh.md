# Sold Out follows the Home observation without remounting its workflow

D18.5 puts Branch Sold Out on the operational Home dashboard. After the other
Home summaries followed the active-table observation, the primary Home refresh
could still leave Sold Out showing its first page. A real override changed by
another action could remain displayed until the operator used the separate Sold
Out refresh or left Home. Nine new regressions first reproduced this omission.

Pass the existing active-table observation to HomeSoldOut and only its read
results. On observation change, hide the old count/rows synchronously, abort the
previous read, then read the same applied search/page. Associate returned evidence
with its reader and observation; ignore late completions. An unchanged observation
does not poll. Preserve the existing public page validation, detached snapshots
and unavailable-versus-zero distinction. A table-read failure still creates an
observation and does not prevent this independent Branch read. The initial/loading
and ready table arrays may cause two reads; only the current one may render.

The observation is not part of the workflow ownership key. Preserve the expanded
view, applied filter/offset, unsubmitted search/item drafts, original confirmation
target, adjustment result, in-flight mutex and uncertain operation. Do not abort
or replay an adjustment because a read observation changed. A clear still needs
explicit confirmation and the Branch checks its expected state. An uncertain
adjustment keeps its exact original ID/body for manual retry; a successful read
is not acknowledgement of that command. Changing reader/adjustment owner or lock
still removes the complete old workflow under the existing D18.4/D08.2 rules.

## Validation

Thirteen new UI tests cover the primary Home button, independent read after table
failure, immediate invalidation/abort, late old replies, unchanged observation,
failure/exception/malformed pages, search/page preservation, drafts/confirmation,
in-flight and uncertain command ownership, and removal of the read capability.
Existing Sold Out/isolation and Home summary regressions remain mandatory.

Extend the original native Sold Out runner from fourteen to twenty-two cases,
retaining every original case and hardware-free assertion. The eight new cases
are HomeRefresh, HomeFailure, HomeLate, HomeDraft, HomeBusy, HomeUnknown,
HomeTableFailure and HomeOwner. A real authenticated Branch clear changes the
override while the original page remains visible; Home refresh then observes
zero without an extra adjustment. Other cases prove retained applied search and
drafts, late read rejection, independent table-failure handling, and owner cleanup.
HomeBusy commits a real set while holding its reply; read refresh must preserve
the mutex and one audit row. HomeUnknown hides a committed reply, refreshes the
list, then explicitly retries the identical request, proving one audit row.
Injected GET failures/late replies are client transport evidence, not a claim of
a real service outage. Node only reads disposable SQLite for evidence; all
override changes go through the Branch API. No print/drawer worker or hardware.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSoldOutIsolation.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeSoldOutIsolation.ps1 -ReportPath .handoff/sold-out-refresh-final.json
```

Require final exact-clean Sold Out22 plus existing HomeSummaryRefresh14 native
regressions, then mandatory `tools/verify.ps1 -Quiet` PASS on that same final
commit. Keep all reports/checkpoints ignored and separate from remote CI/CodeQL.
Antigravity owns push, PR and merge under the existing approval rules. This
change completes this refresh gap, not category filtering or every D18.5 feature.
No API/schema/migration, authorization/PIN/permission, financial, Stock/Back Office,
dependency, physical hardware, worker, CI or verification-budget change.
