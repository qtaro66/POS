# Captured-cash transfer notice evidence v1

GET `/api/v1/ordering/transaction-history/cash-sales/{requestId}/transfers/{commandRequestId}/print-evidence`
GET `/api/v1/ordering/transaction-history/cash-sales/{requestId}/transfers/{commandRequestId}/print-jobs/{printJobId}/attempts`

PcPos, same claims-derived Branch, HTTPS/no-store. No extra PIN, transfer mutation or
kitchen-reprint permission. Cash IDs are trimmed non-control strings up to256,
transfer IDs canonical lowercase D UUIDs, job IDs trimmed non-control strings up to128.
All path components are URI-encoded. GET has no body, no Branch/actor/PIN override.
Evidence accepts no query. Attempts accept limit (default20,1..50) and optional
canonical base64url cursor (1..4096), each once, nonempty; other keys are invalid.

Invalid/Mobile identity403; invalid path/query400; missing/foreign cash or unrelated
transfer/job404; incomplete/corrupt correlated evidence503, without partial rows or
private diagnostics. A valid committed transfer lacking its mandatory original
notice event/documents is unavailable, never an empty successful source.

Common envelope fields: schemaVersion=1, branchId, asOf (UTC read time), requestId
(cash), tableSessionId (captured cash session), paymentRequestId,
paymentPendingVersion, transferRequestId. Evidence adds transferEventId and jobs.
Each job uses the existing exact TransferNoticeInspection shape: schemaVersion,
requestId (transfer), transferEventId, tableSessionId (original SOURCE session),
printJobId, targetStationId (null=cashier), status, attemptCount, latestAttempt.
Original cashier and selected station jobs are included; copy jobs are excluded.
Exactly one original per recorded target station is proved; at least the cashier
job is mandatory. No current printer profile/address, payload, lease, worker,
internal error or command/preview token is returned.

Attempts adds history: schemaVersion=1, requestId (transfer), transferEventId,
tableSessionId (original SOURCE session), printJobId, targetStationId, totalCount,
items, nextCursor. Each observation has printAttemptId, status, startedAt,
firstByteAt (nullable), finishedAt (nullable), automaticRetryAllowed. Recorded UTC
ordering/state constraints follow the existing transfer notice inspection contract.
Incoming cash retains its destination session in the envelope while the job/history
retain the original source session. Opposite-session version counters are independent.

A read-only connection and one deferred transaction prove captured cash/bill/payment
receipt/audit/outbox, related transfer request/receipt/hash/actor audit/lineage, original
notice event and canonical document plan/content/hash/targets, then job/attempts.
No current catalog, table, price or mutable order-line values reconstruct the notice.
Original options/comments/quantities are checked against immutable transfer snapshots.
Targets cancelled or moved away before cash capture remain valid related history.

Attempt pages descend by recorded row position. Scoped cursor binds Branch/cash/
session/payment/transfer/job/limit/schema cookie, high-water and real row anchors.
Append-after-first-page is excluded until refresh. Selected/lookahead observations
are validated before returning a page; this is not a global database integrity scan.
Client rejects foreign envelopes, changed ceiling, duplicate IDs/cursors, missing
cashier, private fields, contradictory timestamps/state and changed continuation counts.

PrintDispatched means sending recorded, never proven paper output. Unknown never
allows automatic resend; historical automaticRetryAllowed is only a fact at that
attempt. This history grants no retry, copy, render, dispatch, refund, cancel or drawer
capability and writes no lookup audit. Refresh is explicit; prior attempts survive
continuation failure and obsolete subject/owner/refresh reads are discarded.
