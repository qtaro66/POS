# Transfer notice snapshots, grouping and Thai rendering

Follow-up: [0249](0249-pc-pos-change-table-notice-outbox.md) now implements atomic
ChangeTable event/outbox storage and status reads. The foundation decision below
describes its original scope; worker/UI/reprint integration remains outstanding.

PR #466 completed the schema-41 movement/recovery acceptance slice. D03 also
requires cashier and selected production notices (requirements 4.3.4). Implement
their document/routing foundation before persistent movement/outbox integration.
The current ChangeTable endpoint continues to move sessions without emitting
these notices; the remaining integration is explicitly tracked below.

Keep pure print-contract planning in Pos.Printing.Abstractions, independent of
Branch storage, UI, network and hardware. The factory freezes movement context,
all parent-line quantities/options/notes and each selected station quantity.
Employee/device/session IDs remain in the event; printable content omits them.
Exactly one cashier document always exists, even for an empty table move, plus
one document per selected station. Default notification covers all moved units
for lines with stations; deselection and partial notification are explicit.
Deep read-only copies prevent later caller list changes from altering snapshots.

Use deterministic branch/event/target document keys and UTF-8 content SHA-256.
No in-memory event sequence or fake durable printJobId is allocated. Shared
parsing rejects ambiguous JSON, unknown/missing fields, arithmetic errors,
duplicate line identity and foreign station membership before rasterization.
The renderer supports both ChangeTable and TransferItems notices without
performing financial/item transfers. Existing print-kind enum values stay fixed;
TransferNotice appends value 4. No database purpose/routing migration is added.

The existing raster pipeline supplies Thai shaping, bounded raster encoding,
profile checks, cutter validation, cancellation and source-hash checks. Titles
are emphasized, per-line routing and split remainder are visible, and timestamps
render in Bangkok time. Use an ASCII direction marker because the pinned Thai
font does not include the Unicode arrow. Do not relax glyph coverage or alter
font assets/licenses. Output adds no drawer pulse or D03-prohibited explanatory
phrases. Original production documents/jobs are never modified.

Safe tests cover grouping/defaults/deselection/partial quantities, empty cashier
documents, immutable deep copies, branch/key collisions, parser corruption and
limits, actor privacy, raster content, deterministic real-font rendering,
cancellation and integrity checks. All evidence is local document/raster tests;
there is no browser/spool/hardware acceptance claim for this new path.

Next integration must join movement and immutable event/persistent print outbox
atomically, allocate per-target jobs, expose POS selections/status/reprint,
load persisted snapshots and route workers. Failed post-commit jobs do not undo
movement and Unknown never auto-retries. TransferItems financial execution is a
separate slice. The document contract is described in
[transfer-notice-documents-v1](../api/transfer-notice-documents-v1.md).
D21.3 approval is required for printing/contracts before Antigravity merges.
