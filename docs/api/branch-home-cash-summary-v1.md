# Branch Home cash summary v1

Authenticated PcPos-only `GET /api/v1/ordering/home/cash-summary`, HTTPS/no-store.
Branch identity comes from claims, without another PIN, payment permission or
operator/store/shift filter. Mobile/Kitchen are forbidden. Accept no query or body,
including unknown-length bodies; caller Branch IDs, dates and PIN fields fail400.
The existing group authentication/HTTPS guards remain authoritative.

The schema1 response has exactly these fields:

| Field | Meaning |
| --- | --- |
| schemaVersion | 1 |
| branchId | Authenticated Branch |
| asOf | UTC Branch observation time |
| businessDate | That observation's Asia/Bangkok calendar date, yyyy-MM-dd |
| paymentMethod | Cash |
| receiptCount | Count of retained completed cash captures for that day, including zero-value captures |
| appliedAmount | Exact sum of captured cash applied to those sales |
| tenderedAmount | Exact sum originally tendered |
| changeAmount | Exact sum of recorded change |

Amounts are canonical nonnegative decimal **strings**, never JSON floating point
numbers: no exponent, sign, outer whitespace, leading integer zeroes, unnecessary
fractional trailing zeroes or more than28 fractional digits. Zero is `"0"`. Since
an aggregate can exceed a single .NET decimal, up to48 integer digits are permitted
(the per-capture decimal range summed over a signed64-bit count). Count is a
nonnegative integer; the browser requires a safe integer count. Exact tendered minus
applied equals change. Zero count requires all zero amounts; nonzero count can
legitimately have zero applied/tendered/change.

Resolve current day from Branch time once, then stream all matching original
cash_sales and simulated receipt jobs in one read-only SQLite transaction. Reuse
the cash-history saved result/job identity, amount and captured bill validators.
Retained legacy bill snapshots keep their existing nullable financial/line semantics;
no current menu or bill is reconstructed. Every selected result must reconcile
exact captured decimal values and have a unique receipt number. Never SQL-SUM
unproved JSON, page only the first50, restrict to the current store/shift/operator,
or count command replays twice. Missing/unreadable/contradictory required evidence
fails the entire summary503 with no partial totals or raw data. Genuine empty data
returns200 with zero count/amounts. Query/body errors400; non-PcPos403; existing outer
authentication may return401. All responses use no-store.

No business-date query, all-method sales claim, pending-item valuation, cancellation
counting policy, current cash-drawer balance, physical receipt delivery assertion,
lookup audit, command, outbox or device action is introduced. This is a current-day
cash-capture observation, independent of external internet. No DB schema/migration.
See architecture0305 for exact sums, client proof, UI and acceptance.
