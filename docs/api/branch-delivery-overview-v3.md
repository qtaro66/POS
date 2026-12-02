# Branch delivery overview v3

GET /api/v1/ordering/delivery-overview retains the authenticated provisioned PcPos
identity, Branch scope, no query/body and Cache-Control: no-store requirements.
Schema version3 extends version2 with snapshot.drawerAudits and top-level
drawerAuditDeliveryEnabled. Table, closing report, lifecycle and replay fields
retain their meaning. No database migration or command endpoint is introduced.

drawerAudits uses the existing DeliveryChannelSummary fields: totalCount,
pendingCount, deliveredCount, inFlightCount, delayedCount, expiredLeaseCount,
unknownCount, lastConfirmedAt and oldestPendingAt. It counts audit publication
rows, not physical drawer events. One physical event can have several immutable
audit transitions. A physical Unknown does not make its audit publication unknown
or unacknowledged if Central durably acknowledged that evidence.

Counts come from the same read-only SQLite transaction as the other channels and
replay requests. Scope is the authenticated Branch, including aggregate evidence
from other employees/devices in that Branch. Individual drawer history/detail
endpoints retain their original requester/device isolation. No identities, PINs,
payloads, profile/endpoint configuration or lease secrets are returned here.

A missing durable audit acknowledgement remains pending, including delayed and
expired publication leases. Lease and retry timestamps use the same seven-digit
UTC normalization as the original channels. Global state is Pending if any
channel or replay is pending; otherwise Current if any has acknowledged history,
otherwise NoHistory. lastConfirmedAt is the latest actual acknowledgement across
all five sources, not a network check or a global synchronized checkpoint.

Missing/corrupt selected evidence makes the observation unavailable rather than
silently omitting a queue or fabricating zero. Foreign-Branch evidence must not
alter the selected Branch observation. The sender-enabled flag is configuration
scoped to this Branch, not proof of network/Central availability or physical drawer
opening. Reading/refreshing never retries, leases, acknowledges or sends anything.

The PC POS parser accepts both version2 and version3. Version3 requires the new
channel and flag, including consistent aggregate state/latest timestamp. Version2
remains explicitly limited coverage: the client does not invent drawer counts or
show confirmation as covering that missing source. A malformed/error version3
response must not fall back to a table-only or version2 success. Older clients
that only accept version2 fail closed when given version3; deploy the updated
client with this contract change. D21.3 approval is required before merge.
