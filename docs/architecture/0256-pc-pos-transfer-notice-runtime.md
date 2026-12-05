# Opt-in transfer-notice runtime

Continue 0255 with Branch API composition over the existing schema 44 worker.
This supersedes earlier slices' statements that normal polling cannot process
notices and that dispatchEnabled is always false. D03 section 4.3.4 notice
content, captured destinations, commercial rules and document contracts stay
unchanged. No database migration, retry enqueue or reprint is added.

## Activation and readiness

PrintSpoolPolling:TransferNoticesEnabled defaults to false in both options and
appsettings. It requires PrintSpoolPolling:Enabled. Existing generic polling,
retention and status-query-only composition retain their behavior when omitted.
Enabled notice composition registers one combined IPrintSpoolCycleProcessor,
the notice stores/preparation/worker and the existing SafePrintDispatcher and
transport stack. It creates no second hosted printer lane or direct client
database access. Both production and notice jobs use PrintRuntime:DatabasePath.

Startup validates the existing absolute, migrated, read-only-ready print
database and the complete Branch ordering/notice spool structures. It neither
creates nor repairs tables. When BranchOrdering is enabled, its absolute
DatabasePath must normalize to the same path as PrintRuntime:DatabasePath.
Printer IDs must fit the notice lease's 128-character normalized identity
contract without controls. WorkerIdPrefix is limited to 84 characters without
controls, leaving room for separators, a ten-digit process ID and a GUID.
Configuration failures stop startup before hosted dispatch.

The enabled mode is a startup DI snapshot. Reloading a setting cannot add a
worker or change the advertised dispatchEnabled mode: restart is required.
GET notice status overlays this snapshot, defaulting to false when no runtime
is registered. The field describes configured processing capability, not healthy
hardware, a mapped printer for every job, transport success or physical output.
The endpoint retains identity/role/HTTPS/no-store guards and read-only queries.

## Scheduling and durable delivery

Existing hosted polling still creates one serial lane per allowlisted printer.
The combined processor alternates which queue it considers first independently
for each printer: standard, notice, standard, notice. A NoWork result falls
through to the other queue in the same cycle. Blocked, processed and exceptions
do not fall through; the next cycle starts with the other queue. Thus either
backlog can progress without concurrent sends or busy looping a blocked queue.
The existing hosted idle/blocked/error delays remain authoritative. Alternation
is process-local infrastructure scheduling, not a persisted business priority.
Separate printer lanes remain independent, and shared SQLite per-printer lease
exclusion remains the cross-instance safety boundary.

Every notice cycle uses the persisted payload and heartbeat/attempt lifecycle
from 0253-0255. Connecting precedes adapter invocation and first-byte evidence
precedes transport writes. The scheduler maps terminal Failed, Unknown and
PrintDispatched to processed without requeueing them. Preflight-blocked work
retains its spool; cancellation/ownership loss preserves recovery evidence.
PrintDispatched describes transport completion only. No automatic Unknown retry
or hardware confirmation is introduced.

## Evidence and operational boundary

Scheduler tests cover alternation, independent printers, fallback, blocked/error
fairness, preserved details and cancellation. Runtime tests initialize synthetic
SQLite, capture an actual order and move, compose the real dispatcher and stores,
and replace every transport descriptor with a fake before building the provider.
They cover opt-in/off, ordinary-job compatibility, hosted durable completion,
before/after-byte failures without retry, missing notice structures, path guards,
identity limits, startup snapshot and read-only HTTP status. The hosted barrier
waits for committed cycle results rather than a transport-start notification.
No network socket, physical printer or drawer is used by these tests.

Do not enable live polling as part of this change. Operator-authorized activation
needs branch-specific printer inventory, a configured renderer, readiness checks
and separate physical acceptance. Cashier jobs use the existing Cashier routing
key; unconfigured or non-allowlisted printers are not proof of delivery. Retry
enqueue, notice spool retention and authorized reprint remain separate work.
D21.3 explicit approval is required before merge for printing/runtime and API
status semantics. No push, PR or merge is performed by the author agent.

See [0257 runtime recovery acceptance](0257-pc-pos-transfer-notice-runtime-recovery.md)
for restart, shared-printer exclusion, independent lanes and allowlist evidence
through this composition using synthetic dependencies.
