# TransferItems browser acceptance matrix

This extends [the TransferItems implementation](0264-pc-pos-transfer-items.md)
without changing its contracts, schema or confirmed business rules. Whole-move
acceptance exposed a missing UI eligibility path: zero-quantity Active rows with
transferred quantity must allow explicit source closure. The close UI now admits
those rows, retaining existing balance, cancellation, basket and confirmation
guards; Branch remains authoritative for immutable lineage validation. Active
zero rows without transfer evidence and partially moved rows remain ineligible.
The real
Edge runner exercises authenticated HTTP, the POS UI, IndexedDB recovery and an
isolated SQLite Branch host. Only the Branch host writes the database; test
inspection opens read-only connections. Fixtures are synthetic and never enable
printer transport, drawer actions or Central delivery.

The Flow case orders a Takeaway line with a note and checks both values in the
selector and the confirmation alongside the quantity split and reason. It edits
and restores the reason, verifies that the old confirmation disappears and
requests a fresh preview with a new command ID before any transfer write.
The existing history and cash checks then run on that transfer.
Component tests cover identical item names, partial station counts, opt-out,
missing stations, differing source snapshots and incompatible preview data.
See [transfer review](0264-pc-pos-transfer-items.md).

Run the complete matrix from the repository root:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeTransferItems.ps1 -ReportPath .handoff/<task-directory>/edge-final.json
```

The full plan contains the 13 cases below, 15
[table read recovery cases](0331-pc-pos-table-operation-read-recovery.md)
and 11 [command recovery cases](0336-pc-pos-transfer-command-recovery.md).
Use `-ListCases` to inspect the 39 canonical names. In an existing PowerShell
session, a focused iteration can use
`& ./tests/Pos.PcPos.BrowserHost/Test-EdgeTransferItems.ps1 -Cases @('WholeMoveClose','RepeatedMoves')`.
Focused or dirty runs are iteration evidence; a handoff requires the complete
matrix and full verification on the final clean commit.

| Case | Acceptance evidence |
| --- | --- |
| Flow | Preview is read-only; a partial move preserves production and quantities; both resulting bills settle for a conserved total. |
| LostResponse | Branch accepts once; reload never posts; explicit owner GET resolves the saved intent. |
| UnsentReplay | Unsent command survives reload and 404; only explicit replay sends the exact saved body. |
| BranchRestart | An accepted command with lost response survives a real Branch process restart and owner GET recovery. |
| WholeMoveClose | Moving all three units keeps the empty source Ordering; explicit UI CloseTable closes only the source, and the destination settles all three units. |
| RepeatedMoves | Three independent UI preview/confirm rounds conserve quantity, distinct lineage, both versions and per-command notice jobs; explicit source closure precedes destination settlement. |
| StalePreview | Another authenticated request commits after the UI preview; stale confirmation receives TableVersionConflict without writes; definitive rejection clears intent and reload never reposts. |
| DuplicateReplay | Exact-body replay returns the original receipt without writes; changed body under the same ID conflicts without writes; owner GET remains read-only before both bills settle. |
| HistoryPaging | Twelve UI moves create a real multi-page ledger. A filtered11-entry snapshot excludes the twelfth append on continuation; refresh includes it. Explicit source closure, destination cash1200, reload and complete two-page history/filter reads preserve evidence and quantities. |
| OnwardTransfer | Move a derived fragment through A02 to A03, close the empty middle and settle cash200+100 before investigating both moves. |
| ReturnTransfer | Return the derived fragment to A01 as a distinct line, close empty sessions and settle cash300 without rewriting origin. |
| OnwardLostResponse | Recover the accepted/lost second hop by explicit owner GET after reload, then close/cash/investigate without another transfer POST. |
| OnwardBranchRestart | Recover that second hop after an actual Branch restart with the same intent, then complete closure/cash/investigation. |

Replay and conflict assertions compare a read-only fingerprint covering table,
cash, audit, cloud, production, original print jobs, movement command/lineage,
notice event/outbox/attempt and shared request records. This detects duplicate
side effects beyond a receipt-count check. Each fixture is isolated, so no
background hardware or delivery worker can legitimately alter these records.

The 13 cases above assert that the original production snapshots are unchanged,
with zero original print attempts, transfer notice attempts and manual drawer
events. Notice jobs remain queued; that does not prove physical paper output.
The additional read recovery cases can seed a simulated Unknown notice
and an explicitly requested copy. They compare evidence before and after
the reads and keep physical dispatch disabled.
Cash acceptance uses the existing simulation. Discount allocation and differing
frozen billing policies remain covered by the domain/API tests from the feature;
the browser fixture uses its unchanged undiscounted menu and is not evidence of
physical hardware or a new tax/discount policy.

The [history investigation extension](0266-pc-pos-transfer-items-history.md) adds
reload/explicit owned-history reads, captured-total comparison and read-only
notice observation. The [filter/paging extension](0267-pc-pos-transfer-history-filters.md)
adds exact-filter/empty-intersection checks to every case and the ninth HistoryPaging
case. Its cash fixture total is1200; the original eight cases retain300.

The [item-evidence extension](0268-pc-pos-transfer-item-evidence.md) reads every
displayed history entry's captured item details and verifies metadata/rendered
price/note/fulfillment against immutable snapshots without side effects.

The [chain recovery extension](0269-pc-pos-transfer-chain-recovery.md) adds four
opt-in three-table cases and real SQLite null/fixed/percentage lineage,
concurrency and atomic-fault regression. The original nine remain included.

Reports retain commit and clean-tree identity, selected/attempted/passed counts,
case phase, assertion count, Edge version and hardware/transfer invariants. The
wrapper rejects unknown or duplicate case names, stops on failure, validates
runner evidence and publishes a sanitized report atomically without overwrite
under ignored `.handoff/`. Do not count a subset as complete acceptance or reuse
a report from a different commit. Antigravity still owns GitHub checks and merge;
any governance approval follows the repository's D21.3 policy.
