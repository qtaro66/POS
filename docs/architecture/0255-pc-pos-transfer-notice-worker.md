# Callable transfer-notice worker cycle

Continue 0254 with PersistedTransferNoticeWorker, an explicitly invoked single
cycle over the existing notice lease/payload/attempt stores and IPrintDispatcher.
It is not registered with Branch polling or a hardware transport. Schema remains
44; no API, UI, retry enqueue, reprint or automatic runtime activation is added.
Normal notice status continues to report dispatchEnabled=false.

Claim one job through the shared printer exclusion established in 0253. NoWork
creates no payload/attempt. Start a heartbeat immediately, including during source
loading and slow rendering. Reuse a validated persisted payload if present;
FindPreparedPayloadAsync returns its current bound profile/source metadata and
bytes without rendering again. Otherwise prepare and save once. Source/profile
or spool corruption fails closed; preparation failures release only pre-attempt
ownership and report a sanitized blocked reason. Cached data is never repaired
or rerendered silently after profile drift.

The heartbeat uses a semaphore to serialize lease renewal with all store-bound
callbacks. Each callback obtains the latest token after any renewal. Long render,
Connecting and Dispatching periods can renew ownership; old expiry tokens cannot
race a callback. Lost ownership cancels in-flight work, stops renewal and leaves
durable evidence to the existing expiry recovery. No result is reported as
successful after heartbeat failure.

Pass the persisted bytes to the existing dispatcher with a notice lifecycle.
Both callbacks bind request job/branch/station, payload document/hash and the
complete printer profile to the prepared snapshot. OnTransportAttemptStarting
persists Connecting before the adapter is invoked. OnFirstByteSending awaits
the durable marker before authorizing the adapter to send. Reject duplicate
callbacks and profile changes. The store independently revalidates current
source/profile before its first-byte transaction.

After the dispatcher returns, stop heartbeat and use its final token to commit
attempt/job/lease completion. CompleteAttemptWithOutcomeAsync returns the normalized
durable outcome while retaining the original CompleteAttemptAsync signature for
existing callers. A contradictory reported Failed cannot hide recorded sending
uncertainty. The worker reports Unknown in that case. A genuinely blocked
preflight creates no attempt and retains the spool for later reuse. A blocked
result after journaling is rejected and leaves evidence for recovery, rather than
discarding an active attempt.

Exceptions/cancellation before an attempt try to release pre-attempt ownership.
Once a transport-start callback is entered, ambiguous storage/dispatch failures
keep ownership/evidence for recovery; they do not create a replacement attempt.
Cancellation after first-byte similarly preserves Dispatching until expiry is
reconciled to Unknown. Failed/Unknown terminal jobs are not requeued by this
worker. A future scheduler must apply the separate safe-retry/backoff policy,
and Unknown requires authorized reprint into a distinct job.

Integration tests use real SQLite capture/leases/spools and SafePrintDispatcher
with fake condition probes/adapters. They assert persisted payload/Connecting
before fake transport, first-byte evidence before its simulated byte counter,
shared printer exclusion, cache reuse without rendering, preflight conditions,
before/after-byte failures, missing observer, normalized outcomes, profile drift,
completion faults, heartbeat renewal during render/Connecting/send, lost leases
before/after-byte, cancellation and invalid attempt IDs. Fake-clock barriers
establish ordering; bounded host watchdogs do not change lease deadlines. No
physical network, printer or cash drawer transport is constructed.

D21.3 approval is required before merge for printing/lifecycle contracts and
security-sensitive dispatch binding. Production polling/DI activation, scheduling
policy, retry enqueue, authorized reprint, retention and operator-confirmed
hardware acceptance remain follow-ups. Callable core tests are not evidence
that normal runtime delivery or paper output has been enabled.
