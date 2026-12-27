# PC POS movement history acceptance and continuation integrity

Captured ChangeTable and TransferItems history now spans original jobs, copies and
independent attempt pages. This bundle closes a continuation integrity gap across
all six affected views (nine paging paths) and supplies one97-case native acceptance
command instead of separate source runs. It follows D01.4/D18.8 read-only history
and D03/D20; no financial, authorization or printing business rule is changed.

Some original-attempt and TransferItems copy views accepted a final page whose
accumulated rows were fewer than the fixed high-water total, or a further cursor
after all rows had already arrived. Each individual page could satisfy its wire
contract. A shared pure continuation guard now pins total/current cursor, rejects
empty/duplicate/cyclic/overfull/truncated/spurious-more continuations, validates
both copy command/job identity dimensions, and returns a frozen combined list.
Failure never mutates prior rows or cursor history. Parsed root/parent contracts
remain responsible for authenticating/binding their own identities; the guard
creates no subject or permission. Existing error states retain proved rows and
require refresh; owner/abort/parent isolation is preserved.

The new unit cases exercise valid middle/final pages and adversarial continuation
shapes, including truncated and spurious-more responses at every original/copy/
copy-attempt view. Existing read-only, Unknown, changing status vs immutable audit,
pretransport reference checks, empty/error/refresh/paging and stale read cases
remain in place. The helper performs one identity-set pass; it does not re-query
current catalog/table/printer data or reconstruct financials.

The existing cancelled-bill runner's strict protocol/report/atomic writer and
clean-provenance engine is extracted once and reused. Its old71-case manifest,
report identity/version2 and CLI stay unchanged. The new explicit movement manifest
v1 covers all97 cases across six existing sources. Protocol tests preserve legacy
compatibility, require native source-specific fields and reject cross-family
records/forged or stale reports, source drift, dirty commits and partial-as-full
claims. The new protocol tests are added to the existing POS Node test command;
no check is removed or budget/timeout weakened.

See [acceptance guide](../testing/movement-history-acceptance.md) for full/partial
commands, matrix, evidence checks, prerequisites and recovery. Source fixtures
remain independent Branch-owned synthetic commands and ledger-only outcomes;
Node opens SQLite read-only for fingerprints. No new device/hardware operation,
API/schema/migration/dependency or confirmed business decision. Physical evidence
stays deferred. Changes to printing evidence and test execution must surface
D21.3 approval before Antigravity merges. Local final exact-clean native/full gate
PASS is mandatory; Antigravity retains all GitHub workflow ownership.

See [transaction history read recovery](0330-pc-pos-transaction-history-read-recovery.md)
for the combined 275-case Edge run and read-only report check.
