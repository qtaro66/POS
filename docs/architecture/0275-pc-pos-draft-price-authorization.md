# Draft price approval and atomic submission

The user confirmed that a PIN-approved price in an unsent basket survives edits to
quantity, Options, fulfillment and comment. D01.2 records that explicit exception to
the normal D18.3 exact-target rule. Changing the approved price itself still requires
a new authorized command; copying it to another submitted line is not permitted.

This slice supplies the complete Branch approval/recovery/SubmitOrder boundary, using
the existing independent OverrideItemPrice capability. The subsequent basket editor
must retain a stable UUID draft-line reference, associate its latest immutable approval,
and preserve that association through the four permitted edit types. Removing/replacing
the item or copying a line must not copy its authorization. The current frontend does
not expose draft-price editing yet and cannot submit arbitrary prices.

The [HTTP contract](../api/branch-draft-price-authorizations-v1.md) reserves one approval
chain for Branch/device/requester/session/draft line. Root and successor constraints,
compare-and-set previous authorization and expected session version prevent concurrent
replacement from authorizing inconsistent heads. Fresh active PIN/latest permission
checks bind each command to the requester and distinct approver. Historical owner GET
validates frozen evidence and its correlated audit/cloud/shared receipt, including after
later approvals/consumption. Authorization never becomes a general login permission.

The Application layer has an explicit transaction port for resolving an authorized
draft price; its default rejects unsupported implementations. It accepts no caller
price. SQLite filters grant ownership, session/item, frozen master, latest head and
unconsumed state. SubmitOrder validates current selection independently, then one
transaction records effective and master base prices, immutable consumption mapping,
order/production/print queue/cloud/receipt. A uniqueness/storage failure rolls back
all effects. Accepted-line override and transfer reuse the existing captured master
provenance without seeing an overridden effective price as a new master.

Schema49 is additive to48. Older binaries cannot be assumed compatible and there is
no down-migration. Shared ordering request lines gain only an optional grant ID; old
clients and Mobile without it retain Catalog-only submission. Authorization IDs are
server-owned records, not bearer capabilities: cross-owner/session/item uses fail,
and the same approved draft can create only one accepted order line. Changed Options
retain authoritative additional prices; approved price affects all submitted quantity.

Real SQLite HTTP tests cover zero/replacement, fresh PIN replay, head conflicts,
historical recovery with a new store, owner/role/session/item isolation, arbitrary
client-price rejection, all locked session states, exact/bounded contracts, permission
revocation while awaiting PIN and at commit, corrupted hash or missing audit/cloud/
receipt, duplicate/cross-namespace requests, atomic consumption fault rollback and
retry, and additive/idempotent48-to49 migration/readiness. Existing normal submission,
accepted-price, discount, transfer and payment paths remain regression requirements.
Automated tests enqueue synthetic production jobs only; no hardware is dispatched.

Final handoff requires full tools/verify.ps1 -Quiet PASS on the final clean local
commit, plus existing real Edge price9, discount8 and transfer13 matrices on that
commit because shared submission/master-price/schema boundaries changed. These are
regressions, not draft-editor UI acceptance. Draft UI/journal integration and real
draft-price browser acceptance remain the next bounded slice. D21.3 explicit user
approval is required before merge for requirements, public contracts, schema49,
PIN/permission security and monetary submission behavior. No push/merge is performed.
