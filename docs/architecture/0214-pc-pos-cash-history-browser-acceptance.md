# Consolidated browser acceptance for captured cash history

This joins the independently tested cash-history views in a real Edge browser
against the existing loopback Branch fixture. It covers the implemented D18.8
and D01.4 read-only cash slice; it does not declare all transaction sources,
authorized reprint or physical receipt requirements complete.

## D18.8 list and detail navigation

Cash receipts and cancelled bills each own a search and a selected row.
Above 46rem of available workspace width the list and detail scroll separately.
At 46rem or less the detail follows the list. Selecting a row marks its button
as pressed and focuses the detail heading immediately, including while the
read is pending. A response arriving later must leave keyboard focus alone.

Use the return button in the cash detail or the close button in the cancelled
bill detail to focus the originating row. Closing clears that selection and
cancels the pending detail read. A late response cannot reopen the panel.
The loaded pages, applied criteria, continuation and any unsubmitted filter
edits stay in place. A fresh search starts a new result set with no selection.
These controls only navigate existing evidence and issue no business commands.

See the [paging acceptance steps](../testing/cash-history-paging-acceptance.md)
for the two browser fixtures that exercise this interaction.

## D18.7 receipt links to D18.8 cash history

On an authenticated PC with both cash history reads, choose ดูประวัติใบเสร็จ
beside the latest payment on Tables or a receipt issue on Tables or System.
The change overlay stays passive. The usual table exit guard runs first.
An older issue retains the identity of its own payment even after the next sale.

The first cash query uses the acknowledged business date, receipt number and
table session. It opens a single complete result only when the branch, date,
cash request, receipt and session match. An empty, ambiguous or inconsistent
reply leaves detail closed. Refresh retries the same selection. Applying a
search or clearing the filters ends the link. Opening History from the menu
still starts on the branch day. Replacing the signed-in client drops the link.

History reads do not resolve an uncertain simulation on the floor. Use the
separate receipt lookup to check its outcome. No payment, copy or simulation
command runs when the operator follows the link.

Run these focused Edge cases from the checkout in PowerShell.

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -Cases Flow,CashMalformed200,CashMalformed409
```

They exercise normal settlement and recovery from malformed responses,
including System after a failed simulation. They check the scoped list and
original detail reads, return focus, unchanged simulation evidence and absence
of ordering writes during navigation. The fixture uses no physical printer.

## Finding a section in a long record

A verified detail with several sections offers a local index. In a cash
receipt, use it to reach amounts, items, table changes, transfers, prices,
shift and receipt evidence, events or production orders. A cancelled bill
has its own index for the original lines, orders, movements, pricing and
events. The index follows the sections rendered by that view. An unavailable
source can still have a section explaining the missing evidence.

Choosing a shortcut focuses the return button immediately before the section.
Tab continues into its controls. Activate the return button to focus the same
shortcut. If earlier sections grow while loading, the focused return button
stays in view. Further keyboard, wheel or touch interaction in the section
or moving focus away ends this adjustment. The record stays mounted throughout, including independent reads
and any open order evidence. Closing the record or changing the search
discards its index. No identifiers are added to the URL or browser storage.
The jump does not submit a search, create an audit entry or request a reprint.

The main history area scrolls vertically when both workspaces exceed the
desktop height. Each workspace keeps enough height for its panels. This
prevents a short cash panel from clipping the selected evidence underneath
the cancelled bill workspace.

## Recovering an edited filter

Each view keeps the last submitted criteria separate from the form. The
cash view checks a submission with the cash query validator before replacing
the result set. The cancelled bill view uses its existing criteria normalizer.
Invalid input leaves the current list, cursor, observation and selected detail
mounted. Editing the form dismisses the local validation message. A failed
Branch read after a valid submission still follows the normal read error path.

| Action | Form | Branch list read |
| --- | --- | --- |
| Restore applied filters | Refill from the current search and focus its date selector | None |
| Refresh | Retain unapplied edits | Repeat the applied search from page one |
| Clear filters | Restore defaults | Start a new search for the Branch business day |
| Submit valid edits | Apply the edited criteria | Start the new search from page one |

Restore uses the original day mode. A Branch-selected day stays relative even
after the Branch has resolved a date for the loaded pages. An explicit date
stays fixed and an all-days search stays unrestricted. Restoration does not
change the other history view, issue a print command or save filters on disk.

## Isolated fixture boundary

POS_BROWSER_HISTORY_FIXTURE=1 selects an explicit mode in the non-publishable
Pos.PcPos.BrowserHost test assembly. Seed only when its disposable database is
first created. The fixture process uses existing application/store commands to
create captured cash, cancellation, durable lifecycle and simulated receipt
records. Dispatch-store calls create pre-send failures and a final Unknown
attempt using synthetic outcomes and a .invalid printer profile. No dispatcher
connects to a device and no physical printer or drawer is exercised.

The fixture adds no HTTP mutation or inspection endpoint. The browser uses the
same pairing, login and Branch history routes as the existing UI. A restart uses
the same database and fresh fixture login PIN without reseeding business data.
Other existing fixture modes retain their behavior. Central delivery is disabled
in this mode, allowing the local history reads to be tested without a Central
service or background outbox mutations.

The setup deliberately includes a fully cancelled original line that is absent
from the chargeable bill, a remaining takeaway line, two captured cash sales,
different historical shifts, an unreconciled close, a counted store close and a
new current store. Original item names remain captured after current menu data
changes. A successful simulated receipt and a failed result remain distinct from
original kitchen print evidence. More than twenty attempts exercise actual
continuation instead of fabricating a future multi-job source.

## Continuation integrity

The PrintPaging fixture retains 22 actual attempt records. After the first
20 rows, the browser test splits the remaining two records into two reads.
It returns the earlier cursor on the third page, then injects an empty
continuation on explicit retry. Both responses must leave exactly the same
21 accepted rows visible. A final explicit read recovers the last attempt,
clears the error and ends the list. No automatic read or print command is
allowed. The extra page boundary and faults are local browser test inputs.

PC POS checks each traversal independently across production snapshots,
original print attempts, kitchen copies, copy attempts, price actions, bill
transfers and table changes. The table-change panel is shared with cancelled
bills. No continuation may be empty, repeat a record or point to a consumed
cursor. Production and original print views retain previous rows for manual
read retry. Kitchen copy views hide inconsistent results until refresh.
Prices and movements keep their accepted rows and require refresh. Refresh
resets the cursor history. The Branch contract and permissions are unchanged.

## Receipt simulation filter checks

Filters selects each outcome on the original business date. The failed and
successful searches must each show only their own sale. Opening each result
must show the matching saved evidence. The unrecorded search must show an
empty list because both fixture receipts have results. Returning to all
outcomes restores normal table and batch searches. The existing read-only
request and database checks cover these interactions.

## Receipt preview checks

Flow opens and closes the preview on the failed receipt. It compares the
displayed text with the authenticated GET response and checks the captured
item and total. The successful receipt already displays recorded text.
Reload and BranchRestart repeat the preview check. SourceFailure substitutes
a mismatched cash request, verifies isolation and retries the read before
refreshing the evidence. StaleRead releases a delayed preview after selecting
another receipt. The database fingerprint includes the original simulation
rows and the runner rejects ordering writes, external requests and missing
no-store headers.

## Browser case matrix

| Case | Boundary exercised |
| --- | --- |
| Flow | Pair/login, split cash detail, original bill, cancellation-to-original-line focus, lifecycle, receipt and original print evidence |
| Filters | Captured receipt/session/table/order identities, receipt simulation outcome and subject selection through visible controls |
| PrintPaging | Original job uncertainty and recorded attempt continuation without duplicate membership |
| Reload | Pairing/login and captured history survive a tab reload |
| BranchRestart | The same captured database survives process restart without reseeding |
| SourceFailure | A failed or malformed evidence response remains local and preserves cash/bill/other evidence |
| StaleRead | Pending old responses cannot restore evidence after a subject, refresh or lock boundary |

Failure injection is at the browser transport boundary. No browser or Node code
writes SQLite. Existing API/persistence tests, rather than transport simulation,
prove stored snapshot-hash validation and server-side corruption handling.

## Read-only and evidence rules

An external Node observer opens SQLite read-only and fingerprints selected
business tables before and after browsing. Pairing/session authentication tables
are excluded because pairing, login and explicit screen-lock session closure
are expected authentication transitions. The runner separately requires exactly
one session-end request when the lock case clicks Lock and none in other cases. Cash,
order, cancellation, audit, lifecycle, receipt, print, payload and business outbox
data must remain unchanged. No browser script gets a database connection.

Run cases sequentially with disposable Edge contexts, an ephemeral loopback TLS
certificate and the fixture's owned temporary directory. Cleanup waits for owned
child processes before removing a verified GUID-named directory under the OS
temporary root. Existing user browser processes are not terminated.

Reports record the exact commit, clean-tree flag, complete selected case plan,
case completion/failure, observed Edge version and read-only result. A native
exit code of zero without valid matching browser evidence is a failure. Stop on
failure by default; continuing does not turn failures or unattempted cases into
passes. Reports are written atomically without overwriting an existing report.

Keep generated reports under ignored .handoff paths. Do not include fixture PINs,
pairing links, credentials, tokens, device identifiers, browser storage or raw
request headers. Versioned documentation records the commands and scope;
machine-generated reports remain local.

## Acceptance limits

These checks exercise local Edge, the actual built PC POS UI, real Branch HTTPS
routes and synthetic SQLite records. They do not prove deployed TLS, production
latency, Central/PostgreSQL delivery, Android/iOS behavior or physical paper/drawer
results. Transfers, other payment methods, uncaptured historical fields, refunds,
authorized reprint and Back Office/Stock remain outside this cash-history slice.
No production authorization policy, database schema or business rule changes are
introduced by the acceptance harness.
