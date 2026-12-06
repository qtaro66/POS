# PC POS discount commands v1

POST /api/v1/ordering/tables/discounts and GET /api/v1/ordering/tables/discounts/{commandRequestId}
use the existing complete Branch device/employee identity, HTTPS guards and no-store responses.
Only provisioned PcPos devices may use these endpoints. Mobile remains read-only.

POST accepts exactly the following camel-case envelope (including all nullable fields):

```json
{"command":{"schemaVersion":1,"commandRequestId":"11111111-2222-4333-8444-555555555555","tableSessionId":"SESSION-1","expectedVersion":1,"orderLineId":null,"discountKind":"FixedAmount","requestedValue":20},"pin":"<fresh command-local PIN>"}
```

The request ID is a canonical lowercase UUID-D. ExpectedVersion is the current positive
session version below Int64.MaxValue. A non-null OrderLineId selects an active line in
that session; null selects the session-owned bill discount. DiscountKind is FixedAmount
or Percentage with nonnegative RequestedValue (percentage at most 100). Set both fields
to null to remove. Each set replaces the previous value; discounts do not compound.
Duplicate, unknown, missing or incorrectly typed envelope/command properties, and query
parameters, fail closed. The body limit is 64 KiB. No reason is required by D01.1.

Every POST, including an exact replay, verifies a fresh active employee PIN and then
the latest locally synced Active + ApplyDiscount permission for that Branch and approver.
General POS access and other permissions grant nothing. The logged-in requester may use
another authorized employee's PIN without changing their login. Permission is rechecked
inside the immediate SQLite transaction, including before committing new writes. This
is not a reusable grant. The local cache cannot know a Central revocation that has not
arrived during an internet outage. PINs are never part of durable commands, receipts,
audit evidence or cloud facts; do not log request bodies. GET recovery requires the exact
Branch/device/requester owner and needs no PIN or discount permission.

Only Ordering sessions may change discounts. PaymentPending and later states are locked.
An empty Ordering session may hold a bill discount: fixed Requested persists with Applied 0.
A line target must have positive active quantity. Fixed Applied is capped at the eligible
base; Requested is retained. Percent applies to the frozen eligible base. Bill eligibility
is item net after line discounts. Subsequent quantity changes recalculate Applied using
existing D05 rules. Frozen prices, options, VAT/service rates, policy and master versions
remain unchanged. Bill discounts remain with their session across item transfers.

A 200 receipt records schema 1, Branch/device, requester/initiator/approver IDs, the PIN-free
command, before/after discount states (Kind, RequestedValue, EligibleBase, RequestedAmount,
AppliedAmount), before/after financial totals, incremented TableVersion and UTC CommittedAt.
RequestedValue is the configured fixed amount or percent rate; RequestedAmount is the
calculated monetary request. An exact replay returns the original frozen receipt and
approver, even if another authorized employee approves the replay. GET returns that same
historical receipt after later orders, discounts, payment or closure, never current totals.

One immediate transaction writes the current discount projection, session version,
immutable discount command/evidence/hash, generic requester audit, cloud event and shared
command receipt. Any failure or authorization loss rolls all writes back. Shared request
IDs cannot be reassigned to another command, owner or body. No print job, drawer event,
stock mutation, catalog repricing or production snapshot rewrite is generated.

Recovery checks stored request/receipt identities, canonical serialization, immutable
before/after snapshots, recalculated discount/totals, SHA-256 evidence, actor audit and
shared accepted receipt. The hash detects corruption; it is not an authenticated defense
against an administrator rewriting the database. A foreign owner is filtered before
parsing stored evidence. No recovery path repairs data or re-executes a mutation.

Errors:400 InvalidDiscountRequest;401 incomplete identity/invalid PIN;403 wrong role or
missing/revoked permission;409 TableSessionNotFound, InvalidTableSessionState,
TableVersionConflict, InvalidDiscountTarget or RequestIdConflict;404 DiscountNotFound
on absent/foreign GET;503 DiscountUnavailable for unreadable/corrupt storage. Errors do
not expose PINs or internal exception details. A mismatching stored request conflicts on
POST before parsing; owner GET reports corruption as 503. Resolve ambiguous POST outcomes
through the owner GET using the original request ID, never a replacement command ID.

SQLite schema 47 is additive over 46: discount_commands plus immutable update/delete
triggers. Ordering readiness requires all new columns. Existing monetary projections are
reused. Older print-only databases still migrate without inventing ordering tables and
remain ordering-unready. Central publishes optional ApplyDiscount=false in permission
snapshot schema 1; increase revision for grants/revocations. Deploy shared enum readers
(Central and POS cash history) before emitting new ApplyDiscount cloud/audit actions.

This handoff delivers backend commands and compatible read-only cash history labels.
The POS discount editor and PIN-entry/recovery UX are implemented in the subsequent
workspace slice documented below; physical acceptance and hardware remain follow-up. D21.3 explicit approval is required before merge for API/security,
contracts, monetary behavior and schema migration.

## PC POS editor and recovery

The live sent-orders PC workspace includes a key-marked line/bill discount editor.
It uses these existing endpoints without changing schema47 or the command contract.
Each action opens a fresh PIN form. The PIN-free original command is saved to a scoped
IndexedDB journal before POST; an unresolved intent blocks replacement commands.
Reload never POSTs. Explicit owner GET resolves a receipt; an explicit404 permits a
fresh-PIN retry of the exact original intent, even if current table state changed.
Branch replays an accepted result or authoritatively rejects stale/locked targets.
Only recognized business409 may retire that rejected intent. PIN/permission denial
and uncertain/foreign/corrupt responses preserve it for another owner GET. See
architecture/0271-pc-pos-discount-workspace.md for lifecycle and validation details.
