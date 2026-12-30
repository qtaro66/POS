# PC POS persistent basket editor controller

For the current read deadlines, retry behavior and expanded browser suites,
see [order entry and pricing recovery](0332-pc-pos-order-entry-read-recovery.md).

Connect basket persistence and PR #281's submission coordinator through a
subscribable controller for the upcoming table editor. Bind each instance to one
authenticated client and table session; derive captured owner scope internally.
No I/O occurs on construction. Explicit refresh restores local data and reads
Branch detail/menu; ignore stale responses using epochs and abort signals.

Persist edits before publishing a changed basket. Do not optimistically show
unsaved lines. Serialize actions within the controller, then rely on the
[store's full basket comparison](0174-pc-pos-transactional-basket-store.md)
for other tabs. Row edits, removal, price approval and price lookup first check
that the displayed basket still matches the controller. A local write conflict
keeps the last committed view and blocks further edits until refresh.
Basic line normalization and the existing advisory selection checks protect
new/replaced lines, without inventing a pricing or stock calculation.

Start new-line fulfillment at DineIn; changing it to Takeaway affects subsequent
additions only. Explicit line replacement may change one unsubmitted line's
fulfillment, quantity, options or comment. Removal does not require other old
selections to remain sellable, so several unavailable old lines can be removed
one by one. Opening an empty editor does not persist an empty draft automatically.

Session locks, unavailable Branch reads, frozen catalog-version mismatches and
pending request bindings disable edits. Keep existing local lines for review;
do not silently reprice, drop, reassign or copy them to a new session. This
controller does not implement offline menu editing or employee takeover.

### Payment locks observed outside the basket (D03, D18.6)

While order entry stays mounted, the active table list and Sent detail can
observe a payment lock before the basket is refreshed. Either read can
supply the lock independently. A failed detail read cannot cancel a lock
from the list. Only the bound session ID is relevant, even if two sessions
use the same table name.

The editor remembers the highest non-Ordering version observed by those
two views. It blocks new edits and submission for basket reads at or below
that version, including reads already in flight. A strictly older lock does
not freeze a newer Ordering basket. An Ordering observation alone never
unlocks the basket. After cancellation, refresh the basket to read a newer
Ordering version and its menu. Ordinary concurrent Ordering updates still
allow appending items.

The observation does not initiate I/O or replace existing errors, committed
lines, an in-flight command or its recovery evidence. The Branch remains
authoritative for commands already underway. The lock is local to the open
editor, with no polling or push subscription.

### Table changes in an open basket (D03)

A [table move](0246-pc-pos-change-table.md) keeps the original session.
The editor tracks the most recent table ID and version it has read for that
session. A newer table list or Sent detail that disagrees with the displayed
table blocks editing and sending until a fresh basket read confirms the
destination. Two conflicting locations for one version require a newer
version. A payment lock takes priority. Older observations, other sessions
and concurrent appends at the same table do not invalidate a current basket.

Submission and explicit retry check the displayed location against Branch
detail before reading the menu and recheck the observation after that read.
A mismatch during these checks leaves a new order unstaged. An existing
request keeps its ID and bytes. The employee can still check its result
without resending. After reviewing the destination, an explicit retry uses
the original command.

These checks use existing reads and are local to the editor. They do not
reserve a table. A move after preflight remains subject to Branch processing
on the original session. No destination or version is added to the order
payload, and no local line is copied to a different session.

### Command recovery

Submission/recovery/retry delegate to the established coordinator. Keep real
durable outcomes separate from transport uncertainty and local failures. After
processing a command, require fresh Branch reads before more edits. A restored
pending request remains frozen; GET recovery remains usable even when current
session/menu checks would prevent new submissions. The future UI must present
the outcome and refresh authoritative sent-order views after acceptance.

Cancellation invalidates obsolete UI updates and aborts network reads, without
deleting local drafts or staged commands. Refresh can safely restart, including
StrictMode effect remounts. Replacing client/session requires a fresh controller
so previous identity data cannot flash in a new workspace.

Tests use isolated IndexedDB and injected HTTP. Cover committed editing, reload,
mixed fulfillment, unavailable selections, locks/version checks, stale-tab
conflicts, superseded replies, identity replacement, submission, same-ID retry
and cancellation during an uncertain send. No hardware or real Branch access.
No editor component, production session provisioning or runtime activation is
added; backend contracts, schemas, pricing, stock and permission rules remain
unchanged. D21.3 explicit approval is required before merge for identity-scoped
persistent editor and command lifecycle integration.

## Comment ownership and competing writes

The [basket panel](0177-pc-pos-persistent-basket-panel.md) keeps a changed
comment in its controller's volatile state. The edit identifies the exact
displayed basket object and row index. Each text change replaces the edit
token. A delayed apply or discard must still own that token. Refresh starts
with a new snapshot and no comment edit, even at the same stored revision.

Ordinary writes, price requests and new submissions require an editable
basket with no pending comment. Explicit comment application still checks
session, menu, activity, pending commands and the selected line. It uses the
[transactional basket store](0174-pc-pos-transactional-basket-store.md)
with the original full snapshot and preserves price associations. A competing
write leaves the newer basket intact and requires a fresh read. The comment
editor never writes a separate record or changes the order wire format.

## Adding an item from the menu

The [ordering workspace](0180-pc-pos-ordering-workspace.md) begins an
addition only for an available root in the current menu. The editor keeps
an in-memory reference to that selection. Each new selection gets its own
reference, including a second click on the same item. Explicit confirmation
must match both the selection and the root. Only the matching cancellation
or a successful write releases the guard in that view. A controller refresh
invalidates the selection. No additional record is stored.

While selecting, the editor still allows changing the proposed menu item
and next-line fulfillment. It blocks new order submissions and competing
writes. The comment and addition editors cannot own the same basket at the
same time. A save validates the complete line, appends a single row with
the current fulfillment and preserves prior price associations. The
[transactional store](0174-pc-pos-transactional-basket-store.md) checks the
original snapshot. Validation failures retain the proposed selection for
correction, while storage conflicts require a fresh read.

## Unconfirmed base prices

The [draft price form](0276-pc-pos-draft-price-workspace.md) keeps one
in-memory edit tied to the displayed basket, row index, raw price text and
reason. Each change replaces the edit reference. Old confirmation and
discard events cannot act on a newer edit, even on the same row. Only one
comment, menu addition or price proposal can be active. A proposal does not
modify the saved line or create an authorization ID.

The PIN belongs only to the current prompt and the existing one-shot approval
call. It is absent from the edit and stored basket. The controller derives the
amount and trimmed reason from the current edit before entering the existing
approval path. That path checks the complete expected basket in the storage
transaction before a POST. On a conflict, refresh and inspect the current line
before starting a new proposal. The Branch contract and approval rules are
unchanged.
