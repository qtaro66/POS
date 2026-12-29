# Accepted-line price override workspace

The nine original Edge scenarios run alongside three
[read recovery cases](0332-pc-pos-order-entry-read-recovery.md) and fourteen
[command recovery cases](0338-pc-pos-adjustment-command-recovery.md).

The live PC POS sent-order workspace implements the accepted-line portion of D01.2
using the existing [price override contract](../api/branch-price-overrides-v1.md).
It does not edit the unsent basket or Catalog. The operator explicitly selects one
active accepted line in an Ordering session, enters a nonnegative base-item unit
price (including zero), optionally adds a reason, then supplies a fresh approver
PIN. This replaces the effective base price for the entire active quantity;
Options continue to cost extra. There is no partial-quantity price operation,
production resend, print, stock or drawer action. PaymentPending disables new edits.

The selector includes fulfillment, Options, notes and quantity so similar lines
remain distinguishable. The confirmation names the target and all-active-quantity
scope. Successful receipts show the captured master, previous and effective unit
prices, requester/approver, optional reason, requested/applied line and bill discounts
and before/after amount due. Unit prices retain fractional precision beyond two
decimal places; monetary totals use the existing two-decimal display. The server
owns calculation and permission decisions. Finite safe-number/projected-total guards
fail closed for unsupported browser amounts; they do not define a new business cap.

## Durable command and authorization

The strict client binds every exact-shape receipt to the original command and
Branch/device/requester. It checks version, timestamp, actor identities, nonnegative
prices, unchanged configured discounts, discount caps and compatible before/after
line/aggregate totals. Shared discount parsers are exported without behavior changes.
Returned values are detached and frozen; the client does not invent tax/rate/quantity
calculations from an incomplete receipt. POST alone carries a command-local PIN.
Existing authenticated HTTPS, no-store and bounded transport remains in use.

Before POST, IndexedDB reserves one PIN-free intent per service origin, Branch,
device and employee in pos-price-override-recovery. Competing tabs cannot
overwrite it. The form compares the whole saved command before sending and the
journal repeats that comparison inside the delete transaction. The versioned
envelope rejects corrupt or extra fields. PINs, device credentials and session
tokens never enter this journal. Only the POST body carries a PIN. Unavailable
storage blocks sending. Submission, cancellation and form replacement clear the PIN.

Reload reads only the local reservation. An unresolved request blocks new edits.
The operator can check it with an authenticated GET. A validated historical
receipt allows local cleanup and a detail refresh. An exact `PriceOverrideNotFound`
404 and a matching local reread allow a fresh PIN. The form rechecks the same
ID, session, line, version, price and reason before retry. Even after a table change, this retry
preserves the command and lets Branch replay or reject it authoritatively. Invalid
PIN401, permission403, unknown/conflicting responses, network errors and malformed
receipts keep the intent. Known target/state/version409 rejections retire it and
refresh the selected detail; the rejection remains visible across parent refresh.

Owner changes isolate the journal and receipt. Session/version/status changes reset
the form. A transport/storage replacement also replaces the async form even when
owner identity is unchanged. Late success and rejection callbacks cannot clear the
original journal, refresh the new owner or publish a stale result. A successful
command requires fresh detail before another new edit. Backend authorization is
required for every POST, including replay; no client permission hint grants access.

## Verification and real Edge acceptance

Component/client/journal tests cover binding and contradictory receipts, zero and
fractional prices, trimmed reasons, requested/applied discounts, owner isolation,
storage failure/corruption, lost outcomes, exact fresh-PIN retry, definitive versus
uncertain rejection, locked state, cancellation and late transport callbacks.

Real headless Microsoft Edge runs against the production browser bundle and isolated
HTTPS Branch host with temporary SQLite state. Branch alone writes business state;
Node uses read-only inspection. POS_BROWSER_PRICE_OVERRIDE_FIXTURE=1 requires isolated
notice-copy mode and excludes discount/chain modes. Only the synthetic second employee
gets OverrideItemPrice and ApplyDiscount in this opt-in host fixture. The normal
requester has neither capability. Production/default fixture grants are unchanged.

| Case | Evidence |
| --- | --- |
| Flow | Prices150.125, zero and20, optional reason, line fixed1 and capped bill200, then price120 recalculates due159; payment locks edits, cash/change and frozen payment snapshot use the latest price; read-only cash history contains four price events. |
| LostResponse | Branch accepts before response loss; reload preserves the PIN-free intent, no automatic POST/GET, explicit owner GET recovers. |
| UnsentReplay | POST never reaches Branch; explicit404 preserves intent, fresh PIN retries the exact original command. |
| BranchRestart | Accepted uncertain command survives actual Branch stop/start with the same temporary database, then reload/login and owner GET. |
| DeniedPin | Invalid401 and general-POS-only requester403 create no price records; authorized second employee approves the same command after explicit404 checks. |
| StaleVersion | A competing real price command wins, stale409 is atomic, the rejection survives refresh and a new explicit edit uses fresh detail. |
| OwnerIsolation | Another employee cannot see the prior intent or recover its receipt; original owner returns and GET resolves without reposting. |
| MalformedRecovery | Contradictory receipt totals retain the intent without writes/repair; a later valid owner GET resolves. |
| TransferredLine | Price20 follows a one-unit transfer, preserves master100 and changes independently to40 at the destination; source/destination cash totals match their effective prices. |

The original cases verify saved intent before transport, fresh password fields, no persisted
PIN/credentials, distinct requester/approver, one audit/cloud fact/shared receipt per
accepted price, immutable evidence hashes and embedded receipt semantics, and read-only
historical GET after subsequent changes. C# decimal scale formatting is not compared
as raw JSON text; the exact evidence bytes are hashed and parsed receipts compared.
Captured master/quantity origin, Options, production snapshots and non-discount policy
remain unchanged. Only the transferred-line case permits its one explicit transfer.
No printer/drawer worker or physical hardware is used. External origins are blocked,
waits are bounded and subprocess/temporary-directory cleanup is constrained. Reports
contain sanitized phases/counts/browser version, never fixture credentials.

Set `$dir` to the current ignored handoff directory and use a fresh report path.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgePriceOverrides.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgePriceOverrides.ps1 -ReportPath "$dir/edge-prices.json"
```

Optional -Cases accepts unique canonical names. The wrapper validates exact runner
fields/types, case identity, positive assertions, completed phase, process exit and
price/hardware flags, then atomically writes an ignored report. Dirty/partial runs
are iteration evidence only. For final evidence, run all 26 cases and the companion
suites in the command recovery guide. Run `pwsh tools/verify.ps1 -Quiet` on
that same clean commit. The isolated fixture leaves physical devices unverified.
D21.3 explicit contract/security/monetary approval remains required before merge.
