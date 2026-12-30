# Draft price workspace and recovery

The PC POS basket uses the existing [Branch approval contract](../api/branch-draft-price-authorizations-v1.md)
to edit an unsent line's base-item unit price with a fresh active approver PIN.
Zero and fractional unit prices are supported with an optional trimmed reason.
The confirmation identifies the item, per-unit amount and entire-quantity scope.
The basket displays the effective approved price, captured master/previous/new prices,
approver and reason; Options remain separately priced. Final totals come from Branch.

D01.2 explicitly keeps an approved price through quantity, Options, fulfillment and
comment edits. A new price requires another fresh PIN. Adding/copying another line
never copies an approval, removing an earlier row preserves the original association,
and changing the base SKU drops that association. Session lock, unavailable state,
pending order/price, invalid data or storage failure disables new approval/sending.
Finite safe-number/unit-times-quantity guards reject unsupported browser amounts;
Branch remains authoritative for current selection and exact full-bill calculation.

## Before requesting approval (D01.2, D18.3 and D18.6)

Typing a price or reason starts a proposal for one unsent line. The previous
approved price, if any, remains effective. Even a zero, an incomplete amount
or a reason by itself keeps Send, competing edits, menu additions and basket
refresh unavailable. The footer identifies the line and returns focus to its
amount or open PIN field. Enter the unit price as decimal digits with an
optional fractional part, for example `0` or `20.25`.

- Review the unit price, line and quantity before requesting a fresh PIN.
  Cancelling the PIN or pressing Escape in its form clears the credential.
  The proposal stays available for correction. It still prevents submission.
- To abandon a proposal, choose **ยกเลิกแก้ราคา**, press Escape in its
  price fields or clear both fields. No approval request is created.
  The original saved line and previous approval remain intact.
- Switching to Sent keeps the proposed amount and reason but closes any PIN
  form, including an explicit retry prompt for a previously staged command.
  The [leave warning](0180-pc-pos-ordering-workspace.md) also dismisses
  the PIN prompt, including when the cashier stays. Confirming departure or
  reloading discards unconfirmed input. A staged command still follows the
  [command recovery workflow](0339-pc-pos-draft-price-command-recovery.md).

The [basket editor](0176-pc-pos-basket-editor-controller.md) checks the
proposal again before staging. The native DraftPrices Flow covers cancelling
a proposed zero replacement, preserving an approved line and completing the
existing sale with its approved amount.

## Local records and wire boundary

Unpriced legacy baskets retain record format1. The first price command atomically
upgrades that basket to format2 in the existing IndexedDB schema2 database. Older
clients reject this record version rather than silently discarding its price data.
There is no server schema/permission change in this slice. Public receipts are
detached/frozen and checked against exact owner, command, version, timestamp and
price identity. Replacement receipts must also match the prior local master/effective
price. Unknown/private fields and malformed associations fail closed without repair.

Format2 keeps a separate per-line draft UUID/receipt association. Ordinary local
OrderLine data contains neither prices nor grant IDs. The wire builder attaches only
the validated receipt's priceAuthorizationId at SubmitOrder; it sends no price, local
draft UUID, receipt or PIN. The exact frozen body, including approval IDs, is used by
existing submission/replay/recovery. Local compare-and-swap and duplicate-reference
checks prevent tabs or row edits from overwriting another target. Format2 metadata
cannot be silently dropped by an older save path.

Before price POST, one transaction reserves the PIN-free command and stable target
inside the basket. Pending price and pending SubmitOrder cannot coexist. All basket
edits, deletion and new submission are blocked until that price is resolved. PINs
are held only in the current password form/request; submit/cancel, basket/detail
revision, owner or transport replacement clears the form. Late canceled controller
callbacks cannot apply a receipt or replace current state. Authentication credentials
remain outside both the price intent and command journal.

## Explicit recovery and rejected submission

Reload reads local state plus ordinary menu/detail only; it never posts or queries
price status automatically. The operator explicitly requests owner GET. A validated
historical receipt atomically replaces the pending intent with its line association.
Only exact DraftPriceNotFound404 enables explicit fresh-PIN retry using the same
command ID, expected version, draft/item target, previous approval, price and reason.
401/403, unknown409,503, malformed/foreign receipts and transport uncertainty preserve
the intent. Known state/version/target/head/consumed409 retires only its matching
intent and refreshes detail while retaining a visible notice. Unusable prior approvals
are marked invalid; they never silently revert to Catalog price.

SubmitOrder's exact InvalidDraftPriceAuthorization409, only for a frozen priced
submission, atomically retires the matching pending order/journal and flags approvals
for review. An unrelated/malformed/mismatched rejection cannot clear a command.
No replacement POST occurs automatically, and invalid approvals disable submission.
Unknown/lost SubmitOrder responses retain the original frozen body and resolve through
the existing command GET, including after a Branch restart. Successful acceptance
clears both basket and journal; Catalog rejection retains approved associations for
permitted edits and a later explicit submission.

Architecture0277 adds explicit latest-head inspection and local reconciliation for
an externally changed/consumed server head. Historical GET remains immutable and
does not discover or invent a newer head. The recovery UI
does not repair corruption, reset authorization chains or reuse a consumed approval.
Deleting/replacing a line is an explicit basket operation; it never copies its grant.

The subsequent [command recovery work](0339-pc-pos-draft-price-command-recovery.md)
checks the entire saved basket again before each price POST and inside each local
price write. It retains a confirmed Branch result in the current editor if the
local write fails, so the employee can deliberately finish that same result
without another Branch request.

## Real Edge acceptance

The opt-in POS_BROWSER_DRAFT_PRICE_FIXTURE=1 requires isolated price-override mode
and adds only a synthetic optional Topping10 to the host's Catalog. Existing default
and price/discount/transfer fixtures remain unchanged. The requester lacks price
permission; only the existing synthetic second employee has the needed capability.
Branch alone writes business state; Node connections are read-only with a bounded
SQLite lock wait. External origins, hardware workers and physical dispatch are excluded.

| Case | Evidence |
| --- | --- |
| Flow | Prices150.125,0,20; four mutable fields retain one stable draft reference/latest approval; reload, SubmitOrder, base20 plus two Options10 across quantity3 gives cash120/change25; frozen payment and read-only price history. |
| LostResponse | Approved price response is lost; PIN-free basket lock survives reload and explicit GET resolves with no repeated POST. |
| UnsentReplay | POST does not reach Branch; explicit404 retains intent and fresh PIN retries the identical command. |
| BranchRestart | Actual Branch stop/start preserves an accepted uncertain approval and owner GET recovery. |
| DeniedPin | Invalid401 and general-POS-only403 create no approval; fresh authorized PIN approves the same ID after explicit404 checks. |
| StaleVersion | A separate real approval advances the session; original409 is atomic, its notice survives refresh, a new explicit approval uses fresh version. |
| OwnerIsolation | Another employee sees no pending price/basket and receives404 for its receipt; original owner returns and GET resolves. |
| MalformedRecovery | Altered receipt price is rejected without repair, new IDs or another POST; valid GET subsequently resolves. |
| LineIsolation | Removing a preceding row preserves a priced line's UUID; a new identical line stays Catalog-priced and receives no copied grant. |
| SubmitLostResponse | Branch accepts the priced order before response loss; reload never reposts; command GET atomically clears the original priced basket/journal. |
| RejectedSubmission | A newer server head invalidates the client's grant; exact409 retires only the rejected order, flags the price and disables sending with no Catalog fallback. |

All cases check intent before transport, private-field absence, separate requester/
approver, immutable receipt hash/master/version, correlated audit/cloud/shared receipt,
historical read-only GET and one consumption per submitted priced line. Catalog/Option
prices remain intact, with no accepted-price override, transfer or physical attempts.
Reports contain sanitized phases, counts and browser version; credentials stay in memory.
Runner waits/watchdog and safe temporary cleanup are bounded. Cases are unique canonical
names; wrapper validation and atomic ignored reports follow the established protocol.

An existing discount regression intermittently stopped during its baseline database
read after order acceptance. Independent diagnostic fixtures did not reproduce it.
Existing price/discount/transfer readers now use the same bounded five-second SQLite
lock wait as the new reader; discount failures also classify numeric SQLite errors
without printing private exception details. This does not retry mutations or suppress
failed assertions. The original failure and diagnostic evidence remain in the handoff;
the exact initial cause is not claimed as established.

Set `$dir` to the ignored handoff directory for the active branch.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDraftPrices.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDraftPrices.ps1 -ReportPath "$dir/edge-draft-prices.json"
```

The original workspace handoff required its 11 cases plus accepted-price,
discount and transfer regressions. The current DraftPrices manifest has 56 cases,
including the [16 command recovery cases](0339-pc-pos-draft-price-command-recovery.md).
Its related suites and clean-commit verification gate are listed there.
Unit/component/IndexedDB tests separately cover strict binding, chain
contradiction, format upgrade, races, storage faults/corruption, owner
isolation, PIN lifecycle and terminal versus uncertain outcomes. These are automated
browser/Branch/cash simulations, not physical terminal/printer/drawer certification.
D21.3 explicit approval is required before merge for client contracts, financial
workflow and PIN/security boundaries. No Back Office/Stock add-on scope changes.
