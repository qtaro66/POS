# Home cancellation targets and settled-action freshness

D18.5 requires Home operational work to open its target. Cancellation rows now
offer a read-only link into the existing Tables split view, using the original
validated request's tableSessionId. Clear prior floor/status filters and table
workspace mode, focus Tables, hide the previous detail immediately, and read a
fresh active-session list before reading the exact original session detail.
Never substitute a session by tableId: a closed/reopened table is a different
target. A missing original session shows not found; a failed read shows unknown
with previous financial data hidden. Opening a target issues no business command.

The shared read coordinator uses independent list/detail epochs and aborts to
discard superseded responses, including transports that ignore cancellation.
Recheck the list epoch after notifying subscribers, since a subscriber may dispose
the owner synchronously. Disposal disables action-triggered refresh and explicit
target navigation. Only an explicit mount refresh reactivates a coordinator,
preserving React StrictMode cleanup/remount behavior.

After every attempted inspection, production recording, confirmation or rejection
settles, invalidate and refresh active tables, selected detail and freshness reads.
This also applies to unavailable/thrown responses: the Branch may have committed
before the reply was lost. No mutation is retried automatically. The callback
belongs to the controller that issued the command. Leaving Home alone does not
dispose the parent, so the live Tables view still refreshes. Locking or replacing
the client disposes the old controller; its late command cannot reactivate old
reads or refresh the replacement owner's state. Queue rows/forms/messages remain
subject to their existing reader/command-port ownership and in-flight guards.
Target navigation is disabled during an in-flight queue command. Cancel and
read-only queue refresh do not claim that a mutation occurred.

This adds no production endpoint, wire contract, schema, migration, PIN prompt,
permission, quantity rule, automatic confirmation/rejection or Stock dependency.
Existing D06 transitions and D18.4 lock/relogin behavior remain authoritative.
Read refresh failure cannot turn an accepted command into an unknown outcome.
The view remains a snapshot; continuous cross-terminal push updates and durable
queue-command recovery are outside this slice.

## Validation

- Coordinator tests cover fresh target reads, immediate stale-bill hiding,
  missing/reused sessions, late list/detail responses, read failures, disposal,
  remount, action settlement and synchronous subscriber cancellation.
- UI tests cover focus/filter clearing, original target linkage, selected-detail
  invalidation after accepted/uncertain/thrown actions, completion after leaving
  Home, replacement-client isolation, busy navigation, Cancel and callback errors.
- Run `pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeCancellationTarget.ps1` for
  fourteen native Edge cases, with reports under ignored `.handoff/` only.
  Real BrowserTest Branch workflows prove full confirmation and rejection plus
  a committed rejection whose reply is replaced by 503. Missing/reused sessions,
  failed/late reads and private payload extras are explicitly transport-injected
  client evidence, not claims of real table closure/reopening. SQLite reads are
  read-only; all fixture writes use existing Branch commands before serving.
  Paid cash, receipts, store/shift, registry and print attempts stay unchanged.
  Read-only/lock cases also preserve complete business/cancellation snapshots.
- Keep native evidence separate from the mandatory clean final `tools/verify.ps1`
  report and remote CI/CodeQL. No physical printer or drawer is contacted.

D21.3: require explicit user approval before Antigravity merges this cancellation
and security-sensitive owner-lifecycle UI integration, even if path detection
does not classify it. Antigravity owns push, PR, remote checks and approved merge.
