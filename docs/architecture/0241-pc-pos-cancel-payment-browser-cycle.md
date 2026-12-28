# Cancel-payment browser recovery and settlement evidence

The preceding slices implemented cancellation and shared cash-ID guards. This
slice exercises the real PC POS app in Edge against the existing disposable
Branch HTTPS host, without changing production code, schemas or policy.

One six-case acceptance plan covers confirmation and return to Ordering,
committed lost response, unsent request, process restart, unavailable status and
replacement employee. Each case continues through another order, a newly frozen
payment preview and cash settlement with authoritative new total/change.

The runner observes actual wire requests and the local recovery journal. It
requires no automatic request after reload, GET-only recovery for committed
commands, explicit retry with original bytes for unsent commands, and no takeover
by another employee. Branch database queries use read-only Node SQLite handles.
They assert one cancellation, unchanged original preview, exact new financial
capture and no physical attempts/drawer events. Test host seeding and all writes
remain inside the Branch process or its authenticated HTTP APIs.

The wrapper validates a canonical nonduplicated case plan and a fresh ignored
report path before building. It fails closed on invalid runner evidence and
records final-commit provenance. Full clean repository verification is still
mandatory; browser evidence is an additional local check, not a CI prerequisite
requiring Edge everywhere. D21.3 approval is required before merge for payment,
security and printing acceptance evidence. Physical hardware remains deferred.

The [cancellation recovery matrix](0333-pc-pos-cancellation-read-recovery.md)
adds delayed lookups, screen locks and interrupted journal reads to this flow.
