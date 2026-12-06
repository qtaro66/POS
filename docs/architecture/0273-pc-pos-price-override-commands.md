# Accepted-line price override boundary

D01.2 confirms PC POS-only price replacement before PaymentPending, fresh active-employee
OverrideItemPrice PIN, nonnegative values including zero, optional reason and immutable
master/old/new price attribution. The accepted-line backend implements that boundary
without changing captured Master Data, other lines or previous production/payment history.
The line's base-item unit price changes for all active quantity; captured Option prices,
line/bill discount requests and session rates/policy stay intact. BillCalculator derives
new applied discounts and totals. No order resubmission, print retry or stock/drawer work
is produced. The UI editor and unsent-basket approval are later slices of the same rule.

Existing authenticated Central permission delivery adds optional OverrideItemPrice=false,
independent of all other capabilities. Branch verifies fresh active PIN before consulting
the latest local flag, rechecks inside its immediate transaction and before new writes
commit. Requester/initiator come from login claims and approver from PIN verification.
A replay still needs fresh authorization; owner GET remains PIN-free. No PIN is part of
commands, receipts, audit, snapshots or cloud facts. Offline revocations are limited to
the latest snapshot the Branch could synchronize under D11.

Schema 48 adds immutable price_override_commands plus master_unit_price on order_lines.
Pre-override schema 47 valid lines contain their original captured catalog price, including
transferred fragments; migration preserves that recorded baseline rather than re-querying
today's catalog. New root inserts capture their authoritative submitted price, and a
trigger protects non-null master values. TransferItems explicitly inherits source master
price while retaining the effective overridden price and splitting existing discounts.
Missing/corrupt master origin stops both override and transfer commit atomically, with no
silent backfill at command time. Legacy print-only initialization creates no ordering
objects merely to satisfy readiness. Layout checks require the new table/columns.

An accepted mutation writes effective price, session version, immutable full calculation
snapshots with separate requested/applied line/bill discount states, receipt/hash, actor/reason audit, cloud event and shared receipt in one transaction.
Exact retries return the original receipt even after subsequent changes; request namespace
conflicts cannot change ownership or body. Owner-scoped ReadOnly recovery filters first,
checks snapshot-derived totals and actor/receipt correlation, and never reads today's price
to rebuild old evidence. Hashes detect corruption but do not authenticate an administrator
rewriting a database. Generic audit normalizes empty optional reason to null. The appended
OverrideItemPrice action preserves previous enum numbers and is recognized by POS cash
history. Compatible Central/shared readers must precede emission of new action facts.

Tests exercise replacement/zero, independent permission publication/cache restore/revocation,
PIN wait/commit races, identity/role/HTTPS/strict contract, stale/locked/inactive targets,
namespace conflicts and exact/concurrent replay, rollback/overflow, owner privacy/corrupt
immutable evidence and missing correlated audit/receipt. Migration is additive/idempotent;
master capture and trigger protection are checked for new/existing lines. Real SQLite
integration follows override through partial transfer, replacement, return and another
override, keeping original master 100 across fragments. Discount caps recalculate as base
price drops/rises while requested 200 persists; cash captures the final price/totals and
history includes immutable override events. Original production and other accepted lines
remain unchanged. No hardware is contacted.

The handoff requires complete clean-commit verify.ps1 -Quiet plus existing hardware-free
Edge discount/transfer regressions on that commit, because shared schema and transfer
insertion changed. No price-editor browser acceptance is claimed before that UI exists.
D21.3 explicit approval is required before merge for public contracts, schema 48 migration,
monetary behavior and PIN/permission security. Back Office/Stock add-on boundaries remain.
