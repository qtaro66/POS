# Kitchen copy history and sending evidence

Continues the queue and confirmation workflow in 0215-0217. D01.4, D01.4.1
and D18.8 require Branch-local PC POS history and an auditable copy trail.
This slice exposes saved copy commands and their sending attempts without
creating another copy, asking for a PIN, or writing a viewing audit.

## Separate history from command recovery

The command recovery GET remains restricted to the original requester/device.
The new history routes require complete authenticated provisioned PcPos identity
and the selected cash capture/original production snapshot in that Branch.
History may include another employee's saved copy commands under that parent;
it does not grant permission to execute a new copy. Mobile and cross-Branch
queries cannot use these routes to read closed transaction history.

Each saved entry identifies the requester, command approver, terminal, reason,
queue time, original line/station and original/new job references. It includes
the current recorded status and attempt count. Values are saved evidence, not
current employee/menu descriptions. Command, receipt, immutable copy metadata,
audit and job identities must agree before evidence can be returned.

The selected copy's attempt page reports the existing bounded attempt evidence:
attempt identity/number, status, retry observation and start/first-byte/finish
times. It never exposes printer endpoints, leases, workers, raw exceptions,
rendered bytes, credential material or a reusable authorization grant.

The [command recovery panel](0335-pc-pos-kitchen-reprint-recovery.md) can
reread a local entry while this independent history stays open. A row in
the copy list cannot settle or authorize a pending command.

## Bounded and consistent traversal

Both lists use newest recorded row position first, bounded limits and scoped
opaque cursors. Scope includes authenticated Branch, capture, session, original
snapshot, source/copy identity, limit and schema cookie. A fixed high-water
position excludes later appends from a continuation; refresh starts a new
traversal. Queue timestamps do not substitute for recording order.

Job and active-attempt observations can change while a page is open. Immutable
entry identity must still agree when opening attempts, but a newer status or
count is not itself corruption. Invalid selected evidence fails closed rather
than becoming an empty page or being repaired during a read.

## PC POS presentation and validation

The original production detail shows a separate copy-history section with
refresh, bounded continuation and per-copy sending evidence. Reason and saved
identifiers render as plain text. Changing parent, port or authenticated owner
invalidates stale reads and hides old evidence while replacements load.
Legacy clients lacking the capability get an explicit unavailable explanation.

Empty history or an empty attempt page proves only that no matching rows were
returned. PrintDispatched records sending, Completed is a stored observation,
and Unknown remains uncertain. Reading any of them never queues or retries a
job. Creating another copy still uses the separate explicit PIN workflow.

Automated validation separates persistence/API invariants, frontend response
validation and real Edge interaction against an isolated local Branch fixture.
Reads preserve original business data and copy/audit rows. No physical printer
or drawer is exercised. D21.3 explicit approval is required before merge for
the contracts and printing/security evidence workflow. Schema remains 36.
