# Durable manual drawer audit publication

Successor: [0223 delivery inspection](0223-pc-pos-drawer-delivery-inspection.md)
adds request-bound read-only diagnostics without changing this publisher or its
default-off flags.

Continues 0221 under D04.8 and the D12 outbox retention principles. Offline
ManualOpen audit rows previously had no publisher. This slice adds their durable
Branch-to-Central companion delivery, default-disabled composition, and scoped
read-only PC POS delivery evidence. It does not enable physical drawer opening.

## Two independent operations

manual_drawer_events and its physical attempt/checkpoint remain unchanged. A
transport uncertainty is still Unknown and is never automatically retried.
Publishing its immutable audit is a separate idempotent operation: losing a
Central acknowledgement safely resends the same audit ID/content. This cannot
create another drawer event or pulse and cannot alter payment/print state.

The dedicated channel is analogous to closing-report companions. It is not an
unsupported event inserted into cloud_sync_outbox and does not claim to complete
or replace the D12.7 ordered financial branchSequence stream. Central retains
individual transition evidence, rather than inferring a mechanical opening or
building a manager-wide UI. Back Office and Stock remain separate add-ons.

## Storage and durable acknowledgement

Branch schema 38 adds manual_drawer_delivery metadata beside the immutable audit
outbox. Migration backfills existing rows; an AFTER INSERT trigger creates new
metadata in the originating audit transaction. The publisher uses bounded unique
leases, records attempts/backoff and confirms only a matching durable Central
acknowledgement. Expired publication leases are recoverable; stale completions
are rejected. Acknowledged metadata and source audit/outbox rows are retained.

Central PostgreSQL migration 4 adds an immutable dedicated audit table keyed by
Branch/audit identity. Parameterized inserts and exact duplicate comparisons
protect idempotency. The store commits before Accepted/AlreadyAccepted returns;
conflicts do not overwrite stored evidence. Readiness checks the migration ledger,
required column types/nullability, primary key and enabled immutability trigger.
Existing migration files remain unchanged.

## Security and operational boundaries

The strict shared wrapper validates the exact original content/hash and nested
ManualOpen contract. Central's authenticated mTLS Branch must match it. HTTPS
middleware runs before redirects/authentication; request/body limits and generic
errors are enforced. The publisher uses the existing certificate handler with
redirects disabled, exact HTTPS endpoint, bounded deadline and strict bounded ACK.
No PIN/private printer configuration is published or logged.

Both sender and receiver default off. Deploy Central migration 4 and check
readiness before opting in its receiver; let the Branch schema 38 migration
complete before enabling the publisher with the matching Branch identity and
existing certificate configuration. Invalid enabled settings fail startup.
Turning acceptance or delivery off does not delete evidence. Central 409s remain
retained and require diagnosis; they never justify changing an immutable audit.

The PC POS shows this employee/device's pending audit total, leased subset,
durably acknowledged count and last acknowledgement time. It distinguishes audit
record counts from drawer requests and physical outcomes. Owner changes and failed
reads clear prior evidence. It exposes no send/retry/physical control.

## Hardware-free validation

Tests cover schema 37 preservation/backfill/atomic enqueue, scoped counts,
corruption, competing/expired leases, capped retries, lost ACK/restart, strict
wire/ACK parsing, durable Central duplicate/conflict behavior, migration/readiness
contracts, mTLS composition and HTTPS order. UI/client tests verify GET-only,
ownership, errors and count consistency. Edge history cases now also verify
delivery counts after API seeding, reload/restart, failure and employee switch;
read-only fingerprints include delivery metadata. Queue and readiness regressions
remain separate. Explicit screen locks may revoke sessions but do not write
business history.

Automated storage tests use isolated SQLite and controlled PostgreSQL session
contracts; they do not claim a deployed PostgreSQL migration or physical hardware
acceptance. Actual deployment readiness, real certificate provisioning and D13
device acceptance remain operational checks. No physical adapter or drawer worker
is registered by this change. D21.3 explicit approval is required before merge
for schema 38, Central migration 4, contracts/security and verification changes.
