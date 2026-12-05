# Durable pre-send notice leases and shared printer exclusion

Durable payload/attempt lifecycle and first-byte-aware recovery follow in [0254](0254-pc-pos-transfer-notice-attempts.md).

Continue 0252 with schema 43's transfer_notice_leases. This round implements
durable reservations before sending, not physical dispatch or attempt storage.
No notice worker is registered, no transport/probe is constructed, and notice
status continues to report dispatchEnabled=false. Existing production polling
uses the new exclusion guard so the two queues cannot own one configured printer
simultaneously through their claim APIs.

The additive migration creates a lease table with one row per notice job and
one row per printer, foreign keys to the durable notice/profile, and a unique
nonce. A binding trigger requires a queued job, an active same-branch profile and
the captured station (or the existing Cashier key for a cashier document).
Lease identity is immutable; only expiry may change. Migration does not create
claims, change documents, reset notice states or backfill generic print jobs.
Ordering readiness checks the new structure. Current schema expectations move
to 43 and future-version rejection to 44; old migrations retain their own IDs.

SqliteTransferNoticeLeaseStore opens an existing database in read/write mode,
with foreign keys and synchronous FULL, and does not initialize or create it.
ClaimNextAsync validates caller identifiers and positive duration, then uses an
immediate SQLite transaction to recover eligible expired notice reservations,
select an active profile's queued notice and claim it. Order by captured
creation time and printJobId, with no guessed cross-queue fairness policy.
Claims exclude both existing notice ownership and generic print_jobs leases.
The generic SqlitePrintDispatchStore claim uses the same transaction boundary
to recover expired pre-send notice reservations and exclude any remaining notice
owner before selecting its own work. Independent printers may progress together.

Tokens bind job, branch, routing station, printer, worker, unique nonce and exact
expiry. Renewal requires the original active token, queued job and still-active
matching profile, and returns a token with a later expiry. The old token cannot
release the renewed reservation. Release also requires an unexpired exact token
and queued state. Expiry/reclaim gets a fresh nonce even for the same worker/job,
so a late owner cannot release or renew the replacement. Missing/stale ownership
returns false/null; invalid arguments and storage/cancellation failures propagate.

Automatic recovery deletes only expired reservations whose notice is still
PrintQueued. It never changes any notice status, resets Unknown or dispatches a
payload. Nonqueued reservations remain held for a future explicit recovery
workflow; they are not silently classified as safe before-send. An expired
generic print lease blocks notice claims until the existing generic recovery
logic determines its attempt/first-byte outcome. The notice store never guesses
that outcome or modifies generic attempts.

These are pre-send leases only: no method can mark a notice Dispatching or begin
transport. Before future notice attempts are introduced, recovery must reconcile
their persisted first-byte state under D20 before freeing a printer. Do not
attach transport directly to this reservation API. A future worker must validate
source/profile binding, persist rendered bytes/attempts, renew ownership during
work, enforce shared scheduling and record uncertain results without automatic
Unknown retry. Authorized reprint and hardware acceptance remain separate.

Tests cover migration from 42 without content changes, repeated initialization,
readiness failure, missing DB, invalid arguments/cancellation, printer exclusivity,
independent printers, stable ordering, inactive/foreign profiles, all token fields,
renewal, reopening, expiry boundary, ABA fencing, all nonqueued states, generic
versus notice claims in both directions, and real concurrent claim barriers.
No forced winner or timing sleep establishes race results. Tests assert no print
attempts/spooled payloads and retain existing move/financial evidence.

D21.3 explicit approval is required before merge for schema migration and
printing/security scheduling changes. No API/UI/dependency/CI/business rule or
hardware activation changes are included.
