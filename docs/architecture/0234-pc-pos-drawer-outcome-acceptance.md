# Real Edge acceptance for all recorded drawer states

Continues0233. The previous browser fixture contained only Unknown commands, so
nonempty coverage for the other four states existed below the browser layer.
This consolidated acceptance adds real Branch HTTP and UI evidence for all five
recorded command states without invoking an actual device or changing production.

## Isolated fixture

The non-publishable BrowserTest host adds one more explicit opt-in on top of the
four existing publication-fixture flags. Only the new runner enables it. It uses
the sole paired terminal and the original synthetic employee; login/restart
validates existing exact identities/order/states/ACK counts rather than reseeding.
Unexpected or partial owned request history fails instead of being repaired.

The host seeds70 requests through persistence operations:

| Recorded state | Requests | Fully ACKed requests | Audit transitions |
| --- | --- | --- | --- |
| Unknown | 46 | 23 | 138 |
| Dispatched | 6 | 3 | 18 |
| Failed | 6 | 3 | 12 |
| Dispatching | 6 | 3 | 12 |
| Pending | 6 | 0 | 6 |
| Total | 70 | 32 | 186 |

The first outstanding Unknown has one synthetic ACK and one live publication
lease. Thus91 transitions are acknowledged and95 pending, with one leased.
Pending commands intentionally have no ACKs in this fixture: their Delivered
combination is a valid empty result, not an impossible business state. Independent
ACK coverage for Pending also exists in persistence/contract tests from0233.

Delivered records are seeded before outstanding records, using queue/claim/
begin/complete/claim-publication/confirm operations with no transport. Pending
commands are seeded last so no synthetic claim can consume a different request.
Dispatching device leases last30 minutes; the publication lease lasts10 minutes.
No background worker is enabled and reads never renew or recover either lease.
Browser SQLite access is read-only. No new test-control HTTP route is added.

## Combined browser coverage

Every scenario runs all18 criteria pairs: All plus five command states, each
combined with All/Pending/Delivered publication. Each page checks exact IDs/order,
canonical echoes, no-store, command attempt counts, transition counts, ACK counts,
partial ACK/live lease and public-only fields. All70 spans four limit20 pages;
Unknown46 spans three; Unknown's two publication groups each span two. All-group
publication totals select38 outstanding and32 fully acknowledged requests.

The UI then opens actual per-request detail for each of the five states and keeps
recorded-command state independent from publication. No retry action is added.
Reload/BranchRestart verify both criteria reset, the earlier combined cursor still
works and the full business/drawer fingerprint is unchanged. SourceFailure tests
503, ignored/missing status and wrong publication echo with no silent fallback.
FilterRace delays Dispatching while newer Failed/Delivered wins. OwnerIsolation
checks15 state/publication combinations, foreign cursor/detail rejection and
Branch aggregate versus owned history separation before the owner returns.

Every case requires zero ordering command writes, only explicit lock operations,
disabled manual-open control, no page errors/external browser requests and an
unchanged fingerprint after intentional fixture creation. Reports bind the exact
commit/clean state, actual Edge version, case plan and assertion counts. The old
six combined-filter and five original-history scenarios remain separate opt-in
isolation regressions.

See [the runbook](../testing/manual-drawer-outcome-acceptance.md). Synthetic ACKs
are not Central transport acceptance and synthetic command transitions are not
physical telemetry. Production APIs/contracts/schema/permissions/queue/sender/
transport behavior are unchanged. D21.3 approval remains required before merge
for printing/security verification work.
