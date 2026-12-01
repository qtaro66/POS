# Scoped drawer audit publication inspection

Continues 0222 under D04.8 and D12.5. Summary acknowledgement counts alone do not
explain why one request's audit is retained. Add per-request public delivery
evidence to the original requester's history timeline, with separate physical
and publication states, attempt counts, eligibility time and bounded last failure.

## Ownership and integrity

The new GET follows existing Branch/requester/device visibility and does not
introduce manager or cross-terminal audit access. Missing and foreign requests
are indistinguishable. No PIN or new permission grant is needed for reading.
The server selects the authenticated owner's request before validating its
evidence; corrupt foreign rows cannot leak through errors.

Inside a consistent transaction, the existing receipt/actor/profile/physical
state/audit/outbox validator and publication metadata validator are reused. Public
items follow the actual bounded transition chain. Private payloads, hashes,
printer configuration, lease identifiers/owners and raw errors stay server-side.
The browser also checks target identity and the complete physical/publication
contract before rendering. A result for another request cannot replace detail.

## Two meanings of attempts

eventAttemptCount remains zero or one and describes the physical checkpoint.
publicationAttemptCount can grow while retrying the same immutable audit ID.
A successful audit publication cannot change a physical Unknown into Dispatched.
Available time describes stored eligibility, not a countdown or network promise.
A last failure may describe an earlier attempt while a newer lease is active.
Branch clocks and original timestamps are preserved; no monotonic-clock fiction
is introduced.

Observation of an expired lease is Pending without reclaiming it. Only the
existing publisher owns lease recovery/backoff/acknowledgement. The inspection
endpoint and UI cannot create events, send bytes, retry, acknowledge or mutate
metadata. Branch schema 38, Central migration 4, wire contract and default-off
publisher/receiver flags remain unchanged.

## PC POS and validation

Expanding a history row lazily mounts request-bound detail; collapsed rows issue
no inspection request. Refresh hides stale data, cancellation/owner remount and
request matching block late/foreign responses, and legacy unsupported ports stay
explicit. Thai labels distinguish transport rejection, lost acknowledgement and
unavailable transport without displaying private error text. No retry/PIN/device
control is added; the live drawer control remains disabled/Unknown.

Tests cover pending/leased/expired/retry/acknowledged metadata, restart, exact
ownership, corrupt selected evidence without repair, and physical Unknown with
successful audit delivery. HTTP tests cover no-store/GET-only scope and strict
input. Frontend tests cover contracts, lazy reads, failure recovery, target/owner
isolation and physical/publication separation. Existing hardware-free Edge
history scenarios inspect actual request detail after API seeding, reload and
restart, failed detail refresh and employee switch. Fingerprints prove no change
to physical, audit, delivery, financial or printing state during inspection.

No live PostgreSQL, certificate deployment or physical hardware acceptance is
claimed by these local checks. D21.3 explicit approval is required before merge
for contracts and security; physical execution and D13 acceptance remain separate.
