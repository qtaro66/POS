# PC POS command-local discount backend

Confirmed D01.1, D05 and D18.3 define line/session discounts before payment, one active
value per level, no required reason, and fresh authorized employee PIN for every change.
The backend exposes set/replace/remove through Branch and owner-scoped frozen recovery.
The editor is deliberately a later implementation step within the existing POS scope.

The Branch SQLite writer serializes a versioned Ordering mutation in one immediate
transaction. It reads existing price/options/policy snapshots, uses BillCalculator for
both before and after, changes only discount projection columns, and appends immutable
request, calculation and actor evidence. The requester/initiator comes from login claims;
the approver comes only from active PIN verification plus the newest local ApplyDiscount
capability. No reusable authorization or PIN persistence is introduced. The capability
is published by the existing authenticated Central permission channel with default-deny
backward compatibility; this does not add a Back Office management dependency or UI.

Schema47 adds discount_commands and immutable triggers without altering historical
production/printing snapshots or creating ordering tables in a legacy print-only DB.
Readiness fails closed when the new table or required columns are absent. Shared generic
receipts reserve request IDs across command types. Exact retries require a fresh PIN but
return their original receipt/approver; GET is owner-only and needs no fresh authorization.
Both read stored evidence rather than recomputing from today's mutable projections.
Recovery verifies internal snapshot/calculation/hash/audit/receipt consistency and never
silently repairs corrupt data. The evidence hash provides corruption detection, not
protection against a privileged database rewrite.

Fixed Requested may exceed eligible base: Applied is capped and Requested persists.
Bill eligibility follows line discounts; empty sessions retain a fixed request at Applied 0.
Existing transfer, payment capture and cash paths consume the projection through the
same frozen BillCalculator snapshots. No new payment, printing, drawer or stock action
is triggered by a discount. ApplyDiscount is appended to the shared action enum to keep
old numeric values stable. Central readers and the POS cash-history whitelist/label must
be deployed compatibly with the new Branch writer.

Validation covers contract boundaries, fresh and revoked authorization, identity/role,
replace/remove and fixed/percentage math, owner recovery and exact replay, locked/stale
sessions, shared-ID conflicts, concurrency, rollback, immutable/corrupt evidence, additive
migration/readiness, permission publication/cache restore and payment/cash history.
Final handoff requires the complete clean-commit tools/verify.ps1 -Quiet gate. These tests
use synthetic SQLite fixtures and simulated cash; no physical devices are contacted.
UI discount mutation and real hardware acceptance are not certified by this backend work.
D21.3 contract/security/payment/schema approval remains required before Antigravity merges.
