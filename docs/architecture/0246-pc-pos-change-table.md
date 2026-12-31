# Move an editable POS session to a registered available table

Follow-up: [0249](0249-pc-pos-change-table-notice-outbox.md) adds atomic notice
event/outbox storage and status reads in schema 42. This decision retains the
original schema-41 implementation scope for historical context.

D03 confirms ChangeTable on PC POS before payment lock: retain tableSessionId,
items and discounts, move currentTableId to an Available destination, and free
the source. D18.2 uses the current active employee without a repeated PIN.
Expose the existing domain transition through application, SQLite, HTTP and POS
controls, with a reason and explicit source/destination confirmation.

Schema 41 adds branch/request-bound change_table_requests. A serialized
transaction checks the session version/state, current destination registry and
availability before persisting one domain transition, audit, Cloud outbox and
receipt. Rejections bind their original request too. JSON binding includes the
identity, timestamp, destination, reason and version, so altered replay cannot
retarget a previous command. Shared cash request-ID protections still apply.
Migration is additive/idempotent; ordering readiness reads the new binding table
without repairing it. Mechanical current-schema expectations move to 41 and
future-schema rejection to 42. Central schema stays unchanged.

Destination lookup is strict and uses the active master-data registry rather
than the session's frozen catalog. No registry means no move; the older
OpenTable compatibility path remains unchanged. Allow moving out of a source
removed from a newer registry. Retain all frozen session financial/catalog data,
order lines and historical print/preview snapshots. New order snapshots use the
new current table; no old print job is rewritten or resent.

The global UI journals exact bytes before POST and requires destination/reason/
version-bound confirmation. Available destinations are hints; Branch rechecks
inside the transaction. Refresh invalidates stale destination choices. A move
preserves saved local drafts because their owner/session/catalog binding stays
the same. An unresolved move blocks another move, survives reload, and belongs
to the original employee. Explicit status recovery and a second status check
before a same-body unsent retry reuse the existing journal protocol. Accepted
receipts must bind the original session, Ordering and next version.

Tests cover frozen policy/items/production history, active-registry changes,
removed source, unknown/same/occupied destination, all noneditable states,
concurrent sources targeting one destination, restart/replay conflicts,
rollback, migration and readiness. UI tests cover confirmation binding, draft
preservation, storage/registry failures, global recovery, explicit retry, owner
isolation and malformed receipts. Real Edge cases exercise move with existing
orders, lost/unsent acknowledgements, Branch restart and a destination occupied
by a second terminal, then settle the preserved bill in cash simulation.

This slice does not implement TransferItems, bill cancellation, payment reversal
or hardware actions. D21.3 requires explicit approval before merge for the schema,
contract and security/payment-related changes. Full final clean-commit validation
and separate browser evidence are required for handoff.

## Reviewing a whole-table move

D03 moves the entire editable session. A station quantity controls notification
only. The choice and confirmation show the same active line numbers, fulfillment,
options per unit and notes as the source. The same line details appear when
[transferring selected items](0264-pc-pos-transfer-items.md). Cancelled lines
and zero balances of fully transferred items are excluded from the move form.

Review the source, destination, reason and each notice quantity before confirming.
The default is the full active quantity for each routed line. An explicit zero
keeps the line in the move and sends zero for that station. Lines without a
station stay visible for manual handling and have no station selection in the
request. Missing routing metadata blocks a new move. The review describes
the requested notices. Check the [notice status](0249-pc-pos-change-table-notice-outbox.md)
separately for delivery evidence.

Each editable visit owns its reason, destination, quantity choices and confirmation.
Switching sessions, losing the source detail, entering payment lock or replacing
the current table, version or active lines discards the form. Returning to the
same table starts a new visit. A retry or refresh of only the availability list
retains the draft reason and quantities for the unchanged source. Select the
destination and confirm again. Any edit retires the previous confirmation.

The journal and last confirmed notice reference remain scoped to the signed-in
owner outside this form. Changing the source cannot retarget a saved command.
The Branch transaction still checks availability and the expected version.
