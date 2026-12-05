# Persisted notice payloads, attempts and first-byte recovery

Callable worker/heartbeat/dispatcher integration follows in [0255](0255-pc-pos-transfer-notice-worker.md).

Continue 0253 with schema 44's transfer_notice_payloads and
transfer_notice_attempts. This round completes durable attempt storage and
recovery beneath a future worker. It adds no transport, polling registration,
retry enqueue, reprint or hardware activation. The existing notice status
endpoint still reports dispatchEnabled=false. Branch API remains the only
authorized database writer.

SavePayloadAsync requires an exact active lease and queued job. Revalidate the
captured source and current printer profile inside the serialized write boundary,
then bind job/branch/station/printer, source document ID/hash and full profile
fingerprint to the prepared bytes. Persist the payload/hash and captured maximum
automatic-retry count once; identical saves are idempotent and replacement is
rejected, including SQL replacement attempts. Immutable payloads survive restart and remain distinct from source
documents and durable job IDs. Read/start/first-byte paths revalidate bytes,
source and profile, so corrupted spools or changed profiles fail before sending.
There is no automatic replacement of a spool after configuration changes.

StartAttemptAsync requires the persisted payload and creates one Connecting
attempt with its lease nonce, printer and payload hash. It does not claim that a
byte has been sent. Release cannot discard ownership while an attempt is active.
MarkFirstByteAsync atomically changes attempt and job to Dispatching and records
the boundary timestamp. A future transport must await this durable operation
successfully before writing bytes. A renewed lease token is required after a
heartbeat; stale owner/nonce/scope/expiry tokens cannot mutate the lifecycle.

CompleteAttemptAsync binds the active attempt/result to its job, printer and
lease. PrintDispatched requires recorded first-byte evidence and a matching
dispatcher result; it means transport submission, not paper output. Failure is
Failed only if neither recorded nor reported evidence crossed the first-byte
boundary. A failure after recorded sending, or reported uncertainty even without
a committed marker, becomes Unknown and cannot be automatically retried. The
dispatcher result's AttemptStarted flag denotes its first-byte observer boundary,
not merely the existence of a Connecting row. Retry eligibility is additionally
bounded by the captured printer policy and total attempt count. No method here
actually requeues Failed work or schedules a retry.

Attempt completion, job state and lease release commit together. Attempt
identity, first-byte evidence and terminal attempts cannot be rewritten; attempts
cannot be deleted. Unknown/PrintDispatched history prevents reclaim even if an
inconsistent queued marker appears. New authorized reprints must use distinct
jobs under the existing D20 rules, not reset this history.

Both claim paths now reconcile expired notice attempts before freeing shared
printer ownership. Connecting plus queued job becomes Failed (before-send
eligibility only within the captured retry budget); Dispatching becomes Unknown
with retry disabled. Payload and attempt evidence remain. A mismatched/orphan
active attempt blocks both queues rather than guessing no send. A failure while
recording recovery rolls back the entire state/lease change. Expired pre-attempt
queued reservations still release safely as in 0253, while nonqueued states with
no reconcilable active attempt remain fail-closed.

Schema 44 is additive and preserves schema-43 leases and original notice/order
documents; repeated initialization is idempotent. Ordering readiness includes
all spool/attempt columns. Current schema expectations move to 44 and future
schema rejection to 45. Older migration markers retain their historical IDs.

Tests use actual Branch movement/capture, persisted sources/profiles and synthetic
rendered bytes/dispatch results. They cover restart, immutable/idempotent spools,
binding corruption, missing payload, duplicate attempts, first-byte/success,
stale/renewed tokens, before/after-byte outcomes, retry policy/budget, generic and
notice recovery, orphan attempts, cancellation, profile changes and transaction
faults at first-byte/completion/recovery boundaries. No transport/probe is
constructed and no paper-output evidence is claimed. Movement and financial
state stay independent of print failure.

D21.3 explicit approval is required before merge for schema migration and
printing/security changes. A future worker must bind the dispatcher profile and
payload to the current lease, maintain heartbeat ownership and await durable
callbacks before transport. Automatic retry/backoff, explicit recovery controls,
authorized reprint, retention and hardware acceptance remain separate follow-ups.
