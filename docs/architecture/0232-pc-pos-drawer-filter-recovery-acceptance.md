# Owned drawer publication filter recovery acceptance

Continues 0231 with a consolidated real Edge acceptance suite. Production code,
history schema1, overview schema3, Branch38/Central4, permissions, sender defaults
and physical transports are unchanged.

## Fixture boundary

The non-publishable BrowserTest host optionally seeds publication evidence for
exactly one paired terminal and the original synthetic employee. It requires
the history, drawer queue, readiness and publication fixture opt-ins together.
No production endpoint, fixture control endpoint, dispatcher, publisher or socket
transport is added. The host process is the only SQLite writer; the browser
runner opens SQLite read-only for fingerprints and counts.

The seed uses persistence operations to simulate 46 Unknown requests with three
audit transitions each. Older requests1-23 have all three synthetic ACKs. Newer
requests24-46 remain outstanding; request24 has one ACK and one live publication
lease. Thus both filters span two pages at limit20, with the Delivered records
behind more than one page of newer Pending records. All spans three pages.
Transition totals are138, delivered70 and pending68, including one live lease.
These ACKs are synthetic fixture evidence, not Central/network acceptance proof.

Seeding occurs after pairing identifies the sole terminal, before employee login
is processed. A later login/restart validates the existing request identities and
physical states and returns without rewriting them. Partial/unexpected history
fails rather than being repaired. Alternate employees are not given their own
copies of the original employee's history. The live lease is ten minutes and is
never renewed by reads; each scenario uses a fresh disposable database.

## Combined acceptance

Every case checks exact membership/order and complete pagination for all three
filters; wire echo and no-store; partial ACK/live lease membership; Unknown plus
fully acknowledged detail; aggregate transition counts; cross-filter cursor
rejection; local refresh retention and global refresh reset. The cases add:

| Case | Additional boundary |
| --- | --- |
| MixedPaging | Baseline mixed publication evidence behind newer pending pages |
| Reload | All reset after login; previously issued filtered cursor remains valid |
| BranchRestart | Durable membership/cursor survives process restart; no reseeding |
| SourceFailure | HTTP503/400, missing/wrong echo and wrong membership fail closed; explicit filtered refresh recovers |
| FilterRace | Delayed Pending response cannot replace newer Delivered selection |
| OwnerIsolation | Replacement owner starts All/empty; filtered cursors/detail remain private; original owner can return |

Every case retains an unchanged business/drawer table fingerprint after fixture
creation, zero ordering command writes, only explicitly requested lock operations,
disabled manual-open control and no requests outside the loopback origin. The
report records final commit, clean state, exact plan, attempted/passed cases,
actual Edge version and assertion counts. Failure stops the plan. The original
five history cases remain separate regression evidence for opt-in isolation.

See [the acceptance runbook](../testing/manual-drawer-filter-recovery.md).
These are local software checks. Hardware behavior and native PostgreSQL delivery
are outside this suite. D21.3 approval remains required before merging changes
to security/printing verification, even when the automated path detector is quiet.
