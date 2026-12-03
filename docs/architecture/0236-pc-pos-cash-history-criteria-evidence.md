# Branch evidence for applied cash-history criteria

Continues0235. Client query snapshots prevent caller mutation, but a filtered
empty response had no row evidence to show that an older service honored every
criterion. Add an explicit declaration of the normalized applied criteria to the
existing schema1 page, and validate it independently of item membership.

## Additive contract

Every new Branch page includes criteria with exactly eight fields: nullable
requested businessDate, receiptNumber, tableSessionId, tableId and orderBatchId;
paymentMethod (All/Cash), status (All/Completed) and limit (1..50). Omitted query
values normalize to null/All/All/20. The opaque cursor and authentication identity
are not copied into criteria.

The top-level businessDate remains the effective Branch date. An implicit query
has criteria.businessDate=null even when continuation pins an earlier effective
date across midnight/restart. Cursor format, filter/owner bindings, SQL selection,
route/schema versions and database schema are unchanged. Criteria is built from
the same validated query after the read transaction's page selection, with no
audit or business write.

## Client and UI boundary

The POS checks present criteria for exact shape and exact equality to all eight
captured query values, including on empty pages. Any selected date/receipt/session/
table/order/payment/status criterion requires this evidence. Missing, null,
malformed or mismatching evidence is unavailable; the client does not retry or
silently drop a filter. Existing per-item/date/amount checks remain mandatory.

Legacy pages omitting criteria remain supported for unfiltered All searches,
including bounded page sizes. Omission is preserved as unknown coverage, not a
fabricated declaration. Present null/malformed criteria is never treated as
legacy. The applied-search section shows whether validated Branch evidence is
available. An old service can still show All data; filtered searches require an
updated service or explicit Clear. Existing caller query capture from0235 remains
the source of both wire encoding and evidence validation.

The declaration is an authenticated service assertion, not a cryptographic proof
of arbitrary server behavior or an authorization grant. Branch scope remains
authenticated server identity. A dishonest service inventing matching declarations
is outside this integrity check; no signature or independent database attestation
is added.

## Verification

Persistence/API tests cover defaults, all selected fields and literal search
text on empty responses, no PIN/writes, and requested versus effective day across
midnight/restart/continuation. Contract tests cover each selected criterion,
missing/wrong fields, malformed/null/extra fields, legacy All, cursor exclusion,
implicit versus explicit date and unchanged captured-query/row validation.

UI tests use the actual ordering client to reject missing/wrong empty filtered
evidence without fallback, recover on explicit Clear and display confirmation
only for validated evidence. The existing seven Edge cases check initial Branch
confirmation. SourceFailure adds a valid empty search followed by missing, wrong,
null and ignored-filter responses, with stale summary removed, no automatic retry
and explicit refresh recovery. Read-only fingerprints and existing stale/lock/
restart checks remain in the plan.

No migration, queue/permission change, physical transport, Bank/EDC confirmation,
Back Office or Stock work is included. D21.3 explicit approval is required before
merge for the additive public contract and financial-history verification.
