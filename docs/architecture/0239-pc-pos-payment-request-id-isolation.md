# Payment request ID isolation across cash and cancellation

Cash settlement stores its replay result in `cash_sales`, while cancellation
uses `command_receipts` and `cancel_payment_requests`. Cancellation previously
checked only the latter stores. A successful cash request could be rebound to
cancellation of another pending table in the same branch, giving two different
operations the same branch/request identity.

Before recording any cancellation binding or rejection, the application checks
for a cash request with that branch/request ID inside the existing serialized
transaction. A collision returns the non-receipt `RequestIdConflict` response.
No cancellation receipt, binding, audit, outbox or table update occurs. Original
cash results remain replayable. The reverse direction already checks command
receipts before cash settlement; regression tests retain that behavior.

API tests exercise cash-first collisions against completed, another pending,
and missing sessions, repeated conflict and unchanged cash replay, cancel-first
collision against a different table, and concurrent cross-table cash/cancel
requests sharing an ID. Exactly one action can acquire the ID. Persistence tests
verify restart and branch isolation: another branch's cash ID does not block a
valid cancellation. All data is disposable and synthetic.

No schema, wire version, permission or physical transport changes are needed.
The query uses the cash primary key. D21.3 requires explicit approval before
merge for payment correctness. The final clean commit must pass the full gate.
No physical hardware outcome is claimed.
