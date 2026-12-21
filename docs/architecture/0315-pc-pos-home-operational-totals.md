# Approved Home outstanding and confirmed cancellation totals

The user confirmed the two daily Home definitions after PR533: outstanding from
all open sessions, split by original opening today/before today; and actual units
confirmed cancelled today, not pending/request counts. Record these under D18.5
in the requirements source and regenerate the reading copy/index.

The [read-only contract](../api/branch-home-operational-totals-v1.md) is separate
from the existing completed-cash summary. Use one Mode=ReadOnly deferred SQLite
transaction, the original OpenTable audit and the existing bill calculation
source. Aggregate exact decimal coefficients using the same scale28 BigInteger
helpers as Home cash summary; never allocate bill discounts across order dates
or introduce new rounding. Cancelled units use the existing immutable-event
validator with confirmation-day filtering. No write, job, receipt or stock action.

Absent financial/opening evidence fails the observation, including unsupported
partial-tender balances, rather than reporting misleading zero/remaining money.
Existing completed-cash counts/amounts are unchanged. Empty active sessions have
known zero outstanding; an empty active-session list does not imply no historical
confirmations today. Both bucket sums reconcile to the overall outstanding total.

The client validates Branch/day/UTC/counts, strict public fields, canonical money
and exact BigInt reconciliation, then detaches/freezes buckets. Home displays
both opening-day groups, total outstanding and actual confirmed units alongside
the server day/read time. Unknown differs from zero. Source/Branch/observation/
manual-revision ownership hides old values immediately, aborts old reads and
ignores late completions. Existing table refresh and cancellation settlement
observations refresh this panel. No automatic command, extra PIN or browser-clock
business-date inference is introduced.

Backend tests cover authoritative old-day/current-day buckets, empty values,
partial confirmation2/3, pending exclusion, next-day/foreign Branch exclusion,
read-only fingerprints, missing/future opening/billing proof, partial-payment
unavailability, PcPos identity, no-query/body/chunked/HTTP guards. UI/client tests
cover exact display above decimal limits/28-digit fractions, immutable projections,
malformed/misdated/foreign/mismatched proof, unknown/zero, stale owner reads and
the authenticated no-query/body GET.

The native Edge fourteen-case runner reuses real disposable Branch workflows and
preserves paid cash, receipts, store/shift, registry and physical print attempts.
Current confirmations seeded by historical fixtures form part of the baseline:
one real new full confirmation increases units by2; rejection/pending do not.
Carryover uses a fixture-only earlier Branch clock for the original OpenTable and
order setup. Native midnight/precision/fault/scope/stale cases explicitly perturb
read transport and do not claim a real midnight rollover or huge real sale.
Node SQLite evidence is read-only. No worker/physical hardware is invoked.

All reports remain ignored under `.handoff/`. Require a complete exact-clean
native run and mandatory final `tools/verify.ps1 -Quiet` PASS, separate from
remote CI/CodeQL. Antigravity owns push/PR/approved merge; D21.3 requires explicit
user approval before merging the public financial contract. No migration,
Back Office/Stock, dependency or CI-budget change.
