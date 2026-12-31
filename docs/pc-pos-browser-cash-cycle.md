# PC POS browser cash-cycle acceptance

Run in an isolated test Branch with synthetic data, a disposable browser profile,
and the PC POS web app served over trusted HTTPS. Provision two PC POS devices
and an employee authorized for ordering. Seed a sellable item with a known price
and two available tables. Enable the test cash cycle and use simulated receipts.
Use a disposable Central endpoint for the reconnect scenarios.

Record browser version, Branch and app commits, fixture totals, and pass/fail
for each row. Keep PINs, pairing links, tokens, and device IDs out of evidence.

| Scenario | Steps and expected result |
|---|---|
| Pair and log in | Pair the first browser with its PC POS link. Try an invalid PIN, then the authorized PIN. Confirm that reloading retains pairing and requires signing in again. |
| Start shift | Open with 500.00 and confirm the shift. Try a second open and confirm only one shift is active. |
| Sell | Open a table, add a priced item, change its quantity, and submit. Reload and sign back in. Verify the sent quantity, amount, and table state. |
| Settle | Request payment and try tender below the amount due. Verify no settlement. Complete the first sale with exact tender and the second with overpayment. Verify the applied amounts and change. |
| Concurrent settlement | Sign in on both devices, open the same payment on both, and submit from both. Verify one settlement, receipt job, and cloud completion event. Refresh the stale view and verify the table is available. |
| Receipt | Compare the simulated receipt with the settled sale. Reopen the receipt and check that the simulation result is stable and there is no second payment or receipt job. |
| Outage and restart | Stop only the test Central endpoint. Complete a test sale and verify the Branch cloud status shows pending work. Restart the Branch process using the same database, sign back in and verify the closed table and persisted pending work. |
| Reconnect | Restore Central. Verify the Branch backlog drains and Central records one completion per sale. |
| Reconcile | Close a test shift with opening float plus applied cash amounts. In another shift enter a deliberate discrepancy. Verify zero and the signed difference respectively. |

## Local Branch fixture

From the repository root, build and start the loopback-only host.

```pwsh
npm run build --workspace apps/pos-web -- --mode browser-fixture
dotnet run --no-launch-profile --project tests/Pos.PcPos.BrowserHost -- (Resolve-Path apps/pos-web/dist).Path
```

Open https://127.0.0.1:17443/ in a disposable browser profile. The host
creates an ephemeral self-signed certificate for loopback. Accept the
certificate for this fixture only. Use the one-time link and synthetic PIN
printed by the host. Stop with Ctrl+C to remove the temporary database.

This fixture serves the built UI and real Branch routes from the same
origin. It issues two one-time pairing challenges and does not start Central.

Run the loopback HTTPS smoke test from the repository root after building the
browser fixture. Stop any existing fixture host first.

```pwsh
pwsh tests/Pos.PcPos.BrowserHost/Test-CashSale.ps1 -Dist apps/pos-web/dist
```

The smoke test sends HTTP requests and restarts the Branch fixture with its original database. It checks that paired devices, the settlement and receipt outcome, the released table, and the shift balance survive the restart. Use the browser checklist above for UI
acceptance.

The smoke test starts a separate loopback Central fixture after Branch
restarts. It uses the Central ingestion handler with an in-memory store,
and replaces the first successful cash acknowledgment with HTTP 503.
The test checks ordered ingestion, a single stored cash event, a
duplicate delivery, and an empty Branch outbox. It uses ports 17443 and
17444 and does not require PostgreSQL.

Run the smoke test sequentially with `-Scenario Balanced`, `-Scenario Short`,
and `-Scenario Over` to exercise counted cash of 700, 690, and 710 against
an expected 700. Short uses exact tender; Balanced and Over use overpayment.
Every run rejects insufficient tender and verifies restart and reconnect.

## Automated Edge acceptance

With Microsoft Edge and Playwright 1.65.0 available to Node, run from the
repository root after stopping other fixtures on port 17443.

```pwsh
npm run build --workspace apps/pos-web -- --mode browser-fixture
dotnet build tests/Pos.PcPos.BrowserHost
node tests/Pos.PcPos.BrowserHost/browser-cash.cjs apps/pos-web/dist
```

The Edge runner opens a registered table from the available table list in PC POS.
It then uses browser controls for ordering, cash, receipt and shift close.
Concurrent opens the same table from two Edge contexts. EmployeeIsolation
submits from a stale available-table list. Both verify that Branch returns the
same session to both devices and that a refresh removes the available-table
action.

LostResponse drops a committed open response. ReloadUnsent blocks the open
request before it reaches Branch. Both reload the tab and sign in before
recovering the original request and continuing the sale.
The observer explicitly refreshes the table list after settlement.

Run all thirty combinations of recovery mode and shift outcome with the same build.
Each case restarts Branch, recovers the original cash request, checks the
shift difference, and verifies delivery to the in-memory Central fixture.
Keep both fixture ports (17443 and 17444) free.

```pwsh
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashRecovery.ps1
```

`ReloadLost` drops the response after Branch accepts payment. `ReloadUnsent`
drops the request before Branch receives it. The expected shift differences
are 0, -10, and +10 respectively for Balanced, Short, and Over.

LostResponse checks that the tender field is replaced by a review of
the saved amount, session, version and request ID. Explicit retry sends the
same original body while the second terminal attempts settlement. The losing
terminal shows the confirmed rejection, no retry and a blank tender field.
The reload cases verify the same review after sign-in and no additional cash
POST before explicit recovery. A replacement employee sees no saved details.

EmployeeIsolation and EmployeeIsolationUnsent verify that switching employees hides the pending cash recovery action and that the original employee can recover the original cash request after a dropped response or a request that never reached Branch.

### D18.7 change and print evidence

After settlement or explicit recovery, match the receipt and change
against the Branch response. The change overlay must not intercept pointer
events. The cash input leaves the floor immediately. Short uses exact tender
and simulates print failure while the overlay is visible. The Flow case in
the cancellation runner waits for expiry before triggering a failed print
and verifies the receipt-specific warning on Tables and System. The
MultiSale case checks each new receipt and amount. The UI suite additionally
checks the 10-second boundary, operator isolation, rapid subsequent sales,
stale results, uncertain print responses and floor refresh failure.

### Checking a lost receipt simulation reply

Run the two focused cases from the repository root in PowerShell.

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeCancelPayment.ps1 -Cases CashMalformed200,CashMalformed409
```

Both cases recover the original cash sale, then lose the simulation reply
after Branch records it. The first manual evidence read returns a different
receipt number and must leave the warning actionable. The next read confirms
the original simulated text from Tables (CashMalformed200) or a recorded
failure from System (CashMalformed409). Check the result across both pages,
the two GET paths, one simulation POST, unchanged Branch record, no further
cash submission, no print attempt and no drawer event. UI tests cover absent
evidence, timeout, employee replacement and an older read completing after
a new sale.

### Itemized cash receipt checks

Run the following from the repository root with the hardware-free Edge host.

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeCashRecovery.ps1 -Modes Concurrent,MultiSale,ShiftHandoff -Scenarios Balanced,Short -NextShiftScenarios Balanced,Short
```

The eight combinations cover concurrent cashiers, multiple sales and shift
handoff. Compare the successful on-screen receipt with the Branch preview and
replayed simulation. A failed outcome must keep null text on replay even
when a preview is available. After Branch restart the cross-shift cases
check the table, item count, tax base, VAT, rounding and cash amounts for
each receipt against its saved bill and sale. These checks use synthetic
data and do not access hardware.

### Cash-cycle acceptance coverage

The runner covers seven single-shift modes across three closing cash outcomes and all nine pairs of ShiftHandoff outcomes.
Central ran with an in-memory store and receipt printing was simulated.

| Mode | Balanced | Short | Over |
| --- | --- | --- | --- |
| Concurrent | Yes | Yes | Yes |
| LostResponse | Yes | Yes | Yes |
| ReloadLost | Yes | Yes | Yes |
| ReloadUnsent | Yes | Yes | Yes |
| EmployeeIsolation | Yes | Yes | Yes |
| EmployeeIsolationUnsent | Yes | Yes | Yes |
| MultiSale | Yes | Yes | Yes |
| ShiftHandoff | Yes | Yes | Yes |

To rerun a specific mode and shift outcome, pass both filters. Omitting them
runs the full thirty-case suite.

```pwsh
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashRecovery.ps1 -Modes EmployeeIsolationUnsent -Scenarios Short
```

The default run includes 33 cases: seven recovery modes across three cash
scenarios, nine shift-handoff combinations, one store-lifecycle case, one shift-transition case, and one
two-Branch receipt-isolation case. StoreLifecycle, ShiftTransitions and BranchIsolation use
fixed fixture amounts and run once when the scenario filter includes Balanced.

Use `-ListCases` to preview the selected mode and shift combinations without
building or launching the fixtures. The same filters apply to the preview
and the actual run.

```pwsh
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashRecovery.ps1 -ListCases -Modes ReloadLost -Scenarios Short
```

The LostResponse and ReloadUnsent modes also interrupt order submission.
After restarting Branch with the same database, reloading, and signing in,
LostResponse checks the durable result without
another POST. ReloadUnsent explicitly resends the original request body.
Both modes continue through cash settlement and shift close. Every mode verifies
that Central receives one SubmitOrder with the original request ID and one CompletePayment.

MultiSale settles A01, restarts Branch with A02 still open, then settles A02
and a new A01 session. It checks three distinct receipts and sessions, three
order and payment events in Central, and expected shift cash of 900.

ShiftHandoff closes the three-sale shift, switches employees on the same
terminal, then opens the next shift with 300. After a Branch restart, it
replays the original receipt, sells another bill and expects 400 in the new shift.
Central must receive four orders and four settlements in sequence.

ShiftHandoff verifies that the first three sales share the original shift and
employee, while the fourth belongs to the new shift and employee. Compare
the shifts across all nine pairs of balanced, short, and over, then replay
the fourth settlement after closing to confirm the original result.

Filter the second shift independently with "-NextShiftScenarios". This filter
applies to ShiftHandoff cases only. For example:

```pwsh
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashRecovery.ps1 -Modes ShiftHandoff -Scenarios Short -NextShiftScenarios Over
```

ShiftHandoff also verifies that an invalid PIN cannot close the first shift,
a repeated close with a changed count returns a conflict, and the next employee
can open a shift after Branch restarts with the same database.

The cross-shift cases read the disposable Branch database in read-only mode
to compare both persisted close records (cash, difference, employee and time)
with the API responses and check that no open shift remains.

The cross-shift audit also joins each cash sale to its simulated receipt job,
recalculates each shift from its opening cash and applied sales, and matches
payment request IDs through the Branch outbox to the events acknowledged by Central.

After both shifts close, the cross-shift cases restart Branch once more,
compare all four rendered receipts with the persisted sale amounts, and
verify that asking for the opposite simulated outcome keeps the original
success or failure result for each receipt.

While the second shift is open, the cross-shift test retries the first shift's
close and attempts to close the new shift with another employee's PIN. It
then verifies the current shift still accepts sales and closes on its own ID.

After both shifts close, ShiftHandoff verifies that delayed open requests for
closed shift IDs return a conflict and leave the opening and closing records intact.

Cross-shift acceptance submits two concurrent copies of the new shift open
and close requests over HTTP. It verifies one successful transition and one
conflict for each, then checks durable history, receipt replay and Central sync.

### Shift transition contention and lost responses

Build the fixtures as above, then run:

```pwsh
node tests/Pos.PcPos.BrowserHost/browser-cash.cjs apps/pos-web/dist Balanced ShiftTransitions
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashRecovery.ps1 -Modes ShiftHandoff
```

The first command checks five scenarios in one disposable fixture: distinct
concurrent opens, a competing open and close, distinct concurrent closes,
lost open response across restart, and lost close response followed by a sale
and close under a second employee. Contention uses authenticated requests
from two paired Edge contexts. Loss is injected after Branch commits.
The second command runs the nine existing cross-shift outcome pairs.

The PC POS test shift form adds a read-only status check. ShiftTransitions
exercises seven UI cases in addition to the five transition checks: lost and
unsent open and close, a second terminal with an older shift, employee switch,
and a failed status read followed by a successful read without a mutation.

The shift form scopes its remembered shift by service origin and Branch ID.
A status read blocks further shift actions until it completes. The transition
runner also checks status with an invalid session and verifies a second
terminal can discover and close an active shift.

ShiftTransitions pairs a fresh Edge context after a Branch restart while a shift
is still open, then checks its current opening cash. The second terminal also
discovers the successor shift before selling. Branch HTTPS integration covers
missing, expired and revoked sessions, Mobile and unassigned device roles, and
looking up a closed shift owned by another branch.

The second terminal discovers the successor shift, sells one bill, and retries
an unsent close itself. The test checks the original shift ID, one close record,
and a balanced close of 400.

### Two Branches in one Edge tab

Build in browser-fixture mode and run:

```powershell
npm run build --workspace apps/pos-web -- --mode browser-fixture
dotnet build tests/Pos.PcPos.BrowserHost
node tests/Pos.PcPos.BrowserHost/browser-cash.cjs apps/pos-web/dist Balanced BranchIsolation
```

The fixture uses two loopback origins with separate databases. It pairs the same tab with each Branch, sells on the same table identifier in both, and verifies separate shift IDs, cash change, and close totals. Returning to the first origin restores its pairing and finds its own open shift.

The receipt check reads each sale receipt using the corresponding Branch session and confirms the other Branch returns HTTP 404 for that number. The shift component test uses one origin and separate Branch storage keys to verify that a delayed close-status response cannot change the selected Branch display or stored shift.

### Save Edge recovery evidence

Use an unused JSON output path. The runner records the selected, attempted,
passed, and failed counts plus each attempted case's filters, exit code, and
duration. After the build, the runner writes a Running snapshot and replaces it after each case. If interrupted, the last snapshot contains the cases recorded so far. Completed means all selected cases ran, while StoppedOnFailure means the run ended early. Add the optional continuation flag to collect failures in one run.
Any failed case still causes a nonzero exit. Build errors stop before running
the cases. Case listing does not write a report.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashRecovery.ps1 -ContinueOnFailure -ReportPath (Join-Path ([IO.Path]::GetTempPath()) ("edge-cash-" + [guid]::NewGuid() + ".json"))
```

The JSON also records the starting Git commit, whether the worktree was clean
before building, UTC start and update times, and whether the runner was set to
continue after a failure. PlannedCases is the ordered selection. Cases is the
completed prefix of that selection. Compare the two arrays to identify cases
left to run when a report is incomplete.

Use the prior JSON to select failed and unattempted cases. Filters still apply,
and the runner writes any new evidence to a separate file. These cases are
fresh runs against the current checkout, with independent fixtures.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashRecovery.ps1 -RerunFromReport previous.json -ReportPath retry.json
```

### Cash-cycle requirements coverage

| Requirement area | Edge evidence | Remaining product acceptance |
|---|---|---|
| D04 PC POS tables, orders and recovery | Open registered tables, submit orders, handle lost or unsent cash requests, and recover across reloads and Branch restarts | Verify the production workflow with a deployed Branch and representative master data |
| D04.5 cash and change | Exercise single-tender test settlement, exact and excessive tender, the simulated change overlay and independent shift totals | Verify the production payment flow, including split tender, rounding and the change overlay |
| D04.11.5 store and shift | Exercise test shift transitions, concurrent commands and reconciliation | Verify production store and shift controls, optional drawer count and close reports |
| Receipts and Central reconnect | Exercise simulated receipt stability, cross-Branch lookup and idempotent delivery to fixture Central | Verify deployed synchronization and receipt issuance. Physical printer and drawer acceptance remains deferred |

### Durable store lifecycle through Edge

Run the fixed-amount store scenario from PowerShell:

```powershell
& ./tests/Pos.PcPos.BrowserHost/Test-EdgeCashRecovery.ps1 -Modes StoreLifecycle
```

The fixture grants OpenStore to its primary employee and retains the second
active employee for handover and close commands. The browser opens the store
with 500, sells 100 in each of two shifts, recovers a committed CloseShift after
losing its response, and reads its immutable NotReconciled cash snapshot.
After restarting the Branch, it closes the same second shift with 690 and
checks expected 700 and difference -10. It retires an unsent opening request,
verifies a late submission conflicts, and reconnects fixture Central to confirm
one delivery per committed sale.

Lifecycle not-found and conflict responses include JSON error bodies so the
ordering client can distinguish an absent store and a definite conflict from
an unreadable response. The first-visit open-store screen exercises this
contract over a real HTTPS connection.

The scenario uses simulated receipts and an isolated fixture Central. Store
and shift lifecycle events are not yet delivered to Central.
