# Drawer PostgreSQL resilience and branch isolation

Continues 0226. Add seven native acceptance cases to the preserved 19-case
baseline, for a consolidated 26-case plan: eight storage cases, one deliberately
plain HTTP rejection case, and 17 real loopback HTTPS/mTLS cases. Every case uses
its own real PostgreSQL 17 cluster and actual production Npgsql implementations.

## Transaction and branch boundaries

TransactionRollbackRecovery uses the production transaction session to insert
without commit, checks invisibility from a separate connection, then disposes the
session and verifies rollback before a successful idempotent retry. A committed
row count alone cannot stand in for transaction visibility and rollback evidence.

ConcurrentConflictRetention races two valid contents for one identity. Exactly
one is accepted; the persisted winner determines which other requests are
duplicates and which are conflicts. Its stored content/hash must remain unchanged.
ConcurrentBranches reuses the same request ID under two valid branch-qualified
audit identities. Concurrent deduplication must preserve two correctly attributed
logical rows. CrossBranchConflictIsolation verifies that a conflict for one branch
cannot change either branch's already committed evidence.

## Actual service interruption

DatabaseOutageRecovery stops only the fixture-owned PostgreSQL server and sends
an authenticated publication over the real application network boundary while the
database is unavailable. The publication must remain unacknowledged. An owned
finally block restarts the server; readiness recovery and an identical retry must
deliver the audit once. Test lifetime/ownership and bounded native deadlines remain
unchanged; no existing database service is stopped.

DatabaseRestartAfterLostAcknowledgement commits actual SQL but loses the HTTP
ACK, restarts PostgreSQL, then recreates the Branch command store and replays the
same payload after backoff. Existing SQL evidence must remain immutable and the
result be AlreadyAccepted. CrossBranchReplayRejected first persists legitimate
evidence, then changes the synthetic certificate registration to another branch;
replaying the original payload must be forbidden without altering durable rows.

The network cases verify migration/readiness, disabled fake-session usage and
unchanged Branch physical/financial/order/print fingerprints. No device transport
is instantiated; publication recovery never authorizes a physical retry.

## Evidence and limits

Use the current full plan in
[manual-drawer-postgres-acceptance.md](../testing/manual-drawer-postgres-acceptance.md).
The strict report protocol distinguishes the 17 TLS and nine non-TLS cases and
requires actual PostgreSQL flags, canonical identities and exact clean-commit
provenance. Earlier focused plans remain usable as focused evidence, but do not
prove the current 26-case matrix. Default CI builds the host and runs offline
protocol checks; native execution is separately invoked with explicit local tools.

These tests cover software interruption/restart, not power-loss, operating-system
crash, backup/restore, production database-role deployment or external connectivity.
They do not settle the deferred backup specifications in D12.8 or replace physical
D13 acceptance. Test-only local database trust and TLS settings remain as in 0225.

No production source, schema, HTTP contract, dependencies, business rules or default
feature flags change. Branch schema remains 38 and Central migration 4. D21.3
explicit approval is required before merge for security/verification work.

Windows may temporarily retain fixture files after server shutdown. Cleanup now
retains the nonce/host ownership marker until database and diagnostic files are
removed, retries transient IO failures for at most 30 attempts with 200 ms waits,
and revalidates ownership on every attempt. Missing or mismatched ownership is
not repaired or bypassed. Unverified leftovers are retained rather than selected
from a scan for deletion; the final matrix requires successful owned cleanup.
