# PC POS basket submission recovery

The [submission coordinator](0175-pc-pos-basket-submission-coordinator.md) handles
one SubmitOrder batch per explicit send. D18.4 and D18.6 govern the current
employee and basket. D20.2 and D20.4 govern table state and request identity.
The [Branch ordering contract](../api/branch-ordering-v1.md) remains authoritative.

## Cashier actions

| What happened | What to do |
| --- | --- |
| The saved basket changed before sending | Refresh and review the current basket. Check quantity, fulfillment, comments, options and approved prices before submitting. |
| There is a saved request and its result is uncertain | Choose **ตรวจสอบผลคำขอเดิม** with the original employee. The status lookup can recover an accepted order even after the table enters payment. |
| The request is still missing at Branch | Use **ตรวจสอบและลองส่งคำขอเดิม** only when another attempt is intended. The client checks status, table, menu and status again. Any POST uses the original ID and bytes. |
| Branch confirmed the result but local recording failed | Check the original request again. The editor retains the known result and hides retry for that request. A successful local application clears the warning in the basket and the acceptance banner. |
| The screen locked or the editor was replaced | Sign in as the original employee. Check the saved request explicitly. A local timeout or lock cannot prove the outcome of a POST already sent. |

## Why both records matter

The caller supplies the basket it displayed. Before any asynchronous read the
coordinator takes a validated copy. It compares all canonical fields, including
the owner, session, catalog version, row sequence, approval receipts and pending
IDs. A tab that reuses a revision cannot silently change the order.

Staging still writes the basket and journal together. Each subsequent dispatch
check reads both stores in one read-only transaction. The journal entry must
contain SubmitOrder for that owner, request and session. Its lines must match
the wire representation of the basket, including the exact price approval IDs.
The coordinator carries the same command across preflight and the final status
lookup, including its original creation timestamp. The last read after a missing
result requires a pending entry. An unreadable or changed pair stops dispatch.
Read deadlines are ten seconds each. The final read cannot lock another tab
during network I/O. Branch idempotency protects concurrent delivery.

A durable response can mark only the matching journal command as resolved.
Local acceptance, rejection and invalid price retirement compare the entire
basket and original command again inside their respective write transactions.
A conflicting edit survives. A confirmed result whose local write failed
remains available in the current editor for the same saved basket. A later
missing result cannot turn that confirmation into permission to resend.
After reload only persisted evidence remains, so recovery begins with a
status lookup. There is no automatic repost, new request ID or price fallback.

## Evidence

The eight cases below extend the existing DraftPrices runner to 56 cases.
They use an isolated HTTPS Branch, an approved item in Edge and a disposable
database. They hold back a real IndexedDB completion after a Branch absence
or fail one local journal write. They compare request bytes, approval identity,
order batches and consumption. Each finishes with one accepted order.

| Cases | What the test checks |
| --- | --- |
| OrderFirstTimeout, OrderFirstLock | A late final read cannot start the first order POST. Explicit recovery retains the staged ID. |
| RetryOrderTimeout, RetryOrderLock | After a lost attempt that did not reach Branch, a late read cannot dispatch a replay. The next deliberate retry uses the original bytes. |
| OrderResolveStorage, OrderApplyStorage | An acceptance survives failure to mark the journal resolved or to finish local cleanup. An owner GET completes recovery. |
| OrderLookupResolveStorage, OrderLookupApplyStorage | The same failures after a lost acceptance and successful status GET preserve the result and allow another GET without a second order POST. |

Run the [four order entry suites](0332-pc-pos-order-entry-read-recovery.md)
sequentially on one clean commit. Check each complete report against its
ordered `-ListCases` manifest. Run `pwsh tools/verify.ps1 -Quiet` on that
commit before handoff. Automated fixtures do not certify live store hardware.
D21.3 requires explicit user approval before merge for order recovery,
employee ownership and price authorization.
