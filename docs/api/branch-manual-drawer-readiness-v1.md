# Manual drawer configuration readiness v1

GET /api/v1/ordering/manual-drawer/readiness

Requires complete authenticated provisioned PcPos identity. The Branch comes
from authentication. No body or query is accepted, no PIN is requested and all
responses use Cache-Control: no-store. Reading creates no event, viewing audit,
print job, cash movement or drawer action.

The schemaVersion=1 response contains branchId, asOf, nullable storeSessionId,
nullable shiftId, storeOpen, shiftOpen, nullable cashierPrinterId,
drawerSupported, pulseConfigured, configurationReady and ordered blockers.
The identifiers and flags describe saved lifecycle/configuration evidence only.

Blockers are StoreNotOpen, ShiftNotOpen and CashierPrinterMissing, followed
when a Cashier printer exists by applicable PrinterUnsupported, DrawerUnsupported
or PulseInvalid. Missing Cashier configuration suppresses printer-detail blockers.
configurationReady is true only when no configuration blocker remains.

The response always contains commandAvailable=false,
availabilityReason=CommandNotImplemented and hardwareStatus=Unknown. A true
configurationReady neither promises that a drawer works nor authorizes sending
a pulse. There is no manual-open POST or authorization-grant endpoint in this
slice. Later commands must check fresh PIN/permission and current open store/
shift transactionally, independently of any earlier GET.

Inactive/foreign/non-Cashier profiles do not become an active Cashier target.
A configured raw pulse is one ESC p frame with pin selector 0 or 1. Neither
frame validation nor raw-protocol support replaces physical D13 acceptance.
No host, port, raw pulse, PIN, credential or private error is returned.

Other roles/incomplete identity: 403. Query or handler-detected body: 400
InvalidManualDrawerReadinessQuery (the size boundary may reject a body earlier).
Unavailable/corrupt selected lifecycle or profile data: generic 503. Valid missing
configuration is returned as blocked evidence, not a made-up ready result.

D21.3 explicit approval is required before merge for the security/contracts
foundation. Database schema remains 36; physical testing and a durable drawer
event/outbox/dispatch workflow remain subsequent work.
