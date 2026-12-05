# Unknown transfer-notice reprints v1

POST /api/v1/ordering/tables/change/{requestId}/notices/{printJobId}/reprints

GET /api/v1/ordering/tables/change/notice-reprints/{commandRequestId}

User decision 2026-12-06 (D03 4.3.4): use the active logged-in employee on a
provisioned PC POS. No additional PIN or ReprintKitchenOrder/dedicated permission
is required. Existing complete identity/session authentication enforces the
active employee; Branch/request/original-job scope and PcPos role are enforced
server-side. HTTPS/no-store guards apply and neither route accepts query filters.

The POST body has exactly schemaVersion=1, commandRequestId (UUID D, normalized
lowercase), reason (nonblank plain text up to 4096 UTF-16 characters; CR/LF/tab
allowed), printerInspected=true and duplicateRiskAccepted=true. Unknown/duplicate/
differently cased fields, including pin, are rejected. Body limit is 64 KiB.
The acknowledgements record the operator's explicit statement that the physical
printer was checked; software does not prove that check occurred.

This path accepts an original notice whose job and latest attempt are Unknown.
Queued/Dispatching/Failed/dispatched copies are not reset, and a copy cannot be
used as another original. A fresh explicit command creates a marked copy job;
replay the same UUID/body after an uncertain response. Same UUID with changed
actor/device/target/reason conflicts. No automatic POST retry is performed.

200 returns a receipt with schemaVersion, branchId, commandRequestId,
moveRequestId, tableSessionId, originalPrintJobId, reprintPrintJobId,
transferEventId, nullable targetStationId and queuedAt. Replay returns the exact
saved receipt/time. Creation of the new outbox job, command and immutable
DuplicateRiskAccepted resolution/audit is one transaction. Original transfer,
order, quantities, totals, job and attempts remain unchanged.

The copy uses validated original immutable JSON, original cashier/station routing
and a distinct document/job identity. Rendering adds a prominent copy marker,
omits the operator from the paper and sends no drawer pulse. Copies use the same
notice lease, heartbeat, first-byte journal, stored spool and safe-retry policy.
Original notice status excludes copy rows, preserving one job per original station.
The existing job-specific inspection/history routes can observe the copy by its
new job ID and original move reference without changing their response shapes.

GET needs no PIN and is scoped to the original requester/device in the same
authenticated Branch. It returns receipt, status and attemptCount. Status is
observational; Unknown never means automatically create another command, and
PrintDispatched never proves paper output. Missing/foreign recovery is 404
NoticeReprintNotFound. POST missing/foreign original is 404 NoticeReprintSourceNotFound;
non-Unknown source is 409 NoticeReprintRequiresUnknown; conflicting replay is 409
NoticeReprintConflict. Invalid body/query/UUID is 400 InvalidNoticeReprintRequest.
Corrupt/unavailable binding or storage is sanitized 503 NoticeReprintUnavailable.

The PC form requires reason and both acknowledgements and exposes no PIN field.
A per-authenticated-scope/per-original-job IndexedDB readwrite journal commits the
immutable intent before POST, serializing competing tabs. Reload never sends a
POST automatically. Pending commands permit manual GET recovery or explicit
resubmission of that same saved UUID/body. A 404 read does not erase an uncertain
intent. Confirmed receipt clears only its own saved intent; failed storage blocks
new dispatch. Context/unmount cancellation and scope isolation prevent stale
responses or another employee's intent from appearing. PINs/credentials/tokens
are not persisted or logged; the bounded business reason is part of the saved intent.

The [copy-history GET](branch-transfer-notice-copies-v1.md) lists durable copies
of an original notice for operational inspection after pending recovery clears.
It does not change the owner-only command-recovery GET or permit copy-of-copy.

Schema 45 is additive and requires D21.3 explicit approval before merge, alongside
printing/contracts/security review. This change does not enable real polling or
perform hardware acceptance. It covers Unknown original notices; other copy entry
points remain separate work. Historical copies can be listed independently of
their observed status through the history API.
