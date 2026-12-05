# POS transfer-notice selections and read-only status

Read-only persisted source preparation follows in [0251](0251-pc-pos-transfer-notice-source.md).

Continue 0249 with POS controls for the existing atomic ChangeTable notice
contract. Schema remains 42. No worker, hardware dispatch, reprint, TransferItems
execution or new business rule is introduced.

The Branch session-detail projection exposes each accepted line's captured
productionStationId, including explicit null for stationless lines. Read the
order-line snapshot, never current menu routing. The client tolerates omitted
metadata when reading older responses, but new move selection fails closed until
the detail is refreshed with complete routing metadata.

Default each active station line to its remaining quantity. Staff can deselect
it or enter an integer from zero through that quantity. Show options/notes and
the staff-check message for stationless lines. Send an explicit immutable
selection list; zero is intentional. Confirmation binds destination, reason,
session/version and the complete active-line snapshot. Appended lines invalidate
confirmation even when SubmitOrder has not changed the table version.

Existing durable command journaling remains authoritative for recovery. Save
the exact canonical bytes before POST; a later selection or menu change cannot
rewrite a pending request. Omitted legacy choices remain omitted on replay.
Recovery stays explicit and employee-bound, including the second GET before
an unsent byte-identical retry.

After a durable accepted result, retain only request/session IDs in
sessionStorage, scoped by service origin, branch, device and employee. Save this
reference before retiring the command journal. Blocked reference storage does
not undo the move or cause a resend; the current view still permits a status
read and explains that its local link could not be saved. The reference is a
convenience link, never authorization or cached print evidence.

The latest-reference panel performs GET only on staff request. It binds strict
status parsing to the original request/session, rejects malformed states,
duplicate jobs/targets and incomplete cashier evidence, and hides stale rows
while refreshing or after client/reference replacement. A known legacy 404 is
distinct from failure. Queued means durable storage; dispatchEnabled=false is
explicitly shown as not printed. PrintDispatched does not assert paper output;
Unknown prohibits self-resend. No print, retry or reprint control is provided.

The table workspace scrolls as its controls grow and retains a usable minimum
height for the order/detail panels. This prevents the notice panel from clipping
payment controls after a status read or a reload. Browser tests click the actual
controls without forced clicks.

Unit tests cover contract bounds, captured routing, confirmation invalidation,
original-byte recovery, manual status reads and owner/storage failure boundaries.
Real Edge cases extend the existing move matrix with station deselection and
subset quantities, actual outbox evidence, reload/employee isolation and final
cash settlement. SQLite evidence is read-only; Branch API remains its only writer.

D21.3 approval is required before merge for the additive API contract and
printing-related UI. Physical delivery and safe worker integration remain a
separate follow-up and are not claimed by these tests.
