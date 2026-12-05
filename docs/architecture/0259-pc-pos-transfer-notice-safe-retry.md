# Safe automatic transfer-notice retry

Continue 0258 with the before-send retry transition already confirmed in D20.3.
Use existing printer MaximumAutomaticRetriesBeforeSend and AutomaticRetryBackoff;
this slice introduces no new policy knobs or default activation. Schema stays 44.
It supersedes earlier slices' statements that notice Failed jobs cannot be
automatically requeued. Unknown and after-byte outcomes remain excluded.

## Transaction and eligibility

Notice ClaimNextAsync first performs existing expiry reconciliation, then considers
one eligible due retry inside the same immediate SQLite transaction as the normal
claim. Generic-only composition does not promote notice retries. Require:

- Failed job and latest recorded Failed attempt with automatic_retry_allowed=1,
  a finished timestamp and no first-byte marker;
- no Unknown, PrintDispatched or first-byte evidence anywhere in that job's history;
- attempt count at most the immutable payload's captured maximum retry count;
- the same active Branch/station/printer, no notice/generic printer lease and no
  active attempt owning the job or printer;
- matching attempt/spool hash and validated immutable payload bytes/document/source,
  full printer-profile fingerprint and captured retry maximum;
- explicit valid UTC start/finish values, finish not before start or after the
  current Branch time, and elapsed time at least the profile's captured backoff.

Full-profile binding already includes the backoff and retry budget, so no new
column is needed. Changed backoff, increased budget, routing, endpoint or render
profile cannot silently grant more retries; inactive printers are excluded.
Malformed timing or invalid immutable binding leaves that Failed job untouched.
No source/spool is repaired or rendered during promotion. Existing payload-reading
logic is extracted into a private binding helper; public spool operations retain
their active-lease checks. Binding validation alone never authorizes sending.

Promote at most one eligible job to PrintQueued per claim. Existing queue order
and shared printer exclusion select ownership; an already queued job may be
claimed first. Promotion and lease insertion commit or roll back together.
Previous terminal attempts and immutable payload remain unchanged. The next real
transport start records a distinct attempt through the existing callbacks. The
upper bound is one initial attempt plus the captured maximum automatic retries.
The last budget-exhausting failure records retry eligibility false.

## Backoff, restart and observation

Derive the due boundary from the saved Failed finish time plus the unchanged
bound profile's backoff, without transient counters or a separate timer. Exact
boundary is eligible; a backwards Branch clock cannot make it early. Polling
cadence may make actual processing later than that boundary. Connecting lease
expiry is recorded as a new failure observation by existing recovery; backoff
starts at that recorded recovery time. Dispatching expiry stays Unknown and is
never promoted, even when a retry budget remains.

Rebuilt runtime instances reuse the same bytes/hash without rendering. Shared
SQLite exclusion protects competing notice and standard workers and instances.
The existing hosted lane, cancellation, heartbeat, first-byte journal and default-off
composition are unchanged. Disabled notice composition neither promotes nor sends
notice retries. No operator resend/reprint control or physical acceptance is added.

Inspection keeps its existing response shape. A queued retry may show job
PrintQueued with latest attempt Failed and recorded retry eligibility true,
until a new Connecting attempt is journaled. A preflight-blocked retry retains
that state without inventing an attempt. The server/client permit this explicit
state pair; the POS distinguishes it from an ordinary failed job. Reads remain
read-only and eligibility alone is still not proof that a retry is queued or sent.

## Evidence and review

Persistence tests cover exact backoff/clock regression, 0/1/2 retry budgets,
concurrent claims, shared generic ownership, profile drift, corrupt bytes/timing,
cancellation, rollback and before/after-byte expiry/Unknown. Composed runtime tests
cover restart and spool reuse, blocked queued-retry inspection, hosted budget
exhaustion, two-instance exclusion, disabled composition, restored profile and
shutdown recovery. Virtual clock advances occur between durable cycles; barriers
establish transport ordering. Client/UI tests preserve the prior Failed evidence,
reject ineligible queued failures and expose no send control. All dependencies
remain synthetic: no physical transport, probe, printer or cash drawer is used.

D21.3 approval is required before merge for printing/security and inspection
semantics. Unknown reprint authorization, notice retention, full attempt history
and operator-confirmed physical acceptance remain separate work.
