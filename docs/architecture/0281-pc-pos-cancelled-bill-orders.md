# PC POS cancelled-bill original orders

D01.4 and D18.8 require related Order/Order Line evidence in transaction history.
Architecture0280 exposes Session/D06 evidence; this slice adds read-only original
production-order snapshots beneath the same validated unpaid cancelled-bill detail.

Architecture0282 adds original print-job and attempt observations without print/retry actions.

## Subject and evidence

Both PC-only endpoints derive Branch from authentication and validate the immutable
finalization request, receipt, evidence hash, actors and audit/cloud/shared receipt
before reading snapshots. Missing/foreign subjects return404 before their evidence is
parsed. No extra PIN or CancelBill permission is needed; private command recovery is
unchanged. Mobile is denied. Each request uses a read-only deferred SQLite snapshot.

The existing production-snapshot parser verifies content schema, hash, size, duplicated
metadata, timestamp, line sequence, fulfillment, options and quantities. Every selected
snapshot line must belong to the captured finalization line IDs with the same original
quantity. These anchors come from finalization evidence, not current order lines or
Catalog. Detail returns original names, options, notes and fulfillment; the closure
summary continues to show its separately recorded finalization values. A table change
may legitimately leave a different original table ID in the snapshot.

Only snapshots recorded for the exact historical Branch/session are included. Items
without a production station have no production snapshot; transferred-in items whose
original snapshot belongs to another session are not fetched across that boundary.
Empty evidence is not proof that no order was sent. This is not a receipt/payment,
production-success claim, combined chronology, price calculation or print dispatch.

## Bounded traversal and client

The list defaults to20, maximum50, and validates at most limit+1 rows. Canonical
base64url cursors bind Branch, finalization/session, limit, SQLite schema cookie,
insertion high-water and a real row/snapshot anchor. Every request independently
authenticates; cursors are paging state, not authorization. Missing anchors require
refresh. New records do not change a traversal. Corrupt selected/lookahead evidence
fails503 without partial new results or repairs; unrelated sources are not scanned.

Strict exact-field client contracts reject foreign subjects/line IDs, private fields,
duplicate items, malformed quantities/options and a changed selected snapshot. Parsed
evidence is detached and deeply frozen. The public envelope uses commandRequestId;
the existing cash parser is reused internally only, with no cash wire field or paid
amount inference. Snapshot IDs are encoded in GET paths and no body/PIN is sent.

The panel supports refresh, bounded next pages and selecting original snapshot detail.
It rejects duplicate pages/repeated cursors and preserves previous results on a failed
continuation. Aborted source, owner and selection reads cannot replace current evidence.
Failures refer to unpaid order evidence. There are no mutation, reprint or PIN controls,
and no local history persistence, lookup audit or outbox write.

## Verification and boundary

API tests cover PC/Branch/HTTPS isolation, valid empty sources, historical Catalog/line
changes, options/fulfillment, table reuse, bounded stable pages, cursor subject/schema/
anchor tampering, corruption and no writes. Client tests cover exact parsing/freezing,
transport, original escaped text/options, failures/refresh, duplicate continuation,
changed detail and late owner/selection reads.

The disposable Branch-owned fixture supports zero/one/23 genuine submitted snapshots,
then reserves/checks/confirms D06 and finalizes the unpaid bill. The default existing
event fixture remains one order. Real Edge covers flow, paging, empty, restart, other
staff, malformed/unavailable list/detail and late list/detail reads. Fingerprints,
no mutation requests and zero physical attempts are asserted. Existing event/history
and cash-history matrices remain regression evidence.

Schema50, permissions, dependencies and business rules remain unchanged. No paid refund,
whole-bill D06 feature, printing/reprint flow, hardware certification, central cancellation,
Back Office or Stock function is added. READY requires full clean-final-commit verify.
D21.3 explicit approval remains required before merge for contracts/security/privacy.
