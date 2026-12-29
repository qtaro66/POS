# PC POS bill cancellation finalization

Requirement D01.3 permits branch bill cancellation only from PC POS with a fresh
Active employee PIN and centrally assigned CancelBill permission. This slice closes
an eligible session as Cancelled, preserving its original identity and history and
making its physical table Available for a new session. It is distinct from CloseTable.

## Eligibility and transaction

Only Ordering can finalize. PaymentPending must first use CancelPaymentRequest;
payment-in-progress, partially paid and completed sessions cannot bypass their payment
or reversal workflows. All effective payments must be cleared first. The current
Branch payment store is cash_sales: any matching cash record blocks cancellation,
even if an inconsistent projection says Ordering. Extend this guard before adding
another confirmed-payment store or reversal representation.

Any remaining item, including a zero-price item, requires D06. Pending inspection
requests block finalization. This command never creates, confirms, rejects or prints
an inspection request automatically. The existing D06 workflow must close those
requests and remove all effective quantities first. Fully transferred historical
zero rows use the existing CloseTable lineage proof. No order line, production
snapshot, payment, bill preview or print job is deleted, repriced or dispatched.

One immediate SQLite transaction checks owner-bound request identity, fresh permission,
expected table version, Ordering, remaining items, open requests and effective payment.
It captures historical line/status/price/quantity fields and zero current payable
amount in immutable hashed evidence, transitions the session, writes one actor audit,
one cloud outbox event and a shared accepted receipt, then rechecks permission before
commit. Storage or permission failure rolls back everything. Competing order submission
and cancellation cannot both succeed.

## Permission, persistence and recovery

The optional schema1 employee-permission field CancelBill defaults false. Central
suppresses it for inactive employees; Branch uses its latest synchronized cache,
including fresh PIN status, for every POST and replay. This does not install a login
permission or inherit another privileged action's permission.

Schema50 adds cancel_bill_commands and no-update/no-delete triggers. Migration from49
is additive and idempotent; ordering readiness requires the new shape. Existing
readiness/version fixtures advance their current-version expectations only. No down
migration is provided. D21.3 explicit approval is required before merge.

POST replay requires the same requester/device and exact normalized command plus a
fresh authorized PIN. It returns the original immutable receipt even after reopening
the same table under a new session. Request IDs cannot be repurposed by another action.
Owner GET is PIN-free, read-only, scoped before evidence parsing, and validates the
hash, stored request/receipt, actors, version/time, audit, cloud and shared receipt.
Foreign/absent IDs return404 and corrupt evidence503 without repair.

## Client behavior

The table workspace offers an optional reason and explicit whole-bill confirmation
with a fresh password PIN. Active items and non-Ordering state disable initiation.
The Branch remains authoritative for effective payments and inspections. Browser
IndexedDB stores exactly one PIN-free command per origin/branch/device/employee in a
separate cancellation journal before POST. It does not clear or submit local baskets.

The form verifies the entire saved command before sending. Reload reads local
state only. Unknown, auth-denied, malformed and unrelated-conflict outcomes
retain the original intent. An explicit GET can confirm acceptance. Only an
exact `CancelBillNotFound` 404 and a matching local read can offer a fresh PIN.
Sending rechecks the original ID, session, version and reason. A known
eligibility rejection or an accepted result can retire only its matching
record. The operator can retry failed local cleanup separately. The accepted
result displays the historical session, table, approver and command ID.

## Validation and remaining boundaries

Tests cover permission defaults/revocation/restore, schema49 upgrade, identity and HTTP
guards, active and zero-price items, all non-Ordering states, pending inspections,
effective payments, provenance corruption, replay/new-session isolation, rollback,
cross-action ID conflict, competing submission, strict client contracts and durable
PIN-free explicit recovery. The original ten Edge cases cover normal cancellation,
lost/unsent responses, restart, denied permission, a competing order, owner isolation,
malformed recovery, active-item and PaymentPending guards. Fixtures are synthetic;
Branch alone writes SQLite and no physical device is contacted.

This is the safe finalization step, not automatic orchestration of all active lines
into D06, a reversal/refund feature, central cancellation or Stock/Back Office work.
Architecture0279 adds branch-wide read-only search/detail for this immutable unpaid
cancellation evidence; the owner-only command recovery endpoint remains unchanged.
The full cancellation runner has 31 cases. Seven cover
[cancellation read recovery](0333-pc-pos-cancellation-read-recovery.md)
and fourteen cover [adjustment command recovery](0338-pc-pos-adjustment-command-recovery.md).
Run the full bill suite on the same clean commit as the verification gate.
Keep the existing draft price and payment cancellation / close table regressions
from the cancellation read guide. D21.3 requires explicit user approval before merge.
