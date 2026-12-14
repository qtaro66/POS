# Captured cash transfer notice copies v1

GET `/api/v1/ordering/transaction-history/cash-sales/{requestId}/transfers/{commandRequestId}/print-jobs/{printJobId}/copies`
GET `/api/v1/ordering/transaction-history/cash-sales/{requestId}/transfers/{commandRequestId}/print-jobs/{printJobId}/copies/{copyPrintJobId}/attempts`

PcPos only, same claims-derived Branch, HTTPS/no-store. No extra PIN or mutation
permission. Clients encode every path component, including the colon in copy IDs.
Cash ID is trimmed/non-control up to256; transfer ID canonical lowercase D UUID;
original/copy job IDs trimmed/non-control up to128. Original job must be in the
captured transfer's proved original target set; a copy cannot serve as an original.

Only optional limit (default20,1..50) and canonical base64url cursor (1..4096) are
allowed, each once and nonempty. No caller Branch, actor, PIN or source override.
Invalid query/path400; invalid/Mobile identity403; missing/foreign/unrelated root,
original or copy404; contradictory/incomplete related evidence503 without partial
rows or diagnostics. A proved original with no copies is a valid empty page. A
copy audit whose record is missing is unavailable, never an empty success.

Common envelope: schemaVersion=1, branchId, asOf (UTC read time), requestId (cash),
tableSessionId (captured cash session), paymentRequestId, paymentPendingVersion,
transferRequestId, originalPrintJobId. List adds transferEventId, noticeTableSessionId
(original source), targetStationId (nullable cashier), totalCount, items, nextCursor.
Incoming cash retains its destination session while notice/copy history retains the
source. Captured cash anchors the relation, not a time cutoff: copies made after
cash capture remain related history. No financial totals are reconstructed.

Each copy item has exactly commandRequestId (audit UUID), reprintPrintJobId,
employeeId, deviceId, reason (nonblank up to4096, recorded multiline text),
printerInspected=true, duplicateRiskAccepted=true, resolution=DuplicateRiskAccepted,
queuedAt (UTC), status, attemptCount, latestAttempt (nullable). The inspection/risk
flags are facts recorded when the original copy was ordered; they are not a current
confirmation, permission, transport authorization or evidence of paper output.
Status/latestAttempt follow the existing transfer notice inspection contract.
No command/receipt envelope, printer address/profile, payload, worker/lease,
internal error, PIN or preview token is returned.

Attempt response adds copy (same item shape, current observation) and history:
schemaVersion=1, requestId (transfer), transferEventId, tableSessionId (source),
printJobId (copy), targetStationId, totalCount, items, nextCursor. Attempt items have
printAttemptId, status, startedAt, firstByteAt, finishedAt, automaticRetryAllowed,
with the existing UTC/state/first-byte/terminal constraints. Copy audit fields stay
immutable across list/child reads; status/count may advance. First-page count equals
the copy observation in the same snapshot; continuations retain their high-water
count even when later observations appear.

One read-only connection/deferred snapshot proves cash/bill/payment receipt/audit/
outbox, transfer lineage and original event/canonical document plan/content/hash/
targets, then copy command/receipt/deterministic key/identities/flags/audit resolution/
original-content equality and copy job/attempt observations. No current catalog,
printer or mutable order data substitutes for original facts. List membership also
uses original-job audit correlation so damaged stored parent fields fail closed.
Selected and lookahead copies/attempts are validated before a page is returned.

Copy cursors bind Branch/cash/session/payment/transfer/original/limit/schema cookie,
high-water and real row/request anchors. Attempt cursors additionally bind the copy
job and use the shared existing notice attempt pager with a distinct scope. New
appends wait for refresh. Every page authenticates independently; cursors grant no
capability. This is bounded evidence validation, not a global database audit.

These APIs never create a copy/retry, write lookup audits, render, dispatch, open a
drawer, refund or cancel. Unknown forbids automatic resend and PrintDispatched only
records sending. Original owner recovery endpoints retain their private checks.
The original-job cash notice attempts endpoint now applies its already documented
default20 on direct requests (previously the handler used10); explicit query behavior
and current clients, which already send20, retain their behavior.
