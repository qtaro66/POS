# Read-only transfer notice copy history

After the Unknown-original copy workflow, a confirmed receipt disappears from
the pending browser journal. Operators need a durable way to reopen copy jobs
and inspect their send evidence. The new [history API](../api/branch-transfer-notice-copies-v1.md)
reads the existing schema45 copy bindings and notice jobs; no new state or
schema version is introduced.

The query accepts only an authenticated PC employee in the original Branch.
Branch/move/original linkage is mandatory and copies cannot serve as roots.
ReadOnly deferred transactions freeze page membership, count and recording-order
high-water. Cursor identity includes the parent session, limit and schema cookie;
strict canonical JSON/UTF-8 and actual anchor membership reject malformed,
foreign and stale positions. Refresh includes later copies. Live job observations
are deliberately separate from frozen membership.

Each projected copy validates its immutable command/receipt/audit and frozen
source before returning minimal public status/count/time/job identity. Existing
inspection validates current attempt evidence. No read prepares payloads, claims
leases, recovers workers, schedules retries, creates copies or sends transport.
The original Unknown record and all financial/table state stay untouched. The
history page does not expose the private reason/actor or command UUID, and does
not broaden the owner-only command-recovery API.

PC original inspection gains an on-demand paged copy history. Each row opens the
existing inspection and attempt-history components for its exact copy job.
An explicit copy mode removes new-copy and recursive-history actions. Navigation
remains GET-only and abort/generation guards suppress old employee/target results.
No automatic fetch, poll, POST replay or hardware assertion is added.

Real-SQLite API tests cover dispatch then inspection, immutable source/audit
validation, empty-vs-missing behavior, Branch/role/HTTPS/parent guards, high-water
refresh and cursor scope/schema/foreign-anchor/canonical encoding. Client/UI tests
cover strict detached contracts, bounded pages, authenticated encoded cancellable
GETs, exact absence envelopes, refresh/page retry, copy-only navigation, remount
and replaced-employee isolation. Physical output and live-browser integration
remain unverified. Full local verification is required on the final clean commit;
D21.3 approval for contracts/printing/security is required before merge.
