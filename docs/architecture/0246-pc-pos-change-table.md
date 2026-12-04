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
