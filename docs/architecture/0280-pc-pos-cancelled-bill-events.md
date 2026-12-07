# PC POS cancelled-bill event evidence

D01.4 includes related session and Cancellation history. Architecture0279 exposes
unpaid finalizations and captured lines; this slice adds their recorded Session audit
and D06 confirmation sources to the same read-only detail workspace.

Architecture0281 adds the original production-order snapshots as a separate read-only source.

## Validated subject and bounded reads

The authenticated PC-only GET derives Branch from claims. Each request first resolves
the immutable CancelBill subject in that Branch, verifies its receipt/hash and correlated
audit/cloud/shared receipt, and reads its captured line snapshot. Foreign/missing subjects
return404 before parsing their private evidence. No additional PIN or CancelBill
permission is required, and owner-only command recovery remains unchanged.

One read-only deferred SQLite snapshot covers subject, source and paging. Session
rows are filtered by exact Branch/session and parsed with the existing cash-history
event validator. Their table version cannot exceed the finalization version. D06 rows
are joined through their recorded request/session, parsed with the existing production
count/conservation validator, and bound to captured line IDs and original quantities.
A matching captured-line confirmation with an orphaned request fails closed. Counts
are read from immutable details, not current line, Catalog or production state.

The query selects one source, default Session, with default20/max50 and validates at
most limit+1 rows. Each source captures an insertion-row high-water mark. Canonical
opaque cursors bind version, Branch, finalization ID, historical session, source, limit,
SQLite schema cookie, high-water and last real row/ID anchor. Subject/source/schema
changes and missing anchors require a fresh read. Ordering is insertion order within
each source, not a merged wall-clock chronology. Clock regression does not reorder rows.

Selected corrupt or contradictory evidence returns503 without repair or partial new
results. Empty D06 evidence is successful only for a valid finalization. No global
unrelated-record integrity scan, current-data inference, monetary cancellation amount,
refund, search audit, outbox or other write is introduced.

## Client integration

Strict exact-field parsers bind Branch, finalization/session/source, version ceiling,
captured line membership and production-count conservation. They reject private or
foreign fields and detach/freeze evidence. GET transport has no body/PIN and does not
persist history locally.

A narrow adapter reuses the existing event renderer and paging/abort behavior. The
wire contract uses commandRequestId; the renderer's legacy cashRequestId field exists
only inside that adapter and implies no payment. Unavailable text is specific to unpaid
evidence; existing cash-history labels/behavior retain their defaults. Staff explicitly
select Session or D06, refresh, or request another page. Duplicate rows/cursors are
rejected, and canceled/late source or owner responses cannot replace current evidence.
There are no mutation or reprint controls in this view.

## Validation and boundaries

API cases cover Branch/role/HTTPS isolation, validated subjects, real recorded counts,
replacement sessions, bounded paging, subject/source/schema/anchor cursor tampering,
corrupt/future/foreign-line evidence, matching orphan requests and no writes. Client
cases cover exact parsing/freezing, read-only transport, source switching, accurate
unpaid failures, duplicate paging, owner/subject changes and late responses.

An opt-in disposable Branch fixture uses application/store commands to open/submit,
reserve an inspection, queue its synthetic job, record/confirm D06 and finalize an
unpaid bill. Paging mode adds23 authorized unsent-price audit facts before closure.
Only the Branch host writes the database. Eight real Edge cases cover both sources,
paging, restart, cross-staff read, malformed/unavailable responses and a canceled late
Session read. Read fingerprints and zero physical attempts are asserted. Existing
unpaid history and cash-history/paging matrices are final-commit regressions.

Schema50 and permissions remain unchanged. This adds recorded evidence, not whole-bill
D06 orchestration, payment reversals/refunds, central cancellation, Back Office or Stock.
Final READY requires full clean-commit tools/verify.ps1 -Quiet PASS. D21.3 explicit user
approval remains required before merge for contracts and security/privacy boundaries.
