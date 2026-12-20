# Current operator on the POS shell and Home

D18.4 requires Current Operator to follow the authenticated employee after unlock;
D18.5 requires that identity on Home. The paired Branch label and original store
openers do not identify the employee currently using the UI.

Read the existing ordering client's employeeId getter and scope.branchId. Expose
that already implemented getter as an optional member of the internal read-client
type; no HTTP response, authentication, permission or command contract changes.
The current auth adapter uses employee ID as its displayName, so show that exact
ID rather than inventing a directory name or performing another lookup.

The display copies only canonical employee/Branch identifiers into a frozen
snapshot. Missing/unreadable/invalid identity is explicitly unknown; preview is
explicitly not a live login even when synthetic identifiers exist. No client,
device, origin, token, credential, session ID, cash or permission data is copied
or serialized. React text rendering escapes identifiers. No prior operator is
retained in component state and API data does not supply the displayed identity.

Show the current employee on the persistent top bar of every shell page and in a
Home card with Branch context. Keep it visible inside the narrow viewport; long
identifiers wrap without hiding the lock control. The shell receives an optional
presentation node rather than coupling navigation to authentication. Home's
preview flag is explicit and independent of command availability.

Existing lock/unlock/session expiry behavior remains authoritative: locking
unmounts the operational shell and identity; a new client immediately supplies
its own identity even while old data requests are unresolved. This display does
not perform or authorize payment takeover, change original store/shift openers,
or rewrite committed transactions. The Home note points to the existing table
workflow for payment takeover. Auto-lock configuration and diagnostic session
logging remain their existing separate scopes; no default timeout is invented.

Twenty expanded UI/projection tests cover the existing client getter without
network, privacy, unknown/preview, invalid identifiers, immutable copies,
immediate replacement/clearing, escaped text, every shell page, failed reads,
lock redaction and late previous-client responses. Browser tests reuse existing
disposable real history/Pending fixtures; no new setup/domain/authentication rule.

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCurrentOperator.ps1 -ListCases
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeCurrentOperator.ps1 `
  -ReportPath .handoff/<task>/current-operator-final.json
```

Fourteen native cases: Home, Tables, History, Store, Reports, System, Navigation,
Lock, SameEmployee, OtherEmployee, BranchRestart, Narrow, ReadFailure and Privacy.
The lock/switch cases permit exactly one existing POST session/end revocation;
other postsetup business requests remain read-only. Complete business/receipt/
registry fingerprints and original store/shift openers remain unchanged. Privacy
injects canary identity/credential fields into a table response to prove identity
comes from the client, not that data. It never reads or publishes real secrets.

Native reports bind exact clean commit, canonical ordered cases, completed phases,
positive assertions, observed Edge, invariants and HardwareFree. Existing Home
payment/store native suites cover integration. Mandatory clean full verification
and remote CI/CodeQL remain separate evidence. No backend, wire/schema/migration,
financial/PIN/permission/authentication policy, dependency or CI budget change.
Antigravity owns push/PR/check/merge; Back Office/Stock and hardware are separate.
