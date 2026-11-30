# Durable manual drawer event queue

Continues 0219 for D04.8/D04.8.1. The Branch can opt into accepting a protected
manual drawer request, persist its event/audit/outbox atomically and recover
its status. A dispatch coordinator can be tested with an injected fake transport.
No production transport, hosted worker or live PIN form is registered here.

## Acceptance and ownership

The queue POST is disabled by default. BranchOrdering:EnableManualDrawerQueue
enables queue acceptance only; it does not enable physical sending. Every POST,
including a replay, authenticates a fresh permitted active PIN and preserves
requester/device and approver attribution. No reason is required or stored.

Acceptance rechecks the current open store and shift and active Cashier profile
inside the same SQLite transaction. The command cannot choose another printer,
send raw bytes, supply actor identities or override Branch ownership. The event
captures its target and valid pulse configuration rather than consulting current
master data to reinterpret the accepted command later.

An identical request returns its original receipt; changing actors or context
conflicts. QueuedAt is first acceptance time and does not change on replay.
Replay does not require the original shift to remain open because it does not
create another operation. Dispatch must independently recheck the context.
Status reads require the original authenticated Branch/requester/device, no PIN,
and remain available when queue acceptance is disabled.

## Schema 37 and durable evidence

manual_drawer_requests is an immutable idempotency ledger. manual_drawer_events
stores the frozen target, Pending/Dispatching/Dispatched/Failed/Unknown state,
one-attempt count and private lease. manual_drawer_audit is append only and
manual_drawer_sync_outbox stores the same immutable, hashed transition envelopes.
ManualOpen identifies this operation separately from receipts and cash movements.

All evidence for one transition commits atomically. Identity, terminal-state,
ledger/audit and outbox guards prevent silent rewriting. Reads validate stored
types, receipt/actor/profile agreement, hashes and transition evidence; corruption
is unavailable rather than repaired. No PIN, raw exception or private target
configuration is included in public receipt/status or synchronization envelopes.

The dedicated synchronization outbox has no publisher in this slice. It does
not insert an unsupported event into the existing financial cloud sequence,
claim central acknowledgement or change payment/expected-cash state. Schema
36-to-37 migration preserves existing jobs, attempts, receipts and foreign keys.

## One send checkpoint, no automatic retry

Claiming uses a unique bounded lease. Before any transport invocation, Begin
checks the lease, open store/shift and matching active frozen configuration in
one transaction, then commits Dispatching and attempt count 1 with evidence.
Changed context/configuration fails without sending.

Once the durable checkpoint exists, any exception or cancellation from sending
is conservative Unknown. A successful injected send becomes Dispatched only
after its terminal result is durably recorded. Failure to confirm that commit
does not become confirmed success. Dispatched is transport evidence, not proof
that a physical drawer opened.

Expired Pending leases become Failed; expired Dispatching leases become Unknown.
Neither returns to the queue. Stale workers cannot complete another lease or
send a second pulse. Recovery runs through the store/coordinator operations;
there is no background timer or production drainer installed by this change.

## Release boundaries

The PC POS readiness response still has commandAvailable=false and physical
hardwareStatus=Unknown. Its control remains disabled. The new opt-in headless
queue API is not an enabled operational drawer feature. Operator confirmation,
D13 device acceptance, a reviewed production adapter/worker, and synchronization
publication remain separate integration work.

Tests use isolated SQLite and fake transports only, including restart, concurrent
workers, expiry, context/config changes, cancellation and terminal persistence
failure. Browser queue cases explicitly opt in to a disposable Branch fixture;
they exercise HTTP acceptance/recovery without a drainer or physical device.
D21.3 explicit user approval is required before merge for schema migration,
contracts, printing and security.

## Hardware-free acceptance

Run `pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerQueue.ps1 -ReportPath .handoff/<branch-directory>/edge-queue.json` on a clean validated commit. The isolated fixture explicitly enables acceptance and grants a synthetic approver permission. Queue, replay, lost-response reload and Branch restart cases recover the same Pending event with attempt count zero, exactly one ledger/audit/outbox row and unchanged original business fingerprints. Reports contain commit/clean-state provenance and sanitized assertions only.

Run the existing drawer-readiness, kitchen-reprint and cash-history Edge suites as regression checks. Their fingerprints now include all four drawer tables, so viewing readiness/history or requesting a kitchen reprint cannot silently create or mutate drawer events. Browser clients inspect fixture SQLite read-only and write exclusively through Branch HTTP.

The store and coordinator integration suites cover schema 36 upgrade preservation, atomic rollback, simultaneous requests, changed context/profile, corrupt evidence, stale/expired leases, fake send failure/cancellation and lost terminal persistence. These checks establish logical durability and duplicate suppression only. `NotSent` is a coordinator-cycle result indicating no transport invocation in that cycle; persisted status must still be read after an uncertain checkpoint commit.
