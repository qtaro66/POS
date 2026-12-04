# Cash ID ownership across ordering command families

The preceding cancellation guard covered CancelPaymentRequest. OpenTable,
SubmitOrder, RequestPayment and mobile RequestCancellation could still reuse a
successful cash request ID because cash results live outside command_receipts.
Some paths encountered an audit unique-key failure before writing their receipt;
other paths could create contradictory durable rejection records.

The SQLite command transaction now checks same-branch cash ownership when an
initial receipt lookup finds no command receipt. This happens before domain,
audit, sequence, preview or print writes. A second check at receipt persistence
protects callers that bypass that lookup: its exception rolls all earlier writes
back. Both checks run inside the serialized Branch writer transaction and use
the existing cash primary key. Exact cash replay still returns through the cash
store's existing path before this lookup.

A shared application conflict exception is mapped by the existing ordering
middleware to HTTP 409 RequestIdConflict without a durable-result envelope. The
cancellation exception retains its specialized subtype. Authentication, HTTPS,
body limits, role checks, PIN policy and no-store headers remain unchanged.
Wire versions, Branch schema 39 and Central schema 4 remain unchanged.

Eight HTTP cases cover all four command families with otherwise valid and
business-invalid payloads, repeated conflict, unchanged cash replay, no fake
command status, and successful explicit fresh-ID operations. Fingerprints cover
session versions/status, billing policies, receipt/audit/outbox/print/snapshot/
order/cancellation/cash counts, sequence counters and original captured bytes.
A persistence case injects a state write before the final receipt conflict and
proves rollback. Earlier cash/cancel race and restart/branch-isolation tests stay
in the full regression gate. No hardware is contacted.

This does not repair contradictory records produced by older software or create
a universal registry for unrelated command subsystems. D21.3 requires explicit
approval before merge for payment correctness and the shared HTTP error mapping.
