# Atomic PC TransferItems with confirmed discount allocation

The shared initializer also supports legacy print-only databases (including
version8) without ordering tables. Migration46 adds transferred_quantity only
when order_lines exists; it does not invent missing business data. Reinitializing
the print-only database remains supported, while ordering readiness stays false
until the complete ordering schema is available.

D03/D05/D09 define cross-session item movement and frozen pricing. The user
confirmed quantity-proportional fixed-discount allocation: moved amount rounded
to2 places AwayFromZero, residual retained on the source and original instruction
preserved in audit. Requirements and regenerated reading copy record this rule.
See the [API and recovery contract](../api/branch-transfer-items-v1.md).

The pure domain allocation function conserves the parent requested allocation,
preserves percentage rate and transfers the exact residual on the last move.
BillCalculator remains the authority for eligible-base capping, session bill
discounts, service/VAT and global rounding. Preview reads both sessions, frozen
policies and lines in one ReadOnly snapshot and binds all financial inputs to
the authenticated request fingerprint. Commit recomputes in the same immediate
writer transaction that performs the movement. The preview is never a write,
reservation, lease or permission to skip authentication.

Schema46 stores immutable command/receipt/evidence and per-line original
snapshots/allocations, and adds transferred_quantity to the current projection.
The original row, order batch and production snapshots survive; a destination
fragment has a distinct derived line identity, the original accepted batch and
verbatim option/routing/price metadata. Empty source rows remain Active with0
current quantity and proven transferred quantity, rather than being mislabeled
Cancelled. Detail exposes transferredQuantity when nonzero. Empty sources remain
Ordering until an explicit CloseTable. The close guard recognizes only transfers
fully accounted by immutable lineage, preserving rejection of inconsistent zero
rows and fake markers. Cancellation reservations operate on the current fragment
identity and prevent concurrent movement.

Both session versions, actor audits and cloud facts advance atomically with the
line projections, shared request-ID receipt, immutable transfer event and notice
outbox. The shared TableSessionAction enum adds TransferItems at the end,
preserving prior numeric values; existing Branch/Central event readers already
validate it through the shared enum. No production-order or stock event is
duplicated. Existing cashier/station document planning, source validation,
leases/spool/retry/inspection/attempts and Unknown-copy/history paths are reused.
Notice preparation also validates the complete immutable transfer evidence and
actor audits. Post-commit print failures cannot undo the movement.

PC UI presents existing editable destinations, per-line moved/notify quantities,
reason, both recalculated bill summaries and a confirmation tied to unchanged
choices. A scoped IndexedDB journal commits the confirmed intent before POST.
Manual owner-only GET or explicit exact-body replay resolves uncertain outcomes
across reload and restart. The PC rereads the complete saved command before
dispatch and compares it again inside the delete transaction. A table refresh
cannot turn a failed local cleanup into an invitation to replay. See
[transfer command recovery](0336-pc-pos-transfer-command-recovery.md).
Definitive state rejection requires a fresh preview. Uncertain conflicts,
storage failures and malformed or missing responses preserve the original
intent. No automatic retry or replacement UUID is generated.

## Reviewing the selected lines

Under D03 and D18.6, two identical item names can represent different orders.
The transfer form numbers active lines in source order. It shows fulfillment,
options per unit, notes and the station next to the quantity controls. The
confirmation keeps those numbers even when earlier lines are skipped. It
shows the reason, moved and available quantities, remainder, and the requested
notice count. Opting out of a station notice is distinct from having no station.
No notice count indicates that a printer has delivered anything.

The Branch preview supplies both bill summaries and the allocation. The client
checks both table IDs, the source item name and the available quantity against
the selected visit, in addition to the existing request and version checks.
It joins the accepted details by source order line ID and gets the notice count
from the bound request. A mismatch prevents confirmation and asks for a refresh.
Editing any input retires the preview even if the cashier restores its old value.
A change to the source table or line snapshot replaces the form and discards
late responses. These resets leave the existing command journal and recovery
controls intact. Branch still rechecks the preview on commit.

## Verification

Evidence includes pure allocation tests; real-SQLite API tests for before/after
totals, policy separation, repeated splits, explicit source closure, destination
cash settlement, concurrency, rollback, migration/readiness, corruption and
authorization; complete POS component regression; and real Edge flow/reload/
unsent/Branch-restart cases. The Edge Flow settles both resulting bills in cash
simulation. The runner reuses BrowserHost's isolated no-delivery fixture mode;
its unused synthetic printer profile creates no transport and TransferItems does
not invoke the ChangeTable-only Unknown simulation hook. No hardware acceptance,
live dispatch, dependency or CI change. D21.3 approval is required before merge.

Cash-history session evidence recognizes and labels TransferItems, including
the normal unchanged table ID of each participating session. The settled
destination's event API and client/parser/view regressions cover these records;
the action must not make an otherwise valid bill history unavailable.

Historical production jobs keep their source table/session and original payload.
This slice does not rewrite historical kitchen documents or introduce an
additional production-history navigation surface in the destination; immutable
lineage and original batch IDs preserve their provenance for existing audit and
future investigation views. Back Office and Stock remain separate add-ons.
