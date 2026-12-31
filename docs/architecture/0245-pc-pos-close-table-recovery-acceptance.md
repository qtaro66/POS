# Empty-table closure across terminals and recovery boundaries

D03 requires explicit PC POS CloseTable with no remaining items or balance and
actor/time/reason audit. An empty session must stay open until an explicit
transition. D18.2 keeps the current active employee as the actor. The schema-40
implementation is unchanged in this slice.

Extend the existing HTTPS Branch / Edge cancellation acceptance runner with ten
close-table cases in a separate browser-close-acceptance.cjs helper. Retain the
18 existing cancellation/cash/closure cases in the default canonical plan so
one final-commit report covers the combined 28-case regression matrix.

The new matrix joins both directions of the close/order boundary, concurrent
close and stale terminal rejection, durable rejected replay, local unsent basket
preservation, replacement-employee isolation, failed status lookup, malformed
session-bound success, request-ID reason conflicts and an unsent request across
Branch restart. Successful close recovery must retire only the original journal
and allow a new session on the same physical table. Original-close replay must
never mutate that replacement session. A malformed acknowledgement is delivered
only after the real API commits; the database is never fabricated by Node.

Transport barriers ensure the intended race ordering. SubmitOrder can leave the
table version unchanged, so the order-wins scenario specifically tests the
server's remaining-item guard rather than treating version checks as sufficient.
Concurrent close permits either request to win and verifies the actual audit
actor, distinct identities and exactly one transition/outbox event. Rejected
commands retain their original durable receipt through replay and reopening.

Browser mutations use the paired authenticated Branch API; disposable fixtures
are seeded by the API process. Node uses readonly SQLite connections; IndexedDB
evidence inspection is readonly. Status failures never authorize retry, reload
never sends automatically, and another employee cannot take over a pending
close. An explicit unsent retry preserves the exact original request bytes and
performs another status read before sending.

The close confirmation helper verifies the table, reason, zero remaining
items and balance, and empty history before submission. CloseUnsentRestart
adds a local draft after the first missing result. On retry the second lookup
still finds no receipt, but the draft blocks the POST. Both local records
remain intact and Branch records no close. After the cashier removes that
draft, a new status check and explicit retry produce two further reads and
one POST with the original bytes. The reopened session remains unaffected.

See [the test matrix](../testing/cancel-payment-browser-cycle.md) for canonical
case names, expected outcomes and invocation. Handoff evidence must bind the
report to the clean final local commit and include the full verification gate.
This is local controlled browser/API/restart evidence, with no hardware contact,
payment provider, Central delivery or power-loss claim. No schema, public
contract or business-rule change is introduced. ChangeTable, TransferItems,
bill cancellation and payment reversal remain separate implementation slices.
