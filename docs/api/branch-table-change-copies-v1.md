# Captured table-change notice copy history v1

These four PcPos GETs complete D01.4/D18.8 related ChangeTable history with D03/D20
recorded copy audits and sending observations. Paths are relative to /api/v1/ordering:

- /transaction-history/cash-sales/{requestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/copies
- /transaction-history/cancelled-bills/{commandRequestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/copies
- /transaction-history/cash-sales/{requestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/copies/{copyPrintJobId}/attempts
- /transaction-history/cancelled-bills/{commandRequestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/copies/{copyPrintJobId}/attempts

Encode each path segment. The root uses the actual captured cash sale/payment or
actual cancellation receipt, never a fabricated cash subject. The selected move
must be a proved related ChangeTable strictly before captured payment/finalization
version. The original job must belong to that move's complete original cashier/
station document set. A copy cannot be used as an original; an original cannot
be used as a copy. Copy commands/observations may be recorded after finalization;
they do not recalculate financials or rewrite the move or original attempts.

Require authenticated same-Branch provisioned PcPos/active employee claims and
the existing HTTPS/complete-identity guards. Viewing other staff's records needs
no extra owner permission or PIN. All responses set no-store. Body, Branch,
employee, device or PIN query fields are not accepted. Both routes accept only
limit (default20,1..50) and cursor (canonical scoped base64url,1..4096 characters),
each at most once/nonempty. Cash/change IDs are normalized text up to256;
cancellation commands are canonical D UUIDs; original/copy job IDs up to128.

Copy-list envelope fields, exactly:

- schemaVersion=1, branchId, asOf (UTC), subjectKind (CashSale/CancelledBill),
  subjectRequestId, tableSessionId, boundaryVersion, paymentRequestId (actual cash
  payment or null), changeRequestId, originalPrintJobId;
- transferEventId, targetStationId (null for cashier), totalCount, items, nextCursor.

Each item has exactly commandRequestId (canonical D UUID), reprintPrintJobId,
employeeId, deviceId, reason, printerInspected=true, duplicateRiskAccepted=true,
resolution=DuplicateRiskAccepted, queuedAt (UTC), status, attemptCount and
latestAttempt. Actor/reason/risk/time are the immutable facts when that copy was
ordered. Current status/count/latest attempt may advance. Flags explain the old
audit; they never authorize a new copy or physical send.

Copy-attempt envelope has the same ten common fields plus copy and history.
The copy item repeats the original immutable audit facts with its current status.
History uses the existing notice-attempt contract: schemaVersion, requestId
(ChangeTable command), transferEventId, tableSessionId, printJobId (selected copy),
targetStationId, totalCount, items, nextCursor. Each attempt contains printAttemptId,
status, startedAt, firstByteAt, finishedAt, automaticRetryAllowed. Unknown forbids
automatic retry; PrintDispatched is not proof of paper output. Historical automatic
retry eligibility is not current authorization. There are no raw command/content/
payload bytes, hashes, printer host/ID, leases, diagnostics, tokens or credentials.

All proof and observations use one read-only SQLite snapshot: captured root,
canonical original move/receipt/audit/cloud metadata/event/document plan/content/
hashes/target set, then canonical copy command/receipt/key/content equality and
exact correlated immutable copy audit. Detached audits, corrupt selected rows and
lookahead fail closed. Missing legacy proof is unavailable; current tables,
catalog, printers or viewer identity never reconstruct original facts.

Independent copy/attempt pagination scopes bind kind/Branch/root/session/payment/
boundary/change/event/original/copy, limit/schema and real row anchors. Fixed high
water excludes later appends until explicit refresh. Each page authenticates and
reproves its parents; cursors grant no access. Selected/lookahead validation is not
a whole-ledger audit. Empty continuations after a promised lookahead are invalid.
Client contracts freeze detached facts and reject changed immutable copy audit,
foreign/private fields, duplicates, malformed counts/flags/timestamps. Continuation
UI checks total and complete final membership, preserves previous rows on failure,
and requires refresh before more. Parent/root/read-owner/refresh/unmount aborts
isolate stale first/continuation/child replies. Original text is escaped.

200 returns proved data; a genuine zero-copy or zero-attempt ledger is successful
and distinct from source failure. 404 TableChangeCopyNotFound means a missing/
foreign root or unrelated change/original/copy. 400 InvalidTableChangeCopyQuery
means invalid caller input/cursor. 503 TableChangeCopyUnavailable means unavailable
or corrupt retained proof. Errors expose only schemaVersion/errorCode. Existing
HTTPS and authentication/role guard400/401/403 semantics remain.

UI reads copies and each copy's attempts explicitly, with independent refresh and
bounded pagination. No create-copy/retry/reprint/PIN/inspection-confirmation/refund/
cancel/drawer action or lookup audit is added. Operational reprint authorization is
unchanged. No schema, migration, dependency, CI timeout or720s budget change.
D21.3 explicit approval is required before merging public/printing contracts.
Hardware validation remains separate/deferred; safe tests never contact devices.
