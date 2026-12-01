# Scoped manual drawer history workspace

Successor: [0222 audit publication](0222-pc-pos-manual-drawer-audit-delivery.md)
adds opt-in delivery and scoped acknowledgement counts. Physical opening remains
disabled; the history behavior below stays read-only.

Continues 0220 under D04.8. The durable request queue now has a discoverable,
read-only PC POS history and recorded transition timeline. This lets the original
requester inspect accepted requests after reload or Branch restart without
knowing a request UUID or making another opening request.

## Ownership and evidence

History uses the existing status visibility boundary: authenticated Branch,
requester and device must all match the immutable request ledger. It does not
introduce another permission, a manager audit report or cross-terminal access.
PIN authorization still belongs to queue submission. History never calls PIN
verification and is available independently of the queue acceptance flag.

Each selected item passes the existing receipt, actor, profile/hash, lease,
audit and dedicated sync-outbox consistency checks before public projection.
Only public receipt/status/count/timestamp fields leave the Branch. A selected
corrupt row makes the read unavailable; foreign-owner rows are neither exposed
nor repaired. Schema remains 37 and no migration or event-state mutation occurs.

The cursor reuses the existing strict evidence cursor codec with a distinct
ManualDrawerHistory scope and binds authenticated owner, limit and schema cookie.
It fixes page membership at a high-water row boundary. Event outcomes may change
between reads; refresh begins a new membership sequence. Timeline order follows
durable append order, preserving original timestamps rather than rewriting them
when the Branch clock moves backwards.

## PC POS behavior

System Status shows only this employee's requests from this device. It supports
refresh, bounded next-page reads and expanding the stored transition timeline.
An owner change remounts the view; pending reads are canceled or ignored and
stale responses cannot restore the previous owner's records. Refresh and failed
reads clear stale evidence. Malformed/contradictory/foreign data stays unavailable.
Older clients or services without the port remain explicitly unsupported.

The view has no PIN form, queue submission, retry or physical test action.
Unknown is explained as uncertain with no automatic resend; Dispatched remains
recorded transport evidence rather than proof of physical opening. Existing
readiness still reports commandAvailable=false and hardwareStatus=Unknown, with
the live manual-open control disabled. No production adapter/worker or dedicated
sync-outbox publisher is added.

## Hardware-free validation

Persistence tests cover paging/restart/high-water inserts, exact ownership,
cursor scope/limit/schema changes, invalid limits, valid terminal timelines and
selected corruption while preserving original database bytes/business state.
HTTP tests cover identity, queue disablement, no PIN calls, strict query/body
boundaries and generic corruption errors. Frontend tests cover contracts, GET-only
requests, timeline consistency, paging, failure, cancellation and owner isolation.

Run `pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerHistory.ps1 -ReportPath .handoff/<branch-directory>/edge-history.json`
on a clean validated commit for real Edge evidence. The disposable fixture seeds
22 synthetic requests through the existing Branch API, then fingerprints all
drawer/order/financial/printing sources before read-only UI work. Flow, reload,
Branch restart, failed source and employee isolation cases verify no additional
business writes or device I/O. Explicit screen locks may revoke authentication
sessions; they are counted separately from history/queue commands. No browser
writes SQLite directly and no transport is
registered. Full `tools/verify.ps1 -Quiet` remains the handoff gate.

D21.3 explicit user approval is required before merge for contracts and security.
Device acceptance and any eventual physical execution remain separate and need
explicit operator confirmation.
