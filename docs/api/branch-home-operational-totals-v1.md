# Branch Home operational totals v1

`GET /api/v1/ordering/home/operational-totals` is a PcPos-only, authenticated,
read-only observation for the current Branch. It accepts no query or body,
including chunked bodies, date/Branch overrides or PIN. Existing HTTPS middleware
applies. Responses use `Cache-Control: no-store`; invalid input is400, incomplete
or non-PcPos identity403, and unavailable/contradictory proof503 with no partial
financial response. Cancellation propagates normally.

The response has exactly: `schemaVersion:1`, `branchId`, UTC `asOf`,
`businessDate` (Asia/Bangkok calendar date of Branch time), `openedToday`,
`openedBeforeToday`, `outstandingAmount`, `confirmedCancelledQuantity`.
Each opening bucket contains `tableCount` and `amount`. Money is a canonical
nonnegative decimal string with at most28 fractional digits; no floating-point
conversion or new rounding. Counts are nonnegative integers. The client supports
safe counts only and validates exact bucket reconciliation before display.

Approved D18.5 definitions:

- Outstanding covers all still-active sessions, grouped by the original
  OpenTable audit date, including empty open tables at zero. Current table IDs,
  later order dates, moves, current shift and operator do not reclassify a session.
- Reuse the existing authoritative full-bill calculator in one read-only SQLite
  snapshot, including the existing accepted-receipt/active-line reconciliation. Sum its current net totals at exact scale28 using BigInteger, including
  the existing VAT/discount/rounding effects. No bill/job/receipt is persisted.
- Partial-payment balances are not persisted authoritatively by the current
  cash-only implementation. A PartiallyPaid session or an active session with
  captured cash makes the whole observation unavailable; never quote full bill
  value as a remaining balance or silently omit such a session. Missing/duplicate/
  future opening evidence and unsupported billing proof likewise fail closed.
- Cancelled quantity sums actual confirmed production buckets from immutable
  ConfirmCancellation events whose confirmation time is today in Bangkok.
  Reuse the existing cancellation-evidence validator. Pending/rejected requests,
  requested quantities, order dates and subsequent bill closure add no units.
  Partial confirmation of2 out of3 contributes2. Totals include existing events
  across shifts/operators and even sessions no longer active. No stock inference.

No schema/migration or stored-money/state change. D21.3 approval is required
before merge of this public financial reporting contract.
