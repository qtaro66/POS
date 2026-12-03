# Real cash transaction pagination acceptance

Continues0236. Earlier Edge PrintPaging covered print attempts while the cash
transaction list contained only two captures. Add an opt-in larger history fixture
and real cash-list pagination acceptance, without changing production behavior.

## Fixture and read-only boundary

POS_BROWSER_CASH_PAGING_FIXTURE=1 applies only inside the existing non-publishable
BrowserTest host with the history fixture enabled. It adds23 captures through the
same application/domain/persistence command flow as the original two. Additional
requests have deterministic synthetic identities and alternate original A01/A02
tables. All25 receipts are unique; committed applied amounts total4900, excluding
opening cash and including the two unchanged100/200 captures.

Only this opt-in seeds at the preceding Bangkok day's noon, using the existing
injected fixture clock. It completes all captures and explicitly closes the final
synthetic store at4650 (50 opening plus23*200 sales), avoiding both midnight seed
races and an overnight open store. The ordinary two-capture fixture retains its
current-clock/open-store behavior. Production Branch time/date policy is unchanged.

The host process is the only SQLite writer. Node reads the disposable manifest
and fingerprints in read-only mode; the web client uses actual Branch HTTPS GETs.
No HTTP fixture-control route, physical transport or publication worker is added.
Startup seeding occurs only for a new database; restart must retain exactly25
captures and unchanged original business/schema fingerprints.

## Seven-case plan

Every case first observes the Branch-default mode, then explicitly selects the
fixture's historical day. It checks exact newest-first first20 and remaining5
rows on the wire and DOM, eight-field criteria/no-store, committed cash facts,
unique receipts, end-of-list and first-page observation time. Editing a receipt
draft during continuation must not change the applied query or issue another
search; the actual cursor request still uses the original criteria.
Selecting the oldest record on the second page must open its exact captured
receipt/payment and original bill, without using the current renamed menu.

| Case | Additional evidence |
| --- | --- |
| Paging | Complete20+5 transaction sequence with an edited unapplied draft |
| Filters | Explicit Cash/Completed paging,13 original A01 records and a confirmed empty search |
| Reload | Draft reset; earlier cash cursor still returns its remaining five |
| BranchRestart | Same cursor/evidence across process restart, without reseeding |
| SourceFailure | 503, missing criteria, earlier duplicate row, repeated cursor and wrong day cannot append; explicit retry recovers |
| StaleRead | Held continuation cannot append to a newer one-receipt search |
| OwnerReplacement | Lock retires the old read; new employee starts a separate first-page observation and can read Branch history |

Owner replacement tests UI/authentication observation retirement, not a new
per-employee history ACL. Cash history remains Branch-wide. Failed continuation
keeps the valid first20/summary with an error; it neither labels the read as
complete nor silently resets criteria. The seven original cash-history cases
remain separate regression evidence for opt-in isolation and original details.

Reports record exact commit/clean state, canonical plan, actual Edge version,
positive assertions, successful read-only state and process exit status. The plan
stops on failure and writes a new ignored report atomically. Every case checks
business/schema fingerprints, zero ordering mutations except explicit lock,
no external browser requests and no page errors.

See [the runbook](../testing/cash-history-paging-acceptance.md). No production
API/contract/migration/payment/permission/date/transport change or physical proof
is included. D21.3 approval remains required before merge for financial-history
and printing/security verification work.
