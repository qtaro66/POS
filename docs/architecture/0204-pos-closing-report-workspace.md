# POS closing report workspace

This slice turns existing Branch closing report persistence and Central delivery
into an inspectable POS workflow. It implements read-only saved report browsing,
filtered keyset pagination, delivery diagnostics, frozen snapshot detail and
links from shift history. It does not add Back Office functionality.

## Owning source and read boundaries

The Branch closing_report_outbox is the owning source for the report list and
saved snapshot. Queries never recalculate amounts, financial breakdowns or table
counts from current sessions/menu/master data. Saved schema-1 root JSON and its
PascalCase nested records are projected into typed camelCase HTTP responses.
Unavailable legacy cash/financial/table summaries remain unavailable, not zero.
Report snapshots remain immutable while delivery metadata is read live.

All three new GET routes use the existing complete-identity policy plus PcPos
role validation. Branch identity comes exclusively from the authenticated
principal; no query parameter can select another Branch. Responses are no-store.
Queries do not claim, retry, renew, confirm, retire or delete work. They reuse the
existing atomic Branch command-store transaction boundary but execute only reads.
The browser never connects to SQLite or edits worker configuration.

## Open cash receipts from a saved report

D04.11.7 and D18.8 share a read-only path in the PC report browser, including
the browser embedded in Store and shifts. With both cash history reads available,
open a saved report and use its cash history action outside document preview.
The action appears only when the list entry and saved detail agree on the
branch and immutable report identity. Delivery state can change independently.

- A shift close opens the recorded business date, store session and shift.
- A store close starts with every shift in that store session on the recorded
  business date. The final shift ID on the report does not limit this search.
  When the frozen lifecycle lists earlier shifts, the operator can select one
  before opening history. Legacy reports use only the scope they recorded.

History shows the source closing request and applied scope. Only the date,
store and optional shift become filters. Cashiers choose a receipt explicitly.
The matching receipts reflect the Branch read at search time. They never
replace the immutable closing totals or fill a missing summary. An empty list
does not establish a zero closing balance.

Refresh retains the report search even while edits are pending. Applying a
valid search, resetting the filters or replacing the signed-in client ends the
report link. The link sends no command and does not persist across sessions.

The ReadOnly and DetailRefresh cases exercise a real Branch shift report,
preview isolation, the first cash query, empty results, reset and unchanged
business and delivery records. Run them from PowerShell with this command.

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeReportReadRecovery.ps1 -Cases ReadOnly,DetailRefresh
```

## Inspect the closing report inside cash history

Use ดูรายงานปิดต้นทาง in the report search summary to read the original
close by request ID. Selecting an earlier shift in a store report still
opens the store close that initiated the search. History compares the
original saved snapshot and lifecycle with the new read before displaying
them. Delivery information can change independently.

For a selected receipt, open กะและใบเสร็จ and use ดูรายงานปิดจากหลักฐานกะ
on its recorded CloseShift or CloseStore entry. This reads the specific
close that belongs to that receipt. The action needs both report reads
and a closing request in the supported ID format. An opening event alone
or an older unsupported identifier offers no shortcut.

The receipt path checks the branch, business date, store, shift, request,
operation, closing operator, device, local date, UTC instant and cash
amounts. Conflicting or missing evidence leaves the report unavailable.
The operator may retry the same read explicitly. Closing the panel returns
focus to its button without reloading the cash list or changing the selected
receipt. The report can be previewed without printing or navigating again.
The current search, unsubmitted filters and selected receipt stay in place.

The Edge CashHistory Flow case covers both kinds of close from real sales
in the disposable Branch fixture. The ReportReadRecovery cases above also
cover reopening a source report and recovering from a missing read.

## Delivery interpretation

Delivered means a matching Central acknowledgement was recorded. InFlight means
a live lease exists, not proof of a network connection. LeaseExpired means an
expired claimant may need recovery; it is not evidence that Central did not
receive the report. RetryScheduled means the next attempt is delayed after a
failure. Queued covers remaining unconfirmed work, including ready retries.

Attempts count claims, not confirmed sends. LastFailure is the last completed
failure category and may remain visible during another claim; it is not the
current attempt's outcome. Only TransportUnavailable, CentralRejected and
AcknowledgmentUnavailable are exposed. Unknown stored categories are sanitized to
null without exposing raw strings, worker IDs, lease tokens or HTTP bodies.

A separate settings response reports whether automatic delivery is configured
for this authenticated Branch. Enabled does not mean Central is online or its
schema/certificate is ready. Disabled also covers configuration for another
Branch and exposes no configured Branch, URL, path, certificate or secret.

## Pagination and consistency

Lists use descending SQLite outbox sequence, with a first-page high-water bound
and an exclusive before position. Later appends are absent from continuation
pages until refresh. Cursor scope includes exact Branch, status, store, shift,
business date and limit. Malformed, duplicate/unknown-field or scope-mismatching
cursors are rejected. Cursor positions are untrusted navigation hints, not
authorization tokens; fixed Branch predicates apply even to forged positions.

Lifecycle companion filtering adds an independent lifecycleStatus predicate to
the original report-status filter. All, Pending, Delivered and NotRecorded are
canonical values. A confirmed base packet does not satisfy lifecycle Delivered;
NotRecorded means no capture and no job, never an orphan or corrupt queue row.
The original list item's deliveryState still describes the base packet only.
Each row now also projects independent lifecycleDelivery metadata, with null
reserved for NotRecorded history. The POS labels both receipts separately and
shows companion queue/lease/retry/confirmation directly in the list. Existing
detail remains available without rewriting the saved report or adding browser
retry. The nested report projection and detail's top-level lifecycleDelivery
are produced from the same read and agree.

The client keeps omitted companion metadata from an older server as unknown.
It requires explicit verifiable metadata to accept a lifecycle-filtered row;
neither a parent receipt nor an omitted property is proof of companion delivery.
All/missing lifecycle filters permit old server responses, while still showing
unknown status. Late filter, page and selection responses remain cancelled or
ignored through the existing query-generation boundary.

Cursor version 2 binds the lifecycle predicate as well as existing scope and
limit. Version-1 continuations require refresh. Each list read validates the
authenticated branch's recorded companion/job consistency within its read
transaction before applying filters. Inconsistency returns unavailable rather
than hiding damaged jobs behind an empty filtered page. Reads never claim work
or change attempt counts, leases, retry schedules or receipt timestamps.
This consistency check scans recorded context metadata for the authenticated
branch before applying the page limit. Its cost grows with branch history;
the page limit bounds returned rows, not all validation work. Measure large
staging histories before rollout; no production-scale latency claim is made.

Delivery state can change between pages. This is a high-water-bounded membership
traversal, not a frozen transaction spanning browser requests. Keyset positions
avoid duplicates from ordinary delivery updates, but status-filter membership can
change; refresh begins a new traversal. The POS clears or cancels old requests
when filters, scope, selection or refresh generation change, preventing another
page/report response from populating the current selection.

## Recovering a report investigation

The workspace shows the applied base and lifecycle delivery states, business
date, store session and shift alongside the editable filters. Apply trims the
two IDs and checks the date and hyphenated GUIDs before starting a new search.
An invalid edit leaves the current pages, selected report and preview open.
Restore puts the applied values back into the form and focuses the first
filter without reading the Branch. Refresh restarts the applied search even
with unapplied edits. Clear starts an unfiltered search.

Each accepted continuation consumes its cursor once. A different branch,
a repeated request or report ID, a cursor loop or an empty page with a further
cursor leaves the accepted rows and selection intact. After a rejected or
interrupted read, the operator can retry the same cursor explicitly. An empty
final page ends paging because live delivery changes can remove the remaining
matches.

Opening a row focuses the detail heading. Closing returns focus to that row.
The branch and the saved report's identity must match the selection, including
request, report, operation, day, store session and shift. A mismatch hides the
document, delivery details and cash links until a matching read succeeds.
Current delivery state can legitimately differ from the earlier list read.

Run the focused native recovery cases from the repository root in PowerShell.

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeReportReadRecovery.ps1 -Cases ReadOnly,ListPageTimeout
```

## Operational scope

The saved report viewer shows original closing attribution, reconciliation,
recorded cash/bill financials and table counts separately from current delivery
metadata. Following D18.9, aggregate queue counts and automatic-delivery settings
are on the system-status page, not status cards in the main store-and-shift area.
The old aggregate queue card is moved from that area; report-specific delivery
states remain part of the report viewer. A transport outage does not block report reads or lifecycle commands
while the Branch is reachable. List/detail failures do not erase a pending
lifecycle request or alter accepted sales. Queue settings/counts are also useful
on the existing system-status page, separately from table-event Data Sent.

There is no browser Retry, Reprint, export, delete or configuration command in
this slice. Manual privileged retry and physical printing need their own command
and authorization designs. Central ingestion/notification behavior is unchanged.
The original workspace introduced no migration. Subsequent companion delivery
uses Branch schema 35 and Central schema 3; lifecycle list filtering adds no new
migration. Per-row lifecycle metadata extends the read response without changing
saved packets or cursors. D21.3 approval applies to the authenticated read
contracts before merge.
