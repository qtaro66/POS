# PC POS cancelled-bill draft price history

D01.2 records price approvals before SubmitOrder as well as post-submit overrides.
D01.4/D18.8 history must distinguish them. Architecture0284 shows committed discounts
and post-submit prices; this slice adds a separate read-only source for the draft
approvals recorded in an unpaid cancelled bill's original table session.

## Recorded facts and boundaries

PC POS staff can view their own Branch's history without another PIN or
OverrideItemPrice/CancelBill permission. Branch comes from authenticated claims,
Mobile is denied and original device/requester recovery stays private. Existing
HTTPS-only/no-store middleware applies. No mutation, approval or refund permission
is granted by these reads.

The source displays action and predecessor IDs, original draft-line and sellable-item
references, requester, approver, device, Branch time/version, Master/previous/approved
base-item unit prices and optional recorded reason. Zero is a valid approved price.
Draft references are not captured OrderLine IDs. Approvals may have been replaced or
never submitted; the page does not infer consumption, a current authorization head,
current payable or refund amounts. It does not label records used/unused or reconstruct
an order from a draft. Consumed approvals remain the same historical approval facts
after a later post-submit price change. No live Catalog or line price is substituted.

No command/receipt envelope, PIN, raw evidence, consumption record, current Catalog
object or authorization capability is returned. The recorded action ID is an audit
reference, not a token: existing authorization/ownership/session-state validation is
unchanged. No mutation, use-approval or reprint controls are added to the panel.

## Proof and bounded reads

One read-only deferred SQLite snapshot proves the cancelled-bill receipt, immutable
finalization hash and correlated audit/cloud/shared receipt, then validates captured
line evidence including valid empty subjects. Missing or foreign-Branch subjects
return404 before reading private draft records.

Related rows are selected by stored session or correlated OverrideItemPrice audit,
so corruption of the stored session column alone cannot silently hide a related row.
Each selected and lookahead authorization reuses ReadDraftPriceRecordAsync to validate
its canonical receipt/embedded command/hash, Branch/device/requester/approver, original
session/draft reference, UTC time/version and audit/cloud/shared-receipt correlations.
It cannot exceed the finalization's proven pre-closure version.

If a predecessor is recorded, its own receipt and correlations are checked with the
same owner in the same snapshot. The link must preserve session, draft reference,
sellable item and Master, match previous/effective prices and advance the table
version. Any inspected root must start from its recorded Master. This validates
selected records and their immediate predecessors; it is not an inventory or global
validation of all ancestors, detached chains, consumption or unrelated records.
No repairs, backfill, lookup audit or outbox writes occur.

Independent insertion-order paging uses default10/max20 and validates at most
limit+1 source records plus one immediate predecessor each. Canonical bounded cursors
bind protocol version, Branch, finalization/session, limit, schema cookie, insertion
high-water and real row/action anchors. Missing anchors/schema changes require refresh.
Every request authenticates independently; a cursor is paging state, not authorization.

Strict detached/frozen client parsing binds subject/version and exact fields, validates
draft UUIDs/actors/prices/reasons, and checks visible predecessor relationships. Encoded
GET has no body/PIN. Refresh and bounded continuation reject duplicate IDs/cursors;
failed continuation preserves earlier rows and requires refresh. Subject/owner changes,
unmount and refresh abort old reads; late responses cannot replace current evidence.

## Validation and scope

API cases cover consumed and unsubmitted approvals, replacements/zero prices/actors,
current-price/Catalog changes, another device/staff without mutation permission, table
reuse, query/cursor tampering, corrupt root/source/predecessor/audit/cloud/shared
receipt/session, lookahead/predecessor validation, valid empty subjects, HTTPS/PC and
private recovery. Client cases cover strict parsing, private/foreign/future evidence,
visible predecessor links, GET validation, zero/read-only UI, explicit refresh,
duplicate continuation, empty evidence and late owner responses.

An opt-in Branch-owned disposable fixture uses the existing authorization/SubmitOrder,
post-submit price, D06 and finalization commands. Eleven real Edge cases cover Flow,
Replacement, Paging, Empty, Unsubmitted, LaterPrice, BranchRestart, StaffIsolation,
Malformed, SourceFailure and LateRead. Fingerprints, GET-only traffic and zero physical
dispatch demonstrate read-only behavior; no printer or drawer is contacted.

The unified acceptance suite includes DraftPrices as its seventh source. Manifest2
contains71 cases; older manifest1 reports do not certify it. All earlier source runners
and their cases remain included. No schema50, permission, financial formula, dependency,
CI configuration, hardware, Back Office or Stock behavior changes. READY requires the
full clean final-commit verification and fresh full acceptance report. D21.3 explicit
approval is required before merge for public contract/financial/security/privacy scope.
