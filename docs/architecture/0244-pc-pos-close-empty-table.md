# Explicit empty-table closure with durable recovery

D03 confirms CloseTable is PC POS only, requires no remaining items or outstanding
balance, and records actor/time/reason/table/session. A zero item count never
automatically frees a table. D18.2 permits ordinary PC POS actions under the
current authenticated active employee without another PIN.
The domain transition now also rejects a missing reason, so direct domain callers
cannot bypass the audit-reason requirement enforced by the API/application.

Expose the existing domain CloseTable transition through application, SQLite,
HTTP and POS controls. The transaction verifies expected version, Ordering,
remaining active quantities, pending cancellation and known payment evidence.
Only canonical Cancelled/zero historical rows qualify; inconsistent item states
also block closure. The UI checks this employee/device's saved basket before
creating a close request and blocks unsent lines or a pending submission without
deleting them. It cannot inspect offline drafts on other devices.
The current billing model has no charge without active lines; its calculator
rejects empty bills. Retained previews are historical rather than current debt.
Cash evidence in Ordering is inconsistent and blocks closure; all in-progress,
partially paid and terminal states reject. Extend this guard before introducing
other payment lines or standalone charges. No financial history is deleted.

Schema 40 adds close_table_requests with a branch/request primary key and JSON
binding. Accepted and rejected commands bind original metadata/version/reason.
Table state, audit, Cloud outbox, binding and receipt are atomic. Exact replay
survives restart. Conflicts cannot overwrite another command; the existing
shared cash-ID protections remain active. New controls create no print or cash
side effect. Migration is additive/idempotent and ordering readiness checks the
new table without repairing it. Current-version assertions and future-version
rejection fixtures move to 40/41; Central schema remains unchanged.

The UI requires a reason and confirmation bound to session/version/reason. Its
visibility is only a hint; the server remains authoritative. The existing local
journal saves bytes before POST. Global close-recovery controls survive removal
of the closed session from active-table detail and support explicit status/read
and original retry. Pending commands block allocating another close request in
that workspace, and another employee cannot take over. NoDurableResult never
causes an automatic POST. Accepted receipts must match Closed and next version.

API/persistence tests cover reason/role/identity/version guards, all disallowed
states, remaining items, pending cancellation, captured cash, conflicts, restart,
branch isolation, rollback, migration and close-versus-order races. UI tests cover
confirmation binding, empty totals, global recovery, storage failure, explicit
retry, rejection, owner and receipt validation. Four real Edge cases close, lose
an acknowledgement, preserve an unsent request and restart Branch; each reopens
the physical table with a new session and proves old-close replay cannot close
the replacement. Prior payment/receipt cases remain browser regressions.

D21.3 requires explicit approval before merge for schema/API/payment/security
changes. Hardware remains deferred. This slice does not implement ChangeTable,
TransferItems, bill cancellation or payment reversal.
