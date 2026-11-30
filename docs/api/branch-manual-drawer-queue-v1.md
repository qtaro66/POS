# Manual drawer queue v1

POST /api/v1/ordering/manual-drawer/requests

GET /api/v1/ordering/manual-drawer/requests/{commandRequestId}

Both require complete authenticated provisioned PcPos identity, bind Branch to
authentication and return Cache-Control: no-store. They accept no query. GET
accepts no body. Queue POST is opt-in through
BranchOrdering:EnableManualDrawerQueue=true; omission or malformed configuration
denies acceptance. The flag does not install a transport or worker and does not
make the PC POS readiness control available.

## Queue

The JSON request has exactly these case-sensitive fields:

```json
{
  "schemaVersion": 1,
  "commandRequestId": "12345678-1234-1234-1234-123456789abc",
  "storeSessionId": "current-store",
  "shiftId": "current-shift",
  "pin": "<fresh command-local PIN>"
}
```

Request size is bounded by the ordering 64 KiB limit. UUID D format normalizes
to lowercase. Unknown, duplicate, alias, missing or incorrectly typed fields
are rejected. There is no reason, actor, printer, pulse or timestamp override.
PIN verification is required on every POST, including an identical replay.
The active authorized approver may differ from the logged-in requester.

The registered HTTP endpoint filter rejects null bodies, unsupported versions,
non-D UUIDs and query parameters before command authorization. It uses the same
configuration instance as the action, preserving disabled-command precedence.
The action independently verifies identity, server opt-in and fresh permitted
PIN before any queue write; input validation never grants authority.

200 returns schemaVersion=1, branchId, requestId, drawerEventId, storeSessionId,
shiftId and queuedAt. This is an acceptance receipt, not an opening result.
Acceptance is atomic with the Pending event, ledger, audit and dedicated sync
outbox. Reuse the same UUID after a lost response; never manufacture another
request automatically. Identical replay returns the original receipt without
another event. Changed context or actors under the same UUID conflict.

## Recover status

GET requires no PIN and remains available independently of the queue flag. Only
the original authenticated requester/device in that Branch can read the event.
200 contains schemaVersion=1, branchId, asOf, receipt, status and attemptCount.
Status is Pending, Dispatching, Dispatched, Failed or Unknown; attemptCount is
0 or 1. The public model contains no PIN, profile, endpoint, pulse or lease.

Unknown never authorizes automatic retry. Dispatched is a recorded transport
outcome, not a physical-open sensor result. This slice registers no production
drainer, so ordinary API acceptance remains Pending until an explicitly supplied
coordinator/transport is integrated. Dedicated sync rows are not yet published.

## Errors

Other roles/incomplete identity: 403. Queue disabled: 503
ManualDrawerCommandUnavailable. Invalid request, path UUID or query/body: 400
InvalidManualDrawerRequest (binding/size boundaries can reject earlier).
Rejected PIN: 401; missing permission: 403. Changed idempotent command: 409
ManualDrawerConflict. Store/shift/configuration prerequisites not met: 409
ManualDrawerNotReady. Missing/foreign status: 404 ManualDrawerRequestNotFound.
Corrupt/unavailable selected storage: generic 503 without private details.

Keep the live UI command disabled until production transport/device acceptance
is separately complete. D21.3 explicit approval is required before merge for
contracts, migration, printing and security.
