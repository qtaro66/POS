# Captured transfer item details v1

`GET /api/v1/ordering/tables/transfer-items/{commandRequestId}/details` reads
immutable billing metadata captured immediately before a committed TransferItems
movement. It requires existing complete active identity, PcPos, HTTPS and no-store
boundaries. The ID must be canonical lowercase UUID-D; query parameters are not
accepted. There is no fresh PIN, mutation, permission grant or Mobile capability.

Authenticated Branch/device/employee ownership is checked before parsing evidence.
Absent/foreign commands return404 `TransferDetailsNotFound`. Invalid route/query
input returns400 `InvalidTransferDetailsRequest`. Unavailable or selected corrupt
data returns sanitized503 `TransferDetailsUnavailable`, without partial detail or
repair.

The response has exactly:

```text
schemaVersion: 1
branchId, deviceId, employeeId
commandRequestId, sourceSessionId, destinationSessionId, committedAt
lines: [{
  allocation: existing BranchTransferItemsLine contract,
  sellableItemId, unitPrice, fulfillmentType, comment,
  options: [{ optionId, displayName, quantityPerItem, unitPrice }],
  discountKind: null | "FixedAmount" | "Percentage"
}]
```

Lines preserve receipt selection order. Allocation supplies frozen names/IDs,
available/moved/remaining quantities and requested-discount allocations. Other
fields come only from immutable original_snapshot_json, not current projections,
menu, destination defaults or printers. Unit price excludes listed options;
option quantity is per item. Fulfillment is DineIn or Takeaway; comment can be
null. No billing totals or historical allocation are recalculated on read.

Discount values describe the source fragment before **this movement**. After an
earlier split, originalDiscountRequested can be0.67 from a previous parent1.00.
It is not relabeled as the earliest user instruction or an applied whole-bill
discount. Fixed requested allocations conserve their parent; percentages retain
the rate on nonempty fragments. A nonexistent remaining fragment has null
allocation. Earliest instructions and split chains remain in immutable history;
this endpoint adds no cross-owner chain browsing.

One ReadOnly transaction prefilters ownership, uses the existing canonical
request/receipt/fingerprint/actor-audit/snapshot/allocation validator, then maps
captured metadata. It returns only after every selected line validates. Closed/
completed sessions and later projection/catalog changes do not prevent reads.
No schema/index/migration, cloud fact, production replacement, journal or physical
action is created.

The client validates its parent history entry before transport, then binds exact
owner/session/command/time and complete ordered allocations. It checks supported
fulfillment, finite nonnegative prices, positive option quantities and discount
kind/null/conservation semantics. Returned values are detached and immutable.
Only three scope identifiers are copied; richer credential-bearing identity
objects are never spread into protocol data.

Each history article exposes **ตรวจรายละเอียดรายการที่ย้าย** as an explicit GET,
showing captured price/options/note/fulfillment and requested parent-fragment
discount values. Loading/failure hides stale success; actor/entry/filter/page
changes abort old observations. Absence differs from unavailable evidence. There
is no automatic read, replay, print control or current-bill edit.

Billing snapshots do not include option-group metadata, printer routing or full
original production documents; these are not reconstructed from current settings.
This is personal device-scoped investigation, not a destination production-history
viewer or Branch-wide audit permission. D21.3 approval is required before merge
for the new contract/authenticated API.
