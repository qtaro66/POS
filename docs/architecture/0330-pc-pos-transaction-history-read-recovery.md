# Recover stalled reads in transaction history

D18.8 requires read-only access to the branch's recorded transactions, including
related orders, payments, cancellations, transfers, adjustments and print evidence.
D18.4 requires the lock screen to hide the previous operator's information.

## Observable behavior

A transport can ignore cancellation or throw before returning a promise. Both
previously left some panels waiting indefinitely. A hanging page could keep
navigation busy, and returning to the same cash reader could expose a previous
selection before its replacement had loaded.

Use the existing ten-second System read deadline independently for each GET.
The caller owns the lifetime of its selection. A separate request controller
handles the deadline. Disposing the selection cancels the request immediately
and suppresses publication. A deadline cancels the request while the selection
is still current, so the caller can show its existing unavailable state and
release busy controls. A later resolution or rejection cannot publish new
evidence. A timeout gives no diagnosis of the Branch, the network or a device.

| Observation | What the operator can do after a timeout |
| --- | --- |
| Cash or cancelled bill search | Refresh the applied criteria. Unsubmitted edits remain separate. An unavailable list does not imply zero results. |
| Selected receipt or original cash order | Read the same detail again without reloading the list. An absent cash detail reader is shown as unavailable. |
| Cancelled bill | Retry the interrupted detail in its panel. Close retires the request and returns focus to the selected row. |
| Original cancelled order | Retry the selected original or choose another loaded order. Closing the detail retires its request. |
| Shift, receipt, events, prices, adjustments, transfers and table changes | Read the affected section again. Verified details in independent sections remain available. |
| Original print jobs, copies and send attempts | Read the existing evidence again. Display the recorded status without sending a job or inferring a physical outcome. |
| Additional pages | Keep the existing continuation policy. Lists retain their verified rows for an explicit retry or restart. Kitchen-copy history and its attempts hide incomplete results and require a fresh first page. |
| [Pending kitchen copy](0335-pc-pos-kitchen-reprint-recovery.md) | Keep the pending identifier and the restriction on resubmission. An explicit status check uses the existing GET for that identifier. Only a valid matching status may clear the recovery entry. |

## Cancelled bill recovery

The initial search still uses refresh. A failed request for Today leaves the
Branch day unconfirmed until a successful read. No local clock supplies a date.

A transport timeout, network interruption or local read deadline leaves the
next-page control available for an explicit retry. It repeats the GET with
the same resolved filters, limit and cursor, even across Branch midnight.
The asserted rows, observation, selected bill and unsaved edits stay in place.
Only an accepted page consumes the cursor. HTTP errors, malformed responses,
changed criteria, empty continuations, duplicate records and cursor cycles
still block pagination until the cashier refreshes the applied search.

An interrupted detail shows a retry button for the same cancellation ID.
The heading receives focus on retry. The stored receipt must match the
selected list record before the UI displays lines or reads related evidence.
A mismatch never offers the interruption shortcut. Closing, replacing the
selection, changing operator or leaving the page prevents late publication.
Nested panels keep their existing recovery rules.

Each continuation captures its original cursor. Busy and error states cannot
authorize a write. Changing the cash list or detail reader starts a fresh
results view, including when an earlier reader returns. The current scope still
owns form edits. Changing operators or locking the screen disposes that scope.
The cancelled-event adapter also checks cancellation before projecting a late
result. Existing subject, branch, amount, cursor, permission and PIN checks
remain in place.

The boundary covers the history reads and pending kitchen-copy status lookup.
There is no new deadline for POSTs or local journal operations. No automatic
retry, command replay, new API, financial rule, migration, dependency or CI
budget is introduced. A transport that ignores cancellation can keep running
internally. The UI is free to move on when its own wait ends.

## Preserving long search drafts

A browser maxlength can turn a pasted cancellation request ID with an
extra suffix into a valid 36-character ID. The same risk applies to receipt
numbers, table and staff identifiers, reason text and original order filters.
The cash, cancelled and original order search forms keep the complete
single-line draft editable. The existing query validators check the value
before a search can replace the applied criteria.

| Filter | Existing limit |
| --- | --- |
| Cash receipt number | 128 |
| Other cash identifiers and original order filters in either bill | 256 |
| Cancelled table, session and employee identifiers | 128 |
| Cancellation request | 36 characters in the existing lowercase UUID format |
| Recorded reason substring | 500 |

Length checks use the contract's JavaScript string length. The bill searches
and cancelled order filters trim outer whitespace before validation. Cash
original order IDs retain exact matching, including rejection of padding.

On rejection the form identifies invalid fields, associates each with its
hint and focuses the first one, including on repeated submission. Editing,
restoring or clearing the filters removes the old hints. A rejected search
keeps the current pages, selection, detail, links and observation intact.
Refresh still reads the applied criteria.

The native Edge CashHistory Flow, CancelledOrderSearch Line and both bill
Paging cases exercise overlong input, keyboard focus and restoration while
the original results stay open.

## Loading more bills with the keyboard

The footer of each nonempty list reports its loaded bill count and whether
another page is available. The count covers only accepted rows in that list.
It is independent of the detail position and any other open history.

With focus on the load-more button, press Enter. Focus stays in the footer
while the request runs. On success, focus moves to the first added row, even
when the final page removes the button. Press Enter on a row to open it.
Loading more does not select a bill, replace an open detail or apply edits.

A retryable failure returns focus to the same button. A rejected cancellation
page that requires refresh focuses the explanation and keeps paging disabled.
Moving to a filter, another list or a detail before the response arrives
cancels the focus transfer. Replacing the search also discards that transfer.

Both Edge Paging scenarios verify the first new row is visible and focused
with no selection. The cancelled scenario retries an interrupted read. Cash
SourceFailure checks focus on the retry control after rejected responses.

## From a recorded line to its original orders

A cashier can start from a paid item or a line of a cancelled unpaid bill.
On both bills, the same shortcut is available from recorded cancellation
events, line discounts and post-submit price overrides. It searches original
orders within the selected bill by the exact recorded line ID. This
starts a new order search, discarding previous order filters, selection and
cursor. The outer history search, selected bill and other sections stay open.
The cashier still chooses which matching order to inspect.

The adjustment itself identifies the submitted line. A later cancellation
can remove a priced item from the paid snapshot without erasing the original
action. Never substitute another paid line with the same product. A bill-wide
discount has no line target, and a draft price approval identifies a basket
line only. Neither offers this shortcut. Viewing the source makes no extra
order request until the cashier selects a line.

Cancelled bill lines can carry IDs longer than the 256-character order filter
allows. When the ID cannot be searched, show the original ID and explain the
limitation. Never truncate it. The shortcut requires both order readers.
A missing criteria confirmation, malformed evidence or empty match never
triggers an unfiltered retry. An empty result only describes the available
Branch snapshots with production stations.

The return button takes focus to the initiating line without another read.
Repeated actions on one line retain distinct return targets, even across
pages. If the source has left the screen, focus returns to the first order filter.
Closing or changing bills discards the link. Reading the same line again
starts a fresh search, even if the identifier has not changed.

Both order panels show the applied batch, line and station separately from
edits. Search validates the draft before replacing the results. The existing
cancellation form trims surrounding whitespace and cash IDs remain exact.
Invalid input preserves the previous query, loaded pages and inspected order.
Refresh rereads the applied query while keeping edits. Restore resets the
fields locally and focuses the batch field. Clear runs a new unfiltered order
search within the same bill.

Edge CashHistory Flow covers return from both paid items and cancellation
events. CancelledOrderSearch Line checks the exact linked query, draft
restoration and return without another order search. CashPrices,
CancelledBillAdjustments and CancelledBillEvents exercise keyboard navigation,
the bill-specific GET, and return to the same source without reloading it.
These checks use local fixtures and do not certify hardware.

## Finding items within the open bill

The item finder runs in memory over the selected bill's recorded lines.
It appears only for a nonempty list and keeps every row mounted in its
original position. Typing updates the number of matching rows, counting a
line once even when several fields match. It never filters the transaction
list, recomputes totals, or searches a different bill.

- Text search finds literal substrings in the recorded name or note, and in
  option names for paid items. It ignores letter case and treats runs of
  whitespace as one space. Each field is compared separately.
- Line ID search compares the entire identifier, including case, after
  trimming surrounding whitespace. Paid items also support exact order
  batch IDs. No truncated IDs or current menu data are used.
- Enter or the first-result button focuses the first match. Previous and
  next follow recorded order and stop at the ends. The return button focuses
  the search box. Escape in that box or the clear button clears the text.
  Composition keys do not move focus. Changing the query or field resets
  the active result. Changing bills discards the finder state.
- Links from other evidence still reach unmatched rows. Their return targets
  remain independent of the finder, as do pending order filter edits, print
  evidence and the isolated order line view.

The CashHistory Flow and CancelledOrderSearch Line Edge cases check local
navigation, focus and preserved evidence using the disposable Branch host.

## From a bill item to loaded evidence

Each paid or cancelled item can expand a list of links to evidence already
present in the same bill. The count describes available links only. It is
not a historical total. No link list appears when the row has no targets.

The existing “ดูรายการนี้ในบิล” buttons register with their exact recorded
line. This includes the displayed original order, line discounts, submitted
price changes, cancellation events and the local side of transfers. Each
request is identified separately, even for repeated actions on one item.
Incoming transfers use the destination ID and outgoing transfers the source
ID. No link is inferred from a name, draft, bill-wide discount or missing line.

Selecting a shortcut focuses that exact button, reopening its transfer
disclosure when necessary. The button takes the cashier back to the item.
This makes no request and leaves search edits, other return targets and print
evidence in place. Links follow mounted rows as pages arrive, an order is
isolated or the cashier switches evidence sources. Changing bills discards
the index. No evidence is retained outside the open detail.

The Edge cash and cancelled scenarios follow shortcuts in both directions,
including paged adjustments and collapsed transfers. They exercise the
existing read-only fixtures without contacting hardware.

## From an evidence row to the recorded bill item

Within a paid or cancelled bill, the cashier can follow a submitted order
line, line discount, post-submit price override, cancellation line or transfer
to the corresponding item in the bill. The lookup uses the complete line ID
in the open bill only. It preserves case and never uses the product name,
row position or current menu to fill a gap. A bill-wide discount or draft
price approval has no submitted line target.

The highlighted item names the source of the jump. Returning focuses the
same button, including repeated adjustments on different pages. It reopens
collapsed transfer details. If the source has disappeared, focus stays on
the bill item instead of moving to a replacement. A different bill has
its own targets, even if the same identifier appears again.

An available snapshot that lacks the item shows a missing-match message.
This can happen after cancellation. It does not establish why the item is
absent. When the snapshot itself is unavailable, the bill section reports
that limitation and the source does not claim a mismatch. Both cases keep
the original evidence visible.

The jump and return use the loaded items only. Neither performs a Branch
read, applies an edited order filter, changes the isolated line view, nor
selects anything for reprint. Explicit original-order searches remain
independent. The local Edge fixtures cover both directions, missing paid
lines, multiple pages, the selected source and preserved print attempts
in CashHistory, CancelledOrderSearch, CashPrices, CancelledBillAdjustments
and CancelledBillEvents.

## Following a transfer within the selected bill

Expand a recorded move in either cash or cancelled bill history. For an
outgoing move, the source line belongs to this session. For an incoming
move, the destination line belongs to this session. Match that ID exactly
against the recorded items in the open bill. A match lets the cashier jump
to the highlighted item without a read or a change to the order filters.
The return control reopens a collapsed transfer and focuses the exact
initiating button, including on later pages and repeated moves of one line.
If the original control has gone away, focus stays on the bill item.
Changing bills clears the target.

A paid snapshot may omit a transferred line. Keep the move visible and
explain the missing match. Never substitute a sibling product. An outgoing
line can still start an explicit original-order search in this session
when both readers are available and the full source ID fits the filter.
An incoming transfer does not authorize a lookup in the sending session.
The destination ID identifies a moved item and does not prove submission.
No shortcut changes the transfer, payment, order or print state.

Edge CashTransfers and CancelledBillTransfers compare the selected line
against the fixture allocation, check return focus across collapsed rows
and pages, and distinguish local jumps from outgoing order requests.
The original and copy print evidence remains attached to its transfer.

## Finding the applied line inside an original order

In both histories, open a matching order to see every recorded line in the
order returned by the Branch. A label marks the exact applied line ID. The
position counts rows within this snapshot. The submitted sequence is shown
separately because sequence numbers can have gaps. Duplicate item names,
partial IDs, case differences and unsaved filter edits cannot move the mark.
An unfiltered search or a search by batch or station alone has no line mark.

Use the jump button to focus the marked line and the return button to focus
that same shortcut. Opening a snapshot or receiving a reply does not jump
to the line. On a multi-line order the cashier can show just the matched
line and toggle back to the complete list. This local view retains the
position, original quantity, fulfillment type, options and note. It makes
no additional request. Changing or closing the selected order or applying
another search resets the view. Restoring draft fields keeps the current
view open.

Only validated details can display a match. The local display choice does
not filter print evidence, select a kitchen copy or change authorization.
CashHistory Flow checks the paid line and the fully cancelled line in the
same original snapshot, including a narrow window and loaded print attempts.
CancelledOrderSearch Line checks the return shortcut with an unapplied edit.

## Inspecting the original orders within a bill

Open a recorded production order in a cash or cancelled bill to move focus to
its detail heading. With two or more loaded orders, use the previous and next
buttons to inspect one snapshot at a time. They follow the current list order
and stop at each end. The position counts loaded order snapshots, independent
of the bill position, quantities or number of printed copies.

Only the order list requests another page. The first added row receives focus
if the cashier is still waiting at that control. This leaves the inspected
order open and preserves unsubmitted filters. A failed cash continuation can
be retried. A rejected or interrupted cancelled-order continuation still
requires refreshing its order list. Neither path replaces the parent bill.

Retrying an unavailable detail requests the same snapshot and focuses the
heading. Replacing or closing the order retires its outstanding reads and
removes its print evidence. Close returns focus to the last inspected order.
Replacing either order reader resets the results and selection, even when a
previous reader returns. The cashier can still edit the draft filters.

These are read-only operations. They do not submit an order or send a print
job. The Edge ReadRecovery suite checks both order and print recovery paths,
closing back to the selected row, and moving between rows 20 and 21 after
a cancelled-order page timeout and explicit refresh.

## Reviewing consecutive bills

In either history, select a row to open its detail. When at least two bills
are loaded, the previous and next buttons move one row at a time in the
displayed order. The position counts loaded rows only. The first and last
positions disable the corresponding button. A single linked receipt or
cancellation has no adjacent controls.

Use the list's existing load-more action to extend the range. An accepted
page adds rows without replacing the current detail. A failed continuation
keeps the previous boundary. Browsing never requests another page, changes
the search or applies draft filters.

Each move reads the selected bill through the same detail path as a row
click. It clears the preceding bill's sections, cancels outstanding detail
reads, reveals the selected row and focuses the new heading. If a read fails
or returns conflicting evidence, the operator can move again or close the
detail. Closing returns focus to the last selected row.

The Edge Paging cases traverse the loaded page boundary in both directions
on wide screens and verify adjacent selection on narrow screens. They check
the position, keyboard focus, selected row, unchanged list request count
and return to the list.

## Moving between sections of a bill

The cash and cancelled history indexes link each shortcut to its own panel.
Enter moves focus to the return button above the panel. Pressing Enter there
returns to the same shortcut. These jumps keep the selection, search, panel
instances and any pending reads in place. If the selected panel disappears
or only one section remains, the jump ends. Restoring a panel requires a new
selection before the return button appears again.

While the return button has focus, changes in the height of earlier panels
can move it even if the total height stays constant. The view follows that
movement until the operator moves focus, uses a key, scrolls with the wheel
or touches the panel.

The cancelled-bill navigation test waits for the list and detail GETs and
one initial GET for each of orders, table changes, transfers, draft prices,
adjustments and events. Rendering the index alone does not mean all six
panel reads have started. The test checks the exact requests before moving
focus and verifies that navigation adds none. A separate case holds the
responses while navigating. The cash history case holds the shift lookup.

The Edge Paging cases visit every shortcut with the keyboard on wide and
narrow screens. They check that a second traversal issues no transaction
history requests and that closing the detail returns to the original row.

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeCashHistoryPaging.ps1 -Cases Paging
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledBillHistory.ps1 -Cases Paging
```

## Verification on one clean commit

The UI tests exercise the 9,999 and 10,000 ms boundary, ports that ignore
abort, immediate exceptions, delayed results and cancellation on replacement.
They check stale values, explicit retries, draft isolation, timer cleanup,
access to late fields and the pending kitchen-copy journal.

For the cancelled history change, run these checks sequentially with fresh
report paths on the same clean commit. The Paging and TransportFailure cases
interrupt network requests. CancelledPage and CancelledDetail hold replies
until the real ten-second deadline and check that retry uses the same URL.
The date suite checks pinned days, stale pages and rejected continuations.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledBillHistory.ps1 -ReportPath .handoff/cancelled-bills.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledHistoryDate.ps1 -ReportPath .handoff/cancelled-dates.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransactionHistoryAcceptance.ps1 -Suites ReadRecovery -ReportPath .handoff/history-reads.json
~~~

The selected ReadRecovery suite produces a partial report. Only the full
manifest below qualifies for the full acceptance check.

TransactionHistoryAcceptance manifest 1 uses report schema 1. It reuses the
existing native runner definitions. The cash and cancelled suite names gain
distinct prefixes in this combined plan to disambiguate History and Dates.
The three original manifests and their historical reports keep their identities.

| Source | Cases |
| --- | ---: |
| [Cash history search](0301-pc-pos-cash-history-unified-acceptance.md) | 42 |
| [Cancelled history](0303-pc-pos-cancelled-history-unified-acceptance.md) | 112 |
| [Movement history](0296-pc-pos-movement-history-acceptance.md) | 97 |
| ReadRecovery | 24 |
| **Full acceptance** | **275** |

Run from the repository root on Windows with Edge and installed dependencies.
Serialize native runs on the shared loopback port. Each new run needs a fresh
ignored JSON path. The last command also checks lint, build, dependency audits
and the non-hardware test suite.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransactionHistoryAcceptance.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransactionHistoryAcceptance.ps1 -Suites ReadRecovery -ReportPath .handoff/history-focused.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransactionHistoryAcceptance.ps1 -ReportPath .handoff/history-full.json
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransactionHistoryAcceptance.ps1 -CheckReport .handoff/history-full.json
pwsh tools/verify.ps1 -Quiet
~~~

The native host uses disposable Branch fixtures. The new cases hold real,
authenticated GET responses in Edge with the production timeout intact. They
exercise list, detail and continuation recovery, independent evidence panels,
order and print history, replaced selections, navigation and lock. They compare
business, payment, print, drawer, audit and outbox data before and after the
reads. Only explicit lock can end the employee session during observation.
The tests do not exercise physical equipment or certify a live outage.

Only one uninterrupted full run on the same clean commit can pass. The native
engine checkpoints completed cases and preserves the remaining count after a
failure. The report check reads the canonical file, validates the ordered
manifest and current checkout, and performs no builds or browser actions.
Partial and separate reports cannot be combined or relabelled as full evidence.

D21.3 requires explicit user approval before merge for the payment, printing
and security-sensitive parts of this read lifecycle. Remote CI remains separate.
