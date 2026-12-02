# Include drawer audit publication in Data Sent

Continues 0228 and the earlier unified delivery workspace. Drawer audit delivery
was visible in its own requester/device panel but absent from the Branch-wide
Data Sent aggregate. That aggregate could therefore say its covered queues were
current while drawer audit evidence still awaited durable Central acknowledgement.

## One consistent observation

The read-only ordering database query now includes drawer audit publication in
the same SQLite snapshot as table events, closing reports, lifecycle context and
replay work. The new channel participates in pending/history state and the latest
confirmed timestamp. Branch scoping and full UTC fractional precision remain
required. Missing/corrupt selected delivery evidence cannot become an empty queue.

This is an audit-publication summary, not mechanical drawer status. Physical
Pending/Unknown and publication Pending/Delivered are independent. Reading the
summary must not create or advance events, retry a publication, acquire a lease,
contact Central or send a drawer pulse. No sender or device default is enabled.

## Contract and user interface

[Delivery overview v3](../api/branch-delivery-overview-v3.md) adds drawerAudits and
drawerAuditDeliveryEnabled without changing the route or identity policy. The
browser validates channel counters, timestamps, Branch attribution and aggregate
consistency before display. Version2 is accepted as partial coverage and is
explicitly labelled; missing drawer evidence is never normalized to a fabricated
zero or presented as all queues confirmed.

The Sidebar Data Sent summary includes pending drawer audit counts. System Status
shows the detailed channel and warns when pending records exist but sending is
not enabled for this Branch. Refresh errors clear stale counts. These controls
remain read-only and do not ask for a PIN or enable the disabled operational
manual drawer command. An audit acknowledgement never proves a drawer opened.

The Branch aggregate intentionally includes other employees' audit counts, while
the existing per-request history/inspection remains requester/device scoped.
Only aggregate counts/times/configuration availability are exposed globally.

## Validation and boundaries

Persistence/API tests cover pending-only and acknowledged-only audit evidence,
other channels already current, newest receipt selection, leases/backoff, UTC
precision, foreign data, corrupt/missing scoped data and read-only behavior.
Browser contract/UI tests cover version3 validation, version2 partial coverage,
disabled-sender warnings, stale observation replacement and no command writes.
The existing five-case real Edge drawer-history suite additionally checks v3
overview/counts, reload/restart, source failure/recovery and cross-employee Branch
aggregate visibility while preserving original business fingerprints.

Branch schema38 and Central migration4 remain unchanged. This does not certify
network health, production hardware, backup or physical D13 operation. D21.3
explicit approval is required before merge for the public contract and security/
verification changes. Native PostgreSQL role acceptance from 0228 remains prior
evidence; this slice does not relabel it as a new native database run.
