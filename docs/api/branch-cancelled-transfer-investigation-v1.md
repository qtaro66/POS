# Cancelled bill transfer notice investigation v1

All paths start with
`/api/v1/ordering/transaction-history/cancelled-bills/{commandRequestId}/transfers/{transferRequestId}`:

| GET suffix | Result |
| --- | --- |
| `/print-evidence` | Original cashier/station jobs and latest observations |
| `/print-jobs/{printJobId}/attempts` | Original job attempt history |
| `/print-jobs/{printJobId}/copies` | Recorded copy requests, audit facts and observations |
| `/print-jobs/{printJobId}/copies/{copyPrintJobId}/attempts` | Selected copy and its attempt history |

Requires authenticated same-Branch PcPos over HTTPS, with no extra PIN or mutation
permission. Branch comes from authenticated claims. Viewing another employee's
cancelled bill is allowed within that Branch. Every response uses `no-store`.
Root and transfer IDs are canonical lowercase D UUIDs. Job IDs are trimmed,
non-control strings up to128 characters. Clients encode each path component.

Evidence accepts no query. The other views accept only `limit` (default20,1..50)
and `cursor` (canonical base64url,1..4096), each once and nonempty. Unknown,
private, duplicate or malformed inputs400; missing identity401; Mobile/non-PcPos403;
missing/foreign/unrelated root/transfer/original/copy404; contradictory or incomplete
related stored evidence503 with a sanitized error code and no partial results.
HTTPS400 is enforced by the existing ordering middleware. A proved original with
no copies or no attempts returns a valid empty page, distinct from unavailable data.

The common envelope has exactly `schemaVersion=1`, `branchId`, `asOf` (UTC read
time), `commandRequestId` (cancelled bill), `tableSessionId` (finalized session),
`finalizationVersion` (cancel receipt's tableVersion), `transferRequestId`.
It has no cash-sale or payment identity. The persisted cancellation receipt,
evidence hash, immutable lines, command/audit correlation, transfer receipt/lineage,
notice event and original documents are checked within one read-only transaction.
The selected session's transfer version must be strictly before finalizationVersion.
Outgoing source lines must belong to finalized lines, with available quantity no
greater than the original quantity. Incoming destination lines must belong to the
finalized lines with moved quantity equal to their original quantity. Current
catalog prices, table ownership and a reused table session do not replace proof.

Evidence adds `transferEventId` and `jobs`. Jobs follow the existing
[transfer notice inspection](branch-cash-transfer-print-v1.md) shape: transfer
request/event/source session, original job/nullable target station, status,
attemptCount, latestAttempt. Exactly one original cashier job and the captured
station set must be present. A copy cannot be used as an original parent.
For incoming transfers, the cancelled session remains the destination while job,
copy and attempt bodies retain the original source session.

Original attempts add `history`, using the existing transfer notice attempt page:
schemaVersion, requestId (transfer), transferEventId, tableSessionId (source),
printJobId (original), targetStationId, totalCount, items, nextCursor.
Attempt items have printAttemptId, status, startedAt, firstByteAt, finishedAt and
automaticRetryAllowed, with existing state/time consistency rules.

Copies add transferEventId, noticeTableSessionId (source), originalPrintJobId,
targetStationId, totalCount, items and nextCursor. Each item has exactly
commandRequestId (copy request), reprintPrintJobId, employeeId, deviceId, reason
(recorded multiline text, up to4096), printerInspected=true,
duplicateRiskAccepted=true, resolution=DuplicateRiskAccepted, queuedAt (UTC),
status, attemptCount and latestAttempt. The command, immutable copy document and
correlated audit must agree. Selected/lookahead corruption and detached audits fail
closed. Copies made after finalization remain related to their proved original.

Copy attempts add originalPrintJobId, copy (the same immutable audit fields, with
fresh status/count) and history (the attempt shape above with the copy job ID).
The shared copy item shape is identical to
[cash transfer copies](branch-cash-transfer-copies-v1.md); subject envelopes remain
distinct. No cash/payment subject is synthesized to reuse that item shape.

Copy and attempt pages freeze membership at a high-water row, ordered newest first.
Cursors bind kind, Branch, cancelled request/session/version, transfer, original,
copy where relevant, limit, schema cookie and real anchor. They cannot be reused
across cash/cancelled subjects, view kinds or original/copy histories. Later appends
appear after explicit refresh. Observations may advance; immutable audit facts
must remain equal. Continuation failure preserves previously displayed rows.

These GETs do not write audit/business/print records, render, dispatch, retry,
create copies, confirm inspection or open a drawer. Recorded inspection/risk
flags and old automatic-retry flags never authorize a new operation. `Unknown`
does not confirm a printed page and must not trigger automatic resend. Printer
addresses, payloads, profiles, workers/leases, diagnostics, PINs and preview tokens
are omitted. Existing operational copy authorization is unchanged.

Public contract/printing changes require explicit D21.3 approval before merge.
