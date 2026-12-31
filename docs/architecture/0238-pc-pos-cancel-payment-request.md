# PC POS cancel payment request and durable recovery

## Basis and scope

D04.1 confirms `PaymentPending --CancelPaymentRequest--> Ordering`, frozen
payment previews, and the prohibition on reopening after received money without
a recorded reversal. D18.2 permits ordinary POS operations under the current
active employee identity. This slice exposes the existing domain transition
through the application, Branch HTTP API, and PC POS workspace in one handoff.
The new endpoint is scoped to provisioned PcPos devices. It does not add Mobile
controls, external payments, partial settlement, refunds or reversal operations.

## Atomic command

`CancelPaymentRequestCommand` checks the table's expected version, pending state
and received-payment evidence inside the existing serialized SQLite transaction.
The accepted transition increments the table version once and creates one audit,
one Cloud outbox record and one durable receipt. Rejections are also durable.
Any write failure rolls the binding, session, audit and receipt back together.
The complete payload identity is bound to the request ID, including rejected
commands. Exact replay survives service/store recreation. Conflicting reuse
returns a non-receipt HTTP 409 and cannot overwrite or expose the old receipt.

Schema 39 adds a branch/request-keyed binding table. Migration 38 to 39 is
additive, transactional and idempotent, with existing sessions/receipts retained.
Current-version assertions in persistence tests move to 39; the future-version
rejection fixture moves to 40. No Central migration or existing payload version
changes. D21.3 requires explicit approval before merge for this schema, contract
and payment change.

## Client behavior

Before cancelling a payment request the operator reviews the physical table,
the number of active lines (not units), and the observed net total. A missing
total is labelled unavailable. Zero remains a valid displayed amount. The
review explains that the order stays on the bill and no refund is issued.
Backing out creates no command. A different location, line history, calculation
or cancellation flag clears the review even at the same version. A change in
observation time alone leaves it intact. Branch enforces the transition.

A cash attempt on this form hides cancellation from dispatch through a receipt
or uncertain result. The current form retains its cash retry or receipt controls.
An insufficient tender has not started an attempt, and a validated cash
rejection releases the local interlock. On reload, a stored cash request for
this session or unreadable recovery storage blocks fresh tender and cancellation
controls. Recovery uses the existing employee and device scoped session storage.
A pending sale for another session does not block this cancellation. This local
check cannot observe another tab or terminal.

Recheck the stored cash request before starting a new cancellation or an
explicit retry. If blocked, preserve any journalled cancellation and allow
status lookup. A missing receipt during cash recovery grants no retry. After
resolving the cash result, refresh the table and check the original command
again. The control hides competing payment controls while cancellation is
unresolved and journals canonical original bytes before sending. It reuses
the existing local database and credential exclusion rules.
Reload lists local entries only. Explicit status checks issue GET only; an
unavailable status never authorizes a retry. Only a second explicit operator
action after `NoDurableResult` may retry, and that action reads status again
before reusing the original POST. Accepted receipts must match the session,
Ordering status and expected next version. Rejected commands refresh the latest
table instead of producing a fresh command automatically.

The current employee must own a pending command. Client replacement unmounts
the old workspace; late results cannot restore controls or refresh the new owner.
The existing recovery panel can display this third command kind without trying
to interpret it as an order basket.

## Preserved evidence and limits

Existing preview snapshots and print jobs remain immutable historical evidence.
Cancellation creates no receipt, cash entry or print job and never operates
hardware. Requesting payment again captures the updated order independently.
Cash settlement selects the preview through the accepted request receipt at the
current table version, rather than sorting timestamps or identifiers. This
prevents an earlier payment preview from winning when two requests share a
timestamp or their IDs sort in reverse chronological order. Ordering readiness
also checks the request-binding and received-cash tables without repairing them.
The only currently implemented received-money store is `cash_sales`; the guard
must be extended before adding any further payment provider or confirmed
payment-line store. All partially paid/in-progress/completed states already fail
closed. Physical testing and external reversal remain separate work.

## Verification

API tests cover authorization, forged identity, HTTPS, schema/version validation,
exact and conflicting replay, stale requests, ordering again, preview retention,
parallel cancellation and both cash/cancellation sequencing outcomes. Persistence
tests cover migration, all disallowed states, received-cash defense, restart
replay, branch isolation, and injected outbox failure/rollback. Client tests cover
confirmation, lost response, reload, explicit retry, owner isolation, wrong
receipt state/version/session, and durable rejection. The final clean commit
must pass the complete repository verification gate before READY.

See [cancellation read recovery](0333-pc-pos-cancellation-read-recovery.md)
for the ten-second read deadline, owner checks and explicit retry safeguards.
