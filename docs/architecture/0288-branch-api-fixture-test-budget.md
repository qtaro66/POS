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

The initial correction lazily materialized each fixture endpoint array once, with
thread-safe Lazy initialization. The route-template follow-up below supersedes this
binding strategy while retaining private mutable fixture state. Each call still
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
connection or transaction is shared. A functional case drops a schema trigger
in one copy and verifies that another existing copy and a later copy retain it;
the earlier data/service and identity isolation cases remain. The persistence and
migration test project is unchanged and still exercises real initialization in full.

The720s budget and CI timeouts remain unchanged. The full corrected gate and subsequent
Windows CI must both pass; local results are not represented as new remote success.

## Repeated Windows budget failure and route templates

PR508 passed every backend test but Windows verification exceeded the unchanged720s
budget twice. The inspected rerun completed4040 tests; Branch API1945 took13m44s
and Branch persistence993 took7m59s. The new26 feature cases alone were not the
whole bottleneck. The large ordering fixture still compiled the full minimal-API
route group for each new fixture, even for a single history GET.

A six-fixture local probe on the same revision separated create, first request,
repeat request and disposal costs. Warm create was roughly11ms, first request
116-128ms, repeat2-3ms. Disabling private fixture loggers did not remove first-request
cost and was not retained. Reusing stateless route binding reduced later fixtures'
first request to3-4ms. These are local diagnostic samples, not CI latency guarantees.

The ordering fixture now lazily shares compiled endpoint definitions by route and
service-presence shape (cancellation/mobile mapping, manual-drawer flag, permission
cache presence, notice-runtime presence). A neutral compiler host calls the real
production mapping. Its business-service factories throw if resolved: it has no
writable DB, runtime, PIN validator or permission cache to accidentally share.
The bounded template cache retains framework binding infrastructure for the test
process lifetime. Default JSON binding options are identical in the supported
fixture shapes; future mapping/service/binding-option variants must extend the key
or remain privately bound.

Every fixture still creates/disposes its own WebApplication, services, configuration,
permission file and independent real SQLite file from immutable bytes. Every call
creates a fresh HttpContext/principal/streams, installs the real per-fixture guards
and supplies that fixture's RequestServices. No result, permission decision, actor,
command or business data is cached. The current shared handler/filter definitions
are stateless. The manual-drawer queue handler AND its filter capture mutable
configuration, so that endpoint is excluded from templates and materialized from
the private application's real data sources. Future handlers/filters with captured
state must also remain privately bound; template eligibility is not an authorization
mechanism. Existing real route metadata and feature mappings remain asserted.

Three functional additions verify different runtime flag values from same-shape
services, independent PIN/permission caches with live permission changes and a
surviving fixture after another is disposed, and two private drawer configurations
reloading in opposite directions without cross-fixture PIN checks/events. Prior
DB/schema/identity isolation tests, all feature cases, optional/missing-service,
permission refresh and concurrent-command tests remain. No tests/assertions/filters
are removed. Persistence/migration tests still run unchanged on actual schema setup.
No production route, contract, financial/security rule, dependency, CI timeout or
verification-budget change is made by this correction.

The full final clean-commit gate must pass locally within720s and Antigravity must
rerun every required CI check on the new source commit. Passing Linux or local
Windows does not replace the failing GitHub Windows result. D21.3 approval remains
required for PR508's original public/printing scope before merge.

## PR510 Windows budget correction

The Windows rerun49211819096/job151399420880 passed all2006 API and993
persistence cases, but API took14m37s and persistence10m38s; the existing720s
gate correctly rejected the aggregate test duration. The local pre-correction
profile passed the same4101 .NET cases with API5m53s/persistence4m02s. TRX
attribution put1151 ordering HTTP cases at346.3s cumulative, making this fixture
the local critical path. The CI result demonstrates why a local pass alone is
not proof that a hosted Windows runner will meet the budget.

Ordering fixtures now use an explicit empty ASP.NET builder with real routing,
DI, JSON binding and Kestrel infrastructure (never started). They do not load
ambient appsettings, development secrets, file watchers or logging sinks. Each
fixture still owns its real WebApplication, runtime, configuration, permission
file, PIN validator and physical SQLite database. Route mapping for the private
configuration-capturing drawer handler/filter is lazy; stateless requests use
the existing real shared template definitions without registering the entire
private route group again. Template service factories still reject resolution of
business services from the template host. Production composition tests retain
their normal builders.

One idle, non-pooled SQLite connection belongs to each ordering fixture's own
database. It keeps WAL lifetime stable between the independent connections used
by production queries and commands, avoiding final-connection checkpoint/teardown
on every operation. A completed schema read attaches its pager to WAL; merely
opening a connection does not retain it. The isolation test asserts WAL still
exists after the production command's connection closes. It holds no transaction, is never shared between tests, and
is closed before directory cleanup even if application disposal fails. Real
production stores/connections/transactions and FULL commits remain unchanged;
WAL automatic checkpoints remain enabled. No journal, synchronous or durability
setting is weakened. Migration/persistence suites and native process-restart
tests are unchanged.

Cold-start/schema-readiness and raw-file immutability HTTP fixtures opt out of the lifetime
connection. The notice-recovery service composition helper closes it before
running the real immutable startup validators. These validators require a
checkpointed database; that check and all original assertions remain intact.
After validation, RecoveryProvider materializes the real IOptions value while
the database is still cold, then resumes the lifetime only for fixtures that
allow it. This keeps worker operations from tearing down WAL after every commit.
Every subsequent notice runtime configuration closes it again before startup;
fixtures that opted out are never reopened. The persisted-evidence test also
asserts that the worker left a live WAL before closing every connection. No
readiness failure is swallowed or converted to success.

Existing schema/data/authentication/PIN/permission/runtime/configuration
isolation tests remain. New functional checks exercise disabled configuration
before the first lazy private binding and after reload, private WAL databases
with FULL synchronous commits/default automatic checkpointing, and all four
cancelled-transfer views after closing every fixture connection and reinitializing
the store. The latter verifies persisted evidence without the lifetime connection.
No test, assertion, hardware exclusion or required check is removed. The existing
gate already checks the same720s condition that failed in CI; its threshold and
workflow timeouts remain unchanged. This correction changes only test fixtures,
their isolation tests and this explanation. Antigravity must verify all required
checks on the new source commit; D21.3 remains pending for PR510's original
public/printing changes.
