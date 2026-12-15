# PC POS explicit all-date cash history search

D18.8/D01.4 require Branch-local transaction search and recorded related store/
shift history, with a current-day default. D12.9 defines each business date as the
Branch Bangkok calendar day. Cash search previously required the day of a saved
store/shift to be known. Add an explicit allDates=true scope alongside unchanged
Today/exact-date modes; this selects retained captures without changing any business
calendar, payment, permission or lifecycle rule. See the
[API contract](../api/branch-cash-history-v1.md#explicit-all-business-date-scope).

allDates conflicts with a supplied businessDate. API accepts only lowercase true;
false/empty/duplicate/mixed scopes fail400. SQL binds the flag and all existing
receipt/table/session/order/cashier/store/shift/payment/status criteria. Selected/
lookahead rows still validate retained result/job/payment/bill snapshots in the
same transaction. Rows stay in insertion order with the existing high-water mark.
The cursor binds explicit scope, all criteria and initial Branch reference day;
appends and midnight cannot broaden/change an existing traversal. When the flag
is absent it is omitted from criteria/cursor serialization, preserving all old
v2 cursor/criteria encodings, schema1 items/details and default-day behavior.

All-date page businessDate labels the Branch reference day at the first read,
not a day restriction on its mixed-date items. UI marks that distinction and
presents Today/Date/All, with Today default/Clear. Date requires a concrete day;
choosing All clears/disables the exact-date input. Search applies drafts; Refresh/
More keep applied scope. Existing abort/query/owner/detail guards retire obsolete
reads. Client snapshots the flag before await, requires matching scope evidence
and accepts mixed item days only for explicit confirmed All, while validating all
captured identity/payment facts. Older Branch scope mismatches fail closed with
no fallback; Clear can return to the original Branch-default read.

HTTP tests cover mixed/old/today days, old/new combined filters, honest empty and
foreign/Mobile/unauthenticated scope, conflicting/private/invalid flags, strict
cursor fields, changed/removed scope, high-water appends/midnight, selected/lookahead
corrupt payment evidence and omitted legacy serialization/continuations. Client/UI
covers mixed-day proof, malformed pretransport flags, caller mutation while pending,
Today/Date/All/Clear, missing old-server evidence, changed/valid midnight pages,
late All after Today and required empty-date behavior. No date comes from browser
clock and no current staff/lifecycle data reconstruct captured history.

~~~powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCashDateScope.ps1 -ReportPath .handoff/<task>/edge-date-scope.json
~~~

Fourteen native Edge cases: Today, ExactDate, AllDates, Combined, Clear, Paging,
Midnight, BranchRestart, StaffIsolation, Malformed, SourceFailure, LateRead, LatePage
and Legacy. The isolated Branch host creates real synthetic captures on three
calendar days with stores closed before advancing the clock, and23 captures for
paging. Original actors are separate from the current viewer roster. Node only
opens SQLite read-only for full business-row fingerprints. This fixture excludes
the unrelated test-host Central outbox worker, without changing production delivery.
Native midnight changes continuation asOf only; direct store tests advance the
Branch read time over midnight and independently verify reference-day pinning.
Existing14 cashier/store/shift and7 cash paging regressions stay covered. Reports
bind exact commit/clean/canonical cases/Edge/assertions/completed/no-write/hardware-
free facts. Dirty/failed runs are checkpoints only. Exact clean full gate PASS is
mandatory before READY, with unchanged720s .NET budget and CI timeouts.

No migration/schema/dependency, Back Office/Stock, extra PIN/audit/write, device
adapter or physical hardware action. Selected/lookahead retained validation is not
a global database audit or new cryptographic provenance. Antigravity owns push/PR/
checks and explicit D21.3 approval before merge; local PASS is not remote CI evidence.

The complete42-case search milestone is available through the
[unified cash-history acceptance](0301-pc-pos-cash-history-unified-acceptance.md).
