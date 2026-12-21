# PR534 Windows test-budget correction

Round1's Windows Verify job passed every test but exceeded the unchanged720s
.NET test-step budget twice. The latest attempt reported Persistence993 cases in
11m9s and API2253 in13m1s, overlapping. Linux/backend checks passed. This is a
fixture/runner cost correction; Home financial definitions and production code
from67db572 remain unchanged.

Remove repeated disposable-bootstrap work while preserving real behavior:

- The original API partial class serialized1398 cases. Group its cash-history
  and cancelled-bill read methods in two public nested partial test classes, so
  xUnit's normal per-class collections can schedule them independently. Keep
  shared helpers on the containing class. Do not change worker limits, assertions,
  theory attributes/data or hardware traits. Verify all134 moved method/attribute
  token sequences and the complete before/after case ledger, normalizing only the
  new containing class names. Each fixture still owns private DB/services.
- API fixtures write their private initial permission snapshot and restore it
  through the production reader. Initial setup no longer invokes the durable
  synchronization writer unnecessarily. Real permission updates still use
  ApplyAsync, including its disk flush, validation and revision checks. Each
  fixture owns its file/cache/services; no mutable permission state is shared.
- The main Persistence fixture caches immutable SQLite backup bytes for the empty
  and active-master-data baselines. Every test writes a private DB copy. Build
  images through real InitializeAsync and SQLite backup, including committed WAL
  pages. Never overwrite an existing DB or share a writable connection. Existing
  migration/reinitialization calls still run real initialization; the dedicated
  cold-schema/durability test explicitly opts out of the cached path.
- Only the synthetic SavedCashHistory three-row baseline uses an explicit seed
  transaction. Production commands, recovery/restart/transaction tests and generic
  fault-injection SQL retain their original execution paths. No synchronous,
  journal-mode, checkpoint or other durability setting is relaxed.

Add regressions comparing cold/copied schemas, seed counts, WAL/FULL/checkpoint
settings; private schema/data isolation after another fixture is disposed;
restored permission revision checks/private updates; and all-or-nothing synthetic
seed commit/rollback, plus parallel fixtures with identical request/session IDs
and distinct prices/permissions. Existing assertions and hardware exclusions remain. These
tests run through the existing mandatory gate. The720s guard already detected
the CI failure and is unchanged, as are CI workflows/timeouts and test selection.

Keep original and correction profiles under ignored `.handoff/`, bind final full
verification/native evidence to the clean correction commit, and create round2
only after PASS. Local timing demonstrates local cost, not a guarantee of hosted
Windows runner performance. Antigravity owns push/update of PR534 and rechecking
all remote gates. D21.3 approval remains required before the public financial
contract merges; no production fix or business-rule change is part of this round.

Local baseline API2253 passed in4m58s. Permission bootstrap alone passed2254 in
5m12s, which was not evidence of a speed improvement; schema-fixture reuse alone
also was insufficient to establish the hosted-runner target. Use the final
grouped/full-gate profile to assess the combined correction and still require
remote Windows CI. Do not infer a hosted-runner pass from local timing.
