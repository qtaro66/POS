# PC POS latest draft-price recovery

For the current read deadlines, retry behavior and expanded browser suites,
see [order entry and pricing recovery](0332-pc-pos-order-entry-read-recovery.md).

An unsent basket can retain an older immutable approval after another browser on
the same owner/device/session/draft slot replaces it. A rejected SubmitOrder keeps
that association marked invalid. The employee can now inspect the latest Branch
head, compare cached and latest prices, and explicitly adopt the existing approval.
This closes the discovery limitation in architecture0276 without granting a new
price permission or changing D01.2 business rules.

## Read-only Branch observation

GET `/api/v1/ordering/draft-price-authorizations/heads/{tableSessionId}/{draftLineId}`
requires authenticated PC POS identity and the existing HTTPS/no-store boundary.
Ownership is filtered before private evidence is parsed. Missing or foreign slots
return404; invalid arguments return400; unreadable or contradictory evidence returns503.

A read-only SQLite snapshot validates the complete immutable chain, unique root/head,
parent links, receipt hashes, actor/audit/cloud/shared-receipt correlations, original
master price, monotonic table versions and current session. Reads are bounded to
10,000 approvals per slot and fail closed beyond that technical bound. Unconsumed
heads must still match the session's frozen Catalog origin. Consumed heads prove
their order request/line, owner, session, item and captured master price against an
accepted command receipt; a later accepted-line price change does not rewrite history.
No repair, database write, approval, PIN check or permission installation occurs.

## Explicit client reconciliation

Only an invalid priced line offers inspection. The response parser binds exact
fields to owner, slot, SKU, master price and non-regressing approval version. The
comparison is ephemeral and locks basket edits/submission while open. Reload does
not persist the comparison or automatically issue a lookup. Closing it changes no
stored data. Consumed approvals display their immutable order reference and cannot
be adopted. Non-Ordering sessions remain blocked.

Confirmation performs a second GET. A changed head, consumption or session lock
requires another inspection and preserves the invalid association. An unchanged,
unconsumed Ordering head is adopted only through an IndexedDB basket revision/owner/
slot/previous-receipt compare-and-swap. Quantity, Options, fulfillment and comment
remain unchanged. Concurrent local edits or storage failures fail closed. There is
no POST, implicit resend, automatic order acceptance, Catalog fallback or chain reset.

The [later draft price recovery](0339-pc-pos-draft-price-command-recovery.md)
also checks the full original basket during local reconciliation. A same-ID head
must repeat the immutable prior receipt. A direct successor must name that
receipt and its effective price. Branch continues to validate the complete
chain for later successors.
Normal explicit SubmitOrder still validates and consumes the grant atomically.

## Validation and boundaries

Sixteen Branch API cases cover latest-chain provenance, consumed proof, corrupt
ancestors, private ownership, guards and read-only behavior. Eleven additional client
tests cover strict parsing, explicit two-read adoption, errors, consumed/locked heads,
changed observations, stale-tab CAS, late reads and the comparison UI.

The original head recovery handoff retained eleven workspace cases and added HeadRecovery,
HeadConsumed, HeadChanged, HeadRestart, HeadMalformed and HeadOwner. Those cases remain
in the current 56-case DraftPrices manifest. They prove
read-only inspection/recheck, no PIN or implicit submission, reload/restart retention,
owner isolation, malformed response retention, consumed rejection and normal explicit
submission with the reconciled price. All fixtures are synthetic and hardware free.
The current related regression suites and final clean-commit gate are described in
[draft price command recovery](0339-pc-pos-draft-price-command-recovery.md).

No schema migration, new permission, Mobile, Back Office, Stock, deployment or physical
device certification is included. D21.3 explicit user approval is required before
Antigravity merges the public contract/security/financial recovery changes.
