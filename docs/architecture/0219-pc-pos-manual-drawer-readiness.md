# Manual drawer authorization and configuration readiness

Prepares D04.8/D04.8.1 while physical-device work remains deferred. This slice
adds permission synchronization, command-local authorization and read-only
readiness presentation. It deliberately exposes no manual-open command, PIN
grant endpoint, drawer event, pulse transmission or automatic retry.

## Fresh command-local authorization

Schema-1 permission snapshots add optional ManualDrawerOpen=false. Central
projects the flag only for active employees in the authenticated Branch. Branch
restore, revision and revocation rules remain unchanged; omitted flags deny.
Malformed values or ambiguous JSON cannot create permission. A revision applied
while PIN validation is pending must be checked before an Authorized decision.

ManualDrawerAuthorizationService requires complete provisioned PcPos identity,
a validated request/store/shift target and a fresh active authorized PIN for
each invocation. The approver may differ from the logged-in requester. Neither
the session nor its claims change. No reason is required, as D04.8 specifies.
The existing PIN service clears its working buffer; no PIN or reusable grant
is retained in the decision. Cancellation and unavailable sources fail closed.

Authorization is not proof that the store/shift remains open or that hardware
is operational. A future command writer must revalidate both open states inside
its transaction, persist a distinct drawer event/outbox and audit, and preserve
Dispatched/Failed/Unknown semantics. Drawer events remain separate from receipt
jobs; receipt retry/reprint must never cause another pulse. Manual opening is
not a cash movement and must not change expected cash or payment state.

## Read-only readiness

The Branch resolves the current store/shift and active Cashier configuration
under a consistent read. Saved lifecycle evidence, replayed state and relational
markers must agree; corrupt selected data returns unavailable. Missing store,
shift or Cashier printer is a blocked configuration, not a fabricated ready state.

A configured pulse is exactly one ESC p frame, with supported pin selector 0/1.
Raw TCP support and a configured drawer are logical prerequisites. Checking them
never connects to a printer or proves its physical port/pulse compatibility.
Responses expose no host, port, raw command bytes, PIN or credentials.

configurationReady describes only these logical prerequisites. commandAvailable
is always false with CommandNotImplemented in this foundation; hardwareStatus
is always Unknown. A new readiness observation cannot act as authorization for
a later command or override D04.8.1 during the gap between shifts.

## PC POS and evidence

The system-status page shows configuration blockers in Thai and keeps the
lock-marked manual-open control disabled with an explicit unavailable-command
explanation. It collects no PIN and issues only GET refreshes. Foreign,
contradictory or stale data cannot restore an earlier ready observation.

Automated tests cover permission projection/polling/restore/revocation, fresh PIN
behavior, lifecycle and printer validation, safe response parsing and UI owner
changes. Isolated Edge fixtures include a valid Cashier configuration without a
worker or transport; database fingerprints prove viewing does not create jobs,
drawer actions, audits or financial changes. Hardware acceptance remains separate.

Schema stays 36 and no dependency or production printer worker is changed.
D21.3 explicit approval is required before merge for contracts and security.

Successor: [0220 manual drawer queue](0220-pc-pos-manual-drawer-event-queue.md) adds an opt-in headless queue and schema 37. The readiness/UI behavior above remains disabled; no production transport is installed.
