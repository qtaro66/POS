# Read-only persisted transfer-notice source

Routing and transient payload preparation follow in [0252](0252-pc-pos-transfer-notice-preparation.md).

Continue 0250 with the source-loading boundary needed before worker integration.
SqliteTransferNoticeContentSource reads one ChangeTable notice by exact branch
and durable printJobId. It opens SQLite read-only, without creating a missing
database, initializing schemas, changing jobs or resolving current menu routing.
Missing/foreign jobs return null; corrupt or unsupported persisted evidence fails
closed. Schema remains 42; no API or runtime registration is added.

The single joined read obtains the outbox document and its captured event. Check
schema versions and the event's branch, event/session IDs, source/destination and
event/outbox timestamps. Strict event deserialization requires the original
PascalCase fields. Replan the complete document set from that immutable event,
then require canonical event equality, preserving explicit notified quantities,
remaining arithmetic, options and notes. This rejects duplicate/extra/missing
members and inconsistent quantities without interpreting current order rows.
The event input is bounded to 2 MiB; each planned document retains the existing
1 MiB rendering limit and all line/text limits.

Match the selected document's station, document key, canonical JSON and SHA-256
against its outbox row. A recomputed hash over a different valid document is
insufficient because the expected document must also match the captured event.
Return the original document key as PrintSourceDocument.DocumentId with kind
TransferNotice. The printJobId remains a separate durable job identity. Neither
hashes nor this reader authenticate a caller or authorize sending.

Reading is permitted for historical job states, including Unknown, since it
has no transport side effect. This is deliberately not a claim/lease API. A
future worker must independently enforce per-printer serialization, correct
cashier/station routing, leases, persisted payloads and attempts, first-byte
recovery and the prohibition on automatic Unknown retries. Nothing here is
registered with the existing polling worker, and status dispatchEnabled remains
false. Do not treat source availability as physical-output evidence.

Tests use actual Branch command capture, persisted events/documents and the
existing ESC/POS renderer with a deterministic in-memory rasterizer. They cover
cashier/station documents, zero/subset choices, frozen routing/notes, source
reopening after closure, all six historical job states, branch isolation,
missing DB/job, cancellation and corrupt context/content/hash/target/orphan
bindings. Damage tests bypass protections only in isolated test databases to
model offline corruption; production reads remain read-only. No printer or
cash drawer transport is constructed. Raster tests prove source integration
and encoding, not real glyph rendering or paper output (the document foundation
has separate rasterizer tests).

D21.3 approval is required before merge for printing/security-related source
validation. Safe worker leases, dispatch activation, retention/reprint and
hardware acceptance remain follow-ups; this round changes no business rule.
