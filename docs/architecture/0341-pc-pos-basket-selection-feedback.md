# PC POS basket selection feedback

D08.4 requires the cashier to know which selections need correction. D18.6
groups basket rows by fulfillment while the original order request uses the
saved line order. For example, a takeaway line saved before a dine-in line
remains line 1 even when the dine-in group appears first.

## Cashier workflow

| Observation | Action |
| --- | --- |
| The menu marks an item or option unavailable, or the selected quantity violates a limit | Choose **ตรวจรายการที่ต้องแก้**. Check each marked row. [Repair the saved options](0181-pc-pos-draft-option-editing.md) or remove the unavailable line. |
| A fresh menu check blocks sending | Refresh and review the saved basket. The failed check sends no order. A previously staged request stays frozen. |
| Branch rejects the entire batch | Review the marked rows, then refresh. The accepted-order tab has no new batch. A later deliberate submission of a corrected draft uses a new request ID. |
| The response was lost or local cleanup failed | Use **ตรวจสอบผลคำขอเดิม** as the original employee. Checking status never submits a second order. Follow [submission recovery](0340-pc-pos-basket-submission-recovery.md) while a request is pending. |

The summary counts each affected line once. Focus moves to the first marked
row in the displayed order. Each row can show multiple reasons. After refresh
the panel checks the current matching menu again. After a successful edit it
recomputes the affected rows. A historical rejection does not prove that a
product is still sold out.

## Evidence and limits

The client checks item and option availability, membership, duplicate
selections, per-option quantities and group totals. Repeated quantities count
toward the total. This feedback is advisory. The Branch decides whether to
accept the whole batch. Prices, permissions and submission rules are unchanged.

For both POST and status GET, the existing [ordering response](../api/branch-ordering-v1.md)
must identify a durable catalog rejection. The client reads version 1 error
details using one-based line sequences. It matches item and option identities
against the original request and uses the matching menu for display labels.
A group minimum can be missing even when the line has no selected options.
Only known messages appear. Unknown codes, mismatched targets or unsupported
details cannot authorize a retry or undo a durable receipt. The general result
remains visible when no safe row guidance is available.

The editor binds feedback to the checked basket, the restored draft after
local rejection cleanup, or the original pending basket if cleanup failed.
A different employee, session, revision, line or approval prevents reuse.
No feedback is written to IndexedDB, logs or the order payload.

## Verification

- Node tests cover fresh submission, explicit retry, recovered receipts,
  malformed details, repeated item IDs and whole-batch blocking.
- Component tests cover mixed fulfillment, keyboard focus, stale baskets,
  lost rejection responses and correction of one of two affected lines.
- The Branch HTTP test checks the original option and group errors on a
  two-line rejection and on status lookup. It verifies zero order batches
  and print jobs.
- Run the four existing [order entry Edge suites](0332-pc-pos-order-entry-read-recovery.md)
  on one clean commit as regression coverage. The targeted rejection cases
  are exercised by the API, Node and component tests. No hardware is required.
