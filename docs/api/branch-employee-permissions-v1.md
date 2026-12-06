# Branch employee permission snapshot v1

GET /api/v1/branch-employee-permissions uses the existing Central Branch
certificate authentication and HTTPS policy. Central selects the configuration
for the authenticated Branch; a query parameter cannot select another Branch.
Responses are Cache-Control: no-store. This change adds no permission-management
endpoint or Back Office UI.

Snapshot fields remain schemaVersion=1, branchId, positive revision and employees.
Each entry contains employeeId, active, setSoldOut, optional openStore=false,
optional reprintKitchenOrder=false, optional manualDrawerOpen=false and optional
applyDiscount=false and overrideItemPrice=false. Optional
flags remain backward compatible with older snapshots and deny when omitted.

Central configuration lives under CentralEmployeePermissions:Branches. An
employee's optional ReprintKitchenOrder, ManualDrawerOpen, ApplyDiscount and OverrideItemPrice must parse as booleans when supplied;
malformed configuration returns 503. Central suppresses all permission flags for
inactive employees. Branch refresh uses the existing authenticated transport and
monotonically increasing revision. New permission or revocation values require
a newer revision; stale or foreign snapshots are not applied.

The Branch cache checks branch identity, Active and the specific command's flag
for a permission decision. Missing cache/employee/flag denies. Existing saved snapshots
restore with the same default-deny behavior. Duplicate JSON field names,
including differently cased aliases and duplicates within employee objects, are
rejected before Web deserialization. Invalid updates leave the last valid cache
unchanged under the existing synchronization policy.

Permission flags are inputs to command-local authorization, not reusable grants.
Every protected command authenticates a fresh active employee PIN, then rechecks
the latest cached flag and preserves requester/approver attribution for its target.
The kitchen-copy command is documented in branch-kitchen-reprint-v1.md.

ManualDrawerAuthorizationService binds a request/store/shift target and requires
no reason. It is a server-side foundation with no PIN endpoint, drawer event or
dispatch. A future writer must atomically recheck open store/shift state, create
its event/outbox and apply D20 uncertain-send rules. A readiness GET does not
authorize that writer. See architecture/0219-pc-pos-manual-drawer-readiness.md.
D21.3 explicit approval is required before merge.

ApplyDiscount is independent of all other capabilities and gates every line/bill
discount set/replace/remove POST, including replay. See branch-discounts-v1.md.

OverrideItemPrice is an independent default-deny capability for every accepted-line
price replacement POST, including replay. See branch-price-overrides-v1.md.
