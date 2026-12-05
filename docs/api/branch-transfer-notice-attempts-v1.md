# Transfer-notice attempt history v1

GET /api/v1/ordering/tables/change/{requestId}/notices/{printJobId}/attempts

Read-only history for the exact accepted move and notice job in the authenticated
Branch. Requires complete provisioned PcPos identity, existing HTTPS and no-store
guards. No PIN, write, retry, reprint, recovery, rendering or transport is invoked.
The existing status and inspection response shapes remain unchanged.

| Query | Contract |
| --- | --- |
| limit | Canonical decimal 1..50, default 20 |
| cursor | Opaque base64url continuation, 1..4096 characters, no padding |

Reject unknown/differently cased keys, duplicates, blanks, leading-zero limits
and invalid/out-of-range values. URL-encode opaque request/job IDs (128/1024
normalized-character bounds respectively). Unknown/foreign/mismatched move/job
returns 404 TransferNoticeAttemptsNotFound, including ordinary production jobs.
An existing notice with no attempts returns an empty 200 page, not absence.

The response contains schemaVersion=1, requestId, transferEventId, tableSessionId,
printJobId, nullable targetStationId (cashier), totalCount, items and nullable
nextCursor. Each item uses the public attempt observation from
[inspection v1](branch-transfer-notice-inspection-v1.md): printAttemptId, status,
startedAt, nullable firstByteAt/finishedAt and automaticRetryAllowed. Evidence
validation is shared with inspection, including seven-digit UTC precision,
first-byte/terminal relationships and Unknown retry prohibition. Do not compare
old attempt states to the current job state: prior Failed rows are immutable
history alongside a later successful attempt.

## Traversal and consistency

Rows are ordered by recording position descending, not wall-clock timestamps.
Capture the maximum selected-job recording row on the first page. Continuations
bind the Branch/request/session/job, page size, SQLite schema cookie, original
high-water recording and exclusive before anchor. Both anchors must belong to
that job. Count/items/cursor metadata are read in one deferred ReadOnly SQLite
transaction. New rows are excluded from the traversal until first-page refresh;
totalCount counts that capped history. Previously active rows can subsequently
change state: high-water freezes membership, not transport outcomes over time.

The canonical cursor rejects unsupported versions, malformed/noncanonical UTF-8
JSON, duplicate/extra fields, invalid ranges, foreign anchors and stale schema
cookies. It is positioning data, not an authorization credential or cryptographic
signature. Authentication and Branch/parent binding remain authoritative even
for manually constructed cursor text. Invalid query/cursor returns 400
InvalidTransferNoticeAttemptsRequest. Missing/corrupt schema or invalid stored
evidence returns sanitized 503 TransferNoticeAttemptsUnavailable, without repair
or raw diagnostics. Cancellation propagates and missing database files are not
created. No schema, migration or index is added; selected-job counting uses the
existing attempt table.

The client validates selected identities, bounded pages/counts, unique attempts,
strict public fields, evidence and nonrepeating continuation. The POS exposes
history from the selected job's inspection, only on demand, with older-page and
first-page refresh controls. Loading/failure hides previous rows; retrying a
failed older page uses the same cursor. Context/client replacement and unmount
abort reads and discard late data. Local time labels retain original UTC time
attributes. No PIN, credential, actor, profile/host, payload/hash, lease/worker
identity or raw transport message is exposed or persisted by the history UI.

Retry eligibility is historical evidence, not a queued/sent command or paper
confirmation. Unknown remains non-retryable automatically. D21.3 approval is
required before merge for contracts and printing/API history behavior.
