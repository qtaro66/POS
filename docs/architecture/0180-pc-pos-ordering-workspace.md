# PC POS integrated ordering workflow

## Scope and prerequisites

After verified MERGED PR #286, implement a larger coherent workflow covering
selection, persistent edits, Basket/Sent tabs, submission, authoritative accepted
reads and explicit recovery. Follow D18.6, D08.4, D09, D12 and D20 without changing
the existing Branch API, financial rules, schemas or database migrations.

App remains read-only by default. The host must opt in with a full authenticated
ordering client and an explicit IndexedDB factory. This uses the existing client
identity snapshot, owner-partitioned basket/journal, compare-and-swap writes and
immutable command snapshots. Client replacement must follow actual authenticated
identity changes; no credential provider or local authorization bypass is added.

## Selection and presentation

Basket/Sent use accessible tabs on the left; both panes remain mounted while
switching tabs. Accepted rows stay read-only. The right-hand selector uses the
session-frozen menu and the existing advisory availability predicate. SubItems
are a separate column, followed by a Topping-only non-modal dialog. Menus without
SubItems open Topping selection directly. Optional/multiple SubItem groups can
advance explicitly. A single-choice group advances after a valid selection.
The picker checks availability, per-option limits and total quantities before
opening Topping. A saved unavailable SubItem cannot satisfy this step.
Use **กลับไปเลือกรายการย่อย** to change the SubItem while retaining unconfirmed
Toppings. See [repairing saved options](0181-pc-pos-draft-option-editing.md).

Selections preserve root item and option-group/item IDs, enforce min/max counts
including repeated quantities, and persist through createBasketEditor.addLine.
For repeated options, an unfinished number such as `1e` or `-` can have the
same empty browser value as a cleared field. The picker checks the native
`badInput` flag on input, including transitions that produce no value change.
An incomplete SubItem blocks advancement. An incomplete Topping blocks adding
or confirming the line, even for an optional group. The field is marked invalid,
the group count shows a dash and the item name identifies what to fix. Returning
from SubItems keeps outstanding Topping errors. Enter a valid quantity or clear
the choice explicitly. Clearing means zero and all group minimums still apply.

No option is inferred/default-selected. No item photos, search, fake categories
or derived menu codes are introduced. Current v1 contracts lack category and
display-code metadata, so only All and opaque item IDs are available. Root and
option prices are shown separately; no final quote or price override is computed.
The shared DineIn/Takeaway selection controls future additions; existing lines
retain independent fulfillment and editable quantity/comment/fulfillment controls.
Beginning menu selection from Sent reveals Basket before confirmation, so the
active next-line fulfillment choice is visible rather than hidden in another tab.

## Leaving an unfinished order edit (D18.1, D18.4 and D18.6)

Back to the floor plan and main navigation away from Tables ask for a
decision while selecting a new item, editing an existing row's options,
typing a comment or proposing a price. The warning names the destination
and kind of change without repeating the entered text, price or PIN.

- **อยู่หน้าเดิม** is focused first. Choosing it or pressing Escape in the
  warning returns focus to the active Basket or Sent tab. The unconfirmed
  choices remain. Opening the warning clears the price approval PIN, so the
  approver must enter it again even after choosing to stay.
- **ทิ้งการแก้ไขและออก** continues to the named destination and drops only
  the unconfirmed edit. Choosing a different sidebar destination first
  replaces the previous destination. No order, price request or save is
  triggered by either choice.
- Switching Basket/Sent tabs, returning to an already active Tables page
  and navigating with only saved lines do not ask for confirmation.
  Lock always takes effect immediately, including during the warning.
  An editor replacement cannot inherit another operator's decision.

The active editor owns the pending navigation and binds it to the current
edit. The shell and floor-plan button consult it only for voluntary exits.
No confirmation stands in the way of a session ending, operator replacement,
or a command already in progress. Persisted requests still use their normal
recovery procedures.

The editor also asks the browser for a standard reload or close warning
while input is unconfirmed. Browsers can suppress that warning. A reload
that proceeds, a crash or a lock can still lose unconfirmed choices.
Only committed lines can be recovered from the basket store.

## Outcomes, navigation and recovery

BasketPanel retains ownership of editor refresh/cancel. Tab changes never remount
it. Leaving the workspace cancels presentation, not persisted data; re-entry or
reload uses the same scoped IndexedDB records. A pending basket remains frozen.
Only explicit GET recovery or same-ID retry can resolve/resend it.
While pending, the footer shows those two recovery controls instead of the
disabled new-submit button and unrelated amount hint. The generic refresh-to-edit
hint is withheld because it is misleading for a frozen pending request. Other
issues and durable local-write warnings remain visible. Bounded pane scrolling
keeps recovery controls reachable on the 720-pixel desktop viewport.

On correlated durable BranchAccepted, the workspace first captures the receipt
in an owner-scoped host message, preserving localApplied warnings. It then
refreshes the independent read controller. It does not refresh the basket editor
automatically, invent accepted batches, or replace uncertain commands. Sent reads
hide previous amounts while refreshing. Rejection and uncertainty do not trigger
an acceptance refresh. Existing refreshRequired rules require the operator to
read current data before another edit. Screen lock unmounts all private views;
replacement clients cannot inherit selection, draft scope or receipt messages.

### Payment requested while order entry is open

When **รีเฟรชข้อมูล** or a payment action reveals a lock on the selected
session, the open basket blocks new commands even when only the table list
succeeds. See [basket lock handling](0176-pc-pos-basket-editor-controller.md).
A new price approval prompt closes and its PIN is discarded. An open note
can still be copied. Cancel unfinished changes before refreshing the basket.
Saved lines remain available for review and a pending order can still be
checked using its original request ID.

After cancelling payment, use **อ่านข้อมูลล่าสุด** in Basket to resume.
The Edge DraftPrices Flow requests payment from Sent, checks the open
basket lock, then returns to Sent for cash settlement. A separate simulated
lock during PIN entry verifies that no new request is sent.

### Review after a table move

If the active session moves while the editor is open, Basket labels the
previous table **โต๊ะเดิม** and asks the cashier to review the destination.
Finish cancelling any unfinished input, select **อ่านข้อมูลล่าสุด** and
check the table number before sending. The cashier must still explicitly
send the order. Saved quantities, options, notes and fulfillment stay with
the session. Checking an existing request remains available during review.

The Edge MoveDraft scenario keeps the basket open while moving A01 to A02.
It verifies the old table label, disabled ordering controls and unchanged
draft before and after refresh. It then reopens the destination, submits
once and completes cash settlement.

### Acceptance notice lifetime

The host shows one order acceptance notice for the selected table session.
It matches the session ID in the durable result, the current read controller
and the IndexedDB factory. Returning to the floor with the same selection
keeps the request ID and any local-write warning. During an unsuccessful
refresh the selected session can remain known even though its totals are
unavailable. A filter that hides the selection also hides the notice.

Selecting another session retires the notice immediately, even before its
detail loads. A successful active-table read that drops the session also
retires it. Reusing the table name, switching back to an old store or
reselecting a previous session cannot restore the retired message.

Starting a new submit clears the previous success before preflight. A rejection
or uncertain result must never appear alongside the earlier success. Explicit
recovery can display a new notice for its own accepted request. Dismissing or
retiring the host notice changes no basket, command journal entry or Sent data.

## Evidence and remaining work

Synthetic integration tests cover both option paths, cardinality, Escape/focus,
mixed fulfillment, durable navigation/reload, accepted/rejected/uncertain results,
same-body retry, frozen-menu mismatch, locked preflight, employee isolation and
acceptance with local-write failure. Notice tests cover table reselection,
same-name reuse, store replacement, failed reads, dismissal and a second order
that is rejected or needs recovery. The native DraftPrices Flow checks the
request ID through payment and confirms retirement after a post-sale refresh.
Existing store/editor/recovery tests remain
the integrity foundation. DEV-only orderingPreview emulates a Branch using fake
IndexedDB and injected transport; its simplified monetary response values are
fixtures, not production pricing logic. No hardware tests are performed.

Real authentication/session bootstrap, Branch end-to-end deployment, complete
floor plan, categories/display codes, an authoritative unsent basket quote,
operational status host data, and production
device trials remain outside this slice. Missing metadata must be added through
explicit contracts rather than guessed from names or IDs. Pending requests must
not expire as drafts or acquire replacement IDs.
Draft option editing is addressed by architecture note 0181; it does not alter
the accepted-order, financial, metadata or deployment limits above.

## Merge gate

This slice exposes authenticated order mutations through an explicit host opt-in.
Obtain explicit D21.3 user approval before Antigravity merges it, even if checks
pass. No physical printer/drawer action is authorized by this implementation.

## Pending menu selection before submission (D18.6 and D08.4)

When a cashier opens a new item, the basket names the item still being
configured. The count stays at the number of saved lines. Complete the
selection with **ลงตะกร้า**, or cancel before sending the order. This
prevents a partial round from reaching the kitchen while the last item
is still in the SubItem column or Topping popover.

- In the SubItem column, use **ยกเลิกเลือกเมนู**. In Topping, use the close
  button. Escape works in either step. Cancellation returns focus to the
  originating menu row when available and does not save or send anything.
- Tapping the same menu row again or pressing Enter on it returns to
  Basket and focuses the current SubItem column or Topping dialog. The
  current choices and quantity errors stay visible. The basket button
  **กลับไปเลือกเมนูที่ค้างอยู่** also returns focus to that step.
- The UI compares the active proposal with the exact item in the current
  menu. Two rows with identical names remain distinct. Choosing a different
  item replaces the proposed choices. Going back to SubItem within the same
  selection retains the proposed Toppings. After cancellation or a saved
  addition, selecting the same item starts a fresh proposal.
- The new-line fulfillment control stays available, and the popover shows
  the current choice, including when viewing Sent. Existing lines keep
  their fulfillment. Switching tabs preserves the selection. Leaving the
  workspace or reloading discards unconfirmed choices.
- Basket edits, price requests, refresh and submission wait for the
  selection to finish. If a competing write prevents the addition, the
  basket return button focuses the Topping close button. Close the selection
  and refresh. Review the updated basket before trying again. Returning to
  the picker never retries the write or sends an order.

The [basket controller](0176-pc-pos-basket-editor-controller.md) protects
submission even if invoked outside the panel. Edge DraftPrices Flow checks
that both keyboard reactivation and the basket return button preserve the
proposed quantity without changing the saved revision. Cancelling the new
item preserves the approved line for submission and cash settlement.
