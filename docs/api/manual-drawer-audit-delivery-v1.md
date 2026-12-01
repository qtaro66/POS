# Manual drawer audit delivery v1

This dedicated companion channel publishes immutable ManualOpen audit evidence.
It does not dispatch a drawer command or replace the ordered financial cloud
event stream. Audit retries keep the same ID and content; they never retry a
physical operation. No financial branchSequence is allocated by this channel.

## Central ingestion

POST /api/v1/manual-drawer-audits

The receiver is disabled by default through CentralManualDrawerAudits:Enabled.
Enabling it requires Central cloud ingestion, BranchCertificate mTLS and Central
PostgreSQL configuration. HTTPS is enforced in middleware before redirect and
authentication; the authenticated trusted Branch must match the envelope.
Only JSON without query parameters is accepted, with a 64 KiB body limit.

The exact case-sensitive wrapper fields are schemaVersion=1, branchId, auditId,
contentJson and contentSha256. Duplicate/alias/missing/unknown fields are invalid.
contentJson is the original PascalCase ManualOpen audit JSON, not a re-rendered
current profile. Its uppercase SHA-256 must match its exact UTF-8 bytes. Nested
receipt/request identity, actor IDs, UTC timestamps, kind, status/count and the
derived audit ID are checked; no PIN, reason, profile, endpoint or pulse fields
are permitted. See ManualDrawerAuditEnvelope for the strict wire parser.

After durable PostgreSQL commit, 200 returns exactly schemaVersion=1, branchId,
auditId, contentSha256 and status Accepted or AlreadyAccepted. Duplicate identity
with identical content is safe; conflicting content returns 409. Missing trust
is 401/403, invalid JSON 400, wrong content type 415, oversized body 413, and
unready/unavailable storage 503. Responses use Cache-Control: no-store.

## Branch publication

BranchManualDrawerAuditDelivery:Enabled defaults to false. Enabling requires a
canonical BranchId, CentralOrigin as an HTTPS origin, enabled Branch ordering
with an absolute database path and the existing Branch mTLS handler. The concrete
handler disables redirects. RequestTimeout is bounded to two minutes, the lease
must be longer and at most ten minutes, and retry backoff is bounded to one hour.
The disabled default registers no audit worker/client/writer.

The publisher validates retained evidence before leasing an audit row. It checks
the bounded acknowledgement's exact fields, schema, Branch/audit identity, hash
and accepted status before marking delivery. Missing, invalid, lost or rejected
acknowledgements retain the row. Expired publication leases may be retried with
the same immutable audit ID; stale workers cannot confirm another lease. No
audit/outbox row is deleted after time or after acknowledgement.

## PC POS observation

GET /api/v1/ordering/manual-drawer/audit-delivery

Complete provisioned PcPos identity scopes the read to the authenticated Branch,
original requester and device. No PIN, query or body is accepted. The queue flag
and publisher flag do not affect read availability. A 200/no-store response has
schemaVersion=1, branchId, asOf, pendingCount, leasedCount, deliveredCount and
nullable lastDeliveredAt. Pending includes leased rows; counts represent audit
transitions, not opening requests. No private delivery/lease/payload data leaves
the Branch. Invalid query/body is 400, foreign roles 403 and corrupt storage 503.

This status is not a network health check or proof that a drawer opened. The UI
only refreshes evidence. D21.3 approval is required before merge for contracts,
security, printing-related evidence, migrations and verification changes.
