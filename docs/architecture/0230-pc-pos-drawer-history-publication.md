# Inspect publication from the drawer history list

Continues 0229. The Branch-wide Data Sent channel now includes drawer audit
publications, but the owned history list previously showed only physical command
status until a row was expanded. Add per-row publication summaries and a scoped
navigation action so staff can distinguish those two outcomes without issuing a
detail request for every visible row.

## Owned evidence and compatibility

The existing history route, schemaVersion1 and opaque pagination contract remain.
Each new response item adds auditDelivery with total/pending/delivered/leased
counts and latest acknowledged time. The Branch service uses its existing owned
request delivery inspection to validate hashes, receipts and publication metadata
inside the same history transaction. It does not make additional HTTP requests,
repair evidence, claim expired leases, acknowledge or retry delivery.

The summary counts immutable audit transitions rather than mechanical openings.
Physical Pending/Failed/Unknown and publication Pending/Delivered remain separate.
Invalid selected metadata makes the page unavailable; foreign employee/device/
Branch damage cannot become a reason to expose or inspect their request evidence.

The browser accepts omitted summaries from older services as explicit unknown
coverage. Present malformed counts/times are rejected, not converted to zero.
The additive field preserves the older client projection and does not change the
history version, route, query, request high-water cursor or command permissions.
Publication evidence can change between page reads; refreshing remains necessary
for a fresh view of previously loaded rows.

## User flow

Each owned history row shows publication pending/delivered/leased counts and the
last recorded acknowledgement separately from the existing physical timeline.
The detailed per-request inspector is still fetched only when explicitly opened.
No retry, send, PIN input or physical action is added to the history list.

The Branch-wide overview links to 'my history on this terminal' by scrolling and
moving keyboard focus to its existing owned panel. The wording explains that the
Branch aggregate can exceed the current employee/device history. The navigation
cannot select another employee or terminal and does not create a command or
silently apply a filter. Unsupported/legacy overview coverage does not fabricate
a link backed by missing history support.

## Verification and limits

Persistence/API tests cover mixed delivery, physical Unknown with all audit
transitions delivered, live/expired leases, timestamps, corruption, cursor
boundaries, owner isolation and unchanged business state. Browser contract/UI
tests cover legacy absence, inconsistent summaries, row display, refresh and
owner replacement, navigation focus and no command writes. The real Edge suite
checks the new owned summaries and navigation in its existing five scenarios.

Branch schema38, Central migration4, sender defaults and operational manual-open
restrictions remain unchanged. This is read-only evidence, not proof a drawer
opened or permission to retry physical Unknown. No device transport is invoked.
D21.3 explicit approval is required before merge for the additive public contract
and security/verification work.
