# Branch captured cash history v1

Related original production evidence is documented in
branch-cash-history-production-v1.md; its original submitted quantities are
separate from this captured chargeable bill.

Recorded store/shift operations and receipt simulation evidence are documented in
branch-cash-history-context-v1.md. Neither changes this captured payment result.

GET /api/v1/ordering/transaction-history/cash-sales lists captured settlements.
GET /api/v1/ordering/transaction-history/cash-sales/{requestId} opens one capture.
Both require complete authenticated identity and provisioned PcPos role, accept
no body, return Cache-Control: no-store and use the authenticated Branch only.

| Query | Accepted value |
| --- | --- |
| businessDate | Optional valid yyyy-MM-dd; defaults to Branch Bangkok local date |
| receiptNumber | Optional canonical literal substring, at most 128 characters |
| tableSessionId | Optional canonical recorded session identifier, at most 256 characters |
| tableId | Optional exact original table identity captured in the bill, at most 256 characters |
| orderBatchId | Optional exact captured order-batch identity, at most 256 characters |
| employeeId | Optional exact original cashier ID, at most256 characters |
| storeSessionId | Optional exact captured store-session ID, at most256 characters |
| shiftId | Optional exact captured shift ID, at most256 characters |
| allDates | Optional exact true; explicit all retained business dates; conflicts with businessDate |
| paymentMethod | All (default) or Cash |
| status | All (default) or Completed |
| receiptOutcome | Optional exact Simulated, Failed or Unrecorded. Omit to include all outcomes |
| limit | 1..50, default 20 |
| cursor | Opaque bounded base64url continuation |

Names and enum values are case-sensitive. Unknown, duplicate, blank, untrimmed
or invalid values return 400. Identifiers support the existing canonical text
IDs; a new GUID-only restriction is not imposed. Path identifiers are URL encoded.
Receipt search is literal: percent and underscore are not SQL wildcard syntax.

The PC POS client captures the supported query values before awaiting a read and
uses that same observation to validate the response. Caller mutation cannot relax
the original selected filters. Malformed/nonobject or unknown client query fields
are rejected before transport. The criteria extension below keeps schemaVersion1
and the existing route/query/cursor rules.

The workspace identifies the applied criteria and effective Branch-returned day
beside successful results. Edited form controls remain an unapplied draft until
Search; Refresh and continuation keep the applied query. Clear returns to the
Branch-default day, and retired/failed reads cannot restore an older summary.

## Receipt simulation search

The optional `receiptOutcome` filter combines with all other criteria before
pagination. It matches the authenticated branch and the original receipt number.
A saved success with valid plain text matches `Simulated`. A saved failure with
null content matches `Failed`. An absent result or a database without the
optional results table matches `Unrecorded`. Invalid matching evidence makes
the read unavailable. A search never creates the table or runs a simulation.

Filtered pages echo the selected value in `criteria.receiptOutcome`, including
empty pages, and in every returned list item's `receiptOutcome`. Clients reject
missing or conflicting evidence. The field is omitted on unfiltered pages and
from detail transactions. The list contains no receipt text. All three outcomes
keep the original payment status Completed and capturedPrintStatus
QueuedForSimulation. None establishes physical output or permits reprinting.

A filtered cursor carries the exact outcome and an additional high-water mark
for append-only simulation records. A result saved later does not move a sale
between pages of that search. Receipt details can therefore show a newer result.
Refresh the search to update membership. A schema change, including creation of
the first results table, invalidates existing cursors and requires a new search.
Unfiltered searches retain the previous cursor shape.

## Applied criteria evidence

Pages always return the following eight base criteria properties:

| Property | Value |
| --- | --- |
| businessDate | Requested date or null for Branch-default mode |
| receiptNumber | Requested literal substring or null |
| tableSessionId | Requested original session ID or null |
| tableId | Requested original table ID or null |
| orderBatchId | Requested original order batch ID or null |
| paymentMethod | All or Cash, default All |
| status | All or Completed, default All |
| limit | Effective page limit, default20 |

Criteria is present even on an empty page. The top-level businessDate is the
effective observed date; criteria.businessDate remains null for an implicit query
whose continuation is pinned to that date. The cursor and credentials are not
criteria fields. This declaration neither changes selection nor authorizes reads.

Updated clients require matching criteria whenever any search filter is selected,
including paymentMethod=Cash or status=Completed. Missing/malformed/mismatching
evidence is unavailable without an unfiltered fallback or automatic retry. Item
membership and monetary checks still apply. Legacy omission is supported only without selected filters (Branch-default date
and payment/status All), and is shown without claiming Branch confirmation. A present null
or malformed object is rejected even for All. Explicit Clear lets an older
service recover to the Branch-default query; filtered use requires an updated service.

Page shape: schemaVersion=1, branchId, asOf, effective businessDate, items and
nullable nextCursor. Each item contains requestId, tableSessionId, receiptNumber,
businessDate, storeSessionId, shiftId, employeeId, deviceId, capturedAt,
paymentMethod=Cash, status=Completed, tenderedAmount, appliedAmount, changeAmount
and capturedPrintStatus=QueuedForSimulation. This last value is the originally
captured simulation state, not current printer status. Timestamps are UTC.

Rows also include nullable tableId and nullable orderBatchIds. Null batch
metadata means the original payload did not capture items, not a confirmed empty
order. A captured empty array remains distinct. These values come from saved
bill JSON, not current table or order rows. Clients accept omitted older-server
metadata as unknown for unfiltered reads, but require a matching tableId or batch
membership when the corresponding filter is supplied.

Detail shape: schemaVersion=1, branchId, asOf, transaction (the same captured item)
and nullable financials. Financials uses the existing captured StoreBillTotals
fields: itemGrossAmount, lineDiscountAmount, billDiscountAmount,
serviceChargeAmount, totalBeforeRounding, roundingAdjustment, amountDue,
vatInclusiveAmount and amountBeforeVat. Unavailable legacy totals remain null.
No raw bill JSON, current item/master reconstruction or reprint command is exposed.

Detail additionally contains nullable bill. Its version-1 projection contains
branchId, tableSessionId, tableId, paymentRequestId, capturedAt, masterDataVersion,
calculationPolicyVersion, vatRate, serviceChargeRate, items and nullable
billDiscount. PaymentRequestId is the earlier bill-preparation request, not the
cash transaction requestId. A missing old bill projection remains unknown.

Each item contains orderLineId, orderBatchId, sellableItemId, displayName,
quantity (captured chargeable quantity), unitPrice, fulfillmentType, nullable
comment, options, grossAmount, nullable discount and netAmount. Each option has
optionId, displayName, quantityPerItem and unitPrice. Discounts contain kind
(Percentage/FixedAmount), requestedValue, requestedAmount and appliedAmount.
Names and comments are captured text and may contain CR/LF/TAB; render them as
plain text. IDs are bounded to 256 characters, names to 512 and comments to 4096.

Captured bill parsing is bounded to 1 MiB. Invalid modern captures return 503;
legacy absence is null, never recomputed or zero-filled. Validation reconciles
recorded line/aggregate totals and identities without applying current pricing
or rounding policy. Duplicate line IDs are invalid; repeated option IDs are not
deduplicated. No caller receives a partial/truncated bill as if complete.

Cursors bind every filter, branch, limit, schema cookie, initial effective business date and
capture high-water position. Default-date continuations retain their first day
across midnight. A changed filter must start a new query. Newly captured sales
appear after refresh. List and detail may be read at different observation times,
but both use the original saved monetary and identity facts.
VACUUM or schema maintenance invalidates existing cursors with 400; start a new
first-page query. Manual deletion, database replacement or restore also requires
a fresh traversal because this source uses existing rowids and is append-only
through normal application operations.
A non-null nextCursor promises at least one additional captured sale in this
append-only search. The PC client accepts an empty initial result, but rejects
an empty continuation. Across the search, request IDs and receipt numbers must
each be unique within the Branch. A continuation must preserve the presence
or absence of criteria evidence and must never return a cursor already used
in that search. The first observation time and criteria stay visible throughout.
A rejected page appends no rows and leaves the cursor available for explicit
retry. Refresh or a new search starts a new sequence.

New continuations use version 2 and bind both original-table and batch filters.
Old version-1 cursors require a fresh first-page query. Database schema versions
and stored captures do not change.

Incomplete identity or non-PcPos roles receive 403. Invalid query/identity receives
400. Missing or foreign-branch detail receives 404 CashHistoryNotFound without
existence disclosure. Unavailable or inconsistent captured storage receives 503
without sensitive error text. Reads do not create audits or mutate settlements,
outbox events, receipt jobs or lifecycle records.

D21.3 approval applies to these new read contracts. Full D18.8 coverage, other
payment methods and authorized receipt/kitchen reprinting remain separate work.

## Optional captured cashier/store/shift criteria

A supplied employeeId, storeSessionId or shiftId is also included as a string in
criteria. Absent optional properties are omitted, retaining the old eight-field
criteria shape and old fourteen-field v2 cursor bytes/continuations. No new schema
version or migration is needed. Null is not a supplied query value; unknown, empty,
padded, oversized, control-bearing and duplicate values fail400.

The three filters are exact ordinal, case-sensitive comparisons against the
original captured CashSaleResult. They combine with every existing filter and are
pinned in the cursor along with the effective Branch day and high-water mark.
Changing or removing any filter requires a new search. A genuine no-match returns
200/empty, never a wider query. Current staff names/status, current store or current
shift never substitute for the saved attribution. Bound SQL parameters select the
result; selected/lookahead records still undergo retained result/job/payment/bill
snapshot validation and captured criterion membership checks in one transaction.

Client transport snapshots all three requested strings before awaiting the read,
requires exact criteria evidence even for empty filtered pages and independently
checks each captured item's employee/store/shift. Missing or contradictory evidence
from an older Branch is unavailable; no unfiltered fallback. UI shows applied
original references, submits only on Search, keeps them on Refresh/More, and clears
them to Branch-default-day mode. No PIN, staff lookup, audit/write, payment, print or
drawer command is added. D21.3 approval is required before merging these optional
public API additions. See architecture0299 for acceptance and evidence limits.

## Explicit all-business-date scope

Send allDates=true to search all retained dates in the authenticated Branch. The
only accepted present value is lowercase true. Omit it for unchanged Branch Today
or businessDate=yyyy-MM-dd behavior. Sending allDates with any businessDate is
invalid400; no ambiguous precedence or implicit broadening. Date scope combines
with every original receipt/table/session/order/cashier/store/shift/payment/status
filter. All matching captures remain in insertion order newest first, not regrouped
by business date. Unknown matches return an honest empty list.

Only opted-in criteria/cursors add allDates:true/AllDates:true; false defaults are
not serialized. Legacy eight-field criteria and fourteen-field v2 cursors, including
optional actor/store/shift additions, retain their encoding and semantics when the
new flag is omitted. Receipt/detail/item schemas remain unchanged. A cursor from a
different date scope is invalid400, even when all other criteria match.

In all-date mode the top-level businessDate is the Branch reference day observed
when the traversal began; it is not an item-day filter. It stays pinned with the
high-water mark and all original criteria across continuations/midnight. Each item
keeps its own captured businessDate. The client requires allDates:true criteria
evidence before accepting mixed-date items, and still validates every original
item/payment/reference. Missing or wrong scope from an older Branch fails closed;
there is no automatic fallback to a different date scope.

UI offers Today/Date/All, defaults and clears to Branch Today, marks All explicitly
beside applied results and labels its top-level date as the initial Branch reference
day. Selecting Date requires a date; empty Date never submits a broader query.
Edited scope applies only on Search; Refresh/More retain applied scope. No PIN,
lookup audit, write, mutation/print/drawer command or new financial/permission rule.
D21.3 requires approval before merging the optional public contract additions.
