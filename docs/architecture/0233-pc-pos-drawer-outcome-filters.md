# Combine owned drawer outcome and publication filters

Continues0232. D18.10 requires read-only attention to abnormal command evidence;
D04.8 separates an uncertain device outcome from audit synchronization and forbids
automatic retries. The owned drawer history now permits selecting current ledger
status independently of publication, so an acknowledged Unknown remains visible
as an uncertain device command.

## Contract and storage

The schema1 GET accepts optional canonical status=Pending/Dispatching/Dispatched/
Failed/Unknown. It adds nullable status echo; clients require the exact echo for
selected status, including empty pages, and validate every item's membership.
Legacy responses without status remain usable for status-unfiltered requests.
Publication and status predicates combine before LIMIT in parameterized SQL.
No first-page client filtering or unbounded managed scan is introduced.

Status is incorporated in the existing scope-hashed cursor context along with
publication. When absent, the context is exactly the prior publication-only
binding, preserving old All and publication cursors. Changed/omitted status,
publication, owner or limit cannot reuse a filtered cursor. This hash is a
consistency check, not a signature or authorization grant; authenticated owner
predicates remain authoritative. The request high-water
is stable across restart; current command state and acknowledgement membership
can change between reads. Reads never expire/recover device or publisher leases.

Missing event records enter selected validation rather than disappearing because
there is no status row. Selected evidence is validated in the same transaction;
unselected/foreign evidence is not globally audited, repaired or disclosed.
No migration or Branch/Central/schema/route version bump is required.

## UI and verification

The existing publication selector gains a separate recorded-command selector with
the same five status labels as history rows. Either change retires the cursor,
rows/details and old response; the other criterion is retained. Local refresh
and paging retain both. Explicit Clear restores All/All; global remount/reload
or owner replacement also starts All/All. Unsupported/malformed filtered evidence
stays unavailable until explicit recovery, never an unfiltered fallback.

Persistence and HTTP coverage exercises all five states, independent ACKs,
filter-before-limit, current-state changes, restart/high-water paging, combined
cursor isolation, selected missing evidence and unchanged data. Contract/UI
coverage adds canonical status/echo/membership, legacy support, query snapshots,
combined paging/refresh, clearing, late responses and owner reset.

All six mixed-history Edge scenarios now exercise Unknown with both publication
groups across pages, combined refresh, status-bound cursor rejection, a valid
empty combination and explicit clearing. SourceFailure also tests missing/wrong
status echo and a valid item with wrong status membership. The original five
history scenarios remain separate regression evidence. Reports retain exact
commit/clean state and no-extra-command/business-fingerprint evidence.

Production queue acceptance, PIN/permissions, sender defaults, transport and
physical retry behavior are unchanged. No Back Office or Stock work is included.
Synthetic browser ACKs are not network/physical proof. D21.3 explicit user
approval is required before merge for public contract/security verification.
