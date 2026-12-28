# PC Unknown notice copy with logged-in employee identity

Implement user option 2 from 2026-12-06 in D03 4.3.4: no new PIN or permission
for the active authenticated PC employee. Keep Kitchen Order single-line PIN
authorization unchanged. See the [copy API](../api/branch-transfer-notice-reprints-v1.md).

Schema 45 adds immutable command and audit/resolution tables referencing the
original and new transfer notice jobs. A new distinct notice outbox identity
retains the original immutable event/document and routing. An immediate command
transaction deduplicates exact replay, validates original Unknown evidence and
canonical source, then writes copy/job/audit atomically. No original state is
reset or financial/table transaction repeated. Startup readiness checks the new
structures; historical migration markers remain historical and future rejection
tests now use version 46.

A shared copy-record reader validates saved command/receipt/actor/device/reason/
time/audit, both original/copy bindings and content equality. Copy source loading
then validates the canonical original event/document and returns a distinct
TransferNoticeReprint print kind. Copy-of-copy chains are excluded. The existing
notice worker/lifecycle/retry path processes that job without a second lane or
transport. The raster renderer adds the copy marker and preserves the no-drawer
contract. Original status excludes copies so existing strict station uniqueness
stays compatible; copy inspection/attempt history use its new ID.

The UI is an explicit operator-confirmed action from Unknown inspection. Its
IndexedDB journal commits the full bounded intent before POST. Competing
tabs cannot replace it by adding another entry. The PC checks the entire
command before sending and inside the transaction that clears it. Pending
intent survives lost responses and reloads. GET is manual and owner-scoped.
Explicit replay uses the same saved UUID and body. A failed local delete
keeps the verified outcome visible. See [local recovery and lock behavior](0336-pc-pos-transfer-command-recovery.md).
No PIN input or PIN persistence is introduced. This is a declaration of physical
inspection and risk acceptance, not hardware attestation or paper completion.

Tests use real SQLite and composed runtime with fake adapters/probes/renderers,
plus the real copy renderer with captured raster lines. Cover no-PIN acceptance,
exact/parallel replay, rollback, immutable audit, guards/owner status, corrupted
bindings, frozen source, copy-of-copy rejection and additive migration. Component/
client/IndexedDB tests cover before-POST persistence, multi-tab and scope isolation,
lost-response GET recovery, explicit same-command resubmission, storage failures
and replaced-client late responses. Software tests do not prove live browser,
real identity issuance, physical inspection or printer output.

No polling activation, hardware, dependency or CI change. D21.3 approval is
required before merge for schema 45, printing/security/contracts. Completed-copy
listing and broader resolution/copy entry points remain separate work.
