# Branch API fixture materialization and CI budget

PR506 exposed a test infrastructure bottleneck: the Backend job has a15-minute
limit and Windows verification has30 minutes, while local Branch API tests had
reached24m38s. CI cancellation happened during the still-running Branch API suite,
after other backend projects passed; increasing retries did not fix it.

The ordering HTTP fixture re-enumerated the route group's EndpointDataSource for
every synthetic request. Materializing that group compiles its endpoint delegates.
Repeated enumeration rebuilt the full group, even for consecutive requests within
one fixture. A six-sample local probe measured roughly120ms for repeated active-table
reads; after caching the endpoint array within that fixture they took roughly4ms.
Cold initialization/materialization remains real work. These samples measure fixture
overhead, not production request latency or a promise about every CI runner.

Each fixture now lazily materializes its own endpoint array once, with thread-safe
Lazy initialization. It does not share a WebApplication, services, configuration,
database, permission cache or endpoint array with another fixture. Each call still
constructs a fresh HttpContext, request/response streams and guard pipeline and
invokes the real endpoint delegate with that fixture's current RequestServices and
configuration. Metadata/authorization assertions and all existing test cases remain.
No result, permission decision or financial data is cached. Lazy construction keeps
the original first-request materialization semantics for fixture variants.

Two functional cases verify isolated databases/services and fresh request identity
checks after previous success/failure. The full suite also retains existing cases
for configuration reload, permission refresh, optional/missing services and concurrent
requests. No test sharding, assertion removal, timeout extension, production behavior,
dependency or schema change is introduced.

The normal verify.ps1 dotnet-test step now rejects a successful test process if its
measured elapsed time exceeds720 seconds. This leaves three minutes for setup,
restore/build in the15-minute Backend job. It is a post-completion budget check:
tests are not killed or skipped, and a slow local pass cannot produce READY.
The existing CI timeouts remain unchanged. Both quiet and normal modes apply the
same check and record the elapsed duration/failure note in validation.md.
Gate self-tests cover a zero-exit process over a deliberately tiny budget and one
within budget, alongside existing exit-code and package-script propagation checks.

Final handoff requires the unchanged full repository gate on the final clean commit,
including all backend and frontend tests, and a dotnet-test duration within the new
budget. If a runner still exceeds its CI limit, that is unresolved and must return
for investigation; no branch-protection bypass or merge with cancelled checks is
authorized. D21.3 approval remains required before merge for the existing public
contracts and the verification-gate change. Antigravity owns remote CI and PR work.

## Windows follow-up

Round2 passed Linux Backend/Verify and all Windows tests, but the Windows API suite
still took15m57s and exceeded the unchanged720s gate budget. The local full backend
step was517.8s; local speed alone did not predict the Windows runner's storage cost.

The HTTP fixture also repeated all schema migrations and identical catalog seeding
for every case. A separate six-sample local probe measured roughly63ms just for warm
schema creation, before seed/app setup. The fixture now builds that synthetic base
once per process, exports it with SQLite's backup API, and retains only immutable
snapshot bytes. Backup captures committed WAL pages; no live .db file is copied.
The temporary source/snapshot are closed and removed after export.

Every fixture writes the image into its own GUID directory, then creates its own
app, services, configuration and permission file as before. No writable database,
connection, transaction or host is shared. A functional case drops a schema trigger
in one copy and verifies that another existing copy and a later copy retain it;
the earlier data/service and identity isolation cases remain. The persistence and
migration test project is unchanged and still exercises real initialization in full.

The720s budget and CI timeouts remain unchanged. The full corrected gate and subsequent
Windows CI must both pass; local results are not represented as new remote success.
