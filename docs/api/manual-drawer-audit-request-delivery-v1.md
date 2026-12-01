# Per-request drawer audit delivery inspection v1

GET /api/v1/ordering/manual-drawer/requests/{commandRequestId}/audit-delivery

Requires complete authenticated provisioned PcPos identity. Branch, original
requester and original terminal are bound to authentication, matching drawer
status/history visibility. UUID D format is normalized to lowercase. There is
no query, body or PIN; acceptance and publisher flags do not disable reading.
Responses use Cache-Control: no-store. Missing/foreign requests return 404
ManualDrawerAuditRequestNotFound, invalid path/query/body returns 400
InvalidManualDrawerAuditRequestQuery, non-PcPos identity is 403 and corrupt or
unavailable selected evidence is generic 503. Body limits may reject earlier.

200 has schemaVersion=1, branchId, asOf, original receipt, eventStatus,
eventAttemptCount and items. The receipt is the existing immutable public
manual-drawer receipt. eventStatus/eventAttemptCount describe the physical
command, not publication. The one-to-three items follow validated audit append
order, each with auditId, eventStatus, occurredAt, deliveryStatus,
publicationAttemptCount, availableAt, nullable lastFailure and acknowledgedAt.

deliveryStatus is Pending, Leased or Delivered as observed at asOf. Expired
publication leases read as Pending without being reclaimed. availableAt is the
stored eligibility time, not a promise of immediate delivery or proof of network
availability. lastFailure is only TransportUnavailable, CentralRejected or
AcknowledgmentUnavailable; it describes the last recorded failed publication,
including when a later attempt is leased. Expiry/cancellation may leave it null.
Delivered requires positive publication attempts, a durable acknowledgement time
and no retained failure. It does not mean that the physical drawer opened.

Reading validates the original ledger, audit/outbox and publication metadata in
one transaction. It neither claims/retries/acknowledges publication nor recovers
a physical lease. Unknown physical outcomes remain Unknown even if all their
audit transitions are Delivered. No lease identity/owner, payload/hash, PIN,
printer configuration, raw errors or authorization grants are projected.

PC POS loads this evidence only when a history row is expanded. It supports
refresh and explanations, not send/retry or device operations. Owner/request
changes, failed refreshes and malformed evidence clear prior detail. No schema
or Central contract change is introduced: Branch remains 38 and Central 4.
D21.3 contract/security approval is required before merge.
