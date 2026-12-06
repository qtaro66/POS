# Immutable per-movement billing item evidence

History quantities and bill summaries do not explain historical item/option price,
note or fulfillment. The [details GET](../api/branch-transfer-item-details-v1.md)
exposes these from original snapshots already persisted by schema46.

A ReadOnly transaction checks existing requester/device ownership before parsing.
The recovery reader validates canonical request/receipt, evidence fingerprint,
both actor audits and all original snapshot/allocation rows. Mapping preserves
receipt selection order and uses frozen rows exclusively, without current item/
option/menu/printer joins or recalculating a historical bill/allocation. Any
selected corrupt evidence withholds the entire response without repair.

Public DTOs use primitive metadata and the existing allocation contract, keeping
Domain/Application independent of API/UI. Discount labels describe the source
fragment's requested value before this move. A second split of1.00 can have
parent0.67; it is not the earliest1.00 instruction or applied whole-bill discount.
No allocation, tax, rounding or permission decision changes.

The client validates a parent entry before transport and binds each returned
allocation plus owner/session/command/time. Metadata and discount semantics are
strictly parsed into detached immutable values. Scope construction explicitly
picks Branch/device/employee: richer authentication objects must not copy their
credentials or unrelated fields into protocol data.

The explicit-read history child has only the read capability. It clears stale
success during refresh, distinguishes404 from failure, and aborts/hides late
responses after entry/actor/filter/page replacement. No journal, replay, print
or edit action is added. Production jobs retain their old context; billing
snapshots lack original option groups/routing/full production documents, and
those fields are not inferred from current data.

Real SQLite API tests cover frozen price/options/note/fulfillment despite current
projection changes, selection order, corrupt no-partial responses, owner/device/
Branch isolation before corruption reads, canonical route/role/HTTPS, partial/
whole null/fixed/percentage allocations, closed sources and repeated parent
allocations. Client/component tests cover exact binding, immutable metadata,
discount semantics, no credential copying, authenticated GET-only transport,
explicit loading, failure/absence and cancellation/late responses.

All nine Edge movement/history cases read every displayed entry's detail,
compare metadata to immutable snapshots and verify rendered price/note/fulfillment/
quantity. This includes multi-page12-move history after closure and cash settlement.
Reload never reads details automatically, and filters trigger no extra detail GET.
Financial/audit/cloud/production/movement/notice fingerprints remain unchanged;
print/notice/drawer attempts stay zero. No hardware or real Central delivery is
accepted. Schema46, dependencies, CI, policies and Back Office/Stock add-on scope
remain unchanged. D21.3 approval is required before Antigravity merges the new
contract/authenticated API.
