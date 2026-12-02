# Real PostgreSQL drawer audit acceptance

The runner starts and cleans its own disposable PostgreSQL 17 cluster. It cannot
accept or target an existing connection string/database service. Never repoint the
host at production data; use only an explicit binary directory.

For Windows x64, an optional pinned bootstrap is available:

```powershell
pwsh tools/Get-PostgresAcceptanceRuntime.ps1 -Destination C:/Users/kb/AppData/Local/CodexAcceptanceTools/postgresql-17.12-2
```

The destination must be a dedicated owned cache named postgresql-17.12-2. This
downloads public binaries only and does not install a service. PostgreSQL's
[Windows downloads](https://www.postgresql.org/download/windows/) link to the
[EDB binary archives](https://www.enterprisedb.com/download-postgresql-binaries).
The pinned archive is postgresql-17.12-2-windows-x64-binaries.zip and its
[published checksum](https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip.sha256)
is `520c8c6f19abb3b31fa83ec5e486e2f769eedd7593d94e60a7cda8a5bfb4df91`.
Do not bypass hash verification or substitute an unreviewed runtime.

```powershell
pwsh tools/Test-DrawerPostgresAcceptanceProtocol.ps1
pwsh tools/Test-DrawerPostgresAcceptance.ps1 -ListCases
pwsh tools/Test-DrawerPostgresAcceptance.ps1 -PostgresBin C:/Users/kb/AppData/Local/CodexAcceptanceTools/postgresql-17.12-2/pgsql/bin -ReportPath .handoff/<branch-directory>/postgres-acceptance.json
```

| Canonical case | Real acceptance |
| --- | --- |
| MigrationReadiness | Actual migrations 1–4 and readiness SQL |
| ImmutableEvidence | Exact duplicates/conflicts and actual immutable SQL triggers |
| ConcurrentIdempotency | Concurrent actual sessions produce one logical audit |
| PostgresRestart | Owned server restart retains audit and idempotency |
| LostAcknowledgementRestart | Real SQL commit, lost HTTPS ACK, identical retry with recreated publisher/store |
| ReadinessRecovery | Actual trigger/readiness failure retains the audit until restoration |
| ConflictRetention | Real HTTPS conflict preserves existing Central evidence and pending Branch audit |
| PhysicalUnknownDelivered | Three actual SQL acknowledgements cannot change a physical Unknown |
| MissingCertificate | No certificate cannot insert or acknowledge an audit |
| UnregisteredCertificate | Unregistered client certificate cannot insert an audit |
| DisabledCertificate | Disabled registration rejects publication without SQL mutation |
| DuplicateCertificate | Ambiguous registration is rejected without SQL mutation |
| BranchMismatch | Registered identity cannot publish another Branch's audit |
| HttpRejected | Spoofed forwarded protocol over plain HTTP cannot bypass HTTPS enforcement |
| RedirectRejected | Redirect is not followed and the publication remains pending |
| WrongAcknowledgementBranch | Wrong ACK Branch retains publication; identical replay deduplicates in SQL |
| WrongAcknowledgementHash | Wrong ACK hash retains publication; identical replay deduplicates in SQL |
| ExpiredLeaseRecovery | Exact-expiry reclaim rejects stale confirmation and persists one audit |
| CancelledPublicationRecovery | Cancellation after SQL commit retains lease until expiry, then replays safely |
| TransactionRollbackRecovery | Uncommitted insert is invisible, disposal rolls back, later retry commits once |
| ConcurrentConflictRetention | Competing valid contents yield one immutable winner and explicit conflicts |
| ConcurrentBranches | Identical request IDs across branches retain separate correctly attributed audits |
| CrossBranchConflictIsolation | A conflict in one branch cannot mutate either branch's committed evidence |
| DatabaseOutageRecovery | Actual server shutdown retains publication until readiness and durable delivery recover |
| DatabaseRestartAfterLostAcknowledgement | SQL commit survives server restart; identical retry after lost ACK deduplicates |
| CrossBranchReplayRejected | An identity changed to another branch cannot replay or mutate an existing audit |
| RuntimeRoleReadiness | Restricted table/column grants work; missing required SELECT/INSERT makes readiness false |
| RuntimeRoleDuplicateConflict | Restricted-role idempotency and conflicts preserve both Branch audits |
| RuntimeRoleMutationDenied | UPDATE/DELETE/TRUNCATE fail with actual privilege denial |
| RuntimeRoleSchemaDenied | DDL and administrator role escalation are denied |
| RuntimeRoleDelivery | Actual HTTPS/mTLS delivery persists through the restricted Central role |
| RuntimeRoleRestartReplay | Restricted role/grants survive restart and identical lost-ACK replay |
| RuntimeRoleInsertPermissionRecovery | Lost INSERT permission blocks readiness/publication until restored |
| RuntimeRoleReadPermissionRecovery | Lost SELECT after commit/lost ACK retains publication until restored |

Require a completed saved report matching the exact final commit and a clean
working tree, all 34 cases passed with RealPostgres=true and the observed server
version. Exactly 21 cases have RealLoopbackTls=true; the 12 storage cases and
HttpRejected are false. HttpRejected uses an actual migrated PostgreSQL database
but deliberately sends plain HTTP. Dirty iteration
or controlled-session reports are not interchangeable with this evidence. Missing
binaries and failed/partial native runs must fail closed, not be skipped or faked.

Only sanitized reports beneath ignored .handoff are retained. Do not copy native
logs, TRX, temporary certificate/private-key files, connection strings or database
directories into a commit/handoff. The public runtime cache is not a deployed
PostgreSQL installation and can be reused for later tests without retaining data.

See [architecture and operational boundaries](../architecture/0225-pc-pos-drawer-postgres-acceptance.md).
The [security and recovery matrix](../architecture/0226-pc-pos-drawer-postgres-security-recovery.md)
extends that original eight-case baseline.
The [resilience and branch isolation matrix](../architecture/0227-pc-pos-drawer-postgres-resilience.md)
extends the security/recovery baseline to the current 26-case plan.
The [restricted runtime role matrix](../architecture/0228-pc-pos-drawer-runtime-readiness.md)
extends that baseline to the current 34-case plan.
No deployment, backup/power-loss or hardware readiness is implied. D21.3 approval
is required before merge for security/verification work.
