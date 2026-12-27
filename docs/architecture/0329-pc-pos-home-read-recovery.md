# Home summaries and table targets recover from stalled reads

## Scope and failure

D18.5 needs usable Home summaries and links into the original table sessions.
D18.1 keeps the selected session authoritative. D18.4 removes operator data on
lock. D08.2 keeps Sold Out adjustments independent of stock and subject to the
existing Branch checks.

The ordering transport already requests cancellation at 10 seconds. A reader
that ignores cancellation can still leave the UI waiting indefinitely. Before
this change, the primary refresh could stay disabled, cancellation navigation
could wait indefinitely for a bill, and a panel could show old values when an
earlier observation key returned during a replacement read. A synchronous port
exception could escape an effect before its promise handlers were attached.

## Behavior

Apply the existing `systemRead` deadline of 10,000 ms per GET. A panel reports
its existing unavailable state on failure and the operator can read it again.
A timeout establishes neither an empty result nor a network or device diagnosis.
There is no automatic retry. An uncooperative port can continue internally, but
its late result cannot restore evidence or keep the caller waiting.

| Reader | What happens on timeout | Explicit recovery |
| --- | --- | --- |
| Home cash summary | Hide the previous receipt count, cash amount and timestamp | Read the cash summary again |
| Outstanding totals and confirmed cancellations | Show unknown for both opening-day buckets, total and confirmed units | Read operational totals again |
| Store overview | Hide the previous store, shift and opening information | Read the overview again |
| Registered floor plan | Hide previous counts, navigation targets and roster rows | Read the plan again with the current roster filters |
| Cancellation queue | Clear the actionable snapshot and keep the existing command outcome | Read the queue again |
| Sold Out | Hide the previous count, rows and row actions | Refresh the applied search from page one or refresh Home on the current page |
| Active tables | Release Home and payment refresh, remove stale targets and bill amounts | Refresh Home, payment attention or Tables |
| Selected session | Hide the old bill and keep the exact selected session ID | Refresh Tables against a fresh list or select an active session |

A Home observation has its own identity for every reader, projection, table
observation and local refresh attempt. Branch-bound projections retain the
existing validation and exact amount formatting. Only the current effect may
access result fields and publish evidence. Cancellation queue reads share that
effect lifecycle while retaining their own snapshot, revision and action mutex.
A replacement read cancels the previous deadline. Returning to the same key
after another observation still requires new evidence.

The ordering coordinator advances its epochs on replacement and disposal. An
abort at the deadline leaves the current epoch eligible to report unavailable.
The table list and the selected detail each get a separate read budget. After
a failed list no detail is fetched. A successful list with a missing session
retains the existing missing-target behavior and never selects a replacement
by table name. Active-table loading and ready observations can each refresh
independent summaries. These remain separate observations, with no atomic
dashboard or polling guarantee.

Preserve search and quantity drafts, Sold Out confirmations and pending
operation IDs, navigation filters, lock behavior, existing PIN checks and
Branch authorization. Reading again never sends an adjustment, confirms a
cancellation or acknowledges an uncertain command. A completed inspection
keeps its outcome if its subsequent queue GET fails. No deadline is added to
permission refresh, writes, print delivery, order submission or payments.

## Verification

The new UI tests use controlled clocks and ports that ignore abort. They check
the 9,999/10,000 ms boundary, synchronous failures, disposal, late fields and
rejections, repeated observation keys, timer cleanup, operator recovery and
command isolation. Coordinator tests cover delayed list and detail separately,
post-action refresh, missing sessions, lock and replacement.

HomeOperationsAcceptance manifest 3 retains the 148 prior cases in order and
adds 20 ReadRecovery cases. Full acceptance requires all 168 on one clean
commit. Report schema version 1 is unchanged. Older full reports of 126 or
148 cases remain historical. Selecting only the old families yields partial
evidence. Never combine, resume or relabel partial or old runs as a full pass.

The new cases use disposable Branch data and authenticated Edge GETs. They
hold a real response at the client, use the production deadline and check
that a manual read recovers the same source. The scenarios include refresh,
table targets, lock, navigation and search replacement. Sold Out scenarios
can seed one synthetic override through the Branch API before observation.
During observation only an explicit lock may end the employee session. Verify
unchanged business rows, print attempts, reports, queues, overrides and audits
through read-only database checks. No physical printer or drawer is contacted.
Held responses demonstrate client behavior. The unit tests separately exercise
ports that ignore abort. Neither simulates a real service outage.

Run on Windows with Edge. Serialize browser suites on the shared loopback port.
Use fresh ignored paths for each execution.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeReadRecovery.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeOperationsAcceptance.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeHomeOperationsAcceptance.ps1 -ReportPath .handoff/home-operations-v3.json
node -e "const home = require('./tests/Pos.PcPos.BrowserHost/home-operations-acceptance.cjs'); const { inspectReport } = require('./tests/Pos.PcPos.BrowserHost/system-status-report.cjs'); console.log(inspectReport(home, process.argv[1]))" .handoff/home-operations-v3.json
pwsh tools/verify.ps1 -Quiet
```

Require a complete native pass, a read-only report check and the full local
gate on the same final clean commit. Remote checks remain separate. D21.3
requires explicit approval before Antigravity merges these payment and
security-sensitive observations. No API, business rule, production backend,
schema, migration, dependency, hardware or CI budget changes. Other D18.5
work such as Notify and Sold Out categories remains outside this correction.
