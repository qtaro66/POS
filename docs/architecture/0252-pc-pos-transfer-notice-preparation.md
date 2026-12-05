# Transfer-notice routing and transient payload preparation

Durable pre-send reservations and shared exclusion follow in [0253](0253-pc-pos-transfer-notice-leases.md).

Continue 0251 by joining the validated persisted source, existing branch printer
configuration and payload renderer. TransferNoticePayloadPreparation is an
explicitly invoked preparation service, with no transport, condition probe,
lease, payload persistence or job transition. It is not registered with polling
or an HTTP endpoint. Schema remains 42 and notice dispatchEnabled remains false.

Read the exact branch/job through SqliteTransferNoticeContentSource before any
configuration lookup. A missing/foreign job returns NotFound without resolving a
printer or rendering. Source corruption propagates as failure. For a valid
notice, use its captured target station; null targets use the existing Cashier
printer-routing key. Never reroute using today's menu or order-line routing.

Resolve the current active printer profile through IPrinterConfigurationProvider.
Missing/inactive profiles return Blocked/NoActivePrinter. Independently reject
a provider result for another branch or station as PrinterConfigurationMismatch
before invoking the renderer. Invalid or ambiguous configuration exceptions
propagate; do not silently pick a fallback printer.

Render using that same profile and validated source. The real ESC/POS renderer
continues to reject unsupported protocol/render/Thai-encoding profiles. Require
the returned payload's DocumentId to equal the source key. Preserve durable
printJobId separately. Prepared output contains the source hash, routing key,
profile and immutable rendered payload, all in memory. It is internal data and
must not be exposed as a public printer configuration response.

Preparation does not cache rendered bytes across calls: a changed printer width
is reflected in new bytes while the immutable source hash stays unchanged.
Neither Prepared nor a returned printer profile is authorization to send. The
profile may change later; a future worker must resolve/revalidate its active
lease and printer binding before persistence or dispatch. Do not send these
transient bytes directly from a client or use a preparation result as a retry.

All historical job states, including Unknown, may be inspected/prepared without
state changes. No first-byte attempt begins, no retry is scheduled and no
physical-output success is claimed. Exceptions and cancellation propagate
without returning a prepared document; even a renderer that ignores cancellation
cannot return success after the requested operation is cancelled.

Tests combine actual Branch capture, read-only source/profile queries and the
existing ESC/POS encoder with an in-memory deterministic rasterizer. They cover
cashier/station routing, immutable source versus current profile width, parallel
job preparation, deterministic repeated bytes, missing/inactive/mismatched
profiles, foreign/missing/corrupt jobs, renderer identity/failure, unsupported
profiles, cancellation and all six historical states. Assertions retain queued
outbox, original production job count, no attempts/spooled payloads and disabled
dispatch. Fake profiles use printer.invalid; no transport or probe is constructed.

D21.3 approval is required before merge for printing/security integration. Safe
shared printer scheduling, leases, persisted attempt/payload lifecycle and
Unknown recovery remain the next worker integration boundary. Authorized
reprint and hardware acceptance remain separate; this round changes no business
rule, schema, API, UI, dependency or runtime activation.
