# Manual drawer HTTPS/mTLS acceptance

Run from the POS repository root on the same host/worktree as Antigravity.

```powershell
pwsh tools/Test-DrawerSecureAcceptanceProtocol.ps1
pwsh tools/Test-DrawerSecureAcceptance.ps1 -ListCases
pwsh tools/Test-DrawerSecureAcceptance.ps1 -ReportPath .handoff/<branch-directory>/secure-acceptance.json
```

The suite creates isolated SQLite data, a temporary test CA and certificates,
loopback-only Kestrel listeners and controlled PostgreSQL transaction sessions.
It runs the production certificate handler, audit transport and Central security
pipeline. It never contacts hardware or production services. The result must
identify controlled PostgreSQL explicitly and distinguish HTTP rejection from
HTTPS/mTLS cases; passing the suite is not a deployed database/certificate audit.

| Canonical case | Required observation |
| --- | --- |
| LostAcknowledgementRestart | One Central insert, identical retry after restart, AlreadyAccepted acknowledgement |
| ReadinessRecovery | Unready Central retains the audit until a later successful attempt |
| ConflictRetention | Conflicting content cannot overwrite Central evidence or acknowledge the Branch |
| LeaseCancellationRecovery | Stale lease cannot confirm; cancellation retains evidence for safe publication recovery |
| MissingCertificate | No certificate cannot authenticate or persist an audit |
| UnregisteredCertificate | A CA-issued but unregistered client is rejected |
| DisabledCertificate | A disabled registry entry cannot authenticate |
| DuplicateCertificate | Ambiguous fingerprint registration is rejected |
| BranchMismatch | Certificate Branch cannot publish another Branch's envelope |
| HttpRejected | Plain HTTP, including spoofed forwarded protocol, is rejected before storage |
| RedirectRejected | Redirect target receives no request; the audit remains retained |
| WrongAcknowledgementBranch | Wrong acknowledgement Branch cannot confirm delivery; exact replay recovers |
| WrongAcknowledgementHash | Wrong acknowledgement hash cannot confirm delivery; exact replay recovers |

Check that the completed report matches the exact final commit, records a clean
tree, has no failed/skipped/unattempted cases, and selects the expected canonical
case set. Protocol/native errors and zero selected tests fail closed. Do not edit
the report or substitute previous-commit/dirty-tree evidence. Reports stay ignored
and must not be pushed or attached to the PR; summarize their results in handoff.

For failures, diagnose within the local test process. Do not copy raw test logs,
certificate/key files, fixture databases or unfiltered exception messages into
handoff files. Fix logic/test issues in an author correction round and rerun the
full verification gate plus acceptance on the new clean commit.

See [architecture and boundaries](../architecture/0224-pc-pos-drawer-secure-delivery-acceptance.md).
No production feature or schema change is included. D21.3 approval remains required
before merge because the tests and verification gate exercise a security boundary.
