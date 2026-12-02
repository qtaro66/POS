# Drawer PostgreSQL security and recovery acceptance

Continues 0225 without changing production behavior. The original eight-case
matrix demonstrated actual PostgreSQL persistence and four HTTPS/mTLS delivery
paths. This slice carries nine security boundaries and two lease recovery paths
through the real database, consolidating the native runner into 19 cases.

## Actual database evidence

Every case creates an isolated owned PostgreSQL 17 cluster, runs real migrations
1-4 and verifies readiness. The existing production Npgsql session factory and
ingestion store execute actual SQL. Controlled PostgreSQL sessions are disabled;
their unused counters must remain zero. No existing database is targeted.

Missing, unregistered, disabled and duplicate certificate registrations and a
Branch mismatch must reject publication with no Central audit row. Plain HTTP
with a spoofed forwarded-protocol header must fail before persistence. Redirects
must not be followed or marked delivered. Wrong ACK Branch/hash cases commit the
original audit in PostgreSQL but retain the Branch publication, then recover via
an identical replay returning AlreadyAccepted with one logical SQL row. Persisted
content/hash and immutable Branch physical/financial/order/print fingerprints are
checked, rather than treating an HTTP response alone as storage evidence.

Expired lease acceptance verifies no early reclaim, exact-expiry reclaim, stale
confirmation rejection and one acknowledged SQL audit. Cancellation acceptance
holds a response after the actual SQL commit, cancels the publisher, reopens the
Branch command store and retries only after expiry. The same logical evidence
must be accepted once and replayed without physical side effects. Synthetic
seeding and clocks do not invoke a printer or drawer transport.

## Evidence and operating boundaries

The canonical matrix has 19 real-PostgreSQL cases. Exactly 14 additionally use
real loopback HTTPS/mTLS. The original four storage cases and HttpRejected have
RealLoopbackTls=false; no report may infer TLS merely from the presence of a real
database. Protocol checks validate every canonical identity and the mixed matrix.
The strict saved-report reader and clean-commit provenance rules remain required.

Run the full native matrix explicitly using the instructions in
[manual-drawer-postgres-acceptance.md](../testing/manual-drawer-postgres-acceptance.md).
The normal verification gate builds the host and runs offline protocol checks;
it does not claim to execute native PostgreSQL acceptance in default CI. Missing
binaries, native failures, timeouts, false flags and partial plans fail closed.
Raw diagnostics, certificates/keys and disposable databases are not artifacts.

PostgreSQL lifecycle ownership, pinned optional Windows runtime bootstrap and
test-only loopback database settings remain as described in 0225. This is local
software acceptance, not production role/certificate provisioning, external
connectivity, backup/restore, crash durability or physical D13 acceptance.
Physical Unknown must never authorize automatic physical retry (D04.8/D13).
Publication retries are independent of mechanical drawer outcomes (D12.5/D12.7).

Branch schema remains 38 and Central migration 4. No production source, contract,
dependency, default feature flag or business decision changes. D21.3 explicit
user approval is required before merge for security and verification work.
