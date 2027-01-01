# Store and shift timeline

The PC POS store workspace reads a Branch-scoped timeline from the persisted
lifecycle command history. Opening commands provide the store and shift
attribution and timestamps. Closing entries use the saved closing snapshots.
Read requests do not require an additional employee PIN.

The timeline orders shifts by their durable command sequence and retains
store/session identifiers. It uses the current Business Date's recorded shifts
and identifies active shifts separately from completed ones. The workspace
shows opening and closing attribution, local display times and elapsed time,
using the Branch's observation time for an active shift.

The closing viewer reads the saved snapshot for the selected store and shift.
Later shifts, retirement of another request and current cash changes must not
rewrite an earlier closing. Null actual cash and difference display as
NotReconciled.

## Checking a saved closing

The timeline and the closing lookup read the same historical entry. Before
showing details the dialog compares the store and shift IDs, opening cash,
opening and closing attribution, local dates, timestamps, closing operation,
reconciliation state and cash amounts. UTC offsets of zero and trailing
fractional zeros are equivalent. Differences below one millisecond still
matter.

When the row has captured cash totals, the detail must also match the saved
store and shift amounts, receipt counts, bill breakdowns and table counts.
An explicit null summary means no snapshot was recorded. Older rows that
omit the field can still open a detail containing a saved summary. The dialog
never substitutes current totals for missing evidence.

A failed or conflicting read hides the whole result. Use the read-again
button to request just that shift. A new timeline, lifecycle state or loss of
closing access discards the selection and cancels any pending lookup. Closing
the dialog or pressing Escape returns focus to the initiating row without
reloading the timeline.

Run the two focused Edge checks from the repository root in PowerShell.

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeReportReadRecovery.ps1 -Cases ClosingRefresh,TimelineRefresh
```

## Scope

This closes the lifecycle timeline and recorded-closing display portion of
D18.9. Full D04.11.7 reports still need immutable sales, payment method,
tax/discount and cancellation summaries captured at closing, together with
Central lifecycle events. The saved lifecycle snapshot is the available source
for expected/actual/difference and closing attribution.
