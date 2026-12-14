# PC POS cancelled history original actor and reason search

D18.8 transaction search and existing D01.4/D12.9 recorded provenance remain the
basis: this slice selects captured facts, without a new permission or business
rule. Search original requester/approver IDs and literal reason text alongside
Branch Today/Date/All, table/session/command criteria. IDs compare exactly and
case-sensitively. Reason is a case-sensitive ordinal substring; Thai and %/_ are
literal text. The UI shows applied values, searches only on Apply and clears all
filters to a new Branch Today read. Current staff names/status do not reconstruct
history; users search the captured IDs, including an actor no longer in the roster.

Optional fields are appended to existing criteria and omitted when absent. Old
four-field and date-only five-field serialization/cursor hashes remain unchanged;
receipts/detail/schema50 are unchanged. SQL is parameterized, with literal instr
on captured receipt JSON; all filters participate in the existing high-water key.
One read-only transaction revalidates full immutable evidence for selected and
lookahead rows, then independently checks membership against the proved receipt.
Malformed filters fail400, invalid source proof fails503, a genuine no-match is200
with no items. No fallback to a broader query is allowed. See the
[contract](../api/branch-cancelled-bill-history-v1.md#optional-recorded-audit-criteria).

Client strict contracts normalize/freeze effective criteria, validate original
receipt membership and send all resolved fields on continuation. Branch day is
pinned as before across midnight. Changed/empty/repeated continuations keep prior
rows and report failure; aborted or old query/owner responses cannot replace a
newer search. Inputs/results are React text, never HTML. Existing claims/HTTPS/
PcPos/Branch/no-store boundaries and no additional PIN policy are unchanged.

HTTP tests cover exact/case-sensitive original IDs, missing actors, nullable/literal/
Thai/case-sensitive reasons, combined filters, all new cursor bindings, old JSON/
hash/continuation compatibility, foreign/private input, malformed source/column/
lookahead proof and zero writes. Client/UI/parent tests cover frozen scope, strict
pretransport inputs, receipt mismatch, Apply/Clear, honest empty results, all-field
pinned pages and stale old-actor reads. Native Edge exercises14 canonical cases:
Requester, Approver, Literal, Combined, AllDates, Clear, Empty, Paging, BranchRestart,
StaffIsolation, Malformed, SourceFailure, LateRead and LatePage.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCancelledAuditSearch.ps1 -ReportPath .handoff/<task>/edge-audit.json
~~~

The synthetic Branch host alone writes real cancellation receipts; original actors
are deliberately absent from today's staff directory. Node only reads SQLite to
fingerprint retained business/audit/print data. No renderer, adapter, printer or
cash drawer is called. Reports bind the exact commit/clean tree/canonical cases/
Edge version/assertions/completed/no-write/hardware-free facts. Existing13-date and
9-legacy history matrices are regression evidence, run sequentially with the new
14-case matrix. Reports for dirty/failed iterations never qualify for READY.

No DB migration, new dependency, Back Office/Stock scope, financial/permission rule,
CI timeout or720s test-budget change. Searching proves selected/lookahead records,
not a global audit of unselected database corruption. Local PASS is not remote CI;
Antigravity owns push/PR/checks and D21.3 explicit approval before merging the
optional public contract additions. Hardware acceptance remains separate/deferred.
