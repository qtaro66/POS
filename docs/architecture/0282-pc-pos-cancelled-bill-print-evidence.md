# PC POS cancelled-bill original print evidence

D01.4/D18.8 history includes related recorded documents. Architecture0281 shows
validated original production snapshots for unpaid cancelled bills. This slice adds
their original KitchenOrder job and bounded recorded attempts as read-only evidence.
It adds no print, reprint, retry, drawer or payment command.

Architecture0283 adds separately validated incoming/outgoing transfer facts to the same history.

## Subject, original job and attempts

The PC-only endpoints derive Branch from authentication. Same-Branch staff need no
extra PIN/CancelBill permission; Mobile is denied and original-owner command recovery
remains private. One read-only deferred SQLite transaction covers immutable finalization
proof, captured line/quantity anchors, hash-validated production snapshot and original
job/attempt reads. A private read callback extends the existing snapshot query within
that transaction; there is no second independent snapshot or write-capable connection.

Only the exact Branch/session/snapshot KitchenOrder original is eligible. The reused
job validator verifies request/station/snapshot linkage, original-job flags, status,
count and timestamp. Multiple originals are unavailable. A valid snapshot with no
recorded original job returns job:null; this is not proof of no order, no print or success.
Attempt lookup additionally binds the exact original job; missing/foreign jobs return404.

The reused attempt validator enforces IDs, positive number within observed job count,
status and timestamp/terminal shape. AutomaticRetryAllowed is a recorded fact only;
Unknown cannot grant it. Failed-before-send may retain a true recorded retry flag, but
reading never schedules it. Public DTOs omit printer IDs/addresses, workers, error codes,
leases, payloads/hashes and credentials. Corruption returns503 without repair, lookup
audit, outbox, rendering or dispatch.

## Paging and observation

Attempts default to20, maximum50, validating at most limit+1 rows. Canonical bounded
base64url cursors bind Branch/finalization/session/snapshot/job/limit/schema cookie,
insertion high-water and real row/attempt anchors. They are paging state, not signed
authorization. Missing anchors/schema changes require refresh. New attempts are excluded
from an existing traversal. Each page independently observes current job status/count;
the cursor freezes insertion range, not a lifetime print-state snapshot.

Immutable job identity must remain stable across pages while status/count may evolve.
Selected/lookahead corruption fails closed; unrelated sources are not scanned. The
page is not a certification that recorded attempt count equals all retained rows, or
that a Completed/PrintDispatched job produced paper. Unknown remains uncertain.

## Client and verification

Strict exact-field detached/frozen parsers bind the finalization, validated original
production detail and job identity. They reject private/foreign fields, invalid retry
semantics, duplicate IDs/numbers, repeated cursors and changed job identity. Paths are
encoded GET-only with no body/PIN. The public envelope uses commandRequestId; existing
cash validators are reused internally without cash wire fields or paid-amount claims.

The original-order detail mounts a read-only print-evidence panel. Explicit refresh
restarts job and attempt reads. Job-source failure hides job evidence; attempt-source
failure leaves independently validated job facts visible. Failed continuation preserves
old rows and requires refresh. Aborted/late owner, job, attempt and selection reads cannot
replace current evidence. There are no mutation/reprint/PIN controls or local persistence.

API cases cover queued/Unknown/null originals, privacy/no writes, evolving job count with
stable high-water, cursor tampering/real anchors, scope/auth/HTTPS, malformed queries and
corrupt root/snapshot/job/attempt/lookahead evidence. Fault injection removes selected
guards only in disposable test databases; production guards are unchanged. Client cases
cover strict parsing/freezing, transport, failure isolation/refresh, duplicate paging and
late reads. Existing order tests distinguish read-refresh buttons from mutation controls
while retaining no mutation-request/fingerprint assertions.
The late-order assertion compares selected order metadata/line facts independently of
its print child, whose separately observed status may finish loading at a different time.
Late print-source tests use different old states to detect obsolete results visibly.

An opt-in Branch-owned fixture records synthetic queued, missing or Unknown job evidence
and zero/one/23 attempts without any printer connection. Recorded Unknown and pre-send
Failed examples are facts for display tests only. Real Edge covers12 cases including
restart, another employee, malformed/unavailable sources, paging and late refresh reads.
Fingerprints and absence of mutation requests/rendering prove reads do not dispatch.
Synthetic attempt rows do not constitute physical hardware evidence or certification.

Schema50, permissions, dependencies and business rules stay unchanged. No reprint,
automatic Unknown retry, whole-bill D06 orchestration, refund, central cancellation,
Back Office or Stock function is added. READY requires full clean-final-commit verify;
D21.3 explicit user approval remains required before merge for contracts/printing/privacy.
