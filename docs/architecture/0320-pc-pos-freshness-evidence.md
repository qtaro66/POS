# Validate and detach shared freshness observations

D18.9 requires Data Synced/Data Sent on every page; D18.10 keeps system status
read-only and distinguishes recorded queue evidence from network/device health.
The authenticated client already validates its wire responses, but the shared
freshness coordinator trusted typed/custom ports: invalid legacy timestamps could
reach Intl formatters and throw, and mutable/malformed delivery-overview objects
could become published state. Nineteen new regression failures reproduced these
gaps, including two Invalid time value crashes.

Validate legacy results as null or an existing canonical UTC timestamp before
publishing ready. Invalid proof becomes unavailable, never zero or never-recorded.
For overview-capable ports, reuse the existing v2/v3 parser for complete shape,
channel accounting, state and timestamps. The transport adapter still owns the
expected-Branch identity check; coordinator parsing uses the supplied snapshot's
Branch and does not add an identity lookup or new authorization rule. Never fall
back from a failed overview to the narrower legacy timestamp. The sources remain
independent: failed sync need not hide valid sent evidence.

Parser projection detaches public fields and removes extras. Freeze every channel,
snapshot and overview, plus published freshness readings and state objects. Do not
freeze the caller's object. Subsequent source mutation cannot change observed
counts/times. Keep existing epoch, abort, timeout, visible-page polling, reconnect,
source-owner and manual-refresh semantics. Add safe UTC guards to exported
freshness and legacy delivery timestamp renderers so malformed direct callers do
not crash the shell. No raw value/error is displayed.

Twenty-two new tests cover invalid UTC/calendar/type values for both legacy
sources, valid precision/null, v2/v3 detached frozen graphs, private extras,
malformed complete overviews, no legacy fallback, independent sources, frozen
loading/unsupported state, old late reads, and direct formatter safety. Existing
status/drawer/Home tests remain; mocked-port mutation tests establish coordinator
behavior, separately from native transport checks.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeFreshnessEvidence.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeFreshnessEvidence.ps1 -ReportPath .handoff/freshness-final.json
```

Fourteen native cases: Current, Refresh, SyncFailure, OverviewFailure,
MalformedSync, MalformedOverview, LegacyOverview, NoHistory, LateSync,
LateOverview, PrivateFields, OwnerChange, Lock and ReadOnly. Use disposable real
Branch sources and authenticated no-store GETs.
The new fixture alone maps the existing production employee-sync-status endpoint
at `/api/v1/employee-data-sync-status`; the BrowserHost already registers its real
read-only query. Other fixture modes retain their routes. Delivery overview stays
under `/api/v1/ordering/delivery-overview`. No production endpoint is changed.
Transport faults, legacy/empty
snapshots and reconnect events are deliberate client fixtures, not real outages,
cleared queues or network recovery. No raw/custom port mutation is claimed from
these HTTP cases. Late responses must not restore old evidence. Verify no fallback,
private rendering, business commands or physical dispatch; lock/switch permits
only the existing explicit session-end POST. Read-only SQLite fingerprints cover
business/receipt/print/store/registry, cancellation and Sold Out state.

Require exact-clean native14 plus existing HomeSummaryRefresh14 and the mandatory
full verify.ps1 gate on the same final commit. Keep reports ignored and distinct
from remote CI/CodeQL. Antigravity owns push/PR/merge; D21.3 explicit approval is
required before merge of this security-sensitive shared delivery-proof validation
and authenticated fixture integration, even if automatic path rules miss it.
No wire/API/schema/migration, confirmed business rule, payment, permission/PIN,
Stock/Back Office, dependency, hardware, CI or720s verification-budget change.
