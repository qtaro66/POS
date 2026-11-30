# Manual drawer foundation acceptance

This is configuration and authorization evidence only. No live manual-open
command exists in this slice. Never interpret configurationReady as a physical
drawer result, a reusable permission or authorization to send a pulse.

| Scenario | Required result |
| --- | --- |
| Old permission snapshot omits ManualDrawerOpen | Deny by default; schema remains 1 |
| Inactive/foreign employee or missing permission | Command-local authorization denies |
| Different active authorized PIN approver | Preserve logged-in requester and target |
| Permission revoked while PIN validation waits | Latest valid cached permission denies |
| Repeated authorization invocation | Fresh PIN validation each time; no session grant |
| Store or shift is not open | Configuration blocked, including the gap between shifts |
| No active Cashier profile | CashierPrinterMissing; do not fall back to a kitchen printer |
| Unsupported printer/drawer/pulse | Explain saved configuration blocker; no device call |
| Valid raw pulse and open store/shift | Logical prerequisites complete, command unavailable, hardware Unknown |
| Corrupt selected journal/profile | Generic unavailable result, no repair or fake ready state |
| Foreign, contradictory or stale response | Hide previous configuration and reject evidence |
| Open/refresh/reload System Status | GET only, no PIN entry, audit, event, print or financial change |

Run the isolated Edge suite on the final clean commit:

```powershell
pwsh tests/Pos.PcPos.BrowserHost/Test-EdgeDrawerReadiness.ps1 -ReportPath .handoff/<exact-branch-directory>/edge-drawer.json
```

Configured, Missing, Failure and Reload exercise the real Branch API with test
store/shift data and optional Cashier configuration. The fixture starts no
drawer/print worker. The manual-open control remains disabled, no PIN is entered
for readiness, no ordering POST occurs and original business fingerprints match.
The configured fixture is not evidence of a working physical drawer port.

Remaining command work must atomically recheck current open store/shift, create
a persistent drawer event/outbox separate from receipt printing, record operator
and outcomes, recover without duplicate pulses and apply D20 Unknown rules.
Manual opening requires no reason and never changes expected cash. Actual D13
port/pulse verification requires explicit operator confirmation at execution
time; keep hardware evidence local and outside Git.
