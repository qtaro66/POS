# ChangeTable recovery and terminal-boundary acceptance

The schema-41 ChangeTable implementation from D03 is unchanged. Expand the real
Edge/HTTPS Branch acceptance matrix from five to thirteen move cases while
retaining all 28 earlier payment/cash/closure cases. One default 41-case plan
and clean-final-commit report now cover the combined workflow.

New recovery cases join failed command-status lookup, original-employee-only
recovery, wrong-session acknowledgements after a real commit, unsent transport
across Branch restart and conflicting destination/reason on the same request ID.
They inspect the actual readonly IndexedDB journal before reload and after
recovery. Failed/unknown results retain the exact original bytes; reload never
checks or sends automatically. Original explicit unsent retry requires a second
status read before the same-body POST. Replacement employees cannot take over.

New terminal-boundary cases hold both same-session move requests behind a
transport barrier, or hold a move until another terminal's RequestPayment
commits. The concurrent case permits either active employee to win and verifies
the actual audit actor and exactly one transition/outbox event. Payment lock
must preserve A01 and reject stale movement before original cash settlement.
The draft case saves an unsent basket through the real UI, moves the same empty
server session, preserves the complete local draft and submits it once at A02.

All cases finish cash simulation and verify one capture/receipt job, retained
policy/production/preview data and no physical print attempts/drawer events.
Accepted and rejected move replay after completion must preserve the original
receipt without mutating Completed or duplicating events. Existing ordinary
lost/unsent/restart cases gain the same journal-integrity checks.

Browser business mutations use the authenticated Branch API. Node opens SQLite
read-only; IndexedDB evidence inspection uses readonly transactions. The API
process alone seeds its disposable SQLite fixture. No schema, runtime product,
API contract, dependency or CI change is introduced. This controlled transport
and orderly-restart evidence does not establish hardware, provider, Central,
PostgreSQL, power-loss or process-kill-during-commit acceptance.

See [the browser matrix](../testing/cancel-payment-browser-cycle.md). Final
handoff requires the complete repository gate and the browser report on the
same clean commit. D21.3 approval still applies when the handoff checker marks
the shared payment/cash acceptance paths as high risk. TransferItems remains a
separate implementation slice.

## Whole-table review coverage

The current 84-case CancelPayment suite includes MoveSubset and MoveDeselect.
MoveSubset submits a Takeaway line with a note, checks a notice for one of
three units, changes the count and restores it, and requires a new confirmation
before the first move POST. MoveDeselect checks the manual handling instruction
for a routed line with a zero notice count. Both cases compare the submitted
selection with the cashier document, check the notice jobs and finish simulated
cash settlement. The TransferItems suite also exercises the shared line display.

Component coverage includes identical menu names with different fulfillment,
stationless and empty moves, changed source details at the same version, a
missing or payment-locked selection, returning to a previous source, and a
destination-only refresh. See [move review](0246-pc-pos-change-table.md)
and [destination retries](0331-pc-pos-table-operation-read-recovery.md).
