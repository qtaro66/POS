# Bound cash results and recovery retention

The cash HTTP adapter previously returned any parsed 200 or 409 without checking
its financial shape. Cash recovery removed its saved tuple on either status,
and the UI could display an unbound receipt or lose recovery after a malformed
response. This slice validates the existing wire DTO without changing it.

The client snapshots authenticated branch/device/employee identity and checks
the original session, expected version and tender against the response. Shift,
store, receipt, calendar date and simulation-print status must be valid. Tender,
applied and change must be nonnegative safe two-decimal amounts and balance in
integer minor units. This is protocol validation, not client-side pricing or
tax calculation. Valid 0.29 and zero bills remain supported. Inputs with invalid
IDs, UTC timestamps, versions or money fail before transport/storage writes.

RequestPayment uses the existing durable envelope validator and requires the
matching request/session, PaymentPending state and expected next version before
refresh. Cash recovery independently validates results so callers bypassing the
HTTP adapter cannot retire a request with an unbound response. Owner identity is
snapshotted at construction, not read from a mutable caller array after await.

Malformed or mismatched cash 200 and unknown 409 responses become protocol
failures. The original credential-free recovery tuple is retained and the UI
does not show success. Existing retirement semantics remain for a matching 200
or exactly schemaVersion 1/errorCode CashSaleUnavailable 409. A known rejection
is not a captured receipt. The server DTO has no request-ID echo, so validation
binds its existing session/version/device/employee/tender fields; request-ID
reuse/idempotence remains a server guarantee and recovery preserves original bytes.

Focused client tests cover malformed identities/fields, money/date validation,
unsafe versions, immutable owner, storage retention and exact recovery. Extend
the real Edge plan from ten to fourteen cases: commit real cash, corrupt the
browser response, retain the pending request, reload, then explicitly recover
the original receipt without another sale/job. Prior ten cases stay regressions.
Node database access remains read-only; response injection never writes SQLite.

No schema, backend wire contract, permission, dependencies or physical transport
changes. D21.3 requires explicit approval before merge for payment/security.
