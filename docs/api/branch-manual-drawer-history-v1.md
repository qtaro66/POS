# Manual drawer history v1

GET /api/v1/ordering/manual-drawer/history

Requires complete authenticated provisioned PcPos identity. Branch, original
requester and original device are taken from authentication; clients cannot
choose another owner. This is the same visibility boundary as drawer request
status, not a manager-wide or cross-terminal audit search. Reading needs no PIN
and remains available when manual queue acceptance is disabled.

The response is Cache-Control: no-store. No request body is accepted. Exact,
unique query names are limit (canonical decimal 1..50, default 20), optional
publication (exactly Pending or Delivered), and cursor
(the opaque value from the preceding page, at most 2048 characters). Unknown
names, aliases, duplicates, empty/noncanonical values or foreign cursors return
400 InvalidManualDrawerHistoryQuery. Incomplete/non-PcPos identity is 403.
Unavailable or corrupt selected evidence returns generic 503 without private
details. An owner with no requests receives a valid empty page.

200 returns schemaVersion=1, branchId, asOf, items and nullable nextCursor.
Each item contains the original receipt, status, attemptCount and transitions.
Current responses additionally include auditDelivery, an additive publication
summary described below. SchemaVersion remains1; the route, query and cursor rules are unchanged.
Receipt has schemaVersion=1, branchId, requestId, drawerEventId, storeSessionId,
shiftId and queuedAt. Each transition has status, attemptCount and occurredAt.
There are no PINs, private printer configuration, pulse bytes, lease details,
raw storage errors or authorization grants in this model.

Items are newest accepted first. The cursor binds Branch/requester/device,
limit, schema cookie and a high-water row boundary. Later inserts do not enter
an ongoing page sequence; refresh starts a new sequence. Status and timeline
are read from validated current evidence on each page, not frozen by the cursor.
Reading never recovers leases, changes event state, appends audit/outbox rows
or sends anything to a device.

## Publication filters

Omitting publication selects all owned requests. Pending selects a request with
at least one unacknowledged audit publication, including leased/expired attempts.
Delivered selects only requests whose audit publications are all acknowledged.
These criteria do not select physical states: physical Unknown may be Delivered.
Filtering is performed before the page limit, not on a partly loaded browser list.

New responses echo publication as null for All or the selected canonical value.
A filtered client requires the matching echo even on an empty page and validates
each selected item's auditDelivery. Missing/mismatching echo, absent required
summary or inconsistent membership is unavailable, never an unfiltered fallback.
Legacy unfiltered responses without the echo remain readable.

The cursor also binds publication. Pending, Delivered and All cursors cannot be
exchanged; the absent/All binding remains identical to the earlier contract.
High-water freezes request insertion boundaries, not mutable acknowledgement
membership. Later pages may observe newly recorded ACKs; refresh starts a new
filtered observation. Obvious missing audit/outbox/delivery evidence remains a
candidate for validation in both filters, so damage cannot become a false empty
page. This is a bounded selected-history view, not a global audit integrity scan.

## Additive publication summary

auditDelivery contains totalCount, pendingCount, deliveredCount, leasedCount and
nullable lastAcknowledgedAt. It is computed from validated selected request audit
delivery evidence in the same transaction as the history page. totalCount equals
the physical transition count (1..3); pendingCount+deliveredCount=totalCount and
leasedCount is included in pendingCount. lastAcknowledgedAt is non-null exactly
when at least one transition publication has a durable acknowledgement.

This summary is independent of physical status and physical attemptCount. A
physical Unknown can have every audit transition acknowledged. An expired
publication lease remains pending and is never recovered by reading. Missing or
corrupt selected metadata makes the page unavailable rather than yielding zeros;
foreign-owner evidence is not inspected or exposed.

Older responses may omit auditDelivery. The updated client preserves that absence
as unknown coverage, never as an empty/acknowledged queue. A present malformed or
null summary is rejected. Existing clients project the original fields and ignore
the additive extension. Pages can observe different publication times even though
their request high-water boundary is stable; refresh starts a new observation.

The timeline is Pending(0), optionally Dispatching(1), then Dispatched(1) or
Unknown(1); pre-send Failed(0) follows Pending(0). A nonterminal timeline ends
at its current state. Branch timestamps preserve recorded evidence even if the
clock moves backwards. Unknown never authorizes automatic retry. Dispatched
does not prove a mechanical opening.

The PC POS view provides refresh, pagination and timeline inspection only.
The live opening control remains disabled. No production transport, worker,
new schema migration or synchronization publisher is installed by this slice.
D21.3 contract/security approval is required before merge.
