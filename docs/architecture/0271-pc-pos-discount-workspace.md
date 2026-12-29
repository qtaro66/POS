# PC POS discount workspace

The live sent-orders workspace now exposes line and session bill discounts through
Branch discount commands v1. A key-marked action opens a command-local PIN form;
the clerk remains logged in. Staff select an active line or bill, fixed amount or
percentage, or removal. No reason is required. Fixed requests above the eligible
base are permitted; the confirmed receipt shows eligible base, RequestedAmount,
AppliedAmount, before/after amount due, requester and approver separately.

New mutations are disabled without an Ordering session, valid values or ready
local storage, and explain payment-state/value restrictions. The UI does not infer
ApplyDiscount from POS access or cache approval. Every POST sends a fresh PIN to
the existing Branch authorization boundary; the PIN form clears on submit/cancel,
view/session-version replacement and owner replacement. PINs are held transiently
in memory for the active request and are never written to IndexedDB/sessionStorage,
receipt state, recovery intents, URLs or errors. JavaScript strings cannot provide
a secure memory-zeroization guarantee. No request-body logging is added.

Before the first POST, IndexedDB reserves one PIN-free command per service
origin, Branch, device and employee. A second tab cannot overwrite the slot.
The form reads the committed reservation and compares the whole command
before dispatch. Cleanup compares it again inside the delete transaction.
A different command survives even if it has the same ID. A replacement client
or storage provider hides the previous result and PIN, even for the same
employee. Changing the session, version or status retires the old form.
The authenticated operator can still see the original result across table
selection changes. The receipt identifies the original session and line.

Reload and mount do not POST or automatically retry. An unresolved saved intent
blocks new discount commands. The operator explicitly reads its owner GET with no
PIN. A valid bound receipt clears only its matching record, reports success and
refreshes current Branch data. A completed/rejected view waits for a new asOf read
before enabling another edit, including when the selected table version stays the
same after resolving another table. Malformed/foreign receipts, GET503/network failures,
shared-ID conflicts and ambiguous outcomes retain the original intent.

An exact `DiscountNotFound` 404 and a matching local reread allow another
PIN prompt. On submit the form rechecks the command ID, target, expected
version and values. No replacement ID or rebase to a newer version is
created. This is original-command recovery, including when the selected table is
now different/locked: Branch either replays its original receipt or rejects the
original command under current state/version/target guards. New edits remain
disabled in locked states. A recognized authoritative business409 (session missing,
locked, stale version or unavailable line) can retire the intent because exact
accepted commands are replayed before those guards. PIN401/permission403 cannot
retire an uncertain original acceptance; another explicit owner GET is required.
Unknown409/protocol errors also retain the intent. A404 alone never deletes it.

The client validates exact envelope keys, scoped owner/request/initiator identities,
approver ID, version increment and UTC timestamp; detaches and freezes its results;
and checks discount caps, selected-level deltas and total arithmetic. Receipt policy
rounding settings are not included, so configured rate-to-requested-money comparison
allows the supported rounding modes' currency-unit tolerance. Branch snapshots and
BillCalculator remain authoritative; the browser does not recalculate VAT/service
rates or show an invented financial preview before committing. Unsafe versions and
nonfinite/out-of-range inputs fail closed before transport.

This round changes no backend contracts, business rules, schema47, dependencies,
Mobile or Back Office/Stock add-ons. It creates no printing/drawer/stock command.
Validation includes strict contracts/transport, IndexedDB concurrency and ownership,
fixed/percentage/remove workflows, requested-versus-applied display, lost-response
reload, GET-only recovery, fresh-PIN exact retry, stale/locked rejection retirement,
permission denial retention, storage failures and late owner changes, plus existing
POS regressions and the final clean-commit full verification gate. These are automated
transport/component tests, not certification of a physical terminal or real printer.
D21.3 monetary/security approval is required before Antigravity merges.

[Discount acceptance](0272-pc-pos-discount-browser-acceptance.md) covers the
Edge, Branch and SQLite checks. A rejection survives detail refresh and clears
on another explicit submission, acceptance or owner replacement.
See [adjustment command recovery](0338-pc-pos-adjustment-command-recovery.md)
for interrupted reads and local cleanup after a confirmed result.
