# Transfer notice document contract v1

D03 section 4.3.4 defines cashier/production notices for table and item moves.
This internal print-document contract and pure planner are the foundation for
that workflow. Schema 42 now uses this planner inside ChangeTable to persist its
event and per-document notice outbox atomically. The API accepts station quantity
selections and exposes read-only status. The callable worker is now integrated
through the default-off opt-in runtime in architecture 0256. See
[the ordering API](branch-ordering-v1.md) for current status semantics.

`TransferNoticeDocuments.Create(context, items)` produces a defensive immutable
event snapshot and ordered printable documents. Callers supply a durably
allocated human-readable transferEventId (for example TRF-000184), branch,
source/destination session/table IDs, UTC-capable timestamp, reason and actor/
device. The event retains actor/device/session identities. Printable documents
exclude those fields and never automatically print the operator's identity.

MovementKind is exactly ChangeTable or TransferItems. ChangeTable retains the
same source/destination session; TransferItems requires different sessions.
Source and destination tables must differ. ChangeTable lines represent whole
active quantities, including zero lines for an empty table. TransferItems must
contain at least one moved line; each moved quantity is positive and at most
its original quantity. RemainingQuantity is computed as original minus moved.
This contract describes notices; it does not implement item/discount transfers.

Each input line contains the original line ID, display name, original/moved
quantities, option display names and quantities per parent item, optional note,
optional production station ID/name and optional notify quantity. Options and
notes remain attached to the parent line. Duplicate line IDs are rejected.
Station IDs/names must be complete and selected station names must agree within
the same station. No station implies notify quantity zero. With a station,
omitted notify quantity defaults to the moved quantity; explicit zero deselects
it, and a positive subset is allowed up to the moved quantity.

The planner always produces one cashier document containing all lines. It then
produces one document per selected station, ordered by ordinal station ID,
containing only that station's selected lines in original input order. It never
produces one document per line. Station lines preserve original/full-moved/
remaining counts alongside the selected notify count. Cashier text reports both
the notified quantity/station and any remainder handled by food-check staff.

Each document has schemaVersion 1, transferEventId, movementKind, sourceTableId,
destinationTableId, occurredAt, reason, nullable targetStationId/name and lines.
Cashier target fields are null; production targets are non-null. DocumentKey is
a SHA-256-based identity over an unambiguous JSON tuple of branch/event/target,
so delimiters in IDs cannot collide and branches remain separate. ContentJson
uses a canonical Web serialization; ContentSha256 hashes its UTF-8 bytes.
ToPrintSource returns PrintDocumentKind.TransferNotice (appended enum value 4;
existing values 0–3 stay unchanged). A document key is not a persistent printJobId.

Factory and parser validate quantities, text/control characters, session/move
identity, grouping and target membership. Parser rejects duplicate/unknown/
missing members, wrong casing, unsupported schemas/kinds, null required values,
broken remaining arithmetic and selected lines without a station. Limits are
1000 lines, 100 options per line, 1024 characters per identifier, 256 per name, 500 for the
reason, 1000 for a note, and 1 MiB of serialized content per printable document.
Only notes may contain newline controls. Outputs deep-copy nested collections
and expose read-only lists. Hashes provide content integrity, not authentication.

The existing ESC/POS raster renderer validates source hash/schema before parsing
and rasterization. Notice titles are ใบแจ้งย้ายโต๊ะ / ใบแจ้งย้ายรายการ, emphasized
above body text. Documents show source-to-destination direction, quantities,
options/notes, split remainder, routing, Bangkok time, reason and transfer ID.
An ASCII direction arrow uses the existing pinned Thai font's glyph repertoire.
The three prohibited D03 explanatory phrases and operator fields are not added.
Raster encoding/cutter behavior reuse the existing path; no drawer pulse is added.

## Integration still required

Atomic event/outbox persistence, durable per-document printJobIds and request-bound
selection snapshots are implemented for ChangeTable in schema 42. POS selection
and manual status reads are implemented in architecture 0250. Architecture 0251
adds read-only persisted source preparation with event/document/hash binding;
it does not claim or dispatch jobs. Architecture 0252 connects source validation,
current branch/station printer routing and transient payload preparation without
transport or job-state changes. Schema 43/architecture 0253 adds pre-send durable
notice leases and shared printer exclusion with the generic queue; no notice
attempts or transport are activated in that slice. Schema 44/architecture 0254
adds immutable persisted payloads, fenced attempts/first-byte/completion and
shared expiry recovery. No notice worker, retry enqueue or transport is enabled.
Architecture 0255 connects an explicitly invoked worker cycle, heartbeat and
dispatcher lifecycle with persisted spool reuse; it has no polling/DI activation
and is tested with fake transports only. Add production scheduling/activation, dispatch
activation and authorized reprint. Preserve
old order jobs and their original table IDs. Post-commit print failure must not
reverse a move; Unknown must not auto-retry under D20. Reprint authorization and
hardware acceptance remain required at their applicable stages. This foundation
does not claim those flows are complete. D21.3 approval is required before merge.
