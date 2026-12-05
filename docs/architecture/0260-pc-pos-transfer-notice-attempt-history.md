# Transfer-notice attempt-history workspace

Continue 0259 with complete paged read-only history for D03/D20 notice delivery.
Keep existing status/inspection contracts and retry behavior unchanged. Add the
separate [attempt-history API](../api/branch-transfer-notice-attempts-v1.md),
query/page records, strict client parsing and an on-demand POS history view.

Use a deferred read transaction on a ReadOnly SQLite connection for parent,
schema cookie, high-water, count and bounded page selection. A canonical scope
hash binds Branch/request/session/job; limit/schema/high-water/before values
bind each continuation. Validate actual anchor membership. Cursors are not an
authorization mechanism. Recording order avoids relying on clocks for traversal;
new attempts need refresh while active observations remain live. Source tables
are append-only under existing triggers; stale schema tokens fail closed.

Share server/client attempt validators with inspection so every history row has
the same allowed states, UTC/chronology, first-byte, finish and retry-safety
semantics. The query exposes only public evidence and never repairs storage,
claims ownership, renders or dispatches. No migrations/indexes, business rules,
activation, dependency/CI or retry/reprint changes are included. Schema stays 44.

The history view appears inside selected-job inspection. Rendering it performs
no I/O until its read button is selected. Pages replace previous rows, including
clearing rows during load/error. Older-page retry preserves its cursor; refresh
starts a new high-water traversal. Request/session/job and authenticated-client
identity isolate view state; cancellation/unmount prevent late data resurfacing.
History never introduces a send control or equates transport results with paper.

Backend evidence uses actual safe retries and SQLite plus controlled synthetic
append-only history to test pagination. Cover high-water append exclusion,
canonical queries/cursors, scope/limit/schema/foreign-anchor rejection, active
to terminal observations, guards/privacy, empty versus missing, invalid evidence,
no schema repair/database creation and cancellation. Client/component tests cover
strict evidence and page contracts, authenticated encoded GET, older/refresh/retry
navigation, no automatic I/O and replaced/unmounted contexts. Hardware and real
browser/deployed-host acceptance are not claimed by these software tests.

D21.3 explicit approval is required before merge for API/contracts and printing
history. Unknown reprint authorization, retention and physical acceptance remain
separate work; this feature does not choose a notice-reprint PIN permission.
