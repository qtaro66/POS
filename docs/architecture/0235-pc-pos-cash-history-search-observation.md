# Cash history search observation and applied criteria

After0234, return to the D18.8 cash transaction workspace. Its controls are an
editable search draft, while the list and detail belong to the last submitted
query. Previously that distinction was implicit, and the API client validated a
late response using the caller's mutable query object rather than the criteria
actually sent.

## Consistent request and result

The cash-history client captures all nine supported primitive query fields before
awaiting transport. It validates the captured observation and uses the same values
for URL construction and response parsing. Mutating or weakening the caller's
object cannot relabel a response or relax the original date/receipt/table/order/
page-size checks. Query validation rejects null, arrays, nonobjects and unknown
query names before transport, matching the existing server query allowlist.

There is no server query/response/schema or cursor change. Selected rows still
require the existing identity, monetary and filter consistency. This does not add
a new server echo for empty search results. Branch authentication and the existing
owner/scoping rules are unchanged.

## Visible applied search

A successful list, including an empty one, displays the effective Business Date
returned by Branch, explicit versus Branch-default date mode, first observation
time and the six other user-facing search criteria. The view explains that later
pages retain the day/criteria but can be read at different times. The initial
observation timestamp remains the first page's timestamp, as before.

Editing controls does not issue a read or relabel the current list/detail. A
message identifies edited, unapplied criteria and explains that Refresh still
uses the submitted query. Comparison uses trimmed canonical identifiers and
normalizes default All values, so harmless whitespace is not a different search.
Search submits the draft, clears prior list/detail via the existing keyed result
view and starts a new observation. Clear resets draft and applied query to the
Branch-default day. Failed/loading searches expose no old applied-result section.
Owner replacement resets both drafts and applied observations; late retired
responses cannot restore them.

Business Date remains the Branch Bangkok local calendar date under D12.9; it is
not computed from the browser clock and no overnight-store policy is introduced.
Default-date continuation and insertion boundaries remain the existing server
cursor behavior. Historical cash, receipt, billing, print and shift snapshots are
not recalculated or changed.

## Verification and boundaries

Contract/client coverage mutates all query fields during a held read, weakens
each evidence-bearing filter/page size, and rejects malformed/unknown inputs
without network calls. UI coverage checks applied versus draft criteria, all
labels, canonical whitespace, Branch date, refresh, pagination with edited
controls, failed read recovery, late searches and owner replacement.

The existing seven real Edge history cases remain the acceptance plan. Filters
now checks draft/applied separation, submitted values, refresh with an unsent
receipt edit, empty results and explicit Clear. StaleRead adds a delayed old
search before the existing selection/lock races. Every case checks initial
applied date and retains business-fingerprint/no-ordering-write evidence. Cash
transaction pagination is covered at the UI layer; the existing PrintPaging
browser case exercises print-attempt pagination, not a larger cash-sale fixture.

Only frontend behavior, tests and documentation change. No payment/printing
command, PIN requirement, database migration, physical transport, Back Office or
Stock function is added. D21.3 approval is required before merge for financial
history/contract validation and verification work.
