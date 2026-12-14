# Cancelled bill history business-date criteria v1

D18.8 defaults transaction history to the current business date. D12.9 defines
business date as the Branch local calendar day in Asia/Bangkok; no shift crosses
midnight. Extend the existing same-Branch PcPos GET at
/api/v1/ordering/transaction-history/cancelled-bills with an opt-in businessDate
query. This is a read-only filter over the original recorded cancellation time,
not a store/shift association or financial reconstruction.

| Query | Meaning | Returned criteria |
| --- | --- | --- |
| omitted | Existing all-date behavior | Existing four fields; businessDate omitted |
| businessDate=Today | Resolve from the request's Branch observation time | businessDate=YYYY-MM-DD |
| businessDate=YYYY-MM-DD | Exact recorded Branch calendar day | The same exact date |

Today is case-sensitive and permitted only on the first page. Exact dates must
be real canonical Gregorian yyyy-MM-dd values; malformed/empty/duplicate dates
fail400. All existing tableId/tableSessionId/commandRequestId/limit criteria combine
with the day; unknown/private/PIN fields remain invalid. Authentication/HTTPS/
PcPos and branch-from-claims rules are unchanged; active staff can inspect other
staff's captured receipts without another PIN. List responses set no-store.

Response schemaVersion stays1. criteria.businessDate is the only optional additive
property; it is absent when no date was supplied, preserving old response shape,
JSON criteria bytes/hash and legitimate legacy continuations. The original receipt
and detail contracts are unchanged. New clients accept exactly the old criterion
shape or its date extension; they reject null/unresolved/mismatching date metadata,
foreign/private fields, invalid calendar values and receipts outside the selected
day. Today must resolve consistently with observedAt from Branch, never the browser
clock. A fixed-day continuation may have a later observedAt without changing day.

After Today, send the returned normalized criteria (the concrete date) and cursor
for every continuation. Today with a cursor is rejected before transport by the
client and with400 by Branch; it cannot silently change days at midnight. The
existing high-water cursor key now includes an opted-in concrete day while omitted
date keys are byte-compatible. Wrong day/filter/branch/limit/cursor cannot broaden
results. Refresh with Today starts a new request and resolves the new Branch day;
append-after-high-water records appear only after refresh. A cursor is not access.

The reader uses half-open UTC boundaries for the selected Bangkok day and the
canonical retained created_at value, then revalidates original receipt/evidence/
hash/audit/command/outbox proof and captured timestamp for selected/lookahead
records in the same read-only snapshot. One tick before midnight and the exact
boundary belong to different days. Current table/session/catalog changes do not
replace recorded dates/tables or repair unavailable retained proof. This is a
bounded result proof, not a whole-database audit or new business clock correction.

UI defaults to Today of Branch and shows the resolved effective day/time zone.
Users can explicitly choose a concrete day or All dates. Editing controls does
not apply a filter until search; refresh uses the previously applied criteria.
Clear resets all controls and resolves Today again. More pins the first resolved
criteria, rejects empty/changed/repeated continuations and preserves proved rows
on failure. A changed date/query/read-owner/subject aborts obsolete list/detail work;
late results cannot restore the old date. Empty results remain distinct from source
failure. No write, lookup audit, payment/cancellation/reprint or device operation.

No DB schema/migration/dependency/CI timeout or720s budget changes. Public contract
additions require D21.3 approval before merge. Older clients omitting date continue
unchanged; the updated UI requires the date-capable Branch and fails closed on
older servers, with no automatic fallback to a broader all-date query.
