# PC POS persisted draft customization

## Scope

After verified MERGED PR #287, finish the existing draft edit workflow required
by D18.6 and D08.4. Integrated basket rows can reopen SubItem/Topping selection
with committed options prefilled. SubItems remain in their own column and the
following popover contains Topping only. Explicit confirmation replaces that
same row rather than appending another. The root item, quantity, comment and
DineIn/Takeaway value are retained. Choosing a different root requires cancelling
the edit and adding a new row through the existing flow.

Standalone BasketPanel keeps its prior behavior unless an edit callback is
supplied. The integrated workspace owns the edit request, keyed by editor identity
and a unique request sequence, so cancellation/reopening cannot resurrect prior
speculative choices. Cancelling the picker discards only unconfirmed options.
Back and main navigation first show the
[leave warning](0180-pc-pos-ordering-workspace.md). Escape in that warning
keeps the edit open. Confirming departure preserves committed basket edits.

## One option edit at a time

While a saved line is being edited, all **แก้ตัวเลือก** buttons are disabled,
including the originating button. This prevents a repeated tap or a click on
another row from replacing the in-memory choices. The picker identifies the
original line number. Switching between Basket and Sent keeps the edit open.

Use **กลับไปแก้ตัวเลือก** in the Basket footer to focus the current conflict
review, SubItem column or Topping dialog. This does not reload the saved
options, write to the basket, request a price approval or send an order.
If a basket change or refresh invalidates the original selection, the same
button focuses **ยกเลิกแก้ตัวเลือก**. Cancel the stale edit and start again.

After explicit cancellation or a successful save, restore focus to the
originating button once it is enabled. For a stale cancellation, focus the
basket region because a different row can reuse the same button. When Sent
is active, keep that tab selected and restore focus there. A replaced editor
cannot take focus from the new one.

The ordering UI tests cover repeated taps, duplicate lines, keyboard navigation,
option repair, stale data and row removal. The Edge DraftPrices Flow also checks
that returning to an option edit retains a changed Topping on a price-approved
line, leaves the order unsent and restores focus after confirmation.

## Incomplete quantities during repair

The [option picker](0180-pc-pos-ordering-workspace.md) tracks incomplete input
by group and option within the open selection. While a field is incomplete,
its previous quantity is excluded from validation totals but retained for
the removal limit on an unavailable option. Fixing a sibling in a multiple-choice
group cannot clear the error. Resetting the group or choosing a replacement in a
single-choice group discards the superseded input. Cancelling restores the saved
line the next time it is opened. No intermediate text or error is persisted.

The Edge DraftPrices Flow types an unfinished exponent on an approved line,
checks that confirmation is blocked and repairs it with Backspace. It also
checks an unfinished minus sign and an intentional clear on a new selection.
Both paths check the saved revision and order and price request counts.

## Revision and lifecycle boundaries

An edit captures the displayed basket and the row index. Read the original
line from that snapshot. A changed basket or refreshed menu invalidates the
selection, including when the ID and revision still match. The controller
checks the original target again at confirmation. The
[storage transaction](0174-pc-pos-transactional-basket-store.md) compares
the saved row before writing so a concurrent change survives.

If saving fails, refresh the basket, cancel the stale selection and open the
intended row again. Review the current quantity, fulfillment, notes, options
and approved price before confirming. Only the choices made in the reopened
editor are applied. The conflict itself sends no order or approval request.
The option editing component test covers this recovery using an isolated
IndexedDB fixture. Store tests also move an approval between identical rows
and reuse revisions across employees and sessions. No business event, schema or database
migration is added.

While customization is open, new SubmitOrder is disabled to avoid sending the
old options accidentally. Other draft edits may commit, but invalidate the open
option snapshot. Pending commands remain frozen; accepted rows stay read-only.
Changing clients cannot inherit the old edit request; screen lock and navigation
retain existing persistence and recovery rules.
Late save completion from a replaced view/storage adapter is ignored by the
current edit owner, so it cannot close or refocus a newer customization request.

## Availability and validation

All existing group minimum/maximum, repeated-count, per-option and advisory
availability checks apply. A currently unavailable selected option may be
explicitly deselected/reduced, never increased or newly selected. Required groups
must still have an available replacement before confirmation. No option is
silently dropped. Branch preflight remains authoritative.

## Repairing a saved selection

After a [basket warning](0341-pc-pos-basket-selection-feedback.md), refresh
and open **แก้ตัวเลือก** on the affected row. The review uses the same frozen
menu version and the original basket snapshot.

| What the cashier sees | How to proceed |
| --- | --- |
| Missing group or option | **ตรวจตัวเลือกเดิม** shows the stored ID when the current menu has no name. Choose **นำออก** beside the obsolete entry. |
| Duplicate group and item pair | Compare each occurrence and its quantity. Remove one occurrence at a time. The remaining quantity is preserved. |
| Required SubItem unavailable or invalid | Select an available replacement. Clear a malformed single-choice quantity and select again. The group must satisfy its minimum before proceeding. |
| Group or individual quantity outside the allowed range | Review the count and the message beside the group. Correct the value before advancing or saving. |
| Wrong SubItem after choosing Toppings | **กลับไปเลือกรายการย่อย** returns focus to the separate SubItem column. The Toppings stay in the editor. |

Removing a choice changes only the open editor. Escape or cancellation discards
the entire proposed edit. **ยืนยันแก้ตัวเลือก** commits the corrected options
once through the [existing basket checks](0174-pc-pos-transactional-basket-store.md).
Other rows, the item quantity, fulfillment, comment and any price association
on the unchanged root item are retained. No repair submits an order or obtains
a replacement approval. If the root item itself is missing, remove or re-enter
the row using the existing basket actions.

## Verification and limits

Controller tests cover stale and different basket tokens. Integrated UI tests
cover prefill, in-place replacement and submitted bytes, field preservation,
cancel/focus, remount persistence, in-memory revision changes, row-index shifts,
external-tab CAS failure, menu refresh, unavailable required replacement,
pending freeze and employee isolation. Additional cases cover missing group
and member IDs, both duplicate removal choices, required radio reset, focus
and navigation, invalid quantities and conflicts during repair. Synthetic
desktop checks exercise the
whole edit/confirm/cancel/submit path at 1280x720 and 1920x1080 without hardware.

This is the same explicit authenticated-host opt-in as note 0180. Production
authentication/session bootstrap, category/display-code metadata, unsent-basket
quotes, complete floor plan, payment/printing commands, physical devices and
real deployment remain outside scope. No financial rules, Branch API contracts,
dependencies, CI or production data are changed. Because it adds authenticated
order-editing behavior, explicit D21.3 approval is required before merge.
