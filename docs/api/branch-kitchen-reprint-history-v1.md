# Kitchen copy history v1

GET /api/v1/ordering/transaction-history/cash-sales/{requestId}/production-orders/{snapshotId}/reprints

GET /api/v1/ordering/transaction-history/cash-sales/{requestId}/production-orders/{snapshotId}/reprints/{commandRequestId}/attempts

Both routes require complete authenticated provisioned PcPos identity and use
the authenticated Branch. They accept no body, return Cache-Control: no-store,
and require no additional PIN. Only the selected cash capture and original
production snapshot are in scope. URL-encode opaque path identifiers.

| Query | Values |
| --- | --- |
| limit | 1..50, default 20 |
| cursor | Opaque canonical continuation, at most 4096 characters |

Unknown, duplicate, blank, differently cased or otherwise invalid query values
are rejected. Cursors bind the parent/copy, source, limit, schema cookie and
initial recording high-water position. New copies/attempts require refresh to
join the traversal; observed job status/count can change between reads.

## Copy page

The response contains schemaVersion=1, branchId, asOf, cashRequestId,
tableSessionId, snapshotId, items and nullable nextCursor. Each item contains:

- receipt: the original KitchenReprintReceipt from branch-kitchen-reprint-v1.md;
- requesterEmployeeId, approverEmployeeId and deviceId: saved audit identities;
- reason: saved bounded plain text, including permitted CR/LF/tab;
- status and attemptCount: the current recorded copy-job observation.

The receipt binds the command to the original capture/session/batch/line,
snapshot/job/station and the new copy snapshot/job. It is acceptance evidence,
not a paper result. History can show another employee's copy command under
the same Branch/parent. The requester/device-scoped recovery GET is unchanged.

## Copy attempt page

The response contains the same parent fields plus entry (the validated saved
copy item), items (attempt observations) and nullable nextCursor. Each attempt
uses the existing cash-history print evidence fields: printAttemptId,
attemptNumber, status, automaticRetryAllowed, startedAt, nullable firstByteAt
and nullable finishedAt. Terminal/first-byte/retry invariants remain unchanged.

Immutable entry identity must agree with the selected copy. A newer observed
status or count is allowed. Retry flags are evidence, never permission to send.
No PIN, credential, printer endpoint, worker, lease, raw error or payload bytes
are returned. Reading creates no business mutation or viewing audit.

## Errors

Other roles or incomplete identity: 403. Invalid path identity or noncanonical
command UUID: 400 InvalidCashHistoryIdentity. Invalid query or handler-detected
body: 400 InvalidKitchenReprintHistoryQuery (the HTTP size boundary can reject
a body earlier). Missing/foreign cash capture: 404 CashHistoryNotFound;
snapshot: 404 CashHistoryProductionSnapshotNotFound; selected copy outside the
parent: 404 KitchenReprintHistoryNotFound. Corrupt or unavailable selected
evidence: generic 503, without raw records or internal exception details.

Both lists can be empty without proving that paper never printed. Unknown
never triggers an automatic resend, and PrintDispatched does not confirm paper.
D21.3 explicit approval is required before merge. Physical acceptance remains
separate from these hardware-free history reads.
