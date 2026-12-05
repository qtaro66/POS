# Transfer-notice runtime recovery acceptance

Continue 0256 with composed-runtime recovery evidence for D03 section 4.3.4
and D20.3-D20.4. This is a test/documentation change. Schema remains 44 and both
checked-in polling flags remain disabled. No automatic retry/reprint enqueue,
new business rule, activation or hardware action is introduced.

## Test boundary

BranchOrderingHttpApiTests.TransferNoticeRuntimeRecovery captures a real order
and ChangeTable through the existing HTTP fixture. Synthetic SQLite printer
profiles route to Cashier and KITCHEN-1. Providers use the actual runtime DI,
combined scheduler, hosted printer lanes, stores, preparation and dispatcher.
Every transport descriptor is removed before provider construction and replaced
by an in-memory adapter; renderers/probes are also controlled fakes. No hostname
is resolved and no socket, physical printer or cash drawer is used.

Task-completion barriers establish render, Connecting, first-byte and committed
cycle boundaries. Rebuilt providers use the same database and persisted bytes,
but new worker identities. An injected UTC clock advances only after active
workers stop, allowing lease-expiry assertions without wall-clock expiry waits.
Five-minute synthetic leases keep ordinary timer heartbeats outside the bounded
30-second barrier watchdogs; heartbeat renewal itself remains covered by 0255.
The watchdog is test cleanup, not a change to a production deadline. Blocked
adapters honor cancellation, and cleanup releases barriers even on failure.

Provider disposal/recomposition demonstrates local restart recovery. These tests
do not launch a second OS process, kill a process, reboot Windows or prove crash
consistency of a physical disk. Two simultaneously composed providers use real
SQLite exclusion rather than an in-memory lock shared by the test harness.

## Acceptance matrix

| Scenario | Durable evidence and expected result |
| --- | --- |
| Shutdown during render | No payload/attempt/lease or simulated send remains; rebuilt runtime can send the same queued job once. |
| Shutdown in Connecting | Attempt/payload/lease survive shutdown and an unexpired restart; expired restart resolves to Failed with no resend. |
| Shutdown after first-byte | Dispatching/first-byte evidence survives shutdown; expired restart resolves to Unknown with no resend. |
| Blocked spool, unchanged profile | Restart reuses exactly the stored hash without calling a forbidden renderer; later mutable order/catalog edits cannot rewrite notice source. |
| Blocked spool, changed profile | Restart remains blocked with no render, attempt or transport; immutable spool/source hashes remain unchanged. |
| Two instances, standard queue owns printer | Competing combined cycle cannot send either queue; after release both jobs finish once. |
| Two instances, notice queue owns printer | Shared exclusion also prevents the competing standard worker; after release both jobs finish once. |
| Independent hosted printers | Held kitchen Connecting does not prevent a cashier notice from committing; restart recovers the kitchen attempt and drains its remaining notice without duplicating the cashier send. |
| Cashier-only allowlist | One cashier job commits; both kitchen jobs remain queued until a reconfigured restart, then drain once. |
| Kitchen-only allowlist | Both kitchen jobs commit; the cashier notice remains queued until a reconfigured restart, then drains once. |
| Completion storage fault after send | A synthetic SQLite trigger rejects terminal completion; Dispatching evidence survives and restarted expiry resolves to Unknown without another attempt/send. |
| Disabled restart over cached spool | Ordinary-only composition leaves the notice spool untouched; a later explicitly opt-in provider reuses it once without rendering. |

Shutdown cases assert terminal attempt/outbox status, first-byte evidence, cleared
leases, stable spool hash and zero restart transport calls. Synthetic profiles
capture zero automatic retries, and tests assert no retry allowance for the
expired attempt. They do not establish a policy for enqueueing safe retries.
Two-instance and recovery cases also compare the accepted order snapshot, moved
table, active quantities, command receipt count and transfer event count. A
read-only HTTP status read exposes the recovered notice state with no-store.
An adapter barrier alone never counts as completed delivery: hosted completion
signals are emitted only after the cycle commits its durable result.

## Review and remaining work

No production implementation correction was required by this matrix. The shared
test helper accepts renderer/adapter interfaces so both the prior composition
tests and this recovery suite exercise the same opt-in registration path.
Tests prove storage/lifecycle semantics with synthetic dependencies, not paper
output or production activation. D21.3 review should consider the printing
acceptance evidence; Antigravity retains GitHub ownership and explicit approval
requirements before merge. Hardware acceptance, authorized reprint, retry enqueue
and notice-spool retention remain separate work.
