# Atomic ChangeTable notice event/outbox and read-only status

POS selection/status integration follows in [0250](0250-pc-pos-transfer-notice-workspace.md).

After PR #467's document/raster foundation, connect the existing ChangeTable
transaction to immutable event and notice storage. This approved slice covers
backend capture, the selection HTTP contract, branch/PcPos status reads and
related tests/docs. It does not add worker dispatch, UI selection/status flows,
reprint or TransferItems execution.

Schema 42 adds branch-local transfer reference sequences, transfer_notice_events
and transfer_notice_outbox. Capture the session's current active line quantities,
options, notes and already-captured station IDs before updating its table. Do
not read current menu routing to reinterpret old orders. Station identifiers are
also their display text until a separate station-label source is available.
The pure planner creates one cashier document and one per selected station;
persist distinct durable job IDs, canonical JSON and hashes for each. Event
JSON includes operator/device and all choices; printable content excludes them.

All writes join the existing serialized SQLite movement/binding/audit/Cloud
outbox/receipt transaction. Allocate TRF sequence values only for a validated
plan and roll them back with the command on failure. Rejected or replayed
commands create no extra events/jobs. Immutability triggers protect events and
document identity/content. A later job-state failure does not reverse movement
and original command replay cannot reset a failed/Unknown job.

Omitted/null choices default to all active quantities with a station. An
explicit complete list supports subset counts/zero; omitted lines notify zero.
Reject unknown/foreign/inactive line IDs or excessive/stationless positive
quantities durably before movement. Reject malformed/duplicate selections at
the boundary. Copy selection lists before awaiting storage so callers cannot
retarget request bindings. Omit null selection properties from bound command
serialization to preserve old schema-41 replay; [] remains distinct.

Pre-schema-42 accepted moves retain their original receipts without invented
notice events. Migration is additive/idempotent and does not backfill history.
Current schema expectations move to 42; future-schema rejection moves to 43.
The document identifier bound grows to 1024 to accommodate valid composite
order-line IDs; names remain bounded at 256. No font, dependency or CI change.

The new GET status endpoint uses a single branch-bound joined query over a
read-only connection, without creating/repairing a missing database. It reports
captured source/destination even after closure, job IDs/targets/states and
dispatchEnabled=false. Queued means durable outbox, not physical output. Hide
operator/document payload and reject Mobile/unknown roles, anonymous access,
HTTP, invalid IDs and query filters. No retry/mutation endpoint is added.

Tests cover default/deselected/subset capture, frozen labels/options/notes,
branch sequences, immutable storage, rollback at event/job/Cloud-write stages,
restart/replay, migration/readiness, status privacy/authorization and legacy
compatibility. Existing ChangeTable browser cases remain the relevant UI/API
regression; no new UI/hardware workflow is claimed.

Next integration must map these outbox jobs into safe worker leases/payload
loading and expose POS controls/reprint under D20. Do not auto-retry Unknown or
rewrite old production jobs. D21.3 approval is required before merge for the
schema, API/security and printing changes.
