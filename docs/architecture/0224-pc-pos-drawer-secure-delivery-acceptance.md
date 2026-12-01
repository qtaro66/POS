# Manual drawer secure delivery acceptance

Continues 0223. Previous controlled-HTTP tests verified contract, durable store and
lost-ack semantics. This acceptance slice exercises the network boundary itself:
real loopback Kestrel HTTP/HTTPS, synthetic certificates, the production Branch
certificate handler and audit transport, Central certificate authentication and
authorization, HTTPS middleware, actual ingestion endpoint and ingestion store.

## What is real and what is controlled

The Branch uses isolated SQLite with a retained manual drawer event. The client
handler is created by BranchCertificateHttpHandlerFactory; redirects remain off.
A test-only trust callback trusts the generated fixture CA and still verifies
the server name. It never accepts arbitrary server certificates or changes the
machine trust store. Central verifies client certificate chain and the actual
certificate registry/authentication policy, not an injected claims principal.
Listeners bind loopback ephemeral ports only; no printer, cash drawer, remote
host or production credential is used.

PostgreSQL transaction sessions and readiness are controlled. The actual Central
ingestion store commits into a staged transactional fixture before acknowledging.
This proves application durability ordering/idempotency through real HTTPS/mTLS,
not a deployed PostgreSQL migration or production database durability. Branch
physical-event/audit/outbox, order, payment and print fingerprints must remain
unchanged while publication metadata advances or remains pending.

Synthetic CA/client/server keys exist only for the fixture. Temporary certificate
files are guarded and cleaned up; raw test logs and certificate material never
become handoff evidence. There is no production TLS bypass or configuration change.

## Acceptance matrix

Delivery recovery covers durable Central acceptance followed by a lost response,
identical retry after Branch restart, unready Central retention/recovery, conflict
retention, and cancellation/expired or stale publication leases. One logical audit
is retained centrally and a retry cannot create a physical drawer attempt.

Security cases cover missing, unregistered, disabled and duplicate certificate
registrations; certificate Branch versus envelope mismatch; real HTTP rejection
even with X-Forwarded-Proto claiming HTTPS; redirect refusal; and wrong Branch/hash
acknowledgements. Rejection must leave the audit retained and must not acknowledge
or modify physical state. The HTTP rejection case is reported as HttpRejected,
not a successful TLS transaction.

## Runner and evidence

Use `pwsh tools/Test-DrawerSecureAcceptance.ps1 -ListCases` to inspect canonical
case names, then run the same script with `-ReportPath .handoff/<branch-directory>/secure-acceptance.json`.
The fixed allowlist rejects unknown/duplicate/noncanonical case selection. Each
case must produce exactly the expected test result; zero-test, skipped, malformed
or failing native runs cannot become success. The report binds commit, clean-tree
state, selected/attempted cases, outcome and transport/storage test boundaries.

Only sanitized bounded evidence is written beneath the ignored handoff root,
atomically as UTF-8/LF with UTC timestamps. Raw process output is captured rather
than published; temporary test result files are guarded and removed. Existing
reports are not silently overwritten. Protocol self-tests cover rejection and
sanitization and run through verify.ps1 alongside the actual .NET tests.

A final handoff requires the full clean-commit verification gate and a matching
completed acceptance report. Iteration reports from a dirty checkout are not final
evidence. Actual CodeQL remains CI-owned. Branch schema 38, Central migration 4,
publisher/receiver flags, contracts and business behavior are unchanged.

Real deployment certificate provisioning, external connectivity, PostgreSQL
migration/backup acceptance and physical D13 validation remain separate. This
suite neither enables manual opening nor supplies an automatic retry of Unknown.
D21.3 explicit approval is required before merge for security/verification changes.
