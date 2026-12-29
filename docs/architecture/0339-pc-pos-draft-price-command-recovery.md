# PC POS draft price command recovery

An unsent basket price change belongs to one saved basket and one Branch command.
This extends the [draft price workspace](0276-pc-pos-draft-price-workspace.md),
[latest approval review](0277-pc-pos-draft-price-head-recovery.md) and
[order entry read recovery](0332-pc-pos-order-entry-read-recovery.md) under
D01.2, D18.2–D18.4, D18.6 and D20.2/D20.4. It uses the existing Branch contract,
approval permission, IndexedDB schema and SubmitOrder behavior.

## Operator recovery

| Situation | Operator action | Saved state |
| --- | --- | --- |
| The first local reservation fails | Refresh the basket before starting a new price command. | No price POST occurs. The last committed basket is intact. |
| The original POST result is uncertain | Check the pending command by its original ID. | The command stays in the basket without a PIN. Reload and a new sign-in do not send it. |
| Branch returns an exact, authenticated v1 absence | Request a fresh PIN and explicitly retry. | The client rereads the original basket before enabling retry and again after PIN entry. Only the saved command can be sent. |
| Branch confirms an approval or a definitive rejection but local storage fails | Use **บันทึกผลราคาที่ทราบแล้วในเครื่อง** while the result is visible. | The confirmed result stays in the current editor. This action updates the original basket locally without a Branch call. |
| The screen locks or the client is replaced | Sign in and explicitly check the saved command again. | The in-memory result and PIN input are discarded. The PIN-free command remains for its owner. |
| The basket changed while a result was in flight | Inspect the refreshed basket and explicitly check its saved command with the original owner. | The stale result and its local completion action are cleared. They cannot overwrite another row, even when an ID and revision were reused. |
| A prior approval was superseded | Inspect the current Branch head and explicitly confirm the existing approval when eligible. | The old approval stays marked invalid until reconciliation. Sending remains blocked without a current bound receipt. |

Each local or status read has a ten-second deadline. A timeout establishes neither
acceptance nor absence. The employee must initiate another read. An already committed
Branch action is not undone by a local failure or by locking the screen.

The price confirmation identifies the selected row, SKU, quantity and new unit
price. The pending and known-result panels repeat the row, SKU and quantity
from the saved draft-line association. This distinguishes two basket rows with
the same SKU when an employee checks a delayed result.

## Binding and validation

Before the first price POST, the client commits the original command in the
format-2 basket. It then rereads the complete canonical basket. A changed owner,
session, basket ID, revision, line order, line content, approval association,
pending command or other validated field stops dispatch. The retry after a fresh
PIN performs the same check. A 404 permits retry only when its body has exactly
the version-1 error fields and the code `DraftPriceNotFound`. An extra field,
invalid code or unavailable response keeps the command unresolved.

The receipt is bound to the saved command, owner, draft slot, SKU and prior price.
A same-ID latest-head observation must contain the original immutable receipt.
A direct successor must cite the original command and its effective price.
Branch validates the complete chain and its audit, receipt and consumption
evidence for later successors. The client compares the original receipt again
inside the local reconciliation transaction.

After an authenticated acceptance or definitive rejection, local finalization
compares the complete basket inside a read-write IndexedDB transaction. A failed
write retains the confirmed result only in the current editor. The local completion
button rereads the original basket and performs the same transactional comparison.
A different basket ID is left untouched. For a same-ID changed basket, the
editor clears the stale in-memory result and refreshes the saved row. The
employee can then deliberately check that row's original command through the
authenticated owner GET. This conflict never authorizes an automatic POST,
price lookup, order submission, Catalog-price fallback or new PIN.

The pending command contains no PIN. The password form, current request and
confirmed result are scoped to the current authenticated editor. Replacing or
locking that editor clears these transient values. Approved price references
still enter only the existing frozen SubmitOrder payload. The Branch alone
decides the final order price and records consumption.

## Browser and local acceptance

The `DraftPrices` Edge runner includes its original 32 cases and these 16
recovery cases. Each uses an isolated HTTPS Branch fixture, real browser
IndexedDB and read-only SQLite evidence. The injected storage fault affects
one local basket transaction. Held responses are genuine Branch responses.
Every new recovery case ends with an explicit priced SubmitOrder and checks
that the original or reconciled approval is consumed exactly once.

| Cases | Evidence |
| --- | --- |
| StorageStage | A failed initial basket write sends no price request. A refreshed basket can start a new command. |
| ReservationTimeout, ReservationLock | A late local preflight read cannot send the reserved command after timeout or lock. |
| AbsentReadTimeout, AbsentReadLock, AbsentLock | A real absence and a stalled local check cannot enable a PIN retry. A fresh explicit check is required. |
| ReplayTimeout, ReplayLock | A read that finishes late after fresh PIN entry cannot dispatch. The original command survives. |
| PostStorage, LookupStorage | An accepted Branch POST or owner GET with a failed local write leaves the known approval available for local completion. |
| RejectedStorage | A competing real approval makes the original command stale. Local failure preserves the confirmed rejection for local completion. |
| CompletionTimeout, CompletionLock | A stalled local-only completion cannot overwrite the saved intent. Lock requires a new explicit Branch lookup. |
| PostLock | A Branch acceptance held across screen lock requires owner GET after sign-in. |
| ReplacementStorage | A previous approved price remains bound while a replacement approval is saved after local failure. |
| InvalidationStorage | A superseded prior approval stays invalid through failed local finalization. Two explicit head reads precede adoption. |

The runner checks the durable original command before transport, request and
lookup counts, absence of persisted PINs, unchanged unrelated Branch rows and
exact price consumption. Client and IndexedDB tests cover strict errors,
receipt chains, whole-basket races, ten-second read deadlines, late callbacks,
editor replacement and local-only completion.

Run the four related complete Edge suites sequentially because they share
the disposable loopback port. Set `$dir` to this branch's ignored handoff
directory and use a new report path for each run.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDraftPrices.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDraftPrices.ps1 -ReportPath "$dir/edge-draft-prices.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgePriceOverrides.ps1 -ReportPath "$dir/edge-prices.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDiscounts.ps1 -ReportPath "$dir/edge-discounts.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransferItems.ps1 -ReportPath "$dir/edge-transfers.json"
pwsh tools/verify.ps1 -Quiet
~~~

The manifests contain 56, 26, 25 and 39 cases respectively, for 146
browser cases including eight [order recovery cases](0340-pc-pos-basket-submission-recovery.md). Compare each ordered report with its `-ListCases` output
and the same clean final commit. The local gate must pass on that commit
before handoff. The fixtures establish software behavior only. They do
not certify physical printers, drawers, payments or store network
performance. D21.3 requires explicit user approval before merge because
this work touches financial approval and PIN authorization paths.
