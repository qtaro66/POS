# PC POS order entry and pricing read recovery

A table can still be active while a local basket lookup or a Branch read has
stalled. The operator needs a way to check again without creating another
order, discount or price approval. This extends the
[table read deadline](0331-pc-pos-table-operation-read-recovery.md) to the
order editor and to the two adjustment forms. It follows D18.3, D18.4,
D18.6, D01.1 and D01.2.

## Operator recovery

| Interrupted step | What the operator can do | What the POS preserves |
| --- | --- | --- |
| Read the local basket | Use the basket refresh button. An unreadable basket shows a dash for its count and a disabled submit button. | The last committed IndexedDB record stays intact. A fresh open can succeed even if an earlier open never settles. |
| Read the table and menu | Refresh the basket after a session or menu error. | The two reads run independently. Local lines stay available for review. Editing and sending require a current Ordering session and a matching menu. |
| Verify an order before sending | Refresh and submit explicitly after a failed first check. For a saved request, check its result or retry the same request. | A failed first check leaves the draft unstaged. A failed retry check retains the frozen request ID, lines, fulfillment, approval references and exact payload. |
| Reload after a submission | Read the local state again. A pending result still displays its request ID. | A local read error cannot turn a confirmed Branch result into a new submission or erase a pending request. |
| Check a price in the basket | Check the saved price request again. Inspect an invalid approval and confirm the latest price separately. | A late result cannot apply a grant or expose fresh PIN retry. Confirmation reads the current approval again and rechecks its ownership, consumption, session and local basket revision. |
| Check a sent item price or discount | Reread its local record or check the original request at Branch. | An unavailable journal blocks new commands. If another tab reserved the slot, its request survives. Only a verified absence allows a fresh PIN for the original command. |

## Read and write boundaries

Each read gets ten seconds. Sequential checks can take longer in total.
Changing the selection, replacing the authenticated client or locking the
screen retires the corresponding view. An ignored abort or a synchronous
adapter error cannot leave the active read waiting indefinitely. An obsolete
response cannot apply a grant, remove a pending command or authorize a POST.
IndexedDB may finish a read after the UI deadline. The connection cache keeps
only successful opens and closes redundant handles. A browser-initiated
close invalidates the cached connection so the next read can open it again.

The [submission coordinator](0175-pc-pos-basket-submission-coordinator.md)
still stages the basket and command in one transaction. The Branch decides
acceptance. An expired read never starts a retry. Existing write lifetimes
and transport limits still apply once the operator starts a command.
[Draft approval reconciliation](0277-pc-pos-draft-price-head-recovery.md)
continues to require explicit inspection and confirmation. The later
[draft price command recovery](0339-pc-pos-draft-price-command-recovery.md)
also checks the complete original basket before a price POST and when committing
its result locally. The sent price and discount forms discard PIN input on
client replacement, even for the same
employee. They retain the original request in its owner-scoped journal.
This work leaves the Branch API, local schema, payment rules, PIN permissions
and printing behavior unchanged.

## Verification

Run each complete suite separately on a clean Windows checkout. Use a fresh
ignored report path for each run. The fixtures share a loopback HTTPS port.
The commands below use `$dir` for the ignored handoff directory of this branch.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDraftPrices.ps1 -ReportPath "$dir/edge-draft-prices.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgePriceOverrides.ps1 -ReportPath "$dir/edge-prices.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDiscounts.ps1 -ReportPath "$dir/edge-discounts.json"
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransferItems.ps1 -ReportPath "$dir/edge-transfers.json"
pwsh tools/verify.ps1 -Quiet
~~~

| Suite | Cases | New coverage |
| --- | ---: | --- |
| [Draft prices](0339-pc-pos-draft-price-command-recovery.md) | 56 | Includes the earlier basket, submission, head and read cases, 16 price recovery cases and eight [order recovery cases](0340-pc-pos-basket-submission-recovery.md). |
| [Sent prices](0274-pc-pos-price-override-workspace.md) | 26 | PriceLookup, PriceAbsent, PriceLock and the [command recovery cases](0338-pc-pos-adjustment-command-recovery.md) |
| [Discounts](0272-pc-pos-discount-browser-acceptance.md) | 25 | DiscountLookup, DiscountAbsent, DiscountLock and the same 14 command recovery cases |
| [Table transfers](0265-pc-pos-transfer-items-acceptance.md) | 39 | Includes [transfer command recovery](0336-pc-pos-transfer-command-recovery.md) for shared storage |

The new cases delay authenticated GET responses from a disposable Branch.
They compare local records and read-only SQLite fingerprints around the
interrupted steps, check for unexpected writes and complete recovery with
explicit operator actions. The normal acceptance checks still verify one
order or adjustment, the original approval identity, audits and outbox
effects. Unit and component tests also control the clock, hold IndexedDB
reads and exercise clients that ignore cancellation.

Each final report must match its ordered `-ListCases` manifest and the same
clean commit. Simulated fixtures cannot establish physical print output,
drawer behavior, live payment processing or store network performance.
D21.3 requires explicit user approval before merge for the financial and
session authorization paths.
