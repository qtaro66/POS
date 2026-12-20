# PC POS Home counts and registered-table roster

D18.1/D18.5 require a Branch table overview and counts including Available. Home
previously counted active sessions only and always said no floor-plan data was
available. The existing Branch floor-plan endpoint already supplies registered
and legacy active tables with their operational status. Use that existing snapshot
for Home counts and a read-only roster on Tables; keep all existing table commands.

## Existing data boundary

`GET /api/v1/ordering/floor-plan` is authenticated, claims-scoped to the Branch,
HTTPS/no-store and read-only. No query, body, extra PIN or caller Branch ID is added.
Its schema1 envelope stays `schemaVersion`, `masterDataVersion`, `tables`. Each row
has exactly `tableId`, `displayName`, nullable `zone`, `status`, nullable
`tableSessionId` and nullable `tableVersion`. No API/schema/migration change.

The existing SQL reads active registry metadata and operational sessions in one
statement. Registered tables without an active session are Available. Active
sessions whose table is absent from the latest registry stay visible using their
recorded table ID and a null zone. A missing active registry remains unavailable;
an empty valid registry is a confirmed empty snapshot. Back Office still owns
registration and layout; this feature adds no Branch registry editing.

The new client contract copies and freezes rows, validates exact envelope/row
fields, bounded canonical registry text, supported statuses and unique table/session
identities. Available requires null session/version; occupied states require an
original session and positive safe integer version. Unknown/contradictory status,
missing fields, duplicates or invalid metadata invalidate the whole response.
The existing availableTables command-picker client remains compatible and unchanged.

## Home and Tables behavior

Home reports Available, Ordering, PaymentPending, PaymentInProgress and PartiallyPaid
from one complete floor-plan response. It does not join independently timed active
reads or treat an unavailable response as zero. It displays the registry version
and identifies the observation as one read, without inventing a server timestamp.
The count links navigate to Tables with the corresponding roster status selected.
A manual read or new active-table observation starts a new floor-plan read. Existing
preview/legacy clients without this capability retain their active-session view.

The Tables roster preserves Branch ordering and displays original names, IDs, zones
and statuses. Exact zone/status filters combine with a literal ID/name substring;
searching `%` or `_` does not act as a wildcard. Clear explicitly resets all filters.
A previously selected zone removed by a new registry stays visibly selected with
an honest empty result rather than silently broadening to all zones. No registry
name or table ID is synthesized from the current active-session list.

The roster is read-only. Occupied-session selection remains in the existing active
session list below; available tables open through the existing registered-table
command/recovery section. No duplicate selection/command control, permission, PIN,
version/replay rule or automatic opening is introduced. The existing active-session
list is separately identified and keeps its existing data source and interactions.

Each read is bound to its reader, active-table observation and refresh generation.
Source/refresh changes hide previous rows/counts immediately and abort old reads;
late fulfilled/rejected responses cannot restore earlier evidence. Roster reader
replacement also remounts filters, preventing old-owner query/zone state from
appearing in the replacement view. No lookup audit, outbox, print or drawer write.

## Verification and limits

Client/UI tests cover exact frozen snapshots, all five statuses, honest empty and
unknown states, malformed/duplicate/private/unsafe evidence, GET/no query/body/PIN,
combined literal/zone/status search, removed-zone publication, reader and observation
races, Home count navigation, and existing session selection. Relevant old shell
regressions remain in the mandatory POS test suite.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeFloorPlan.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeFloorPlan.ps1 `
  -ReportPath .handoff/<task>/home-floor-final.json
```

Fourteen hardware-free native cases cover HomeCounts, Available, Ordering, Zone,
Search, Clear, Empty, Refresh, BranchRestart, StaffIsolation, Malformed, SourceFailure,
LateRead and Selection. An isolated Branch fixture seeds four registered tables in
three zone scopes (including null), or a genuinely empty registry. The normal case
opens A01 through the existing Branch command before read-only evidence begins.
All later ordering reads/navigation/filtering preserve complete business and registry
fingerprints. Node accesses SQLite read-only; aggregate output excludes credentials,
request bodies and raw data. Reports bind commit/clean/canonical case/Edge/process/
completed/assertion/invariant/hardware-free facts. Run native suites sequentially.

Native evidence complements mandatory exact-clean-final `pwsh tools/verify.ps1 -Quiet`
and is separate from remote CI. No dependency, CI budget, financial/permission rule,
Back Office/Stock feature or hardware implementation change. Counts are observations
of the existing Branch registry/session snapshot, not reservations or an assertion
that a later OpenTable will succeed. Older servers with an invalid/missing floor-plan
response fail closed; only capability-absent preview clients retain the prior view.
Public client contract integration requires D21.3 approval before Antigravity merges.
