# Filter owned drawer history by publication evidence

Continues 0230. Add explicit All, awaiting acknowledgement and fully acknowledged
history views so a user can inspect older outstanding publications without
mistaking physical command state for delivery state. The owner remains the
authenticated Branch/requester/device; no manager or cross-terminal search is
introduced.

## Server paging and integrity

The existing schemaVersion1 history route accepts optional publication=Pending
or publication=Delivered. Absence means All. A fixed parameterized SQL predicate
selects membership before the keyset page limit. Pending includes any unconfirmed
audit transition; Delivered requires all selected request transitions acknowledged.
There is no unbounded managed scan or client-side filtering of the first page.

The cursor binds the filter along with owner, limit, schema cookie and request
high-water boundary. The All/null binding is unchanged, preserving existing
unfiltered cursors. Missing initial audit/outbox/delivery links are not silently
excluded from either filter: selected validation returns unavailable. Full request
and publication validation remains in the same transaction and does not repair,
lease, retry, acknowledge or send anything.

The page additively echoes the applied filter. Filtered clients require that echo
and matching per-item publication summaries, including on empty pages. This
prevents an older or dishonest response that ignored the query from being shown
as a successful filtered view. Legacy unfiltered responses remain supported.

## User flow and freshness

The owned history panel exposes an explicit publication selector. Switching it
retires the prior cursor, accumulated/expanded rows and old in-flight response.
History refresh and load-more retain the selected filter; a replacement owner
starts at All. Global System Status remount/reload starts a new All observation.
Late old-filter/owner responses cannot restore the previous view.

An empty filtered page has a filter-specific message, not a statement that there
is no history. An unsupported filter response remains unavailable; the user can
explicitly select All to recover. There is no silent fallback or automatic retry.
Physical Unknown can legitimately appear in fully acknowledged history and never
authorizes a physical retry.

## Verification and release boundaries

Persistence/API checks cover membership, filtering before LIMIT, stable insertion
boundaries with mutable ACKs, mismatched cursor/filter/owner rejection, canonical
queries, missing evidence and unchanged data. Contract/UI checks cover the echo,
legacy All, current query snapshots, filter races, pagination, empty states,
unsupported recovery and scope replacement. Real Edge checks exercise Pending
pagination, Delivered-empty, All restoration and owner reset in all five existing
history scenarios while retaining no-extra-command/business-fingerprint evidence.

No database migration, route/schema version bump, sender default, business
permission or physical action is added. Branch38/Central4 and history1/overview3
remain unchanged. The list is selected owned evidence, not the Branch-wide Data
Sent total, network health, an immutable multi-page snapshot or hardware proof.
D21.3 explicit approval is required before merge for the additive public query/
contract and security/verification work.
