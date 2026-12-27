# Multi-hop and return-transfer acceptance

D03 already permits moving any available fragment between editable sessions.
This round verifies the complete onward/return process without adding a new
business rule or modifying POS production code, contracts or schema46.

Real SQLite API tests start with three tables in the existing active synthetic
registry package. They move one of three units A01-to-A02, then move that derived
line A02-to-A03 or back to A01. Null, fixed and percentage discounts are covered.
The final fragment keeps a distinct identity, captured price/options/group/note/
fulfillment and original accepted batch. Updating current catalog prices after
the first hop cannot reprice the second. Fixed requested allocations across
active fragments still total the initial1.00; the second hop's parent is0.33.
Percentage rate remains unchanged rather than being summed across fragments.

Both hops retain immutable original production, two actor/session audits per
movement, exact version increments and cashier/station notice jobs. Returning
items stay separate from the root's remaining line; no merge/coalescing or new
SubmitOrder occurs. Empty A02 remains Ordering until explicit CloseTable. Old
receipts replay exactly and both detail/notice sources remain readable after
middle closure. A session-filtered history includes its incoming and outgoing
movements without rewriting either.

Two competing onward previews have one winner and one conflict, conserving
quantity and avoiding duplicate notice jobs. A fault injected into second-hop
lineage insertion rolls back its session versions/statuses, line projections,
audit/cloud records, command and notices while preserving the first hop.

The original nine Edge cases gained four transfer chain cases.

| Case | Complete flow |
| --- | --- |
| OnwardTransfer | A01-to-A02-to-A03, explicit empty-middle closure, cash200+100, reload and both movements' history/details/notices. |
| ReturnTransfer | A01-to-A02-to-A01, distinct returned fragment, explicit middle and unused-table closure, cash300, reload and both historical directions. |
| OnwardLostResponse | Branch accepts the second hop but its response is lost; reload never posts; explicit GET clears the original intent before closure/cash/history. |
| OnwardBranchRestart | The same uncertain second hop survives an actual Branch process stop/start, then owner GET resolves it without replacement ID or another POST. |

The prior nine movement/history/filter/paging cases remain unchanged and included
in the default suite. New cases inspect live quantity/batch identity, immutable
movement/notice counts, original production snapshots and read-only evidence.
Observation fingerprints cover financial/audit/cloud/production/movement/notice
records. Cash is the existing simulation. Print/notice attempts and drawer events
stay zero; no physical device or real Central delivery is activated.

BrowserHost's opt-in POS_BROWSER_TRANSFER_CHAIN_FIXTURE adds A03 only for the four
new cases and requires existing isolated notice-copy mode. Other fixtures keep
their original two-table registry. The synthetic registry is seeded in the
active package before opening tables, never patched through an unpublished
master version. Restart reuses the same temporary database. The Node runner
explicitly sets the mode per case, keeps existing isolation/watchdog/cleanup,
and uses ReadOnly SQLite inspection; only Branch writes business fixture data.

Run the full matrix through `Test-EdgeTransferItems.ps1`. Use `-ListCases` for
the current manifest, including [table read recovery](0331-pc-pos-table-operation-read-recovery.md).
A focused four-case run is iteration evidence only. Handoff requires a full
matrix and passing `pwsh tools/verify.ps1 -Quiet` on the same clean final commit.
D21.3 review applies to cash and printing acceptance. Retain applicable approval
and all required remote checks before Antigravity merges. Back Office and Stock
add-ons and hardware acceptance remain separate.
