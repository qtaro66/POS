# Exact transfer-history criteria and real multi-page acceptance

The personal device-scoped history now supports exact `tableSessionId` and
`commandRequestId` criteria. Session membership means either recorded source or
destination; it does not follow a current table label. Combining the criteria
intersects them. Owner predicates remain mandatory, with no Branch-wide audit
or cross-device disclosure change. See the
[API contract](../api/branch-transfer-items-history-v1.md).

The ReadOnly query uses bound parameters against the immutable canonical request
and command identity. The same predicate supplies count, high watermark, cursor
anchors and page membership. Returned validated requests are checked against the
criteria again. A selected corrupt record fails the complete page without repair;
filters are not an exhaustive tamper audit over records outside their membership.

Filtered cursor scope includes both exact criteria under a distinct scope label.
Changing or dropping criteria invalidates the continuation even if both queries
would currently have identical membership. The old unfiltered scope and response
shape remain unchanged, so existing unfiltered v1 clients/cursors keep working.
This adds optional query contract fields, with no schema, index or migration.

The UI exposes session/command inputs, a selected-session shortcut and clear
action. A criteria change unmounts the previous observation, aborts its pending
request, hides old evidence and discards its continuation. Only explicit Read
starts the new first page. Failed-page retries retain the exact criteria, cursor
and expected snapshot; malformed or cross-filter responses fail closed. Actor
changes also reset criteria. Notice observation remains GET-only with no print,
replay or journal actions.

API tests cover either side, combined/empty criteria, SQL-looking literal IDs,
closed sources, selected corruption, canonical/duplicate input and cursor
scope changes. Client/component tests cover query/receipt binding, selected-session
use, invalid-input transport prevention, exact failed-page retry, criteria change
cancellation, late responses, fresh-page reset and actor replacement.

The complete real Edge matrix now has nine cases. All cases reload, enumerate
every history page without duplicate/skipped command IDs, compare displayed
frozen totals against saved receipts, observe notices, apply session/command
and empty-intersection filters, and clear without automatic reads. Read-only
financial/audit/cloud/production/movement/notice fingerprints remain unchanged.

HistoryPaging orders12 units and moves them through12 independent UI preview/
confirm rounds. After the eleventh move it reads a session-filtered first page
of10. The twelfth move commits while that page remains open. Continuation returns
only the one remaining member of the frozen11-entry observation, with unchanged
watermark/count; refresh includes all12. The source stays open until explicit
CloseTable, and the destination settles1200 in the existing cash simulation.
After reload, both pages enumerate all12 receipts and the exact filters still
work on the closed/completed sessions. The existing eight movement/recovery
cases remain in the default matrix.

All fixtures are synthetic; only Branch writes SQLite, while test inspection
uses ReadOnly connections. Print, notice and manual-drawer attempt counts stay
zero. No hardware, Central delivery, Back Office/Stock functionality or financial
policy is added. Cursor consistency hashes never authorize access. Representative
production-scale query performance remains outside synthetic acceptance.
D21.3 approval is required before merge for the optional query contract and
authenticated API change. Full clean verification and complete same-commit Edge
evidence are required before handing the local commit to Antigravity.
