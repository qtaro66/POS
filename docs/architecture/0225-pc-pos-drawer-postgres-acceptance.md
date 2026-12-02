# Drawer audit acceptance with a real disposable PostgreSQL cluster

Continues 0224. Real HTTPS/mTLS acceptance previously used controlled PostgreSQL
sessions. This slice adds an explicitly executed console harness with a real
temporary PostgreSQL 17 cluster, actual Npgsql migration/session implementations,
readiness inspection, durable ingestion and network delivery. There is no fallback
to fake storage when binaries, startup, migration or readiness fail.

## Isolated database ownership

The host accepts only a canonical case and an explicit absolute binary directory,
never a connection string or database endpoint. It initializes a fresh GUID-owned
temporary cluster, binds PostgreSQL to 127.0.0.1 on a selected port, creates its own
acceptance database and removes inherited native PG settings. No existing service
or database is targeted. Fsync, synchronous_commit and full_page_writes must stay
on. An empty owned passfile and generated loopback connection settings avoid
depending on user database configuration.

The cluster uses test-only local trust authentication and no database TLS; the
application HTTPS/mTLS boundary is real. These are private synthetic test settings,
not production deployment recommendations. Native processes run hidden; raw
diagnostics remain local and are excluded from reports. On Windows, pg_ctl starts
suspended, enters an owned kill-on-close Job Object, then resumes; the retained
job contains the server even if the host is terminated. Other platforms retain
the foreground server as a direct child for runner process-tree termination.
Shutdown and deletion verify directory nonce and host ownership,
PID/data-directory/port and executable identity before stopping the owned cluster;
an unverified target is retained rather than destructively guessed.

The optional Windows bootstrap downloads a pinned public EDB PostgreSQL 17.12-2
archive, verifies its published SHA-256 and extracts tools to a dedicated owned
cache with reparse/traversal checks. It installs no Windows service or trust root
and adds no binary to Git. Other environments may supply an existing PostgreSQL 17
binary directory explicitly. The actual server version comes from a SQL query.

## Storage and network acceptance

Storage cases execute the real migration executor/catalog through versions 1–4,
the real readiness SQL and actual ingestion sessions. They check accepted versus
identical/conflicting duplicates, immutable audit update/delete rejection,
concurrent deduplication and retained data after an owned server restart. A clean
restart is not a power-loss or backup/restore acceptance test.

Network cases reuse the loopback certificate fixture through explicit actual
store/readiness factories. The harness asserts controlled PostgreSQL is disabled;
unused fake-session counters cannot stand in for evidence. The real Branch
certificate handler/transport, Central authentication/authorization/middleware and
endpoint publish into actual PostgreSQL. Cases cover a lost ACK after SQL commit
and publisher/store recreation, readiness failure/recovery by changing the owned
trigger, immutable conflict retention, and physical Unknown remaining separate
from all three durably delivered audit transitions.

Branch physical/audit/outbox/order/payment/print fingerprints stay unchanged
during publication. Logical physical checkpoints are seeded without a device
transport; no printer, cash drawer or production service is contacted.

## Reproducible evidence

The console host is built by the normal solution gate but is not a test-SDK
project. Explicit native acceptance is like the existing browser-host runs: it
requires operator-supplied local tools and produces separate clean-commit evidence.
The default CI gate compiles the host and runs protocol self-tests without an
external database. It does not execute the native database acceptance; this
handoff requires its separate matching report. An explicitly invoked database
run fails when PostgreSQL is missing rather than skipping or faking storage.

The eight-case runner uses strict canonical selection and a single bounded
sanitized host result. Missing binaries, malformed/duplicate results, false real-
database flags, native failures and partial plans cannot become success. Reports
bind commit/clean state and distinguish four storage-only cases from four real
HTTPS/mTLS cases. Raw PostgreSQL logs, connection strings, keys and temporary
databases are never handoff artifacts.

Branch schema remains 38 and Central migration 4; no production schema, contract,
feature flag or business behavior changes. Production certificate provisioning,
external connectivity, production-role deployment, backup/power-loss validation and
physical D13 acceptance remain separate. D21.3 explicit approval is required before
merge for security/verification changes.
