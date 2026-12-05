# Transfer-notice delivery inspection v1

GET /api/v1/ordering/tables/change/{requestId}/notices/{printJobId}/inspection

Requires the existing complete authenticated provisioned PcPos identity, HTTPS
and no-store guards. Branch comes from authentication. No query filters, body,
additional PIN or write operation is used. URL-encode opaque path identifiers;
requestId is bounded to 128 normalized characters and printJobId to 1024.
The job must belong to that Branch's exact accepted change request. Unknown,
foreign, rejected/legacy absent moves and ordinary production jobs return 404
with schemaVersion=1 and errorCode=TransferNoticeInspectionNotFound.

The response is separate from the unchanged notice-status contract:

| Field | Meaning |
| --- | --- |
| schemaVersion | 1 |
| requestId, transferEventId, tableSessionId | Bound accepted move identity |
| printJobId, targetStationId | Selected job; null station means cashier |
| status | Current recorded notice job state |
| attemptCount | Number of recorded attempts for this job, bounded to Int32 |
| latestAttempt | Null exactly when count is zero; otherwise latest recorded attempt |

Latest means the greatest SQLite attempt recording row position, not a claim
that clocks never move backwards. It is one observation with printAttemptId,
status (Connecting, Dispatching, Failed, PrintDispatched or Unknown), UTC
startedAt, nullable firstByteAt/finishedAt and automaticRetryAllowed.
Connecting corresponds to a queued job; other attempt states agree with the job,
except that a queued safe retry retains the latest Failed attempt with
automaticRetryAllowed=true until a new attempt is recorded. This explicit pair
also applies while that queued retry is preflight-blocked.
Connecting/Dispatching are unfinished, and terminal attempts are finished.
Dispatching/PrintDispatched require first-byte evidence; Connecting/Failed must
not have it. Retry eligibility is possible only for Failed. Timestamps require
explicit UTC, valid calendar values and nondecreasing within-attempt order.
No attempt evidence is fabricated for a historical job lacking a recorded attempt.

automaticRetryAllowed is stored safety evidence, not proof that a retry is
queued, scheduled, authorized by this route or sent. Runtime safe retries now
follow [architecture 0259](../architecture/0259-pc-pos-transfer-notice-safe-retry.md).
Unknown does not permit
automatic retry. PrintDispatched is transport completion, not paper confirmation.
Invalid/mismatched evidence or unavailable schema returns sanitized 503 with
TransferNoticeInspectionUnavailable. Cancellation propagates. Reads never create
a database, repair schema, claim a lease, render, enqueue, resend or recover an
expired attempt. Runtime expiry recovery remains the writer's responsibility.

The parameterized query joins Branch/request/job and computes count/latest data
in one SQLite read snapshot, through a ReadOnly connection. The response is
constant-size. Full attempt history is available separately through the
[paged history route](branch-transfer-notice-attempts-v1.md).
Counting uses the existing attempt table; this slice adds no index or migration.
Printer endpoints/profiles, payloads/hashes, lease/worker identifiers, operator
identity and raw transport/error diagnostics are omitted.

The POS exposes an explicit read button for each notice job. No automatic I/O or
polling occurs. Refresh clears previous detail while loading, and missing data
and unavailable/malformed data remain distinct. Replaced job, move or authenticated
client cancels pending reads and hides old evidence. Time labels use the browser's
local display with the original UTC value retained in the time element. No print,
retry, reprint or drawer control is introduced. Parent job status can be refreshed
separately; an inspection is the newly observed attempt evidence.

D21.3 approval is required before merge for this new API/contract and printing
inspection behavior. Schema remains 44 and runtime activation defaults are unchanged.
