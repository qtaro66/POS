# Read-only transfer-notice inspection

Continue 0257 with operator-visible evidence for D03 section 4.3.4 and D20.
Add a separate [v1 inspection route](../api/branch-transfer-notice-inspection-v1.md)
so the existing strict notice-status contract remains compatible.

The Branch API owns the query. A single read-only SQLite statement binds
Branch/request/job, counts attempts and selects the latest recording. Only
public job and attempt state/times/safety evidence cross the contract. Validate
state, timestamp, finish and first-byte relationships; malformed or unavailable
evidence fails closed with a sanitized response and never repairs stored rows.
Within-attempt ordering is checked at .NET timestamp precision and the client
retains seven fractional digits when comparing UTC values. No raw diagnostics,
profiles, actors, payloads or lease identity reach the browser.

The POS adds per-job on-demand detail. Client parsing binds the selected request,
session and job and rejects extra/private or inconsistent fields before projecting
an immutable result. Cancellation, refresh, context and authenticated-client
replacement prevent stale evidence from being shown. Stored retry eligibility
does not become a send control. Unknown and physical-output limits stay explicit.

Tests use actual accepted moves, SQLite and the composed SafePrintDispatcher
with fake renderers/adapters. They observe queued, Connecting, Dispatching,
Failed, Unknown and transport-dispatched states, multiple recorded attempts,
private-field omission, guards, same-Branch wrong-parent jobs, missing schema/
database and invalid timestamps without repair. UI/client tests cover strict
parsing, encoded/authenticated GET, cancellation, failed refresh, absence,
context replacement and integration of job-detail controls without auto reads.

Schema remains 44. No activation, migration, commercial rule, retry/reprint
enqueue, automatic recovery, hardware or dependency/CI change is included.
The point projection does not replace a future paged attempt-history design.
D21.3 approval is required before merge for contracts, printing and guarded API
behavior. Fake adapters are software evidence, not physical acceptance.
