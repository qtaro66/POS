# Captured table-change original notice evidence v1

D01.4/D18.8 and D03 allow inspection of original ChangeTable notice records related
to a captured cash sale or cancelled bill. These four PcPos GETs read the same
Branch SQLite snapshot. They add no command, PIN, lookup audit or device dispatch.

Paths below are relative to /api/v1/ordering:

- /transaction-history/cash-sales/{requestId}/table-changes/{changeRequestId}/print-evidence
- /transaction-history/cancelled-bills/{commandRequestId}/table-changes/{changeRequestId}/print-evidence
- /transaction-history/cash-sales/{requestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/attempts
- /transaction-history/cancelled-bills/{commandRequestId}/table-changes/{changeRequestId}/print-jobs/{printJobId}/attempts

Encode each identifier as one path segment. Cash and ChangeTable command IDs are
normalized non-control text up to256 characters; cancellation command IDs are
canonical D UUIDs. Original job IDs are normalized non-control text up to128.
The authenticated Branch and provisioned PcPos role are mandatory. Active staff
can view another staff member's records without an extra owner permission. The
existing HTTPS and complete-identity guards apply. Every handler sets no-store.
No branch/employee/device/PIN is accepted from query or body.

Evidence accepts no query parameters. Attempts accept only one nonempty limit
(default20,1..50) and cursor (canonical base64url,1..4096); reject private, unknown,
duplicate or empty query parameters. Every page authenticates and proves again.

The evidence envelope has exactly: schemaVersion=1, branchId, asOf (UTC),
subjectKind (CashSale or CancelledBill), subjectRequestId, tableSessionId,
boundaryVersion, paymentRequestId (real cash payment, otherwise null),
changeRequestId, transferEventId and jobs. Cash does not stand in for cancellation.
Each jobs entry follows the existing BranchTransferNoticeInspection contract:
schemaVersion, requestId (the ChangeTable command), transferEventId, tableSessionId,
printJobId, targetStationId (null for cashier), status, attemptCount, latestAttempt.
One cashier plus exactly the selected original station targets are returned;
copy jobs are excluded even when they were recorded after finalization.

The attempts envelope has the same common fields but replaces transferEventId/jobs
with history: schemaVersion, requestId, transferEventId, tableSessionId, printJobId,
targetStationId, totalCount, items, nextCursor. An attempt contains printAttemptId,
status, startedAt, firstByteAt, finishedAt and automaticRetryAllowed. It never
exposes printer host/ID, diagnostics, raw payload/content, hashes, leases, tokens
or credentials. Common public status semantics match existing notice inspection.
Unknown never permits automatic retry; PrintDispatched does not prove paper output.
A historical automaticRetryAllowed observation does not authorize a current action.

Proof uses the genuine captured cash/payment/bill/receipt or actual cancelled
receipt/evidence/hash/audit. The selected ChangeTable must belong to that session
and strictly precede payment/finalization version. Reuse the recorded-history
canonical command, accepted receipt, actor/reason/time/audit/outbox, immutable
notice event and complete original document plan/content/hash/target validation.
Do not query current tables/catalog/printers to reconstruct facts. Empty original
snapshots still have one cashier document. Missing legacy proof is unavailable.
TransferItems placeholders and rejected commands do not become related moves.

Attempt pages reuse the bounded notice-history engine. Scope binds kind, Branch,
subject, original session, boundary/payment, selected command/event/job, limit and
schema cookie; real row anchors and a fixed high-water stabilize appends until
refresh. Selected rows and lookahead are validated before returning a page; this
is not a whole-ledger audit. Empty continuations after a promised lookahead are
invalid. A cursor is never authorization. Attempt status may advance after capture
without changing the immutable move or financial totals.

200 returns only proved evidence, including an honestly empty attempt list.
404 TableChangePrintNotFound means a missing/foreign root or unrelated change/job,
including copy job IDs. 400 InvalidTableChangePrintQuery means invalid input/cursor.
503 TableChangePrintUnavailable means stored proof/status/attempt corruption or
source unavailability; responses contain only schemaVersion and errorCode. HTTPS
and identity/role guards retain existing400/401/403 behavior. Invalid stored
constructor arguments are503, never attributed to caller query errors.

The UI loads each selected original set and each job's attempts explicitly, with
refresh and bounded continuation. Root/parent/read-owner abort guards drop late
results. Errors retain already proved rows and require refresh before continuing.
Contracts bind genuine roots, event/job and complete station set, detach/freeze
facts and reject private fields/invalid counts/timestamps. No print/retry/copy/
refund/cancel/confirmation/drawer controls are added. Copy inspection remains the
existing separate functionality; this bundle concerns originals and their attempts.

No migration, dependency, CI timeout,720-second test-budget or business-rule change.
Public/printing contracts require D21.3 approval before merge. Hardware testing is
separate and deferred; automated evidence cannot establish paper output.
