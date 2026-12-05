# Transfer notice copy history v1

`GET /api/v1/ordering/tables/change/{requestId}/notices/{printJobId}/reprints`

Read the copies of one original notice in the authenticated Branch. Requires an
active employee session and provisioned PC POS device, with the existing HTTPS
and `no-store` boundary. No PIN or kitchen reprint permission is requested.
This is the same Branch-scoped operational visibility as notice inspection;
the separate command-recovery GET remains restricted to its requester/device.
No actor, device, reason, command UUID, credentials, printer address, payload,
lease or raw diagnostic information is projected by this page.

The only query fields are optional canonical decimal `limit` (1..50, default20)
and opaque `cursor` (1..4096 base64url characters). Duplicate, unknown and
noncanonical query fields are rejected. The parent must be the exact accepted
move and original notice; a copy cannot be used as another history root.

The response contains schemaVersion=1, requestId, transferEventId,
tableSessionId, originalPrintJobId, nullable targetStationId, totalCount, items
and nullable nextCursor. Each item contains only printJobId, queuedAt, status
and attemptCount. All IDs and the UTC time refer to the immutable copy receipt.
An existing original without copies returns 200 with zero count and empty items;
missing/foreign original or copy-as-parent returns 404 NoticeCopiesNotFound.

Pages sort by descending immutable copy-record insertion position, independent
of timestamps or dispatch order. A deferred ReadOnly SQLite transaction captures
the parent, schema cookie, first-page high-water, count and page membership.
Continuation binds Branch/move/session/original, page limit, schema cookie,
high-water and before anchor; both anchors must actually belong to the selected
original. Cursor JSON must round-trip canonically with strict UTF-8, no duplicate
or extra properties. These are positioning cursors, not signed authorization
tokens; authentication and parent filtering always apply.

New copies are excluded from an existing traversal until refresh. Individual
job statuses/counts are live observations after membership is captured, not a
snapshot of printer completion. Every projected item revalidates its immutable
command/receipt/audit, original/copy source binding and canonical frozen source,
then uses existing inspection evidence validation. Invalid data is neither
repaired nor rendered/sent. Invalid queries/cursors return 400
InvalidNoticeCopiesRequest; unavailable/corrupt storage or evidence returns a
sanitized 503 NoticeCopiesUnavailable.

The PC original-notice inspection exposes an explicit history-read button.
History never loads or resends automatically. It supports refresh, older pages,
retry of the same failed page and nested copy inspection/attempt history. Copy
details suppress reprint and nested-copy-history controls: no copy-of-copy flow
is introduced. Scope changes abort reads and hide stale results. The client
validates and freezes exact page/item fields, selected identities, time, status,
counts, uniqueness, page bounds and continuation shape. The UI distinguishes
empty, missing and unavailable history and states that status does not prove
paper output.

No schema migration, polling activation, transport action or business-rule
change. D21.3 approval is required before merge for public contracts and the
printing/security surface. See [copy queue/recovery](branch-transfer-notice-reprints-v1.md).
